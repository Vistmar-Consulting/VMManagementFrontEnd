// src/lib/meetingsApi.js
//
// Thin fetch wrapper for /api/meetings/* Vercel serverless functions.
// Same-origin in deployed environments; for local dev a vite proxy points
// /api/* at the deployed preview (see vite.config.js).
//
// Auth: passes the Firebase ID token in the X-User-Token header.
// V2.1 backend does presence-only check; full token validation lives in a
// follow-up to api/meetings/_lib/auth.js.

import { auth } from "../firebase.js";

async function getToken() {
  const user = auth.currentUser;
  if (!user) throw new Error("Not signed in");
  return user.getIdToken();
}

async function call(path, { method = "GET", body, params } = {}) {
  const url = new URL(`/api/meetings/${path}`, window.location.origin);
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      if (v != null && v !== "") url.searchParams.set(k, String(v));
    }
  }

  const token = await getToken();
  const opts = {
    method,
    headers: {
      "Content-Type": "application/json",
      "X-User-Token": token,
    },
  };
  if (body) opts.body = JSON.stringify(body);

  const res = await fetch(url, opts);
  if (!res.ok) {
    const data = await res.json().catch(() => ({ error: res.statusText }));
    const err = new Error(data.error || `HTTP ${res.status}`);
    err.status = res.status;
    // Reschedule only: Google moved (attendees were emailed), Outlook did not.
    err.partial = data.partial === true;
    throw err;
  }
  return res.json();
}

// GET /api/meetings/list
// org_id is optional in Management (slug-based; backend treats null as "all orgs")
export function listMeetings({ start, end, orgId }) {
  return call("list", { params: { start, end, org_id: orgId } });
}

// PUT /api/meetings/reschedule
// mode: 'instance' | 'series'
// For 'instance', originalStart (ISO instant of the occurrence's current
// start) is required and eventId must be the recurring
// series master id (not an expanded instance id) — Google's events.instances
// API rejects instance ids when looking up the target instance.
// durationMinutes preserves the meeting's original length (defaults to 60 if
// the caller omits it).
// mode "pattern" changes a recurring series' repeat pattern in place:
// `frequency` ("weekly" | "biweekly"), first meeting on `newDate` (its weekday
// becomes the series' weekday), optional new `title`.
export function rescheduleMeeting({ orgId, eventId, mode, originalStart, newDate, newTime, timezone, durationMinutes, frequency, title }) {
  return call("reschedule", {
    method: "PUT",
    body: {
      org_id: orgId || "unspecified",  // backend only checks presence; flag obviously
      event_id: eventId,
      mode,
      original_start: originalStart,
      new_date: newDate,
      new_time: newTime,
      timezone: timezone || "America/Los_Angeles",
      duration_minutes: durationMinutes,
      ...(mode === "pattern" ? { frequency, title } : {}),
    },
  });
}

// DELETE /api/meetings/cancel
// mode: 'instance' | 'series'
// For 'instance', originalStart is required (ISO instant of the occurrence's
// current start).
// notify (default true): when false, the Google cancel runs with
// sendUpdates:"none" so attendees are NOT emailed a cancellation — used for
// silent cleanup (e.g. removing a duplicate series). Graph cancel is silent
// regardless (meetings@ has no send rights in our tenant).
export function cancelMeeting({ orgId, eventId, m365EventId, mode, originalStart, notify }) {
  return call("cancel", {
    method: "DELETE",
    body: {
      org_id: orgId || "unspecified",
      event_id: eventId,
      m365_event_id: m365EventId || null, // used only if Google already deleted the series (retry)
      mode,
      original_start: originalStart || null,
      notify: notify !== false,
    },
  });
}

// PUT /api/meetings/attendees
// Patches the attendee list on a bound Graph + Google event. add/remove
// are arrays of { email, name }. applyTo is "future" | "all" — only
// meaningful for recurring series. Graph fans .ics invites to added
// attendees and cancellations to removed; Google mirror updates silently.
export function patchAttendees({ orgId, eventId, add, remove, applyTo }) {
  return call("attendees", {
    method: "PUT",
    body: {
      org_id: orgId || "unspecified",
      event_id: eventId,
      add: add || [],
      remove: remove || [],
      applyTo: applyTo || "future",
    },
  });
}

// POST /api/meetings/create
// Mints a Graph event (canonical) + Google mirror, fans .ics invites to all
// attendees from meetings@. For one-time meetings pass `date` + `time` and
// `cadence: null`; for recurring pass `cadence: { frequency, day, startDate,
// time, ordinal? }` and omit top-level date/time.
// durationMinutes is the meeting's length (the server books 60 if omitted).
// Response: { agenda_id, eventId, m365EventId, seriesId, teamsUrl, iCalUID }
export function createMeeting({ orgId, title, agendaId, cadence, date, time, timezone, durationMinutes, attendees }) {
  return call("create", {
    method: "POST",
    body: {
      agenda_id: agendaId || null,
      org_id: orgId || "unspecified",
      title,
      cadence: cadence || null,
      date: date || null,
      time: time || null,
      timezone: timezone || "America/Los_Angeles",
      duration_minutes: durationMinutes,
      attendees: attendees || [],
    },
  });
}

// POST /api/meetings/send-prep
// Sends the Meeting Prep email to every attendee. The endpoint walks the
// attendees array and renders + sends a per-attendee HTML email via Postmark
// (for @vistamarconsulting.com) or Graph (for everyone else).
export function sendMeetingPrep({ title, dateFormatted, topics, openFloor, attendees, lastMeetingOverview }) {
  return call("send-prep", {
    method: "POST",
    body: {
      title,
      dateFormatted,
      topics: topics || [],
      openFloor: openFloor || [],
      attendees: attendees || [],
      lastMeetingOverview: lastMeetingOverview || null,
    },
  });
}

// POST /api/meetings/send-schedule
// Sends the schedule confirmation email per attendee.
export function sendScheduleEmail({ title, dateFormatted, teamsUrl, isReschedule, attendees }) {
  return call("send-schedule", {
    method: "POST",
    body: {
      title,
      dateFormatted,
      teamsUrl,
      isReschedule: !!isReschedule,
      attendees: attendees || [],
    },
  });
}
