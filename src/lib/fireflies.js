// Fireflies client. Calls our server route, which runs the query with the
// server's key (api/ai/_handlers/fireflies.js — the queries live there too).
//
// Plan: Fireflies Business plan (60 req/min, unlimited storage — upgraded
// 2026-04-06). The aggressive localStorage caching in the card/modal keeps us
// well under the throttle in practice.

import { auth } from "../firebase.js";

// Operation names the server knows. Passed to firefliesQuery as its first argument.
export const GQL_MEETING_LIST = "meetingList"; // { limit, skip }
export const GQL_MEETING_DETAIL = "meetingDetail"; // { transcriptId }
export const GQL_TRANSCRIPT_SENTENCES = "transcriptSentences"; // { transcriptId }

export async function firefliesQuery(operation, variables = {}) {
  const user = auth.currentUser;
  if (!user) throw new Error("Not signed in");
  const res = await fetch("/api/ai/fireflies", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-User-Token": await user.getIdToken() },
    body: JSON.stringify({ operation, variables }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `Fireflies request failed: ${res.status} ${res.statusText}`);
  }
  return (await res.json()).data;
}

// Parse "(47:45 - 52:00)" → { start: 2865, end: 3120 }
// Parse "(06:27)" → { start: 387, end: 387 }
export function parseTimestampRange(text) {
  const rangeMatch = text.match(/\((\d+):(\d+)(?::(\d+))?\s*-\s*(\d+):(\d+)(?::(\d+))?\)/);
  if (rangeMatch) {
    const start = rangeMatch[3]
      ? parseInt(rangeMatch[1]) * 3600 + parseInt(rangeMatch[2]) * 60 + parseInt(rangeMatch[3])
      : parseInt(rangeMatch[1]) * 60 + parseInt(rangeMatch[2]);
    const end = rangeMatch[6]
      ? parseInt(rangeMatch[4]) * 3600 + parseInt(rangeMatch[5]) * 60 + parseInt(rangeMatch[6])
      : parseInt(rangeMatch[4]) * 60 + parseInt(rangeMatch[5]);
    return { start, end };
  }
  const singleMatch = text.match(/\((\d+):(\d+)(?::(\d+))?\)/);
  if (singleMatch) {
    const secs = singleMatch[3]
      ? parseInt(singleMatch[1]) * 3600 + parseInt(singleMatch[2]) * 60 + parseInt(singleMatch[3])
      : parseInt(singleMatch[1]) * 60 + parseInt(singleMatch[2]);
    return { start: secs, end: secs };
  }
  return null;
}

export function formatTimestamp(secs) {
  const s = Math.round(parseFloat(secs));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
  return `${m}:${String(sec).padStart(2, "0")}`;
}
