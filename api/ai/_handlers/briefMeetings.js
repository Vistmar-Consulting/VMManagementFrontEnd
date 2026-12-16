// GET /api/ai/brief-meetings?start=<ISO>&end=<ISO>
//
// Read-only. Andy's meetings on the meetings@ calendar and his Fireflies
// recordings for a date range, for the morning-brief script. Served by
// api/ai/dispatch.js so it uses no extra serverless function.
//
// Sign-in: `Authorization: Bearer <BRIEF_MEETINGS_KEY>`, a key for this one
// script. The app's user sign-in is not accepted here, and this key opens
// nothing else.
//
// Response: {
//   meetings: [{ id, title, start, end, status, organizer,
//                attendees: [{ email, name, response }], link }],
//   meetingsWithoutAndy,       // in the range, but Andy is neither guest nor organizer
//   cancelledWithoutDetails,   // cancelled, and Google gave nothing to identify them by
//   recordings: [{ id, title, time, durationMinutes, attendees, link,
//                  summaryStatus, overview, keyPoints, decisions, topics, actionItems }] | null,
//                              // the last six are Fireflies' own AI summary, null when it has none;
//                              // the transcript text is never requested
//   recordingsWithoutAndy,     // in the range, but not listing Andy
//   recordingsError,           // only when recordings is null
// }
// Both lists go by start time: a meeting under way when the range starts is not
// in it, just as its recording is not.
// A calendar that cannot be read in full is a 502, never a short list.

import { createHash, timingSafeEqual } from "node:crypto";

import { listAllEvents } from "../../meetings/_lib/google-calendar.js";
import { callFireflies } from "./fireflies.js";

const ANDY = "adeemer@vistamarconsulting.com";
const MIN_KEY_LENGTH = 32;
const MAX_RANGE_MS = 31 * 86400_000;
const PAGE = 50; // Fireflies' maximum
const ISO_WITH_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

const RECORDINGS_QUERY = `
  query BriefRecordings($fromDate: DateTime, $toDate: DateTime, $limit: Int, $skip: Int) {
    transcripts(fromDate: $fromDate, toDate: $toDate, limit: $limit, skip: $skip) {
      id title date duration transcript_url
      organizer_email
      participants
      meeting_attendees { email displayName }
      meeting_info { summary_status }
      summary {
        overview shorthand_bullet topics_discussed action_items
        extended_sections { title content }
      }
    }
  }
`;

const sha256 = (s) => createHash("sha256").update(s).digest();
const isAndy = (email) => String(email || "").trim().toLowerCase() === ANDY;

const textOrNull = (v) => (typeof v === "string" && v.trim() ? v : null);

// Fireflies has no decisions field. A team can add a section of its own to the
// summary in the Fireflies dashboard; one titled "decisions" is used if present.
function decisionsIn(sections) {
  const found = (sections || []).filter((s) => /\bdecisions?\b/i.test(s?.title || "")).map((s) => textOrNull(s.content)).filter(Boolean);
  return found.length ? found.join("\n") : null;
}

function readRange({ start, end } = {}) {
  const [from, to] = [start, end].map((v) => (typeof v === "string" && ISO_WITH_ZONE.test(v) ? Date.parse(v) : NaN));
  if (!(to > from) || to - from > MAX_RANGE_MS) return null;
  return { start: new Date(from).toISOString(), end: new Date(to).toISOString() };
}

async function readRecordings({ start, end }) {
  const key = process.env.FIREFLIES_API_KEY?.trim();
  if (!key) throw new Error("FIREFLIES_API_KEY is not set on the server");
  const byId = new Map();
  try {
    for (let skip = 0; ; skip += PAGE) {
      const data = await callFireflies(key, RECORDINGS_QUERY, { fromDate: start, toDate: end, limit: PAGE, skip });
      if (!Array.isArray(data?.transcripts)) throw new Error("Fireflies returned no list");
      for (const r of data.transcripts) byId.set(r.id, r);
      if (data.transcripts.length < PAGE) break;
    }
  } catch (err) {
    // Fireflies' own text is passed on, so make sure it cannot carry the key.
    throw new Error(String(err?.message || "Fireflies request failed").split(key).join("[hidden]"));
  }

  const all = [...byId.values()].map((r) => ({
    recording: r,
    people: [...new Set([...(r.participants || []), ...(r.meeting_attendees || []).map((a) => a.email)].filter(Boolean))],
  }));
  const his = all.filter(({ recording, people }) => people.some(isAndy) || isAndy(recording.organizer_email));
  return {
    recordings: his.map(({ recording: r, people }) => ({
      id: r.id,
      title: r.title,
      time: r.date ? new Date(r.date).toISOString() : null,
      durationMinutes: r.duration ?? null,
      attendees: people,
      link: r.transcript_url || null,
      summaryStatus: r.meeting_info?.summary_status || null,
      overview: textOrNull(r.summary?.overview),
      keyPoints: textOrNull(r.summary?.shorthand_bullet),
      decisions: decisionsIn(r.summary?.extended_sections),
      topics: r.summary?.topics_discussed?.length ? r.summary.topics_discussed : null,
      actionItems: textOrNull(r.summary?.action_items),
    })),
    recordingsWithoutAndy: all.length - his.length,
  };
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });

  const expected = process.env.BRIEF_MEETINGS_KEY?.trim();
  if (!expected || expected.length < MIN_KEY_LENGTH) {
    console.error("GET /api/ai/brief-meetings: BRIEF_MEETINGS_KEY is missing or too short");
    return res.status(503).json({ error: "This route is not set up on the server" });
  }
  const given = /^Bearer (.+)$/.exec(String(req.headers?.authorization || ""))?.[1] || "";
  // Hashed first so both sides have the same length, which timingSafeEqual needs.
  if (!timingSafeEqual(sha256(given), sha256(expected))) return res.status(401).json({ error: "Unauthorized" });

  const range = readRange(req.query);
  if (!range) {
    return res.status(400).json({ error: "start and end must be date-times with a time zone, end after start, at most 31 days apart" });
  }

  const [calendar, fireflies] = await Promise.allSettled([listAllEvents(range), readRecordings(range)]);
  if (calendar.status === "rejected") {
    console.error("GET /api/ai/brief-meetings: calendar:", calendar.reason?.message);
    return res.status(502).json({ error: "The meetings@ calendar could not be read" });
  }
  if (fireflies.status === "rejected") console.error("GET /api/ai/brief-meetings: recordings:", fireflies.reason?.message);

  const { events, cancelledWithoutDetails } = calendar.value;
  const isAllDay = (e) => e.start?.length === 10;
  const inRange = events.filter((e) => isAllDay(e) || !(Date.parse(e.start) < Date.parse(range.start)));
  // Google does not always list the organizer as a guest.
  const meetings = inRange.filter((e) => isAndy(e.organizer) || e.attendees.some((a) => isAndy(a.email)));
  return res.status(200).json({
    meetings,
    meetingsWithoutAndy: inRange.length - meetings.length,
    cancelledWithoutDetails,
    ...(fireflies.status === "fulfilled"
      ? fireflies.value
      : { recordings: null, recordingsError: fireflies.reason.message }),
  });
}
