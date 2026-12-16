# Session v0.4.36 — Read-only meetings route for the morning brief

**Date:** 2026-12-15
**Branch:** `worktree-brief-meetings-route`, cut from `origin/dev` at `90512b4`.

## Task

Andy's decision (relayed by Juniper): a local morning-brief script reads Andy's meetings and Fireflies recordings through this app, with its own key and no browser.

## Change

- `api/ai/_handlers/briefMeetings.js` (new): `GET /api/ai/brief-meetings?start=&end=`. Response shape is in the file header. It sits behind `api/ai/dispatch.js` because the Hobby plan allows 12 functions and 11 are used.
- `google-calendar.js`: new `listAllEvents` (meetings@ only, cancelled included, all pages, throws on any failure). Existing functions unchanged.
- `fireflies.js`: `callFireflies` is exported.
- Recordings carry Fireflies' own AI summary (overview, key points, topics, action items, status); the transcript text is never requested. Its API has no decisions field: `decisions` is filled only from a summary section with that title.
- Key: server setting `BRIEF_MEETINGS_KEY`, at least 32 characters, sent as `Authorization: Bearer`.

## State

Built, tested with made-up data and committed on the branch. Not pushed or deployed: it waits for the key in Vercel. Never run against the real calendar or Fireflies.

## Open

- Only meetings on the meetings@ calendar are returned. The comment in `list.js` about series organized by other team members dates from 2026-05-28 and is partly out of date: session notes v0.4.7 and v0.4.23 show two of the three now under meetings@. The third has no such record.
- Which recordings the server's Fireflies access can see is not checked. `recordingsWithoutAndy` counts those that do not list Andy.
