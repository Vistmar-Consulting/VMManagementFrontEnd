# Session v0.4.32 — Fireflies picker offers the agenda the calendar opens

**Date:** 2026-12-11
**Branch:** worktree `.claude/worktrees/fireflies-agenda-picker` on `worktree-fireflies-agenda-picker`, cut from `main` at `360f5b4`. Separate from v0.4.31 (`worktree-new-meeting-length`); both add an entry at the end of `dev/SESSION_INDEX.json`, so expect a small merge conflict there.

## Task

Andy's request (relayed by Juniper): recordings linked through the Fireflies tab went to an older agenda with the same name, not the one in use.

## Root cause

`agendaOptions` in `FirefliesMeetings.jsx` collapsed agendas with the same title and organization to the first one Firestore returned, which is document-id order. The calendar opens `agendas/{base series id}`. When a series is replaced by a new one with the same name, the old agenda and its `calendar_series` stay active, so id order decided which was offered.

Confirmed read-only on the live Fireflies page: several names have two or more active agendas (replaced series, recurrence splits, second copies minted at creation).

`agenda.meetingDatetime` cannot decide it: a replaced series keeps the future date from its last sync.

## Change

- `src/lib/firefliesAgendaOptions.js` (new): among same-name agendas, offer those whose id the calendar opens for an upcoming meeting. If none is upcoming, offer the ones the calendar could open. Options that still share a name get a second line (organization if it differs, next meeting or "no upcoming meeting", created date, short id as last resort).
- `FirefliesMeetings.jsx`: reads the next 100 days from `/api/meetings/list` (read-only). The picker shows "Checking the calendar…" until it answers. If it fails, a notice appears and all same-name agendas are listed.

### After the pre-push review (2026-12-11)

- A meeting created in the app has its agenda under a random id until the Calendar page loads. The picker now matches that agenda through its series, instead of offering only the replaced one.
- A lone agenda that is not on the calendar is marked "no upcoming meeting".
- The previous calendar list no longer decides while it is being refreshed, or after a refresh fails. The Refresh button also rereads the calendar, and a tab left open rereads it when focused after an hour.
- Also fixed: an agenda still pointing at a cancelled split piece was dropped; all-day meetings showed the previous day; with the calendar unknown, some same-name meetings were missing.

## Verification

- Tests first: page test reproduced the wrong link, then passed. The review findings were reproduced by 8 failing tests, then passed (22/22 in the two picker files). Build passes.
- Browser: real page with stubbed data and no live calls. Nothing linked.
- Not checked live: the picker against the real calendar list.

## State

Committed on the branch. Not pushed or deployed; needs Andy's approval and the pre-push code review.

## Deferred (seen, not fixed)

- The "Mapped to" chips show only the title, so links to an old and a current agenda look the same. When relinking, remove the old link before adding the new one.
- `NewMeetingDialog` saves its agenda under a random id, while the calendar opens and mints `agendas/{series id}`, so one new meeting can end up with two agendas. A recording linked before the Calendar page first loads goes to the random-id agenda.
- `/api/meetings/list` returns the remaining calendars without saying so when one person's calendar fails to load. The Calendar page and this picker would both miss those meetings.
- Archiving old agendas is optional cleanup, not the fix: the next replaced series would bring the problem back. Never archive a `_R…` `calendar_series` without checking: a current agenda can point at it, and archiving it hides the live meeting.
