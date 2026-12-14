// Moves ONE meeting from the signed-in page without the Reschedule dialog:
//
//   const p = await window.vmMeetings.preview({ title, date, newDate, newTime, durationMinutes? });
//   await window.vmMeetings.apply(p.previewId);
//
// Dates are "YYYY-MM-DD" and times "HH:mm" (24-hour), all Pacific. preview
// changes nothing. apply emails every attendee. Both return { ok: false, error }
// instead of throwing, and never include a login value.

import { collection, doc, getDoc, getDocs, query, where } from "firebase/firestore";

import { localDateIn, wallClockToInstant } from "../../api/meetings/_lib/instance-time.js";
import { db } from "../firebase.js";
import { agendaIdForMeeting } from "./agendaIds.js";
import { listMeetings } from "./meetingsApi.js";
import { saveAgendaTime, saveReschedule } from "./saveReschedule.js";

const TZ = "America/Los_Angeles";
const ORGANIZER = "meetings@vistamarconsulting.com";
const DAY_MS = 86400_000;

const norm = (s) => String(s || "").trim().toLowerCase();
const iso = (d) => new Date(d).toISOString();
const pacific = (d) => new Intl.DateTimeFormat("en-US", {
  timeZone: TZ, weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit",
}).format(new Date(d));

// Pacific wall clock → Date. Rejects anything that is not a real moment
// (2026-02-31, or the hour skipped when clocks go forward).
function pacificDate(date, time) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "")) throw new Error("Dates must be YYYY-MM-DD.");
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time || "")) throw new Error("newTime must be HH:mm, 24-hour.");
  const naive = Date.parse(`${date}T${time}:00Z`);
  if (Number.isNaN(naive) || iso(naive).slice(0, 10) !== date) throw new Error(`${date} is not a real date.`);
  const at = new Date(wallClockToInstant(`${date}T${time}:00`, TZ));
  const back = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit" }).format(at);
  if (back !== time) throw new Error(`${time} does not exist on ${date} (clocks change).`);
  return at;
}

async function meetingsAround(at) {
  const t = new Date(at).getTime();
  const { meetings } = await listMeetings({ start: iso(t - DAY_MS), end: iso(t + 2 * DAY_MS) });
  return meetings || [];
}

// The Calendar page hides meetings whose series was archived in the app.
async function notArchived(meetings) {
  const snaps = await Promise.all(
    meetings.map((m) => getDoc(doc(db, "calendar_series", m.series_id || m.event_id)))
  );
  return meetings.filter((_, i) => !(snaps[i].exists() && snaps[i].data().archived));
}

async function findMeeting(title, date) {
  if (!norm(title)) throw new Error("Give the meeting's title.");
  const around = await meetingsAround(pacificDate(date, "00:00"));
  const matches = await notArchived(around.filter((m) =>
    m.date && norm(m.title).includes(norm(title))
    && (m.date.length === 10 ? m.date : localDateIn(Date.parse(m.date), TZ)) === date));
  const exact = matches.filter((m) => norm(m.title) === norm(title));
  const found = exact.length ? exact : matches;
  if (found.length === 1) return found[0];
  if (!found.length) throw new Error(`No meeting matching "${title}" on ${date}.`);
  const err = new Error(`${found.length} meetings match "${title}" on ${date}. Nothing was chosen.`);
  err.candidates = found.map((m) => ({ title: m.title, time: pacific(m.date) }));
  throw err;
}

// The agenda the Calendar opens for this meeting. A meeting created in the app
// has its agenda under a random id until the Calendar page has loaded once.
async function findAgenda(meeting) {
  const snap = await getDoc(doc(db, "agendas", agendaIdForMeeting(meeting)));
  if (snap.exists()) return { ...snap.data(), id: snap.id };
  const { docs } = await getDocs(
    query(collection(db, "agendas"), where("graphEventId", "==", meeting.m365EventId))
  );
  if (docs.length > 1) {
    throw new Error("Several agendas belong to this meeting. Nothing was changed; open the Calendar page once, then apply again.");
  }
  return docs.length ? { ...docs[0].data(), id: docs[0].id } : null;
}

// Everything the user approved about the meeting except its time. RSVPs may change.
const details = (m) => JSON.stringify([
  m.title, m.type, m.series_id, m.m365EventId, norm(m.organizer_email),
  (m.attendees || []).map((a) => norm(a.email)).sort(),
]);
const isAt = (m, start, minutes) =>
  Date.parse(m.date) === start.getTime() && Date.parse(m.end_date) - Date.parse(m.date) === minutes * 60000;

export function createMeetingCommands({ uid, onMoved }) {
  const previews = new Map();

  async function preview({ title, date, newDate, newTime, durationMinutes } = {}) {
    const newStart = pacificDate(newDate, newTime);
    if (durationMinutes !== undefined && !(Number.isInteger(durationMinutes) && durationMinutes > 0)) {
      throw new Error("durationMinutes must be a whole number of minutes.");
    }
    const meeting = await findMeeting(title, date);
    const oldStart = new Date(meeting.date);
    const oldMinutes = (Date.parse(meeting.end_date) - oldStart.getTime()) / 60000;
    if (meeting.date.length === 10 || !(oldMinutes > 0)) {
      throw new Error(`"${meeting.title}" has no start and end time, so it cannot be moved here.`);
    }
    const minutes = durationMinutes ?? oldMinutes;
    if (isAt(meeting, newStart, minutes)) throw new Error(`"${meeting.title}" is already at that time.`);

    const organizedByMeetings = norm(meeting.organizer_email) === ORGANIZER;
    let blocked = null;
    if (!organizedByMeetings) blocked = `Organized by ${meeting.organizer_email || "someone else"}, not meetings@, so it cannot be moved here.`;
    else if (!meeting.m365EventId) blocked = "Not linked to its Outlook copy, so it cannot be moved here.";

    const previewId = crypto.randomUUID();
    previews.set(previewId, { meeting, oldStart, oldMinutes, newDate, newTime, newStart, minutes, blocked, attempted: false });
    return {
      ok: true,
      previewId,
      title: meeting.title,
      recurring: meeting.type === "recurring",
      oldTime: pacific(oldStart),
      newTime: pacific(newStart),
      oldDurationMinutes: oldMinutes,
      durationMinutes: minutes,
      attendees: (meeting.attendees || []).map(({ name, email }) => ({ name, email })),
      organizedByMeetings,
      canApply: !blocked,
      ...(blocked ? { reason: blocked } : {}),
    };
  }

  // Throws unless the meeting is still as previewed.
  async function assertUnchanged(p) {
    const now = (await meetingsAround(p.oldStart)).find((m) => m.event_id === p.meeting.event_id);
    if (!now || !isAt(now, p.oldStart, p.oldMinutes) || details(now) !== details(p.meeting)) {
      throw new Error("The meeting has changed since the preview. Nothing was sent; preview it again.");
    }
  }

  // After a failed attempt the meeting may already be at the new time, and the
  // server skips a calendar that has moved. But the server finds the meeting by
  // its start: if another date of the series also starts at the old time, a
  // retry would move that one too.
  async function assertSafeToRetry(p) {
    const same = (m) => (p.meeting.series_id ? m.series_id === p.meeting.series_id : m.event_id === p.meeting.event_id);
    const all = [...await meetingsAround(p.oldStart), ...await meetingsAround(p.newStart)].filter(same);
    const atOld = all.some((m) => Date.parse(m.date) === p.oldStart.getTime());
    const moved = all.find((m) => isAt(m, p.newStart, p.minutes));
    // A length-only change keeps the start, so old and new are one meeting.
    const twin = atOld && p.newStart.getTime() !== p.oldStart.getTime() && (moved || p.googleMoved);
    const current = moved || all.find((m) => isAt(m, p.oldStart, p.oldMinutes));
    if (twin || !current || (p.googleMoved && !moved) || details(current) !== details(p.meeting)) {
      throw new Error("The calendar no longer matches this move, so it was not retried. "
        + "The earlier attempt may have emailed attendees; finish it in the app's Reschedule dialog.");
    }
  }

  async function apply(previewId) {
    const p = previews.get(previewId);
    if (!p) throw new Error("Not previewed, or already applied. Preview it first.");
    if (p.blocked) throw new Error(p.blocked);
    previews.delete(previewId); // a second call while this one runs is refused
    const keepForRetry = () => previews.set(previewId, p);

    let agenda;
    try {
      await (p.attempted ? assertSafeToRetry(p) : assertUnchanged(p));
      agenda = await findAgenda(p.meeting);
    } catch (err) {
      keepForRetry();
      throw err;
    }

    try {
      const change = { agenda, uid, mode: "instance", newStart: p.newStart, durationMinutes: p.minutes };
      const agendaResult = p.calendarsMoved
        // Only the agenda is left to do.
        ? await saveAgendaTime({ ...change, mode: p.meeting.type === "recurring" ? "instance" : "series" })
        : (await saveReschedule({
          ...change, meeting: p.meeting, originalStart: p.oldStart, newDate: p.newDate, newTime: p.newTime,
        })).agenda;
      onMoved?.();
      const ok = agendaResult.status !== "failed";
      if (!ok) {
        Object.assign(p, { attempted: true, googleMoved: true, calendarsMoved: true });
        keepForRetry();
      }
      return {
        ok,
        google: "updated",
        outlook: "updated",
        agenda: agendaResult.status === "none" ? "no agenda found" : agendaResult.status,
        ...(ok ? {} : { error: `The calendars moved but the agenda did not (${agendaResult.error}). Call apply again with the same previewId to finish.` }),
      };
    } catch (err) {
      p.attempted = true;
      p.googleMoved = p.googleMoved || !!err.partial;
      keepForRetry();
      const outcome = { ok: false, agenda: "not updated", error: err.message };
      if (p.googleMoved) {
        onMoved?.();
        return { ...outcome, google: "updated", outlook: "failed" };
      }
      // A 4xx is refused before any calendar is touched. Anything else (a
      // timeout, a dropped connection) may have stopped after Google moved.
      // Once unknown, a later refusal does not settle it.
      p.unknown = p.unknown || !(err.status >= 400 && err.status < 500);
      const state = !p.unknown ? "not changed" : "unknown, check the calendar";
      return { ...outcome, google: state, outlook: state };
    }
  }

  const reported = (fn) => async (arg) => {
    try {
      return await fn(arg);
    } catch (err) {
      return { ok: false, error: err.message, ...(err.candidates ? { candidates: err.candidates } : {}) };
    }
  };
  return { preview: reported(preview), apply: reported(apply) };
}
