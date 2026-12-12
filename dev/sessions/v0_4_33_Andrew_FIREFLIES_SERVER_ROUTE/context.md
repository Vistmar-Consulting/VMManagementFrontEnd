# Session v0.4.33 — Fireflies calls go through the server

**Date:** 2026-12-11
**Branch:** worktree `.claude/worktrees/fireflies-server-route` on `worktree-fireflies-server-route`, from `origin/dev` at `4b93cbe`. v0.4.32 is the Fireflies agenda picker branch.

## Task

Andy's request (relayed by Juniper): Fireflies calls go through the server, with the same behaviour in the app.

## Change

- `POST /api/ai/fireflies` (`api/ai/_handlers/fireflies.js`), behind `requireAuth`. The caller names one of three reads (`meetingList`, `meetingDetail`, `transcriptSentences`); the query text lives only on the server, and only the declared variables are accepted.
- It is served by `api/ai/dispatch.js`, so the function count stays at 11 (Hobby limit 12).
- Server setting: `FIREFLIES_API_KEY`. If it is missing, the route answers "FIREFLIES_API_KEY is not set on the server".
- `src/lib/fireflies.js`: `firefliesQuery` calls the route. `GQL_*` are now operation names, so no caller changed.
- `src/build/serverOnlySettings.js`: build check for the same rule.
- The `/fireflies-api` dev proxy is gone. Locally, Fireflies now needs `VITE_API_PROXY_TARGET`, like every other `/api` route.
- The response shape is unchanged, so the saved lists and summaries in the browser (`fireflies-meetings-cache`, `fireflies-detail-*`, `fireflies-sentences-*`) keep working.

## Verification

- Tests first, with a dummy key and a faked Fireflies: the route, the client, the build check, and the Past Meetings card, recording details and Agenda Chat reads through the real route.
- Browser: Past Meetings and recording details on a stubbed page.
- Not checked live: the deployed route, the Fireflies tab, Sync Meeting and Board Sync.

## State

Committed on the branch. Not pushed or deployed; needs Andy's approval. The deployment needs `FIREFLIES_API_KEY` in Vercel.

## Deferred (seen, not fixed)

- The Fireflies tab's "load more" asks for more than 50 recordings in one request; an earlier note says Fireflies allows 50 per request.
