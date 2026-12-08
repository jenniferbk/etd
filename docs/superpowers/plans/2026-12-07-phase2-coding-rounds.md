# Phase 2: Coding Rounds, Consensus Review, Finalize — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Several coders code the same vetted diagrams independently in private coding copies, then the group reviews each diagram (table and canvas), sets consensus codes, and finalizes them into the diagram; every coder's codes are kept and exportable.

**Architecture:** Server-side code layers per (round, diagram, move, coder) in new SQLite tables (spec §3.1 approach 1). The master diagram stays the only diagram; while it is in an open round the server refuses content writes on every write path (the lock). The client gets three modes for an open library diagram — `master`, `coding`, `review` — chosen from a per-diagram round context: coding mode loads the master with only the coder's codes overlaid into the normal diagram store (so canvas, Properties, and Data view render unchanged) and saves code changes to the coder's layer instead of live sync; review mode keeps the live session and draws agreement rings, a review side panel, and a review table. Finalize writes consensus into the master as one labeled version.

**Tech Stack:** React 19 + TypeScript + Zustand + Konva (client, `src/`); Express 5 + better-sqlite3 + zod (server, `server/`, its own package); Vitest (+ supertest on the server); exceljs via `loadExcelJS()`.

**Spec:** `docs/superpowers/specs/2026-12-07-coding-rounds-design.md` §3 (read §1–§3 and §8; §4–§5 shipped in phase 1).

## Global Constraints

- UI text says "responsive move" (never "support move"/"responsive action"), "Kind" (never "Subtype"), "coding copy" / "My coding" for a coder's layer. Type labels: Action / Question / Other; "Action" = not yet typed.
- Every DB change is additive and idempotent: new tables only (`CREATE TABLE IF NOT EXISTS` / `CREATE INDEX IF NOT EXISTS` in `server/src/db.ts` SCHEMA). No ALTER of existing tables. The COMS server auto-pulls `main` every 15 minutes.
- Existing API routes keep their request/response shapes; old browser tabs must keep working. Old tabs drop a live batch only on **400** (any other error makes them reconnect and resend forever, `src/live/liveSession.ts:416-432`), so `/live/ops` answers a lock refusal with **400**; every other write path answers **423**.
- Coding rounds are library features: hidden when signed out; local files unaffected.
- Any group member can do every round action (no roles). Hard-to-undo actions (removing a coder or diagram that has codes; finalizing) ask for confirmation with `confirmAsync`. Every round action is written to `round_log` with who and when.
- Independence: before a diagram's review starts, the server returns a coder only their own layer; nobody else (including group/site admins) can read another coder's codes for that diagram.
- A coder's original codes are never overwritten or deleted by any action (finalize, reopen, unlock-to-fix, removing a coder/diagram, codebook merges, later rounds).
- Agreement compares codes resolved through the codebook (`resolveKind` follows `mergedInto`; the kind's category wins, else the stored category).
- Lock error body: `{ error: 'diagram is locked for coding', roundName, diagramId, title }` — status 400 on `/live/ops`, 423 elsewhere.
- Moves = elements with `type === 'support'` (the real data has no legacy `teacherSupport` elements; they are ignored everywhere in rounds, matching the Data view). "Coded" = layer type is `question` or `other`.
- Coding mode never writes the master: no live session, no Save/⌘S PUT, no autosave, no dirty tracking, no History restore. Its only server writes are the coder's layer.
- Merging: nothing merges to `main` until Task 14 and the final review are clean (controller decision; `main` auto-deploys).
- Status code conventions: 400 bad input, 403 not a group member / not allowed, 404 unknown, 409 conflicting state, 423 locked. JSON `{ error: '<lowercase message>' }`.
- Never commit `CLAUDE.md` or `.claude/` (the user's uncommitted files); stage only your own files.

## Review Focus

1. A coder (or any other member) requesting another coder's layer before review starts — must get only their own codes (403 or an empty list), never the other's (T3 test).
2. An old browser tab live-editing a locked master — `/live/ops` answers 400 with the lock body, so old and new clients drop just that batch and roll it back; the new client's toast reads "This diagram is locked for coding (<round>)." (T2 server test, T7 client test).
3. Coding-mode saving when the server is unreachable — the indicator says "Couldn't save", nothing is lost locally, and the next attempt sends every unsaved move (T8 test).
4. Unlock to fix: a move added during the fix shows as uncoded in every coding copy; a deleted move's codes stay in the database, leave review, and appear in the round export as "(move deleted)" (T3/T4/T9/T13 tests).
6. A coder in coding mode pressing ⌘S/Save, or a live session racing the overlay load — the master must never receive the coder's codes (T8 tests).
5. Finalize defaults: no explicit consensus + agreed → the agreed code; no consensus + disagreed or nobody coded → Action; an explicit blank consensus → Action; merged kinds count as agreement (T9 test).

---

## File Structure

Server (new): `server/src/rounds/db.ts` (row types + queries), `server/src/rounds/lock.ts` (lock lookup + op/doc classification), `server/src/rounds/moves.ts` (moves of a snapshot), `server/src/routes/rounds.ts` (round, layer, review routes), tests beside each.
Server (modify): `server/src/db.ts` (SCHEMA), `server/src/app.ts` (mount), `server/src/routes/diagrams.ts` (lock checks), `server/src/live.ts` (`notify`).
Client (new): `src/api/rounds.ts`, `src/store/roundStore.ts`, `src/rounds/{modes,coding,codingSync,agreement,reviewStore,finalize,roundExport}.ts`, `src/components/Rounds/*`.
Client (modify): `src/store/cloudStore.ts` (tabs), `src/components/Workspace/{Workspace,WorkspaceHeader,openLibraryDiagram,PreviewBanner}.tsx`, `src/live/{liveSession,useLiveSync}.ts`, `src/App.tsx`, `src/components/Canvas/Canvas.tsx` (+ ContextMenu), `src/components/Properties/PropertiesPanel.tsx`, `src/components/Palette/Palette.tsx`, `src/components/Toolbar/Toolbar.tsx`, `src/components/Notes/NotesPanel.tsx`, `src/components/DataView/{DataView,DataGrid}.tsx`, `src/data/buildRows.ts`, `src/types/notes.ts`, `src/api/friendlyError.ts`.

## Shared contract (all tasks)

Server tables (T1 creates all of them, so later tasks never migrate):

```sql
coding_rounds(id INTEGER PRIMARY KEY, group_id INTEGER NOT NULL, name TEXT NOT NULL, created_by INTEGER NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')))
round_diagrams(round_id INTEGER NOT NULL, diagram_id INTEGER NOT NULL, added_at TEXT NOT NULL DEFAULT (datetime('now')), removed_at TEXT, unlocked_by INTEGER, unlocked_at TEXT, review_started_at TEXT, review_started_by INTEGER, finalized_at TEXT, finalized_version_id INTEGER, PRIMARY KEY (round_id, diagram_id))
round_coders(round_id INTEGER NOT NULL, user_id INTEGER NOT NULL, added_at TEXT NOT NULL DEFAULT (datetime('now')), removed_at TEXT, PRIMARY KEY (round_id, user_id))
coder_codes(round_id INTEGER NOT NULL, diagram_id INTEGER NOT NULL, move_id TEXT NOT NULL, user_id INTEGER NOT NULL, support_type TEXT NOT NULL CHECK (support_type IN ('action','question','other')), category TEXT, subtype TEXT, note TEXT NOT NULL DEFAULT '', flagged INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL DEFAULT (datetime('now')), PRIMARY KEY (round_id, diagram_id, move_id, user_id))
coder_submissions(round_id INTEGER NOT NULL, diagram_id INTEGER NOT NULL, user_id INTEGER NOT NULL, submitted_at TEXT NOT NULL DEFAULT (datetime('now')), PRIMARY KEY (round_id, diagram_id, user_id))
consensus_codes(round_id INTEGER NOT NULL, diagram_id INTEGER NOT NULL, move_id TEXT NOT NULL, support_type TEXT CHECK (support_type IS NULL OR support_type IN ('action','question','other')), category TEXT, subtype TEXT, updated_by INTEGER NOT NULL, updated_at TEXT NOT NULL DEFAULT (datetime('now')), PRIMARY KEY (round_id, diagram_id, move_id))
round_log(id INTEGER PRIMARY KEY, round_id INTEGER NOT NULL, diagram_id INTEGER, user_id INTEGER, at TEXT NOT NULL DEFAULT (datetime('now')), action TEXT NOT NULL, detail_json TEXT)
```
Plus `CREATE UNIQUE INDEX IF NOT EXISTS round_diagrams_open ON round_diagrams (diagram_id) WHERE removed_at IS NULL AND finalized_at IS NULL` (a diagram is in at most one open round).

Diagram state in a round (derived): `removed_at` → `removed`; else `finalized_at` → `finalized`; else `review_started_at` → `review`; else `coding`. **Open** = `coding` or `review`. **Locked** = open and `unlocked_at IS NULL`.

`round_log.action` values: `create, rename, addDiagram, removeDiagram, addCoder, removeCoder, unlock, relock, submit, unsubmit, startReview, consensus, finalize, reopen`.

API (all under `/api`, all `requireAuth`, caller must be a member of the round's/diagram's group, else 403). Types are mirrored in `src/api/rounds.ts`:

```ts
type SupportType = 'action' | 'question' | 'other';
type DiagramRoundState = 'coding' | 'review' | 'finalized' | 'removed';
interface RoundCoder { userId: number; displayName: string; removed: boolean }
interface RoundDiagramCoder { userId: number; coded: number; submitted: boolean }
interface RoundDiagram { diagramId: number; title: string; state: DiagramRoundState; unlockedBy: string | null; totalMoves: number; coders: RoundDiagramCoder[] }
interface RoundSummary { id: number; name: string; createdAt: string; createdBy: string; coders: RoundCoder[]; diagrams: RoundDiagram[] }
interface RoundContext {
  current: { roundId: number; roundName: string; state: 'coding' | 'review'; locked: boolean; unlockedBy: string | null;
             isCoder: boolean; submitted: boolean } | null;   // the diagram's open round
  lastFinalized: { roundId: number; roundName: string; finalizedAt: string } | null;
  currentVersionId: number;   // the diagram's current version, so one light poll detects unlock-to-fix edits
}
interface LayerCode { moveId: string; supportType: SupportType; category: string | null; subtype: string | null; note: string; flagged: boolean }
interface MyCodingItem { roundId: number; roundName: string; diagramId: number; title: string; state: 'coding' | 'review'; coded: number; total: number; submitted: boolean }
interface ConsensusRow { moveId: string; supportType: SupportType | null; category: string | null; subtype: string | null; updatedBy: string; updatedAt: string }
interface ReviewState { roundId: number; roundName: string; diagramId: number; state: 'review' | 'finalized';
  coders: { userId: number; displayName: string; removed: boolean; submitted: boolean }[];
  codes: (LayerCode & { userId: number })[]; consensus: ConsensusRow[] }
interface RoundExport { round: { id: number; name: string }; diagrams: { diagramId: number; title: string; snapshot: LiveDoc; review: ReviewState;
  orphanCodes: (LayerCode & { userId: number })[] }[] }   // codes on moves no longer in the diagram
```

| Route | Body → Response | Task |
|---|---|---|
| `GET /groups/:gid/rounds` | → `RoundSummary[]` newest first | T1 |
| `GET /groups/:gid/round-candidates` | → `{diagramId,title}[]`: not trashed, episode status `vetted`, not in an open round | T1 |
| `POST /groups/:gid/rounds` | `{name, diagramIds:number[], coderIds:number[]}` (each ≥1) → `RoundSummary` | T1 |
| `PATCH /rounds/:rid` | `{name}` → 204 | T1 |
| `POST /rounds/:rid/diagrams` / `DELETE /rounds/:rid/diagrams/:did` | `{diagramId}` → 204 | T1 |
| `POST /rounds/:rid/coders` / `DELETE /rounds/:rid/coders/:uid` | `{userId}` → 204 | T1 |
| `GET /diagrams/:id/round` | → `RoundContext` | T1 |
| `GET /groups/:gid/my-coding` | → `MyCodingItem[]` (caller is an active coder; diagram open) | T1 |
| `POST /rounds/:rid/diagrams/:did/unlock` / `.../relock` | → 204 | T2 |
| `GET /rounds/:rid/diagrams/:did/my-codes` | → `LayerCode[]` | T3 |
| `PUT /rounds/:rid/diagrams/:did/my-codes/:moveId` | `{supportType, category, subtype, note, flagged}` → 204 | T3 |
| `POST` / `DELETE /rounds/:rid/diagrams/:did/submit` | → 204 | T3 |
| `POST /rounds/:rid/diagrams/:did/review` | → 204 (start review; freezes layers) | T4 |
| `GET /rounds/:rid/diagrams/:did/review` | → `ReviewState` | T4 |
| `PUT /rounds/:rid/diagrams/:did/consensus/:moveId` | `{supportType: SupportType\|null, category, subtype}` → 204 | T4 |
| `POST /rounds/:rid/diagrams/:did/finalize` | `{codes: {moveId, supportType, category, subtype}[]}` → `{versionId}` | T4 |
| `POST /rounds/:rid/diagrams/:did/reopen` | → 204 | T4 |
| `GET /rounds/:rid/export` | → `RoundExport` (diagrams in `review` or `finalized` only) | T4 |

Live push: `LiveRooms.notify(diagramId: number, event: 'round' | 'review', data: unknown): void` sends an SSE event to every client of that diagram's room if it is open (T2). The server calls `notify(did,'round',{})` after unlock, relock, startReview, finalize, reopen, removeDiagram; `notify(did,'review',{moveId})` after a consensus change.

Client modes (T5): `type DiagramMode = 'master' | 'coding' | 'review'`; `modeFor(ctx: RoundContext | null, viewMaster: boolean, viewReviewRoundId: number | null): DiagramMode` returns `coding` when `ctx.current?.state === 'coding' && ctx.current.isCoder && !viewMaster`; `review` when `ctx.current?.state === 'review'`, or when `viewReviewRoundId !== null` (a finalized review opened from the round page — read-only); else `master`. Edit permissions (T5): `permissionsFor(mode, ctx)` → `{ content: boolean; layout: boolean; codes: boolean; notes: boolean; status: boolean }`: coding → only `codes`; master/review on a locked diagram → `layout`, `notes`; master on an unlocked-for-fix diagram → everything except `status`; no open round → everything.

---

# Part A — Coding (ship point: after T8 the group can run rounds and code)

### Task 1: Server — round tables, round routes, round context, My coding

**Files:** Modify `server/src/db.ts` (SCHEMA), `server/src/app.ts` (mount `roundRoutes(db, live)` at `/api` before `groupRoutes`). Create `server/src/rounds/db.ts`, `server/src/rounds/moves.ts`, `server/src/routes/rounds.ts`, `server/src/routes/rounds.test.ts`, `server/src/rounds/moves.test.ts`.

**Interfaces:** Produces the tables and the T1 routes in the contract; `diagramState(row): DiagramRoundState`; `openRoundFor(db, diagramId): {roundId, roundName, unlockedBy: number|null, unlockedAt: string|null, reviewStartedAt: string|null} | null`; `writeRoundLog(db, roundId, diagramId|null, userId|null, action, detail)`; `movesOf(snapshot: unknown): {id: string}[]` (elements with `type === 'support'`); `currentSnapshot(db, live, diagramId): unknown` (live doc if the room is open, else the unpacked current version — reuse the pattern in `GET /groups/:id/data`).

- [ ] **Step 1: Write failing tests** in `server/src/routes/rounds.test.ts` (helpers: `makeTestServer`, `auth`; create diagrams via `POST /api/diagrams` with `snapshot.episode = {status:'vetted'}` and a few `{type:'support', id, supportType:'action', ...}` elements):
  - `creates a round and lists it with coders, diagrams, totals` — `POST /groups/1/rounds {name:'Week 1', diagramIds:[d1], coderIds:[admin, m1]}` → 200; `GET /groups/1/rounds` has one round, `diagrams[0].state==='coding'`, `totalMoves===3`, both coders with `coded:0, submitted:false`.
  - `candidates are vetted, not trashed, not in an open round` — a `not vetted` diagram and a trashed one are excluded; after creating a round with d1, d1 disappears.
  - `refuses a diagram that is not vetted (400) or already in an open round (409 with diagramId)`.
  - `refuses coders who are not group members (400) and empty name/lists (400)`.
  - `non-members get 403 on every round route`.
  - `add/remove diagram and coder; a removed diagram leaves the open set and can join a new round`; re-adding a removed diagram to the same round clears `removed_at`.
  - `round context`: `GET /diagrams/:d1/round` → `current.state==='coding'`, `locked:true`, `isCoder` true for a coder and false for a non-coder; a diagram in no round → `{current:null, lastFinalized:null}`.
  - `my-coding lists only my open diagrams with coded/total`.
  - `every action writes round_log` — after create/rename/add/remove, `SELECT action FROM round_log` contains them in order.
  - `moves.test.ts`: `movesOf` returns `support` elements only (not `teacherSupport`, arguments, info boxes); tolerates a snapshot with no `elements`.
  - `re-adding a removed diagram re-checks the open-round rule (409, never a 500 from the unique index); re-adding a removed coder clears removed_at`; `removing a finalized diagram → 409`.
- [ ] **Step 2: Run** `cd server && npx vitest run src/routes/rounds.test.ts src/rounds/moves.test.ts` → FAIL (routes missing).
- [ ] **Step 3: Implement** the SCHEMA additions (contract), `server/src/rounds/db.ts`, `moves.ts`, and the T1 routes. Mutations run in `db.transaction` with `writeRoundLog`. Coder `coded` = count of that coder's `coder_codes` rows for the diagram whose `move_id` is among the current moves and `support_type IN ('question','other')`. Removing a diagram sets `removed_at` and clears `unlocked_*` (409 when the diagram is finalized); removing a coder sets `removed_at` (rows kept). Re-adding clears `removed_at` after re-checking eligibility; map a unique-index conflict to 409. A coder added (or re-added) after a diagram's review started is not a coder for that diagram: they are excluded from its review, agreement, and My coding (compare `round_coders.added_at` with `review_started_at`).
- [ ] **Step 4: Run** the same command → PASS; then `cd server && npx tsc --noEmit && npx vitest run` → PASS (the suite has known random ECONNRESET flakes in unrelated files; re-run once before investigating).
- [ ] **Step 5: Commit** `feat(server): coding rounds — tables, round routes, round context, My coding`.

### Task 2: Server — the lock and Unlock to fix

**Files:** Create `server/src/rounds/lock.ts`, `server/src/rounds/lock.test.ts`, `server/src/routes/lock.test.ts`. Modify `server/src/routes/diagrams.ts` (checks), `server/src/routes/rounds.ts` (unlock/relock; `notify` after removeDiagram), `server/src/live.ts` (`notify`; SSE event names `round`, `review`).

**Interfaces:** Consumes `openRoundFor` (T1). Produces `lockFor(db, diagramId): {roundName: string} | null` (locked = open and not unlocked); `opViolation(op: Op): string | null`; `docViolation(before: unknown, after: unknown): string | null`; `statusViolation(op | after doc): boolean`; `LiveRooms.notify(diagramId, event, data)`.

Classification (spec §3.4; these decisions are fixed):
- Allowed while locked: any op on `c:'notes'`; `patch` on `elements` whose fields are all in `position, size, imageSettings`; `patch` on `connections` whose fields are all in `waypoints, fromAnchor, toAnchor`; `order`; `set` of `name`, `styleConfig`, `transcript`, `version`; `set episode` only when the value is a plain object that either has no `status` key or has `status: 'vetted'` (`null`, arrays, and `status: null` are refused — `applyEpisode` would otherwise wipe the status).
- Everything else on `elements`/`connections` (`put`, `del`, other `patch` fields) is content → refused.
- `docViolation`: compare `elements` and `connections` by id with the layout fields above removed (deep-equal after stripping); differing ids or fields → violation; `episode.status` changed away from `'vetted'` → violation.
- The episode-status rule applies whenever the diagram is in an open round, even while unlocked to fix. The content rule applies only while locked. Trash and permanent delete are refused (423) whenever the diagram is in an open round, locked or not.
- `/live/ops` refusals use status **400** with the lock body (old tabs drop the batch on 400); PUT, data/apply, and trash use **423**. data/apply's body names the first locked diagram (`diagramId`, `title`).

- [ ] **Step 1: Write failing tests.** `lock.test.ts` unit-tests each rule above (one `it` per allowed and refused op shape, plus `docViolation` for: layout-only change → null; text change → violation; added element → violation; status → violation). `routes/lock.test.ts` (supertest, diagram d1 in an open round):
  - `live ops: layout patch and notes put accepted; content patch → 400 {error:'diagram is locked for coding', roundName:'Week 1', diagramId, title}`; nothing from the refused batch is applied (GET the doc after).
  - `set episode with null, [], or {status:null} is refused while in an open round; {discipline:'x'} is accepted`.
  - `PUT /diagrams/:id with a content change → 423; with only a moved element → 200`.
  - `data/apply touching a locked diagram → 423 and no diagram in the request changes` (put an unlocked diagram first in the same request).
  - `trash (DELETE /diagrams/:id) and permanent delete → 423, also while unlocked to fix`.
  - `episode status cannot leave vetted, even while unlocked`.
  - `unlock → content writes accepted; relock → refused again`; `GET /diagrams/:id/round` shows `locked:false, unlockedBy:<displayName>` while unlocked; both are logged.
  - `removing a diagram from its round sends a round event`: an SSE client open on that diagram's room receives a `round` event after `DELETE /rounds/:rid/diagrams/:did` returns 204.
  - `old-tab compatibility`: a diagram in no round accepts everything exactly as before.
- [ ] **Step 2: Run** `cd server && npx vitest run src/rounds/lock.test.ts src/routes/lock.test.ts` → FAIL.
- [ ] **Step 3: Implement.** In `diagrams.ts`: `/live/ops` (after parse, before `live.apply`), `PUT /diagrams/:id` (needs the current doc: live doc or unpacked current version), `/groups/:id/data/apply` (inside the existing pre-check loop, before anything is applied), trash and permanent delete. Unlock/relock routes set/clear `unlocked_by/unlocked_at`, log, and `notify(did,'round',{})`. In `rounds.ts` `DELETE /rounds/:rid/diagrams/:did` (built in T1), call `live.notify(diagramId,'round',{})` once `mutate(...)` returns ok, outside the transaction and just before `res.status(204).end()` (`live` is already in scope: `roundRoutes(db, live)`); without it, open tabs on a removed diagram keep showing the lock until their next poll.
- [ ] **Step 4: Run** the step-2 command and the full server suite → PASS.
- [ ] **Step 5: Commit** `feat(server): lock diagrams in an open round; Unlock to fix`.

### Task 3: Server — coder layers and Submit

**Files:** Modify `server/src/routes/rounds.ts`; create `server/src/routes/layers.test.ts`.

**Interfaces:** Consumes T1. Produces the T3 routes. Body schema for PUT: `{ supportType: 'action'|'question'|'other', category: string|null, subtype: string|null, note: string (≤2000), flagged: boolean }`; `action` with a non-null category/subtype → 400.

Rules: only an active (non-removed) coder of the round may read or write their own layer for a diagram in that round (else 403 `'not a coder in this round'`). Writes and submit/unsubmit are refused with 409 `'review has started'` once `review_started_at` is set or the diagram is finalized/removed. A `moveId` not among the current moves → 404 `'no such responsive move'`. GET returns only the caller's rows whose move still exists. Rows are never deleted.

- [ ] **Step 1: Write failing tests** (`layers.test.ts`):
  - `a coder writes and reads back their own codes (upsert)`.
  - `PRIVACY: coder B, a non-coder, and the site admin who is not a coder never receive coder A's codes` — B's GET returns only B's rows; a non-coder gets 403.
  - `submit and take back; both logged`; `my-coding` shows `submitted`.
  - `after review starts (set review_started_at directly in the test DB), PUT/submit/unsubmit → 409`.
  - `a move deleted during an unlock-to-fix keeps its row in coder_codes but is not returned or counted`; `a move added during the fix is returned as absent (uncoded)`.
  - `removed coder → 403; their rows stay`.
  - `rejects action with a category; rejects unknown moveId (404)`.
- [ ] **Step 2: Run** `cd server && npx vitest run src/routes/layers.test.ts` → FAIL.
- [ ] **Step 3: Implement** the routes in `rounds.ts`.
- [ ] **Step 4: Run** → PASS, plus full server suite.
- [ ] **Step 5: Commit** `feat(server): private coder layers and per-diagram submit`.

### Task 4: Server — review, consensus, finalize, reopen, export data

**Files:** Modify `server/src/routes/rounds.ts`; create `server/src/routes/review.test.ts`.

**Interfaces:** Consumes T1–T3, `LiveRooms.applyAndSave(diagramId, clientId, batchId, ops, user, label)` (live.ts:257). Produces the T4 routes.

Rules:
- Start review: allowed in `coding` state (any member; the client warns about unsubmitted coders — the server does not block). Sets `review_started_at/by`, logs, `notify(did,'round',{})`. Repeating it → 409.
- GET review: 403 `'review has not started'` unless the state is `review` or `finalized` (so `coding` and `removed` never expose codes); otherwise all active and removed coders (`removed` flag), every row whose move still exists (removed coders' rows included, flagged by the coder's `removed`), submissions, consensus rows with `updatedBy` display names.
- PUT consensus: allowed in `review` state only (409 otherwise; `removed` and `coding` included); upserts the row (`supportType:null` = an explicit blank), logs `consensus` with before/after, `notify(did,'review',{moveId})`.
- Finalize: allowed in `review` state; body codes for existing moves only (unknown ids ignored); it also upserts every code it writes into `consensus_codes` (so the record always matches the master). Builds element `patch` ops `{supportType, category, subtype}` using `null` to delete `category`/`subtype` when absent (Action → both null); applies them with `live.applyAndSave(..., label = 'Consensus: ' + roundName)` (bypasses the lock; it is the round's own write); sets `finalized_at`, `finalized_version_id`, clears `unlocked_*`; logs; `notify(did,'round',{})`; returns `{versionId}`.
- Reopen: allowed in `finalized` state, only if the diagram is not in another open round (409); clears `finalized_at` (back to `review`; layers stay frozen because `review_started_at` stays set); logs; notifies.
- Round context `lastFinalized` (T1 field) now reflects finalized rows.
- Export: `GET /rounds/:rid/export` → `RoundExport` with the current snapshot, the review state, and `orphanCodes` (every coder row whose move no longer exists) for every diagram in `review` or `finalized`; permanently deleted diagrams are skipped.

- [ ] **Step 1: Write failing tests** (`review.test.ts`):
  - `review is invisible until started; then every coder's codes and notes are visible to any member`.
  - `start review freezes layers` (PUT my-codes → 409 afterwards).
  - `consensus upsert, explicit blank, logged with before/after`.
  - `finalize writes codes into the master as one labeled version "Consensus: Week 1"` — `GET /diagrams/:id/versions` has the label; the doc's moves have the codes; a move finalized as Action has no `category`/`subtype`; the diagram is unlocked afterwards (content op accepted); coder rows unchanged.
  - `reopen relocks and keeps coder rows; refuses while the diagram is in another open round`.
  - `export includes only review/finalized diagrams; a coding-state or removed diagram's codes are never exported; a move deleted during unlock-to-fix appears in orphanCodes`.
  - `a removed diagram's review, consensus, and finalize are refused`; `a coder added after review started is not in that diagram's review coders`; `finalize upserts consensus_codes for agreed-by-default moves`.
  - `finalize/consensus refused outside review (409)`.
- [ ] **Step 2: Run** `cd server && npx vitest run src/routes/review.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS, plus full server suite and `npx tsc --noEmit`.
- [ ] **Step 5: Commit** `feat(server): review, consensus, finalize, reopen, round export data`.

### Task 5: Client — rounds API, round store, modes and permissions

**Files:** Create `src/api/rounds.ts`, `src/store/roundStore.ts`, `src/rounds/modes.ts`, `src/rounds/modes.test.ts`, `src/api/rounds.test.ts`. Modify `src/api/friendlyError.ts` (map `'diagram is locked for coding'` → `This diagram is locked for coding (${roundName}).` using the body's `roundName`; `'review has started'` → `Review has started for this diagram, so codes can no longer change.`; `'not a coder in this round'` → `You aren't a coder for this diagram in this round.`).

**Interfaces:** Produces the contract types; one exported async function per route (`listRounds(gid)`, `roundCandidates(gid)`, `createRound(gid, body)`, `renameRound(rid, name)`, `addRoundDiagram(rid, did)`, `removeRoundDiagram(rid, did)`, `addRoundCoder(rid, uid)`, `removeRoundCoder(rid, uid)`, `unlockDiagram(rid, did)`, `relockDiagram(rid, did)`, `getRoundContext(did)`, `getMyCoding(gid)`, `getMyCodes(rid, did)`, `putMyCode(rid, did, code: LayerCode)`, `submitDiagram(rid, did)`, `unsubmitDiagram(rid, did)`, `startReview(rid, did)`, `getReview(rid, did)`, `putConsensus(rid, did, moveId, code)`, `finalizeDiagram(rid, did, codes)`, `reopenReview(rid, did)`, `getRoundExport(rid)`); `modeFor`, `permissionsFor` (contract), with `type Permissions = { content: boolean; layout: boolean; codes: boolean; notes: boolean; status: boolean }` exported from `src/rounds/modes.ts`; `useRoundStore` with `{ context: RoundContext | null; viewMaster: boolean; myCodingCount: number; loadContext(diagramId: number | null): Promise<RoundContext | null>; setViewMaster(v: boolean): void; viewReviewRoundId: number | null; setViewReview(roundId: number | null): void; refreshMyCoding(groupId: number): Promise<void>; onReviewEvent: () => void /* no-op default; T9 sets it */ }` — `loadContext` treats a 404 (an older server) as "no rounds" and rethrows network errors so callers can refuse to open a diagram rather than open an assigned coder on the master and selectors `useDiagramMode(): DiagramMode`, `usePermissions(): Permissions`. `myCodingCount` = items with `state==='coding' && !submitted` plus items with `state==='review'`.

- [ ] **Step 1: Write failing tests:** `modes.test.ts` covers every row of `modeFor` and `permissionsFor` in the contract (no round; coder in coding; coder with viewMaster; non-coder in coding; review; unlocked to fix). `rounds.test.ts` (mock fetch as in `src/api/admin.test.ts`): `putMyCode` sends PUT to the right path with the body; a 423 rejects with `ApiError` whose `friendlyError` reads `This diagram is locked for coding (Week 1).`
- [ ] **Step 2: Run** `npx vitest run src/rounds/modes.test.ts src/api/rounds.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS; `npx tsc -b`.
- [ ] **Step 5: Commit** `feat(rounds): client API, round store, modes and permissions`.

### Task 6: Client — Rounds page, round progress, My coding page, badge

**Files:** Create `src/components/Rounds/RoundsPage.tsx`, `StartRoundDialog.tsx`, `RoundDetail.tsx`, `MyCodingPage.tsx`. Modify `src/store/cloudStore.ts` (`WorkspaceTab` adds `'rounds' | 'mycoding'`), `WorkspaceHeader.tsx` (tabs "My coding" and "Rounds" after "Codebook"; badge on My coding = `myCodingCount` styled like the chat unread badge, "9+" above 9, `aria-label` "My coding, N to do"), `Workspace.tsx` (mount pages; poll `refreshMyCoding` every 60 s and on `visibilitychange` while the workspace is shown).

**Interfaces:** Consumes T5. Follow `TrashPage.tsx` for loading/error/empty states, `Modal` + `NewGroupDialog` for the dialog, `confirmAsync` for confirmations, `openLibraryDiagram(id)` to open a diagram.

Behavior:
- **Rounds page:** list of rounds (name, created by/when, "N diagrams · M coders", per-diagram state chips). "Start a round" opens `StartRoundDialog`: name field (placeholder `Week of Dec 7: episodes 4–7`), checkbox list of `roundCandidates` (empty state: "No vetted diagrams are free. Set a diagram's Status to vetted in the Data view."), checkbox list of group members (current user pre-checked). Primary button disabled until a name, ≥1 diagram and ≥1 coder.
- **Round detail (progress):** a table, one row per diagram: title (click opens it), state, and per coder "not started" / "in progress · 12 of 31" / "submitted"; no codes. **Start review** per diagram in `coding` state (highlighted when every active coder has submitted; `confirmAsync` — all submitted: "Start review for <title>? Everyone's codes freeze."; otherwise "Not everyone has submitted (<names>). Start review anyway? Their current codes will count and freeze."). Actions per diagram: Open; Unlock to fix / Relock; Remove from round (confirm when any coder has coded: "Remove <title> from <round>? Coders' codes are kept in the record."). Round actions: Rename; Add diagram (candidates select); Add coder (members not in the round); Remove coder (confirm when they coded anything: "Remove <name>? Their codes are kept in the record and left out of review."). (Finalize lives only in the open review — it needs the diagram — Task 12; Reopen review is on this page, Task 12.)
- **My coding page:** one row per `MyCodingItem`: title, round, "12 of 31 moves coded", state; buttons Open, Submit (when coded < total, `confirmAsync` "3 responsive moves are still uncoded. Submit anyway?" — the list of uncoded moves is shown in the coding banner's Submit, T8, where the diagram is loaded), Take back (when submitted and state is coding). Review-state rows show "Review started" and Open.
- [ ] **Step 1:** Write component tests only where logic lives outside JSX (e.g., a pure `coderStatusLabel(c: RoundDiagramCoder, total: number): string` in `RoundDetail.tsx` → `'not started' | 'in progress · 12 of 31' | 'submitted'`; test it). Run → FAIL.
- [ ] **Step 2: Implement** the pages; run tests → PASS; `npx tsc -b`; `npm run lint` must not add problems in your files.
- [ ] **Step 3: Browser check** (local throwaway server and DB with dummy credentials, per the ledger ruling): start a round with two vetted diagrams and two coders; progress page shows "not started"; rename; add/remove a diagram; badge shows the count; screenshot each page into the workspace.
- [ ] **Step 4: Commit** `feat(rounds): Rounds page, round progress, My coding page and badge`.

### Task 7: Client — locked master: banner, gating, 423 handling, opening in the right mode

**Files:** Create `src/components/Rounds/RoundBanner.tsx`. Modify `openLibraryDiagram.ts` (reset `viewMaster` to false and `await useRoundStore.getState().loadContext(id)` **before** `loadDiagram`/`setCloudTarget`, so no live session or master codes appear before the mode is known; if the context can't be loaded, toast and return false), `LibraryDataPage.tsx` (its "already open" fast path must not bypass `openLibraryDiagram` when the diagram is in an open round), `src/live/liveSession.ts` (the 400 path's toast uses `friendlyError(err)` so a lock refusal reads "This diagram is locked for coding (<round>)."; 423 from other calls goes through `friendlyError` too; also handle SSE events `round` → `useRoundStore.getState().loadContext(diagramId)` and `review` → `useRoundStore.getState().onReviewEvent()`), `CanvasHeader.tsx` (render `RoundBanner` below the bar, next to `PreviewBanner`), `App.tsx`, `Canvas.tsx` + `ContextMenu.tsx`, `Palette.tsx`, `Toolbar.tsx`, `PropertiesPanel.tsx`, `DataGrid.tsx`/`DataView.tsx`, the episode Status editor(s), `PreviewBanner.tsx`.

**Interfaces:** Consumes T5 (`usePermissions`, `useDiagramMode`, `useRoundStore`). Produces `RoundBanner`; gating via `usePermissions()` at every edit entry point; `DataGridProps.permissions?: Permissions` (absent = everything allowed, so the library Data view is unchanged); `useRoundStore.onReviewEvent: () => void` (no-op default, set by T9).

Gating (master/review mode on a locked diagram → `layout` and `notes` only; unlocked → all but `status`):
- `!content`: Palette hidden; Toolbar's add/import/convert/delete actions disabled; Canvas: no text editing, no delete/cut/paste/duplicate, no connect mode, no new connections; context menu shows only layout-neutral items (Show in Data view, Code move… only when `codes`, Bring to Front/Send to Back); PropertiesPanel fields read-only (CodePicker disabled unless `codes`); Data view cells read-only except when allowed.
- `!layout`: elements not draggable/resizable.
- `layout && !content`: dragging is a plain position move — no `moveAndLink` re-association (`associatedWith`), no container membership retest (`containerId`) — so the batch stays layout-only and is not refused.
- `!status`: the episode Status control disabled with title "Status stays vetted while the diagram is in a coding round."
- `PreviewBanner` Restore: disabled with title "Locked for coding (<round>). Unlock to fix first." while `!content`; when `context.lastFinalized` is set, Restore first asks `confirmAsync({title:'Restore this version?', message:'This diagram was finalized in "<round>". Restoring an older version may undo its consensus codes.'})`.
- **RoundBanner text:** locked master: `Locked for coding in "<round>".` + buttons `Unlock to fix` (confirm: "Unlock <title> so anyone can fix it? Coders keep their codes.") and, for a coder who chose View master, `Back to my coding`; unlocked: `Unlocked to fix by <name>. Coders keep their codes.` + `Relock`; review mode: `Review for "<round>".` (Part B adds buttons). Coding mode banner text is T8's.
- [ ] **Step 1: Write failing tests:** a drag test for the plain-position rule (store-level: moving a move while `!content` produces only a `position` change); `liveSession` lock test (extend the existing liveSession tests or add `src/live/liveSession.lock.test.ts`): a batch answered with 400 and the lock body is discarded, the store rolls back, the session stays connected, and the toast text is `This diagram is locked for coding (Week 1).` Pure gating helper test if you extract one (e.g., `contextMenuItemsFor(perms)`).
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4:** tests PASS; `npx tsc -b`; lint adds nothing.
- [ ] **Step 5: Browser check:** as a non-coder, open a locked diagram: banner shows; Palette hidden; dragging an element works and persists; editing text is impossible; Notes can be added; Status disabled; Unlock to fix → edit text → Relock; an old-style forced content op (via `fetch` in the console to `/live/ops`) gets 423. Screenshots.
- [ ] **Step 6: Commit** `feat(rounds): locked diagrams — banner, edit gating, 423 handling, Unlock to fix`.

### Task 8: Client — coding mode (canvas and Data view)

**Files:** Create `src/rounds/coding.ts`, `src/rounds/coding.test.ts`, `src/rounds/codingSync.ts`, `src/rounds/codingSync.test.ts`, `src/components/Rounds/CodingNoteFields.tsx`. Modify `openLibraryDiagram.ts`, `src/live/useLiveSync.ts` (no live session when mode is `coding`), `RoundBanner.tsx`, `PropertiesPanel.tsx`, `CodeMovePopover.tsx`, `NotesPanel.tsx` + `Canvas.tsx` note badges (hidden in coding mode), `App.tsx` (mount the sync; hide Notes toggle), `src/data/sources.ts` (store source unchanged: the store holds the overlaid doc).

**Interfaces:** Consumes T3 routes, T5, T7 gating (`permissionsFor('coding')` → only `codes`). Produces:
- `overlayCodes(doc: LiveDoc, codes: LayerCode[]): LiveDoc` — every move gets the layer's `supportType/category/subtype` or, with no row, `supportType:'action'` and no category/subtype; non-move elements untouched; returns a new doc.
- `codeOfElement(el): {supportType, category: string|null, subtype: string|null}`.
- `pendingWrites(saved: Map<string, LayerCode>, elements: Element[], meta: Map<string, {note: string; flagged: boolean}>): LayerCode[]` — moves whose code or meta differs from `saved`.
- `useCodingStore` (in `codingSync.ts`): `{ roundId, diagramId, saved: Map, meta: Map, saveState: 'saved'|'saving'|'error'; setMeta(moveId, patch); start(roundId, diagramId, codes); stop() }`, plus `startCodingSync(): () => void` that subscribes to `useDiagramStore`, debounces 800 ms, PUTs every `pendingWrites` entry, marks `saved` per success, sets `error` on any failure and retries every 10 s and on the next change, and reverts any non-code change in the store back to the loaded base (backstop for the read-only UI).
- **One way in:** every path that opens a library diagram (library card, My coding, round detail, LibraryDataPage's `openElement`, jumps) must go through `openLibraryDiagram`, so an assigned coder always lands in coding mode; fix any path that loads a library diagram another way.
- Opening: when `modeFor(...) === 'coding'`, `openLibraryDiagram` loads the master snapshot, fetches `getMyCodes`, and loads `overlayCodes(snapshot, codes)` into the diagram store (no cloud live session); the coding sync's start/stop owns a light poll of `GET /diagrams/:id/round` every 15 s and on window focus; if its `currentVersionId` changed (an unlock-to-fix edit) reloads the base and re-applies the overlay without losing unsaved codes; if `GET /diagrams/:id/round` now says `review`, it shows the toast "Review has started for <title>." and reopens in review mode.
- **Banner (coding):** `You're coding this for "<round>". Only your own codes are shown.` · save indicator (`Saved` / `Saving…` / `Couldn't save — retrying`) · `Submit` / `Take back` · link `View master` (sets `viewMaster`, reopens in master mode).
- **Never write the master (both reviewers):** in coding mode Save/⌘S flushes the coding sync instead of PUT; the conflict dialog, dirty tracking, autosave, History, and "Save before leaving?" are off (leaving waits for the sync flush instead); `useLiveSync` keys on the mode and never runs a session in coding mode; switching modes (View master ↔ Back to my coding, review starting) stops any session and awaits it before loading a different doc.
- **No leaks into the coding copy:** `overlayCodes` returns `notes: []`; the `N` shortcut and Notes toggle are off; the coding Data view hides Export all / Import.
- **Flushing and errors:** `flush(): Promise<void>` sends pending writes now; Submit, Take back, View master, and leaving the diagram await it; while writes are pending, `beforeunload` warns and `pagehide` sends them with `fetch(..., {keepalive: true})`. A 409 (`review has started`) or 403 is terminal: stop retrying, toast `friendlyError`, reload the context (switches to review or master).
- **Submit from the banner** lists up to 10 uncoded moves (move text, clipped to 60 characters) in the confirmation.
- **Properties (coding):** the CodePicker plus `CodingNoteFields`: textarea "Private note" (placeholder `e.g. torn between Explanation and Justification`) and checkbox "Flag for meeting"; both save to the layer. Other fields read-only. `CodeMovePopover` (in `src/components/Canvas/`) shows `CodingNoteFields` too, so a note/flag can be set from the canvas right-click.
- **Data view (coding):** the single-diagram Data view works through the store source; `DataGrid` gets `permissions` so only Type/Category/Kind cells are editable.
- [ ] **Step 1: Write failing tests:** `coding.test.ts`: `overlayCodes` — a master-coded move with no layer row becomes Action (no anchoring); layer codes replace the master's; non-moves untouched; notes emptied; input not mutated. A test that ⌘S/Save in coding mode issues no `PUT /diagrams/:id` (mock `api`) and flushes the sync instead. `pendingWrites` — code change, note change, flag change, unchanged. `codingSync.test.ts` (fake timers, mocked `putMyCode`): edits are debounced into one PUT per move; a failing PUT sets `saveState:'error'` and the next tick resends every unsaved move (Review Focus 3); a 409 stops retrying; `flush()` sends immediately; a non-code change (element text) is reverted.
- [ ] **Step 2: Run** `npx vitest run src/rounds/coding.test.ts src/rounds/codingSync.test.ts` → FAIL. **Step 3: Implement.** **Step 4:** PASS; `npx tsc -b`; lint adds nothing.
- [ ] **Step 5: Browser check** (two dummy coders): coder A opens an assigned diagram from the library → lands in coding mode (banner), sees every move as Action even where the master has codes, codes three moves via Properties, right-click "Code move…", and the Data view; adds a private note + flag; reload → codes persist; coder B sees none of A's codes; Notes panel hidden; nothing but codes can change; Submit shows the uncoded-moves warning. Screenshots.
- [ ] **Step 6: Commit** `feat(rounds): coding mode — private coding copy on canvas and in the Data view`.

---

# Part B — Review, consensus, finalize, export

### Task 9: Client — agreement, review store, finalize codes

**Files:** Create `src/rounds/agreement.ts`, `src/rounds/agreement.test.ts`, `src/rounds/reviewStore.ts`, `src/rounds/finalize.ts`, `src/rounds/finalize.test.ts`.

**Interfaces:** Consumes T4 routes, `resolveKind`/`resolveCategory`/`resolveMoveCategory` (`src/data/codebook.ts`). Produces:
- `type Resolved = { supportType: SupportType; categoryId: string; kindId: string }` (`''` = none); `resolveCode(cb: Codebook | null, c: {supportType; category: string|null; subtype: string|null}): Resolved` (kind via `resolveKind(...).id` when the kind exists; category = the kind's category when there is a kind, else the stored category; Action → both `''`).
- `type Split = 'type' | 'category' | 'kind' | 'kindSome'`; `SPLIT_LABEL: Record<Split,string>` = `{type:'Different type', category:'Same type, different category', kind:'Same category, different kind', kindSome:'Same category; one coder also chose a kind'}`.
- `interface MoveAgreement { moveId: string; status: 'agreed' | 'disagreed' | 'none'; split?: Split; agreed?: Resolved }`; `agreementFor(moveId, coderCodes: Resolved[]): MoveAgreement` over the round's **active** coders (a coder with no row counts as Action). All Action → `none`. All identical → `agreed`. Otherwise `disagreed` with the first differing level: type → category → kind; at the kind level, if some coders have `''` and the others share one kind → `kindSome`, else `kind`.
- `reviewMoves(review: ReviewState, doc: LiveDoc, cb): ReviewMove[]` where `ReviewMove = { moveId; coders: {userId; displayName; code: Resolved | null; note: string; flagged: boolean; submitted: boolean}[]; agreement: MoveAgreement; consensus: ConsensusRow | undefined; effective: Resolved | null }` — moves from the current doc only (deleted moves leave review); removed coders excluded. `effective` = the explicit consensus (null `supportType` → Action) or, with no row, `agreement.agreed` when agreed, else `null`.
- `reviewSummary(moves): { agree: number; disagree: number; none: number; settled: number }` (`settled` = disagreements with an explicit non-blank consensus) → rendered as `18 agree · 4 disagree · 2 of 4 settled`.
- `finalCodes(moves): { codes: {moveId; supportType; category: string|null; subtype: string|null}[]; uncoded: number }` — `effective` or Action; `uncoded` counts moves that end as Action while at least one coder coded them.
- `useReviewStore`: `{ review: ReviewState | null; loading; error; load(rid, did); refetch(); setConsensus(moveId, code) }` (optimistic update, then `putConsensus`, refetch on failure with a toast); registers `useRoundStore.onReviewEvent = refetch`.
- [ ] **Step 1: Write failing tests** for every agreement case (unanimous Action → none; all same incl. category-only → agreed; different type; category split; kind split; kindSome; merged kind B→A counts as agreed; an unsubmitted coder still counts; a removed coder is ignored; a move added during a fix has no rows → none) and for `finalCodes` (Review Focus 5).
- [ ] **Step 2: Run** `npx vitest run src/rounds/agreement.test.ts src/rounds/finalize.test.ts` → FAIL. **Step 3: Implement.** **Step 4:** PASS.
- [ ] **Step 5: Commit** `feat(rounds): agreement, review store, final codes`.

### Task 10: Client — review table (Data view, review mode)

**Files:** Create `src/components/Rounds/ReviewTable.tsx`, `src/components/Rounds/ReviewTable.test.tsx` (or a pure `reviewRows` test). Create `src/rounds/discussionNotes.ts` (`upsertDiscussionNote(moveId: string, text: string): void` — finds the move's `tag:'consensus'` note and updates its text, or adds one; empty text removes it). Modify `src/components/DataView/DataView.tsx` or the canvas data layer in `App.tsx` (in review mode the Diagram | Data toggle shows `ReviewTable` instead of the Data view; the table consumes `cloudStore.dataFocus` so "Show in Data view" lands on the move's row, clearing its filter with a toast), `src/types/notes.ts` (`tag?: 'consensus'` on `AnalyticNote`, additive), `src/store/diagramStore.ts` (`addNote` accepts an optional `tag`), `src/data/buildRows.ts` (the component's Note cell also includes notes anchored to its moves, joined with `' | '`, so discussion notes appear in the Data view Note column).

**Interfaces:** Consumes T9 (`reviewMoves`, `reviewSummary`, `SPLIT_LABEL`, `useReviewStore`), `CodePicker`/`vocabularyFromCodebook`/`nextCode`, the diagram store's notes actions (`addNote`, `updateNoteText`) — discussion notes are analytic notes `{anchor:{kind:'element', id: moveId}, tag:'consensus', author}` written through the store, so they sync live and stay after finalizing. Produces `reviewRows(groups: ComponentGroup[], moves: ReviewMove[]): ReviewRow[]` (one row per move, grouped under its component in Data view order, component cells repeated; unlinked moves last).

Layout: compact component columns (Part, Content clipped to 2 lines with full text on hover, Who, Time); per coder one cell `Type · Category · Kind` (e.g. `Question · Requesting a method · Calculation`; Action shows `—`), with a flag icon and the private note (wrapping, never horizontal scroll); a **Consensus** cell (compact Type → Category → Kind picker, disabled when finalized); a **Discussion note** cell (multiline text; creates/updates the move's consensus-tagged note). Row tint: green agreed, orange disagreed (+ the split label), gray none. Summary bar `18 agree · 4 disagree · 2 of 4 settled`; checkbox "Disagreements and flagged only"; Prev / Next buttons that scroll to and highlight the previous/next disagreement. Right-click a row → "Show on diagram" (reuse phase 1's row menu).
- [ ] **Step 1: Write failing tests** for `reviewRows` (order, component repetition, unlinked last) and for the filter predicate (`disagreed || anyFlagged`). Run → FAIL.
- [ ] **Step 2: Implement**; tests PASS; `npx tsc -b`; lint adds nothing; existing buildRows tests updated only for the Note column change.
- [ ] **Step 3: Browser check:** two coders' codes with agreements and disagreements; table colors, split labels, flags, notes; set a consensus; write a discussion note — it appears in the Notes panel; a second tab sees the consensus change without reload (live `review` event). Screenshots, including a laptop-width (1280 px) screenshot with no horizontal scrollbar.
- [ ] **Step 4: Commit** `feat(rounds): review table with consensus picking and discussion notes`.

### Task 11: Client — canvas review mode, Start review

**Files:** Create `src/components/Canvas/shapes/ReviewRings.tsx`, `src/components/Rounds/ReviewPanel.tsx`. (Start review already exists from Task 6; this task adds the banner's Start review button for a master in `coding` state, reusing Task 6's confirmation.) Modify `Canvas.tsx` (draw rings after elements, like `PresenceOutlines`, `listening={false}`), `App.tsx` (in review mode the right-hand panel is `ReviewPanel` for a selected move, Properties otherwise), `RoundBanner.tsx` (review: summary + Prev / Next; coding-state master: `Start review` button).

**Interfaces:** Consumes T9, `upsertDiscussionNote` (T10), `focusElement(id)` for Prev / Next.

Behavior: ring colors green `#2e7d32`, orange `#e07a1f`, gray `#9e9e9e` (stroke 3, drawn just outside the move's bounds). `ReviewPanel`: move content; one block per coder (name, `Type · Category · Kind`, flag, private note, "not submitted" when applicable); split label; Consensus picker; Discussion note. Prev / Next pan to each disagreement in reading order. After Start review (Task 6's confirmation) the context reloads and the diagram opens in review mode; coders in coding mode switch via T8's poll.
- [ ] **Step 1:** pure helper test: `disagreementOrder(moves: ReviewMove[], elements): string[]` (reading order: by y then x). Run → FAIL. **Step 2: Implement**; PASS; tsc; lint.
- [ ] **Step 3: Browser check:** rings render with the right colors; clicking a move opens the panel; consensus set in the panel shows in the table after the toggle; Prev/Next pans; Start review with an unsubmitted coder warns and names them. Screenshots.
- [ ] **Step 4: Commit** `feat(rounds): canvas review mode — agreement rings, review panel, Start review`.

### Task 12: Client — Finalize, Reopen, finalized review view

**Files:** Modify `RoundBanner.tsx` (Finalize, only in the open review), `RoundDetail.tsx` (Reopen review; "View review" on a finalized diagram calls `setViewReview(roundId)` then `openLibraryDiagram` — `openLibraryDiagram` resets `viewReviewRoundId` only when not just set by this — and the review loads read-only for that round), `ReviewTable.tsx`/`ReviewPanel.tsx` (read-only when finalized).

**Interfaces:** Consumes T9 `finalCodes`, T4 finalize/reopen.

Behavior: **Finalize** (review banner only; it first refetches the review, then builds `finalCodes`): `confirmAsync` — `Finalize <title>? Consensus codes are written into the diagram as one version ("Consensus: <round>") and the diagram unlocks.` plus, when `uncoded > 0`, `<n> responsive moves have no consensus code and will be left uncoded (Action).`; then `finalizeDiagram`, toast `Finalized <title>.`, reload context (master mode, unlocked). **Reopen review** (round detail on a finalized diagram): confirm `Reopen review for <title>? The diagram locks again until you finalize.`; then reopen. A finalized review stays viewable read-only ("View review").
- [ ] **Step 1:** test the confirmation message builder `finalizeMessage(title, round, uncoded): string` (with and without uncoded). Run → FAIL. **Step 2: Implement**; PASS; tsc; lint.
- [ ] **Step 3: Browser check:** finalize → History shows "Consensus: <round>"; the Data view and canvas show consensus codes; the diagram is editable again; Reopen relocks; restoring an older version warns. Screenshots.
- [ ] **Step 4: Commit** `feat(rounds): finalize and reopen review`.

### Task 13: Client — round export for analysis

**Files:** Create `src/rounds/roundExport.ts`, `src/rounds/roundExport.test.ts`. Modify `RoundDetail.tsx` (button "Export round (.xlsx)") and the review banner/table toolbar (button "Export review (.xlsx)" for one diagram).

**Interfaces:** Consumes `getRoundExport`, T9 (`reviewMoves`, `agreementFor`, `SPLIT_LABEL`), `buildDataset` (component order/cells), `loadExcelJS`, `saveFile`. Produces `buildRoundWorkbook(data: RoundExport, cb: Codebook | null, only?: number /* diagramId */): Promise<Workbook>` and `roundExportFileName(roundName: string, date: Date): string` → `ETD round – <round name> – <YYYY-MM-DD>.xlsx`.

Sheet `Round` (one row per move; frozen header; autofilter): Episode, Component part, Component content, Move content, Who, Time; then for each coder (all, removed ones header-suffixed ` (removed from round)`): `<name>: Code` (`Type · Category · Kind`), `<name>: Flag` (`yes`/blank), `<name>: Note`, `<name>: Submitted` (`yes`/`no`); then `Consensus` (`Type · Category · Kind`, or blank when none), `Agreement` (`agreed` / the split label / `nobody coded`), `Discussion notes` (consensus-tagged notes on the move, joined ` | `). Rows for codes on moves no longer in the diagram come last per diagram with Move content `(move deleted)`. No `_etd` sheet (read-only, not importable).
- [ ] **Step 1: Write failing tests:** columns per coder incl. a removed coder; agreement text; deleted-move rows from `orphanCodes`; a `coding`-state diagram never appears (the server excludes it; assert the builder only writes what it is given); file name format.
- [ ] **Step 2: Run** `npx vitest run src/rounds/roundExport.test.ts` → FAIL. **Step 3: Implement.** **Step 4:** PASS; tsc; lint.
- [ ] **Step 5: Commit** `feat(rounds): round export for analysis`.

### Task 14: Docs and final verification

**Files:** Modify `docs/REQUIREMENTS.md` (Section 8 item 18 "Coding Rounds and Consensus Review", a short description in the style of items 16–17; schema note: discussion notes carry `tag: 'consensus'`), `server/README.md` (one paragraph: the round tables are created automatically; the lock returns 423).

- [ ] **Step 1:** update the docs.
- [ ] **Step 2:** `npx tsc -b && npm test && npm run lint` (lint: no new problems vs the baseline of 11), `cd server && npx tsc --noEmit && npm test` (re-run once on ECONNRESET flakes).
- [ ] **Step 3: End-to-end browser walkthrough** on a local throwaway server: start a round (2 diagrams, 2 coders) → both code (one disagreement, one category-only agreement, one flagged with a note) → one submits, the other doesn't → Start review warns → review table and canvas agree → set consensus, write a discussion note → finalize → History label, Data view shows consensus, diagram unlocked → Reopen → re-finalize → export the round and open the workbook (check columns). Screenshots.
- [ ] **Step 4: Commit** `docs: coding rounds and consensus review`.
