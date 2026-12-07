// src/components/RescheduleDialog.jsx
//
// V2.1.1 dual-write reschedule:
//   1. PUT /api/meetings/reschedule (patches Google, which emails attendees, then Graph)
//   2. On success, write the new meetingDatetime + rescheduledFrom to the
//      Firestore agenda doc that matches this meeting (joined via
//      graphEventId or googleEventId).
//
// Step 2 makes Firestore the source of truth for app state. Future agenda
// detail views read meetingDatetime from the agenda doc, not the API.

import { useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { addMinutes, format } from "date-fns";
import { doc, serverTimestamp, updateDoc } from "firebase/firestore";

import { rescheduleMeeting } from "../lib/meetingsApi.js";
import { db } from "../firebase.js";
import { useAuth } from "../contexts/AuthContext.jsx";
import { DurationChips, ExpandingDateField, ExpandingTimeField, SegmentedChoice, durationLabel } from "./ScheduleFields.jsx";
import t from "../theme/tokens.js";

function pad2(n) { return String(n).padStart(2, "0"); }

export default function RescheduleDialog({ meeting, agenda, onClose, onSuccess }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  // The occurrence this dialog moves, fixed when the dialog opens. After a
  // partial failure Google already shows the new time, and a parent refetch
  // must not re-aim the retry at it.
  const [originalStart] = useState(() => (meeting?.date ? new Date(meeting.date) : new Date()));
  const [originalEnd] = useState(() => (meeting?.end_date ? new Date(meeting.end_date) : null));
  const isRecurring = meeting?.type === "recurring";

  // Preserve original duration on reschedule (archive defaulted to 1hr).
  const originalDurationMinutes = useMemo(() => {
    if (!originalEnd || !originalStart || isNaN(originalEnd) || isNaN(originalStart)) return 60;
    const min = Math.round((originalEnd.getTime() - originalStart.getTime()) / 60000);
    return min > 0 ? min : 60;
  }, [originalStart, originalEnd]);

  // Scope only meaningful for recurring meetings. Non-recurring meetings
  // always patch their own event directly — the backend's `series` mode does
  // exactly that (events.patch on the event_id, no occurrence lookup).
  const [mode, setMode] = useState("instance");
  const [newDate, setNewDate] = useState(originalStart);
  const [newTime, setNewTime] = useState(originalStart);
  const [durationMinutes, setDurationMinutes] = useState(originalDurationMinutes);
  const [error, setError] = useState(null);
  // "Entire series" keeps the series' weekday and changes only the time; the
  // server ignores the date for a recurring series.
  const seriesTimeOnly = isRecurring && mode === "series";
  // "Change schedule" rewrites the series' repeat pattern in place (same
  // series, agenda and Teams link): new first date (its weekday becomes the
  // series' weekday), time, weekly/biweekly, and the invite title.
  const patternMode = isRecurring && mode === "pattern";
  const [frequency, setFrequency] = useState("weekly");
  const [title, setTitle] = useState(meeting?.title || "");

  // Dual-write: call API, then mirror the new meetingDatetime to the
  // matching Firestore agenda doc. Failure to update Firestore doesn't roll
  // back the API write (Graph + Google are already moved) — it surfaces as
  // a warning. Reconciliation will pick up the drift on next page load.
  const mutation = useMutation({
    mutationFn: async (vars) => {
      const apiResult = await rescheduleMeeting(vars);
      if (agenda?.id) {
        try {
          await updateDoc(doc(db, "agendas", agenda.id), {
            meetingDatetime: new Date(`${vars.new_date_iso}`),
            // The agenda is shared by the whole series: a one-meeting length
            // change must not become every meeting's length.
            ...(vars.mode !== "instance" ? { durationMinutes: vars.durationMinutes } : {}),
            rescheduledFrom: agenda.meetingDatetime || null,
            ...(vars.mode === "pattern" && vars.title ? { title: vars.title } : {}),
            updatedAt: serverTimestamp(),
            updatedByUid: user?.uid || null,
          });
        } catch (firestoreErr) {
          console.error("[RescheduleDialog] Firestore agenda update failed (Graph + Google succeeded):", firestoreErr);
        }
      }
      return apiResult;
    },
    onSuccess: () => {
      setError(null);
      // Refresh the Calendar's cached meeting list everywhere (this dialog is
      // used from both the Calendar and the Agenda Action Bar).
      queryClient.invalidateQueries({ queryKey: ["meetings-list"] });
      // The Agenda page anchors this dialog on its own cached next-occurrence
      // query (1h staleTime). Left stale, the next reschedule targets the old time.
      queryClient.invalidateQueries({ queryKey: ["agenda-next-occ"] });
      onSuccess?.();
    },
    onError: (err) => setError(err.message || "Reschedule failed"),
  });

  const handleSubmit = () => {
    setError(null);
    if (!newDate || !newTime) {
      setError("Pick a new date and time.");
      return;
    }
    if (patternMode && !title.trim()) {
      setError("Give the meeting a title.");
      return;
    }
    // Rename the invite only when the title was edited here: the prefill can
    // be the agenda's own title, which may differ from the invite's.
    const newTitle = patternMode && title.trim() !== (meeting?.title || "").trim() ? title.trim() : undefined;
    const dateStr = format(newDate, "yyyy-MM-dd");
    const timeStr = `${pad2(newTime.getHours())}:${pad2(newTime.getMinutes())}`;
    // Construct a wall-clock ISO for the Firestore Timestamp write — uses the
    // local browser TZ same way the picker captured the inputs. Pacific is
    // hardcoded server-side in the API; Firestore stores the absolute instant.
    // A series time-only change keeps this occurrence's date (the date picker
    // is hidden and the server ignores it).
    const newDateIso = (() => {
      const d = new Date(seriesTimeOnly ? originalStart : newDate);
      d.setHours(newTime.getHours(), newTime.getMinutes(), 0, 0);
      return d.toISOString();
    })();

    // For recurring meetings, the eventId passed to the backend MUST be the
    // recurring master id (series_id). Google's events.instances() rejects
    // expanded-instance ids like "<master>_20260527T140000Z". For
    // non-recurring meetings, event_id IS the master (no series exists).
    const eventIdForApi = isRecurring ? meeting.series_id : meeting.event_id;
    // Collapse non-recurring meetings to "series" mode so the backend skips
    // the occurrence lookup (recurring-only) and patches the event directly.
    const effectiveMode = isRecurring ? mode : "series";

    mutation.mutate({
      eventId: eventIdForApi,
      mode: effectiveMode,
      // The exact start instant identifies the occurrence; a calendar date
      // can't (a 4pm-or-later Pacific meeting falls on the next UTC day).
      originalStart: effectiveMode === "instance" ? originalStart.toISOString() : null,
      newDate: dateStr,
      newTime: timeStr,
      timezone: "America/Los_Angeles",
      durationMinutes,
      orgId: meeting.org_id || null,
      ...(patternMode ? { frequency, title: newTitle } : {}),
      new_date_iso: newDateIso,  // passed through for Firestore write only
    });
  };

  return (
    <Dialog open onClose={mutation.isPending ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ pb: 1 }}>
        <Typography component="span" sx={{ display: "block", fontFamily: t.serif, fontSize: 22, fontWeight: 600, color: t.ink }}>
          Reschedule meeting
        </Typography>
        <Typography component="span" variant="body2" sx={{ display: "block", mt: 0.5, color: t.ink3 }}>
          <Box component="span" sx={{ color: t.ink2, fontWeight: 600 }}>{meeting.title || "(untitled)"}</Box>
          {" · currently "}{format(originalStart, "EEE MMM d, h:mm")}–{format(addMinutes(originalStart, originalDurationMinutes), "h:mm a")}
        </Typography>
      </DialogTitle>
      <DialogContent>
        <Stack spacing={2.5} sx={{ pt: 1 }}>
          {isRecurring && (
            <SegmentedChoice
              label="Change"
              value={mode}
              onChange={setMode}
              options={[
                { value: "instance", label: "This meeting", hint: format(originalStart, "MMM d") },
                { value: "series", label: "Entire series", hint: "time & length" },
                { value: "pattern", label: "Change schedule", hint: "day & cadence" },
              ]}
            />
          )}

          {patternMode && (
            <>
              <TextField
                label="Meeting title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                size="small"
                fullWidth
              />
              <SegmentedChoice
                label="Repeats"
                value={frequency}
                onChange={setFrequency}
                options={[
                  { value: "weekly", label: "Weekly" },
                  { value: "biweekly", label: "Every 2 weeks" },
                ]}
              />
            </>
          )}

          <Stack spacing={1.25}>
            {!seriesTimeOnly && (
              <ExpandingDateField
                label={patternMode ? "First meeting on new schedule" : "New date"}
                value={newDate}
                onChange={setNewDate}
                disablePast={patternMode}
              />
            )}
            <ExpandingTimeField
              label={seriesTimeOnly ? "New time (every meeting)" : "New time"}
              value={newTime}
              onChange={setNewTime}
              endMinutes={durationMinutes}
            />
          </Stack>

          <DurationChips value={durationMinutes} onChange={setDurationMinutes} />

          <Typography variant="caption" color="text.secondary">
            {seriesTimeOnly && "Changes the time and length of every meeting in the series, past ones included; the day of the week stays the same. "}
            {patternMode && newDate && !isNaN(newDate) && (
              `Meets ${frequency === "weekly" ? "every" : "every other"} ${format(newDate, "EEEE")} from ${format(newDate, "MMM d")}. ` +
              "Same series, agenda and Teams link. Earlier meetings in this series, past and upcoming, " +
              "come off everyone's calendars. "
            )}
            {durationMinutes !== originalDurationMinutes && newTime && !isNaN(newTime) &&
              `Length changes from ${durationLabel(originalDurationMinutes)} to ${durationLabel(durationMinutes)} ` +
              `(${format(newTime, "h:mm")}–${format(addMinutes(newTime, durationMinutes), "h:mm a")}). `}
            Times shown in Pacific (Vistamar HQ).
            Attendees get the updated invite by email from Google Calendar; the Outlook
            calendar on meetings@ is updated to match.
          </Typography>

          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={mutation.isPending}>Cancel</Button>
        <Button
          variant="contained"
          onClick={handleSubmit}
          sx={{ bgcolor: t.copper, "&:hover": { bgcolor: "#9e6229" } }}
          disabled={mutation.isPending}
        >
          {patternMode
            ? (mutation.isPending ? "Saving…" : "Save schedule")
            : (mutation.isPending ? "Rescheduling…" : "Reschedule")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
