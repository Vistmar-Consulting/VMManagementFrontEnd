# Session v0.4.35 — Move one meeting with a page command

**Date:** 2026-12-14
**Branch:** `worktree-reschedule-command`, cut from `origin/dev` at `8da930a`.

## Task

Andy's request: let an assistant session move one meeting with a command in the signed-in app tab, doing exactly what the Reschedule dialog does. No new server route or key.

## Change

- `src/lib/saveReschedule.js` (new): the dialog's save steps (calendar request, then agenda write), now shared. Returns the agenda result instead of only logging a failure.
- `src/lib/meetingCommands.js` (new): `preview` and `apply`. `apply` takes only a `previewId`, rereads the meeting first, and refuses if it changed.
- `src/components/MeetingCommands.jsx` (new): puts `window.vmMeetings` on the page while an active user is signed in.
- `meetingsApi.js`: errors carry `status` and `partial`.

## Usage

    const p = await window.vmMeetings.preview({ title, date, newDate, newTime }); p
    await window.vmMeetings.apply(p.previewId)

Dates `YYYY-MM-DD`, times `HH:mm` 24-hour, Pacific. Optional `durationMinutes`. A page reload clears previews.

## State

Committed on the branch. Not pushed or deployed; needs Andy's approval. Never run against a real calendar.

## Deferred (seen, not fixed)

- The Reschedule dialog still closes normally when only the agenda write fails; the result now carries the failure, but the dialog does not show it.
