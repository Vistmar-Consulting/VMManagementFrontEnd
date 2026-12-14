// The one way a reschedule is saved, used by RescheduleDialog and by the
// page command (meetingCommands.js):
//   1. PUT /api/meetings/reschedule — moves Google (which emails every
//      attendee), then Outlook.
//   2. Mirror the new time to the meeting's agenda in Firestore; the server
//      does not.

import { doc, serverTimestamp, updateDoc } from "firebase/firestore";

import { db } from "../firebase.js";
import { rescheduleMeeting } from "./meetingsApi.js";

/**
 * meeting:       /api/meetings/list entry (or the same shape)
 * agenda:        { id, meetingDatetime, … } or null when there is none
 * mode:          "instance" | "series" | "pattern"; ignored for a one-time meeting
 * originalStart: Date, the occurrence's current start
 * newDate/newTime: "YYYY-MM-DD" / "HH:mm", Pacific
 * newStart:      Date, the same moment, for the agenda
 *
 * Throws when the calendar change failed. A failed agenda write does not throw,
 * because the calendars have already moved: it is reported as
 * agenda: { status: "updated" | "failed" | "none", error? }.
 */
export async function saveReschedule({
  meeting, agenda, uid, mode, originalStart, newDate, newTime, newStart, durationMinutes, frequency, title,
}) {
  const isRecurring = meeting.type === "recurring";
  // Collapse non-recurring meetings to "series" mode so the backend skips
  // the occurrence lookup (recurring-only) and patches the event directly.
  const effectiveMode = isRecurring ? mode : "series";

  const apiResult = await rescheduleMeeting({
    // For recurring meetings, the eventId passed to the backend MUST be the
    // recurring master id (series_id). Google's events.instances() rejects
    // expanded-instance ids like "<master>_20260527T140000Z". For
    // non-recurring meetings, event_id IS the master (no series exists).
    eventId: isRecurring ? meeting.series_id : meeting.event_id,
    mode: effectiveMode,
    // The exact start instant identifies the occurrence; a calendar date
    // can't (a 4pm-or-later Pacific meeting falls on the next UTC day).
    originalStart: effectiveMode === "instance" ? originalStart.toISOString() : null,
    newDate,
    newTime,
    timezone: "America/Los_Angeles",
    durationMinutes,
    orgId: meeting.org_id || null,
    ...(effectiveMode === "pattern" ? { frequency, title } : {}),
  });

  return {
    ...apiResult,
    agenda: await saveAgendaTime({ agenda, uid, mode: effectiveMode, newStart, durationMinutes, title }),
  };
}

// Step 2 on its own, so a failed agenda write can be retried without
// touching the calendars again.
export async function saveAgendaTime({ agenda, uid, mode, newStart, durationMinutes, title }) {
  if (!agenda?.id) return { status: "none" };
  try {
    await updateDoc(doc(db, "agendas", agenda.id), {
      meetingDatetime: newStart,
      // The agenda is shared by the whole series: a one-meeting length
      // change must not become every meeting's length.
      ...(mode !== "instance" ? { durationMinutes } : {}),
      rescheduledFrom: agenda.meetingDatetime || null,
      ...(mode === "pattern" && title ? { title } : {}),
      updatedAt: serverTimestamp(),
      updatedByUid: uid || null,
    });
    return { status: "updated" };
  } catch (err) {
    console.error("[saveReschedule] Firestore agenda update failed (Graph + Google succeeded):", err);
    return { status: "failed", error: err.message };
  }
}
