# Master Change Marks Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Mark every change to the master (New / Changed / Removed) in each coder's coding copy, have the coder click Checked on each, and count unchecked changes on the round page and in Start review.

**Architecture:** The server fingerprints elements and compares, per coder, the settled master against what that coder last checked (or their starting point). The client fetches the coder's marks with the coding copy, refetches on the coding copy's 15-second check and on focus, and shows them on the canvas, in Properties, and in a list from the coding banner.

**Tech Stack:** Express + better-sqlite3 + zod (server), React 18 + Konva + Zustand (client), Vitest + supertest.

**Spec:** `docs/superpowers/specs/2026-12-14-master-change-marks-design.md`

## Global Constraints

- Moving or resizing never creates a mark (position, size, waypoints, imageSettings, `attachedTo.position`, `sourceTranscript` are ignored).
- On moves, `supportType`, `category`, `subtype` are ignored (coder codes).
- Marks compare against the settled master: `round_diagrams.settled_json`, set when a diagram joins a round (create, add, re-add) and at Relock; set lazily from the current master when null (rounds open at deploy).
- A coder's starting point is set lazily from the settled master the first time it's needed, then never changed (removed and re-added coders and diagrams keep it). *Ruling at planning: lazy creation gives the spec's per-coder rules — a late coder's first need comes after they join; a re-added one keeps theirs — without hooking every add path.*
- Codes and submissions are never changed by marks or checks.
- Marks show only in coding mode for a coder of the round; never in review, master view, or exports.
- UI text follows the project's GENIUS wording rules (plain verbs; "Checked", "New", "Changed", "Removed").

## Review Focus

1. A Relock with no content change (unlock, look, relock) must create no marks.
2. An element removed then re-added with the same id (undo) after the coder checked "removed" shows as New, not silently clean.
3. Two coders on one diagram: one coder's checks never clear the other's marks or counts.
4. Checked raced by a Relock that changed the element again: the server refuses (409) and the client refetches; the mark stays.
5. A diagram whose review started: round page shows no unchecked counts for it, and the coding copy is gone, so no marks.

---

### Task 1: Fingerprints and comparison (server, pure)

**Files:**
- Create: `server/src/rounds/changes.ts`
- Test: `server/src/rounds/changes.test.ts`

**Interfaces:**
- Produces:
  - `type Fingerprint = { text: string; label: string; image: boolean; speaker: string; contributor: string; time: string; kind: string; attached: string }`
  - `type Reference = Fingerprint | { removed: true }`
  - `fingerprintsOf(snapshot: unknown): Record<string, Fingerprint>` — every element with a string id; `attached` = stable string of `associatedWith`, `attachedTo.connectionId`, `containerId`, and sorted connections touching the element (`out:<type>:<to id or connectionId>`, `in:<type>:<from>`).
  - `type ChangeAspect = 'text' | 'speaker' | 'time' | 'kind' | 'attached'`
  - `aspectsChanged(a: Fingerprint, b: Fingerprint): ChangeAspect[]` (text ← text/label/image; speaker ← speaker/contributor)
  - `type Change = { elementId: string; status: 'new' | 'changed' | 'removed'; aspects: ChangeAspect[]; before: Fingerprint | null; after: Fingerprint | null }`
  - `compareChanges(baseline: Record<string, Fingerprint>, checks: Record<string, Reference>, settled: Record<string, Fingerprint>): Change[]` — reference per id = check ?? baseline; in settled with no reference or a removed reference → new; differing → changed; reference (not removed) absent from settled → removed. Sorted by elementId.

- [ ] Step 1: tests — `fingerprintsOf` ignores position/size/waypoints/supportType/category/subtype and `attachedTo.position`; connection order doesn't matter; compare: identical → []; speaker+timestamp added → changed with `['speaker','time']`; split (edit text of A, add B) → A changed `['text']`, B new; merge → changed + removed; re-attached move → `['attached']`; checked element unchanged → []; checked then changed again → changed with `before` = checked fingerprint; checked removed then re-added → new.
- [ ] Step 2: run `cd server && npx vitest run src/rounds/changes.test.ts` → FAIL (module missing)
- [ ] Step 3: implement
- [ ] Step 4: run → PASS
- [ ] Step 5: commit `feat(rounds): fingerprint master elements and compare changes`

### Task 2: Schema, settled master, starting points, routes (server)

**Files:**
- Modify: `server/src/db.ts` (SCHEMA + migrate), `server/src/rounds/db.ts` (RoundDiagramRow.settled_json, log actions `checkChange`), `server/src/routes/rounds.ts`, `server/README.md` (round API section)
- Test: `server/src/routes/changes.test.ts` (new), `server/src/db.test.ts` (migration)

**Interfaces:**
- Consumes: Task 1.
- Schema: `round_diagrams.settled_json TEXT`; `coder_baselines(round_id, diagram_id, user_id, fingerprints_json TEXT NOT NULL, created_at, PK(round_id, diagram_id, user_id))`; `coder_checks(round_id, diagram_id, user_id, element_id, reference_json TEXT NOT NULL, checked_at, PK(round_id, diagram_id, user_id, element_id))`.
- `settled_json` written from `currentSnapshot` on create, add, re-add, relock.
- `changesFor(roundId, diagramId, userId): Change[]` helper (ensures settled + baseline lazily).
- `GET /api/rounds/:rid/diagrams/:did/changes` (active coders, via `layerFor`) → `{ changes: (Change & { code?: { supportType, category, subtype } })[] }`; `code` only on removed elements the caller coded.
- `POST /api/rounds/:rid/diagrams/:did/changes/:elementId/check` body `{ after: Fingerprint | null }` → 204; 409 `{ error: 'changed again' }` when the element's settled fingerprint (or absence) differs from `after`; 404 when no mark exists for it; logs `checkChange`.
- `summaryOf`: each diagram coder gains `uncheckedChanges: number` (0 unless the diagram's state is `coding`).

- [ ] Step 1: tests — migration adds columns/tables to an old DB; create round → settled set; unlock + edit (live ops) without relock → no changes; relock after editing a move's text → that coder sees `changed ['text']`; relock with no edit → []; Checked → mark gone, other coder's still there, round summary counts 0 vs 1; check with stale `after` → 409; removed move shows the caller's code; a coder added after a relock doesn't see that fix; re-added coder keeps baseline (fix made while removed is marked); non-coder GET → 403; review-started diagram → summary count 0.
- [ ] Step 2: run `cd server && npx vitest run src/routes/changes.test.ts src/db.test.ts` → FAIL
- [ ] Step 3: implement
- [ ] Step 4: run → PASS; then the whole server suite `npx vitest run --no-file-parallelism`
- [ ] Step 5: commit `feat(rounds): master change marks API`

### Task 3: Client data — API, store, poll, labels

**Files:**
- Modify: `src/api/rounds.ts` (types, `getChanges`, `checkChange`, `RoundDiagramCoder.uncheckedChanges`), `src/rounds/codingSync.ts` (start/stop the marks poll beside the practice poll), `src/components/Rounds/roundLabels.ts`
- Create: `src/rounds/masterChanges.ts`, `src/rounds/masterChanges.test.ts`
- Test: `src/components/Rounds/roundLabels.test.ts`

**Interfaces:**
- `useMasterChanges` zustand: `{ roundId, diagramId, changes: MasterChange[], byId: Map<string, MasterChange>, loaded }`; `startChangesPoll(roundId, diagramId)` (fetch now, every `CHANGES_POLL_MS = 15_000` while visible, on focus), `stopChangesPoll()`, `markChecked(change)` (optimistic remove, POST, refetch; on error toast via friendlyError and refetch).
- Labels: `changeTag(status)` → 'New' | 'Changed' | 'Removed'; `aspectLabel(aspect)` → 'Text' | 'Speaker' | 'Time' | 'Kind' | 'Attached to'; `changesButtonText(n)` → '1 change from the master' / 'N changes from the master'; `uncheckedLabel(n)` → '1 change not checked' / 'N changes not checked'; `uncheckedNames(d, round)`; `startReviewMessage(title, notSubmitted, unchecked = [])` adds `"Not everyone has checked the master's changes (names)."` sentence.
- `coderStatusLabel` unchanged; the round page appends `uncheckedLabel` when > 0.

- [ ] Step 1: tests — store: start fetches and fills byId; stale generation reply ignored after stop; markChecked removes optimistically and refetches; 409 keeps it after refetch. Labels: each function's exact strings, singular/plural.
- [ ] Step 2: run `npx vitest run src/rounds/masterChanges.test.ts src/components/Rounds/roundLabels.test.ts` → FAIL
- [ ] Step 3: implement
- [ ] Step 4: run → PASS
- [ ] Step 5: commit `feat(rounds): fetch and check master change marks`

### Task 4: Client UI — canvas marks, Properties, banner list, round page, Start review

**Files:**
- Create: `src/components/Canvas/shapes/ChangeMarks.tsx`, `src/components/Rounds/ChangeDetails.tsx`, `src/components/Rounds/ChangesList.tsx`, `src/components/Rounds/useChangeMarks.ts`
- Modify: `src/components/Canvas/Canvas.tsx` (render `<ChangeMarks elements={elements} />` beside `ReviewRings`), `src/components/Properties/PropertiesPanel.tsx` (ChangeDetails for a marked selected element, coding mode), `src/components/Rounds/RoundBanner.tsx` (CodingBar button opening ChangesList), `src/components/Rounds/RoundDetail.tsx` (unchecked label; Start review names), `RoundBanner.tsx` handleStartReview (unchecked names)
- Test: `src/components/Rounds/useChangeMarks.test.ts` (pure helper `visibleMarks(mode, isCoder, store, diagramId)`)

**Interfaces:**
- `useChangeMarks(): { changes, byId } | null` — null unless coding mode, the store follows this diagram, and loaded.
- ChangeMarks: amber (`theme.colors.warning`) dashed outline + tag text above each new/changed element; `name={REVIEW_RING_NAME}`, `listening={false}` (hidden from exports and thumbnails).
- ChangeDetails: tag, aspects, before → after for Text/Speaker/Time, "Attached to changed", **Checked** button.
- ChangesList: popover from the banner button; rows (tag, element text truncated, aspects); Go to (select + center, not for Removed); Checked. Removed rows show old text and "Your code: …" when present.

- [ ] Step 1: test `visibleMarks` (null outside coding, null for another diagram, list when loaded)
- [ ] Step 2: run → FAIL
- [ ] Step 3: implement components and wiring
- [ ] Step 4: `npx vitest run` (whole client), `npx tsc -b`, `npm run build` → all pass
- [ ] Step 5: commit `feat(rounds): show master change marks to coders`; REQUIREMENTS item 21 in the same commit
