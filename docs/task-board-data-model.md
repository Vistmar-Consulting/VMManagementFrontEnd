# Task Board data model, and how an outside agent connects

Written 2026-12-17 from the code on `origin/dev` (6d57f0f). Read from code only: no database, key or env file was opened.
This repo is public: this file names no client, person or key.

## 1. Where the data lives

- Firebase project `management-db9eb`, Firestore Native mode, region `us-west1`, default database.
- There is **no Cloud Function** and no Firestore trigger (`firebase.json` deploys rules and indexes only; no `functions/` folder).
- There is **no server-side Firestore access** today. The Vercel `/api/*` routes do not use `firebase-admin`; they check the user's
  Firebase ID token (`api/meetings/_lib/auth.js`) and talk to Graph, Google Calendar, Fireflies and Anthropic. **Every Firestore read and
  write happens in the browser**, as the signed-in user, under `firestore.rules`.
- `firestore.indexes.json` is empty: the app reads the whole `items` collection ordered by `order` and filters client side (`src/hooks/useItems.js`).
- Reads are live: `onSnapshot` through `useCollection` / `useDoc`. A write by anyone shows up on every open board within a second or two.
  A backend writer that keeps the same shapes needs nothing extra for the app to stay current.

## 2. `items/{itemId}` — tasks and subtasks

One collection holds both. A top-level item (`parentId == null`) is a task; an item with a `parentId` is a subtask. One level only.
Document id: Firestore auto id.

| Field | Type | Meaning |
|---|---|---|
| `organizationId` | string | org slug (`organizations/{slug}`); `vistamar` for internal work. A tag, not a tenancy boundary |
| `parentId` | string \| null | parent item id; null for a task |
| `hasChildren` | bool | denormalized; set true in the same transaction that adds a subtask |
| `nextSubitemNumber` | int | only on parents: next SI-N |
| `itemNumber` | int | I-N per org (from `organizations/{slug}.nextItemNumber`), SI-N per parent. Never reused |
| `type` | `"task"` | always `"task"` in practice (`project` in the old spec is unused) |
| `title`, `description` | string | |
| `statusId` | int | see §3 |
| `priorityId` | 1–4 \| null | 1 Critical, 2 High, 3 Medium, 4 Low (`src/constants/itemPriorities.js`) |
| `categoryId` | string \| null | `categories/{id}` |
| `tagIds` | string[] | `tags/{id}` |
| `dueDate` | Timestamp \| null | |
| `completedAt` | Timestamp \| null | see the caveat in §3 |
| `assigneeIds` | string[] | see §4 |
| `createdBy` | uid \| null | who wrote the doc (the person who ran a sync, not who asked for the task) |
| `createdVia` | string, optional | `sync-meeting`, `board-sync`, `board-chat`; absent for hand-made items |
| `createdAt`, `updatedAt` | Timestamp | `updatedAt` is bumped on every write path |
| `updatedByUid` | uid, optional | written by the sync paths only |
| `order` | string | fractional rank (`fractional-indexing`), among siblings |
| `onHold` | bool, legacy | retired 2026-09-30; may survive on old docs, nothing reads it |

Subcollections:

- `items/{id}/comments/{cid}` ("Notes" in the UI): `itemId`, `authorId` (must equal the writer's uid under the rules), `body`,
  `parentCommentId` (null), `createdAt`, optional `source` (`sync-meeting` | `board-sync`). The syncs write one Note per change saying
  which meeting it came from, who raised it and why (`src/lib/syncNotes.js`).
- `items/{id}/files/{fid}`: `itemId`, `name`, `url`, `authorId`, `createdAt` (links only; no Storage uploads).

Related top-level collections: `categories/{id}` (`name`, `color`, `sortOrder`, `createdAt`), `tags/{id}` (`name`, `color`,
`organizationId` — null = shared, else a client tag — `layer`, `sortOrder`, `createdAt`, `createdByUid`). Categories and tags are global.

### Write invariants (anything writing items must keep these)

All in `src/lib/itemWrites.js`; the syncs repeat them in their own transactions.

1. New task: in one transaction read `organizations/{org}.nextItemNumber`, write the item with that number, bump the counter.
2. New subtask: in one transaction read the parent's `nextSubitemNumber`, write the subtask, set the parent's `nextSubitemNumber + 1`
   and `hasChildren: true`.
3. New item: `order` after the last sibling (`generateKeyBetween(last, null)`).
4. Every update sets `updatedAt: serverTimestamp()`.
5. Delete of a task deletes its subtasks in the same batch. Deletes are hard deletes: there is no tombstone.
6. Moving to Done sets `completedAt`; leaving Done clears it.

## 3. Statuses (`src/constants/itemStatuses.js`)

| id | Name | Board column | Notes |
|---|---|---|---|
| 8 | AI Gen | no | triage: AI-suggested tasks land here for a person to confirm |
| 1 | Assigned | yes | default for a new item |
| 2 | In Progress | yes | |
| 9 | Blocked | yes | the one "stuck" state (Firestore only, no legacy SQL row) |
| 4 | Review | yes | |
| 5 | Done | yes | |
| 7 | Archive | no | parking lot; hidden from Kanban |
| 3, 6 | retired | — | On Hold and Pending, migrated to Blocked 2026-09-30 |

The AI paths may only move items to Assigned, In Progress, Review, Done, Blocked (`src/lib/itemStatusMap.js`).

**Caveat:** `completedAt` is set by Sync Meeting, Board Sync and Board Chat, but **not** by the status pill on the board row (it calls
`updateItem(id, { statusId })` only; the Kanban page writes nothing). Items marked Done by hand have `completedAt: null`. Use `statusId == 5` as the truth for
"done", and `updatedAt` as an approximate done time. (Noted here, not fixed.)

## 4. People: assignee, creator, requester

- `assigneeIds` holds, per person: the Firebase uid (`users/{uid}`) if they have ever signed in, otherwise their **lowercased email**
  (uids never contain `@`). At sign-in, `claimEmailAssignments` swaps a person's email for their uid on every item.
- Assignable people (`src/lib/people.js`): signed-in team members, team members in `organizations/vistamar/members` who never signed in,
  and each client's contacts in `organizations/{org}/members/{email}` (`name`, `email`, `source`, optional `role`, `createdAt`).
- `createdBy` is the uid that wrote the doc. **There is no requested-by field.** Who raised a synced task is only in the text of its Note.
- `users/{uid}`: `firstName`, `lastName`, `email`, `displayName`, `avatarColor`, `role` (`admin` | `member`), `active`, `joinedAt`.

## 5. Who writes tasks, and what moves them to Done

| Writer | Where | What it writes |
|---|---|---|
| Task Board (people) | `src/pages/TaskBoard.jsx` → `itemWrites.js` | any field; creates; deletes |
| Board Chat (Claude panel on the board) | `src/lib/boardChat/*` → `applyChangeSet` | creates, updates, deletes, tags, categories; one transaction after the user accepts |
| Sync Meeting (agenda page) | `src/lib/aiAgenda.js` `applyUnified` | creates (`createdVia: sync-meeting`, status AI Gen unless promoted), status moves, Notes |
| Board Sync (board, one user only) | `src/lib/boardSync.js` `applyBoardSync` | same as Sync Meeting, all orgs at once (`createdVia: board-sync`) |
| Agenda Chat | `src/components/AgendaChatPanel.jsx` | board items through Board Chat's `applyBoardProposal` → `applyChangeSet` |

**Fireflies → Done:** there is no background job. Sync Meeting and Board Sync are run by a person in the browser: the browser fetches
Fireflies transcripts, `/api/ai/prepare` or `/api/ai/sync-board` asks Claude for proposals (creates, moves such as "→ Done", notes), the
person reviews them, and the browser applies the accepted ones in one Firestore transaction. Each transcript used is stamped in
`syncedTranscripts/{transcriptId}` (`orgs.{org} = { at, by: "agenda" | "board", byUid }`) so it is not used twice; Board Sync also appends
to `boardSyncLog` (rules restrict it to one user).

## 6. Agendas and meetings

- `calendar_series/{seriesId}`: `organizationId`, `title`, `status`, `recurrence`, `graphSeriesEventId`, `googleSeriesEventId`, `iCalUID`,
  `organizerEmail`, `sourceCalendar`, `teamsUrl`, `defaultAttendees`, timestamps.
- `agendas/{agendaId}` (top level, not under the series): `title`, `organizationId`, `attendees`, `status`, `meetingDatetime`,
  `durationMinutes`, `calendarSeriesId`, `graphEventId`, `googleEventId`, `iCalUID`, `teamsUrl`, `lastSentAttendees`, `lastInviteSentAt`,
  `openFloorHtml`, timestamps. A recurring series shares one running agenda.
- `agendas/{id}/topics/{tid}`: `name`, `bodyHtml`, `sortOrder`, `organizationId` (master agenda), `categoryIds`, `tagIds`,
  `excludedItemIds`, timestamps. Subcollections `talkingPoints`, `notes`, `comments`; agenda subcollections `openFloor`, `versions`, `aiGenLog`.
- **A topic does not store its tasks.** It shows every top-level item of its org whose category is in `categoryIds` or that carries a tag
  in `tagIds`, minus `excludedItemIds` (`src/lib/topicItems.js`). Changing a task's category or tags changes which agenda shows it.
- Topic and Open Floor bodies are edited live through Liveblocks (Yjs rooms `agenda:<id>`); Firestore `bodyHtml` is a copy. An outside
  writer must not write `bodyHtml` directly: the live room can overwrite it. Treat agenda text as read-only from outside.

## 7. Connecting an outside agent (Juniper)

### Recommendation: a small authenticated API route, not the Admin SDK on the Mac

Add `GET/POST /api/ai/tasks` as one more entry in `api/ai/dispatch.js` (no new serverless function; Hobby allows 12 and 11 are used), on
the same pattern as the live `brief-meetings` route: `Authorization: Bearer <key>`, one key per caller, compared with `timingSafeEqual`.
Server side it uses `firebase-admin` with a dedicated service account.

Why the route and not the Admin SDK on the Mac:

- **Least privilege is only possible in the route.** The Admin SDK bypasses `firestore.rules`, and Firestore IAM cannot be scoped to one
  collection: a key with `roles/datastore.user` can read and write every collection (agendas, users, chat history). Behind the route that
  key stays in Vercel, and the route itself decides what a caller may do.
- **The invariants in §2 live in one place.** Counters, `hasChildren`, `completedAt`, `updatedAt` and cascade rules are enforced server
  side once, for Juniper and for any colleague's AI later, instead of being re-implemented by each caller.
- **One key per caller.** Each caller (Juniper, later a colleague) gets its own bearer key and can be cut off alone; no Google key ever
  sits on a laptop.

Cost of the route: it needs code, tests and a production deploy (push to `origin/dev`), and Vercel then holds a service-account key.
Juniper polls (for example `updatedAt > lastSync` every few minutes) instead of a live listener; hard deletes are invisible to a poll, so
the route should also return the full list of current ids for a periodic reconcile.

Scopes, first version:

| Scope | Allowed |
|---|---|
| read | `items` (all fields), `items/*/comments`, `categories`, `tags`, `organizations` (name, type, members), `users` (id, name, email, active) |
| write | update `statusId` (with `completedAt` kept in step), `assigneeIds`, `dueDate`, `description`; add a Note with `source: "juniper"` and the evidence link; create a task at **AI Gen (8)** with `createdVia: "juniper"` |
| never | deletes, `title` rewrites of existing items, tags/categories, agendas, meetings, users, chat history |

Status moves to Done carry their evidence as a Note, the same way the syncs do.

Keyless alternative worth checking before a key is made: Vercel's OIDC federation with Google Cloud Workload Identity Federation lets the
route get Google credentials without a stored service-account key. Not verified for this team's Vercel plan.

### What Andy does by hand (Claude never creates, reads or prints a key)

1. Google Cloud console, project `management-db9eb` → IAM → Service accounts → create `juniper-tasks` (one account for this route only);
   grant `Cloud Datastore User` on the project.
2. Create a JSON key for it and paste it straight into Vercel as a Production env var (for example `vercel env add TASKS_FIRESTORE_SA production`,
   which reads it from the prompt), then delete the downloaded file.
3. Make a random caller key for Juniper (for example `openssl rand -hex 32`), add it to Vercel as `TASKS_KEY_JUNIPER`, and store the same
   value where Juniper reads secrets on the Mac (Keychain). A colleague later gets their own `TASKS_KEY_<NAME>`.
4. Approve the code and the production push of the route.

## 8. Field comparison with Juniper's task model (Hippocampus §9j)

| Hippocampus `task` | App `items` | Mismatch |
|---|---|---|
| `id` | doc id | needs an `app_item_id` column (as §9h does for clients) |
| `title`, `detail` | `title`, `description` | none |
| `status` open / waiting / done / dropped | `statusId` 8, 1, 2, 9, 4, 5, 7 | app has 7 states; suggested map: 8, 1, 2 → open; 9, 4 → waiting; 5 → done; 7 → dropped. App AI Gen and Review are lost going back |
| `assigned_to_person_id`, single, NOT NULL | `assigneeIds`, array, may be empty | several or no assignees; ids are uid or email, not person ids: map by email |
| `requested_by_person_id` | none | only in Note text |
| `follow_up_owner_person_id` | none | |
| `client_id` | `organizationId` (slug) | Vistamar's own work is an org (`vistamar`), not "no client" |
| `due` (text) | `dueDate` (Timestamp) | format only |
| `created_at` | `createdAt` | |
| `done_at` | `completedAt` | null on items marked Done by hand (§3) |
| `source_kind`, `source_link` | `createdVia`, Note text | no link field; `createdVia` names the tool, not the meeting |
| `done_via`, `done_source_link`, `task_event` | none | no status history; Notes are the only trail |
| `job`, `entry`, `source` | none | local only |
| none | `parentId` subtasks, `itemNumber`, `order`, `priorityId`, `categoryId`, `tagIds`, comments, files | no place for them in `task`; categories and tags decide which agenda shows a task |
| never deleted | hard deletes | needs `removed` on reconcile |

If the shared database becomes the single source, the gaps that matter to others (requested by, follow-up owner, source link, done evidence)
belong on the item itself: new optional fields `requestedBy`, `followUpOwnerId`, `sourceLink`, plus a `statusHistory` subcollection.
That is an app change (rules, board UI, syncs), not decided.
