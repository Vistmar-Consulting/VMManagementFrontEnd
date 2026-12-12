// Options for the Fireflies page's "Map to agenda…" picker. No React, no Firestore.
//
// Several agendas can carry one meeting's name: a series that was replaced, a
// Google recurrence split, a second agenda minted at creation. Only one of them
// is the agenda the calendar opens, and that is the one to offer. The calendar
// list decides it. The agenda's stored meetingDatetime cannot: a replaced series
// keeps the future date it had when it was last synced.

import { format, parseISO } from "date-fns";

import { agendaIdForMeeting, baseSeriesId } from "./agendaIds.js";

// agendaId → its next meeting { at, allDay }, keyed exactly as the calendar opens it.
// Like the Calendar page, leaves out meetings whose series was archived in the app.
function nextMeetingByAgenda(upcoming, seriesById) {
  const next = new Map();
  for (const m of upcoming || []) {
    if (seriesById[m.series_id || m.event_id]?.archived) continue;
    const id = agendaIdForMeeting(m);
    const at = m.date ? parseISO(m.date) : null;
    if (!id || !at || Number.isNaN(at.getTime())) continue;
    if (!next.has(id) || at < next.get(id).at) next.set(id, { at, allDay: m.date.length === 10 });
  }
  return next;
}

/**
 * upcoming: /api/meetings/list entries from today on, or null when the calendar
 * could not be read. Unknown is not the same as "nothing upcoming": with null,
 * every same-name meeting is offered instead of guessing between them.
 *
 * Returns [{ id, label, organizationId, detail }]. `detail` tells same-name
 * options apart, and marks an agenda that is not on the calendar. It is null
 * for a unique name that is on the calendar (or when the calendar is unknown).
 */
export function firefliesAgendaOptions({ agendas, seriesById, orgs, upcoming }) {
  const next = nextMeetingByAgenda(upcoming, seriesById);

  // The agenda's next meeting. Normally keyed by its own id. A meeting created
  // in the app has its agenda under a random id until the Calendar page creates
  // agendas/{series id}, so until then match it through its series.
  const agendaIds = new Set((agendas || []).map((a) => a.id));
  const baseIdOf = (a) => baseSeriesId(a.calendarSeriesId || a.id);
  const nextFor = (a) => next.get(a.id) || (agendaIds.has(baseIdOf(a)) ? null : next.get(baseIdOf(a))) || null;

  // Active agendas only: titled, and either on the calendar or with a series
  // that exists and is not archived or cancelled. (An agenda on the calendar
  // can still point at a cancelled split piece until the Calendar page updates
  // it.) Grouped per meeting name + org.
  const groups = new Map();
  for (const a of agendas || []) {
    const label = (a.title || "").trim();
    const s = seriesById[a.calendarSeriesId || a.id];
    const meeting = nextFor(a);
    if (!label) continue;
    if (!meeting && (!s || s.archived || s.status === "cancelled")) continue;
    const organizationId = a.organizationId || s?.organizationId || null;
    const key = `${label.toLowerCase()}|${organizationId || ""}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ agenda: a, meeting, id: a.id, label, organizationId });
  }

  const options = [...groups.values()].flatMap((group) => {
    const onCalendar = group.filter((o) => o.meeting);
    if (onCalendar.length) return onCalendar;
    // Nothing upcoming (or unknown): drop only the copies (recurrence split,
    // second agenda of one meeting) whose own base agenda is listed here too.
    const ids = new Set(group.map((o) => o.id));
    return group.filter((o) => o.id === baseIdOf(o.agenda) || !ids.has(baseIdOf(o.agenda)));
  });

  const sameName = new Map();
  for (const o of options) {
    const k = o.label.toLowerCase();
    sameName.set(k, [...(sameName.get(k) || []), o]);
  }

  const described = options
    .map(({ agenda, meeting, ...o }) => {
      const twins = sameName.get(o.label.toLowerCase());
      if (twins.length === 1) return { ...o, detail: upcoming && !meeting ? "no upcoming meeting" : null };
      const created = agenda.createdAt?.toDate?.();
      const parts = [];
      if (twins.some((x) => x.organizationId !== o.organizationId)) {
        parts.push((orgs || []).find((g) => g.id === o.organizationId)?.name || o.organizationId || "no organization");
      }
      if (meeting) parts.push(`next ${format(meeting.at, meeting.allDay ? "EEE, MMM d" : "EEE, MMM d, h:mm a")}`);
      else if (upcoming) parts.push("no upcoming meeting");
      if (created) parts.push(`created ${format(created, "MMM d, yyyy")}`);
      return { ...o, detail: parts.join(" · ") || "created date unknown" };
    });

  // Two same-name agendas can also share a date; fall back to the id.
  const text = (o) => `${o.label.toLowerCase()}|${o.detail}`;
  const count = new Map();
  for (const o of described) count.set(text(o), (count.get(text(o)) || 0) + 1);
  return described
    .map((o) => (count.get(text(o)) > 1 ? { ...o, detail: `${o.detail} · id …${o.id.slice(-6)}` } : o))
    .sort((x, y) => x.label.localeCompare(y.label));
}
