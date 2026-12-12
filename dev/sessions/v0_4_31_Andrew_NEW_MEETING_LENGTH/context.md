# Session v0.4.31 — New Meeting form: chosen length reaches both calendars

**Date:** 2026-12-11
**Branch:** worktree `.claude/worktrees/new-meeting-length` on `worktree-new-meeting-length`, cut from `main` at `360f5b4` (level with `origin/dev`). v0.4.30 is taken by the `sync-meeting-email` worktree.

## Task

Andy's request (relayed by Juniper): the length picked in the New Meeting form is ignored and every new meeting is booked for one hour.

## Root cause

The length is lost in three places between the form and the calendars:
1. `NewMeetingDialog` and `ScheduleCreateDialog` save `durationMinutes` on the agenda but do not pass it to `createMeeting`.
2. `src/lib/meetingsApi.js` `createMeeting` has no length parameter.
3. `api/meetings/create.js` computes the end with `addOneHour`.

The calendar helpers (`graph-events.js`, `google-calendar.js`) send the end time they are given, so they need no change.

## Change

- Both dialogs pass `durationMinutes`; `createMeeting` sends it as `duration_minutes`; `create.js` adds that many minutes to the start, for one-off and recurring meetings.
- No length sent (missing or null): one hour, as before. Anything else that is not a positive whole number: 400 before either calendar is touched. This is stricter than `reschedule.js`, which falls back to 60 on a bad value.

## Verification

- Tests first: 19 failed for the bug, then passed. New: `api/meetings/__tests__/create.test.js` (real calendar helpers, faked network; asserts what Outlook and Google would each be sent), `src/lib/__tests__/meetingsApi.test.js`, `src/components/__tests__/createDialogs.duration.test.jsx`.
- Related tests 113/113; `npm run build` passes.
- Full suite without `.env.local`: 527 pass. 19 files cannot load (`auth/invalid-api-key`, Firebase config absent). 2 editor-menu tests exceeded 5 s on a loaded machine; files not touched here.
- Browser: both real dialogs rendered in a throwaway page with Firebase and network stubbed. Length accepts 30 / 45 and survives switching to Weekly. Nothing submitted. The full signed-in app was not checked (needs `.env.local`).
- Not checked live: a real meeting created at a non-60 length, in both calendars.

## State

Committed on `worktree-new-meeting-length`. Not pushed or deployed; needs Andy's approval, and the pre-push code review.

## Deferred (seen, not fixed)

- Meetings already created through these forms with a length other than 60 were booked for one hour; this fix does not correct them.
- The length box cannot be cleared: backspacing 60 stops at 6, so typing 30 after it gives 630. Any positive number is accepted (the 15-minute minimum is only a hint). It matters more now that the value is booked. `DurationChips` in `ScheduleFields.jsx` would solve it.
- Recurring: the start date is not matched to the chosen weekday (default is tomorrow's date with Tuesday selected).
- `NewMeetingDialog` saves the agenda before creating the meeting; if the create call fails, the agenda stays and a retry adds another.
- Both dialogs' help text says Outlook sends the invites; Google does.
- Carried from v0.4.29: see that session's Deferred list.
