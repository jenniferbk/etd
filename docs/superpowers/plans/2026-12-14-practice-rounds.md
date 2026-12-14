# Practice Rounds Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rounds started with "Start a practice round" let every coder see every other coder's codes, notes, and flags while coding; everything else works like a normal round, and Finalize labels its History version "Practice consensus: <name>".

**Architecture:** A `practice` flag on `coding_rounds`, set at creation and exposed on every round shape the client reads. A new read route serves all coders' layers for practice rounds only. The coding sync polls it into a small store that the Properties panel, the canvas rings, and the coding copy's Data view read.

**Tech Stack:** Express + better-sqlite3 + zod (server), React + Zustand + react-konva (client), ExcelJS export, Vitest + supertest.

**Spec:** docs/superpowers/specs/2026-12-14-practice-rounds-design.md

## Global Constraints

- Column: `coding_rounds.practice INTEGER NOT NULL DEFAULT 0`; added in `SCHEMA` and in `migrate()` via `PRAGMA table_info(coding_rounds)` + `ALTER TABLE`.
- Create body: optional `practice: boolean`, default `false`. Never changeable after creation (no PATCH support).
- Finalize label: practice → `Practice consensus: <round name>`; normal → `Consensus: <round name>` (unchanged).
- New route: `GET /api/rounds/:rid/diagrams/:did/codes` → `{ coders: ReviewState['coders'], codes: (LayerCode & { userId })[] }`, current moves only; any group member; normal round → 403 `{ error: 'not a practice round' }`.
- UI copy: button "Start a practice round"; dialog title "Start a practice round", confirm "Start practice round"; tag text "Practice"; coding banner `Practice round "<name>": everyone's codes are visible to the group.`; Rounds page description adds "In a practice round, coders see each other's codes while they code."
- Polling: every 5 s while `document.visibilityState === 'visible'`, plus on window focus and on coding-copy open; practice rounds in coding mode only. A normal round never calls `/codes`.
- Your own code in every comparison comes from the local canvas, never from the fetch.
- Export: file name `ETD round – <name> (practice) – <date>.xlsx`; last column "Round type" = "Practice" on every row; normal rounds unchanged.

## Review Focus

- A normal round's coder calls `/codes` directly: 403, and no client code path makes that call (assert the fetch mock is never called for a normal context).
- A coder removed from the practice round: still listed in Others, marked removed, with their codes (as in review).
- A move deleted during Unlock to fix: its codes don't appear in `/codes` or in Others.
- The poll's response arrives after the user switched diagrams or left coding: it is dropped (generation check, as `codingSync` already does).
- An existing database with rounds from before this change: migration adds the column, every existing round reads `practice: false`, and their finalize label stays `Consensus: …`.

---

### Task 1: Server — practice flag, finalize label, `/codes` route

**Files:**
- Modify: `server/src/db.ts` (SCHEMA + `migrate`)
- Modify: `server/src/rounds/db.ts` (`RoundRow.practice: number`)
- Modify: `server/src/routes/rounds.ts` (create schema, `summaryOf`, round context `current.practice` and `lastFinalized.practice`, my-coding items `practice`, finalize label, new route)
- Test: `server/src/routes/rounds.test.ts`, `server/src/routes/review.test.ts`, `server/src/db.test.ts`

**Interfaces:**
- Produces (JSON): `RoundSummary.practice: boolean`; `RoundContext.current.practice: boolean`; `RoundContext.lastFinalized.practice: boolean`; `MyCodingItem.practice: boolean`; `GET …/codes` as in Global Constraints.

- [ ] **Step 1: Failing tests**
  - `rounds.test.ts` › `creates a practice round; practice shows on summary, context, my-coding; defaults to false`: create with `practice: true` → body `practice: true`; list → `practice: true`; `GET /diagrams/:id/round` → `current.practice === true`; my-coding item `practice: true`; a round created without the field → `false`; `practice: 'yes'` → 400; `create` log detail has `practice: true`.
  - `review.test.ts` › `practice round: /codes shows every coder's codes during coding; normal round refuses`: in a practice round A and B code m1 (A flagged with note) → any member (`other`) GETs `/codes` → 200 with both coders and both codes (note + flag); outsider → 403; in a normal round → 403 `{ error: 'not a practice round' }`; a removed coder is listed `removed: true` with codes; a code on a move deleted by an unlock-to-fix edit is absent.
  - `review.test.ts` › `finalize labels a practice round's version "Practice consensus: <name>"`: History version label matches; `lastFinalized.practice === true`; normal round still `Consensus: Week 1`.
  - `db.test.ts` › `migrate adds coding_rounds.practice to an old database`: create the table without the column, open via `openDb`, column exists with default 0.
- [ ] **Step 2:** `cd server && npx vitest run src/routes/rounds.test.ts src/routes/review.test.ts src/db.test.ts` → new tests FAIL.
- [ ] **Step 3:** Implement. The `/codes` route reuses the review route's coder and code queries (extract a shared helper `layersOf(round, rd)` if it keeps both routes short).
- [ ] **Step 4:** Rerun → PASS; then `cd server && npx vitest run` and `npx tsc --noEmit -p .` → all pass.
- [ ] **Step 5:** Commit `feat(rounds): practice rounds on the server — flag, /codes, practice finalize label`.

### Task 2: Client — start a practice round, Practice tags, labels

**Files:**
- Modify: `src/api/rounds.ts` (types gain `practice`; `createRound(gid, body)` accepts `practice?: boolean`; `getRoundCodes(rid, did): Promise<{ coders: ReviewState['coders']; codes: (LayerCode & { userId: number })[] }>`)
- Modify: `src/components/Rounds/RoundsPage.tsx`, `StartRoundDialog.tsx` (`practice?: boolean` prop), `RoundDetail.tsx`, `MyCodingPage.tsx`, `RoundBanner.tsx` (all bars), `src/components/Workspace/PreviewBanner.tsx`
- Modify: `src/components/Rounds/roundLabels.ts` (`finalizeMessage(title, round, uncoded, practice = false)` uses the practice label; `practiceCodingText(roundName: string): string`)
- Test: `src/components/Rounds/roundLabels.test.ts`

**Interfaces:**
- Consumes: Task 1 JSON fields.
- Produces: `getRoundCodes`; a small `PracticeTag` component in `src/components/Rounds/PracticeTag.tsx` used by every tag location.

- [ ] **Step 1: Failing tests:** `finalizeMessage('Ep 4', 'Week 1', 0, true)` contains `("Practice consensus: Week 1")`; `practiceCodingText('Week 1')` equals `Practice round "Week 1": everyone's codes are visible to the group.`
- [ ] **Step 2:** `npx vitest run src/components/Rounds/roundLabels.test.ts` → FAIL.
- [ ] **Step 3:** Implement labels, API, the button (secondary style, left of "Start a round"), the dialog prop, and the tags. The restore warning in `PreviewBanner` says "Practice consensus" when `lastFinalized.practice`.
- [ ] **Step 4:** Rerun → PASS; `npx vitest run src/components/Rounds` and `npx tsc -b` → pass.
- [ ] **Step 5:** Commit `feat(rounds): Start a practice round button and Practice tags`.

### Task 3: Client — others' codes store and polling

**Files:**
- Create: `src/rounds/practiceCodes.ts` (Zustand store + polling)
- Modify: `src/rounds/codingSync.ts` (start/stop the practice poll with the coding copy)
- Test: `src/rounds/practiceCodes.test.ts`

**Interfaces:**
- Consumes: `getRoundCodes` (Task 2); `getOpenRoundContext()` for `current.practice`.
- Produces: `usePracticeCodes` store `{ roundId: number | null; diagramId: number | null; coders: ReviewState['coders']; byMove: Map<string, (LayerCode & { userId: number })[]> }` holding **other** coders only (the current user filtered out); `startPracticePoll(roundId: number, diagramId: number): void`; `stopPracticePoll(): void`.

- [ ] **Step 1: Failing tests** (fake timers, mocked API, as in `codingSync.test.ts`): fetches on start and every 5 s; skips while `document.visibilityState === 'hidden'`; refetches on window `focus`; excludes the current user's codes; drops a response that lands after `stopPracticePoll()` or a restart on another diagram; never fetches when `startPracticePoll` isn't called (codingSync calls it only when `current.practice`).
- [ ] **Step 2:** `npx vitest run src/rounds/practiceCodes.test.ts` → FAIL.
- [ ] **Step 3:** Implement; codingSync calls `startPracticePoll` in `start()` when the context says practice, and `stopPracticePoll` in `stop()`. A fetch error is silent (keep the last data; the next tick retries).
- [ ] **Step 4:** Rerun → PASS; `npx vitest run src/rounds` → pass.
- [ ] **Step 5:** Commit `feat(rounds): poll other coders' codes in a practice round`.

### Task 4: Client — show others' codes (Properties, canvas rings, Data view)

**Files:**
- Create: `src/components/Rounds/OthersCodes.tsx` (Properties list)
- Create: `src/rounds/practiceAgreement.ts` (`practiceAgreement(elements: readonly DiagramElement[], others: Map<string, (LayerCode & { userId: number })[]>, coders: ReviewState['coders'], cb: Codebook | null): MoveAgreement[]`) and `othersCellText(moves: { label: string; moveId: string }[], ...): string`
- Modify: `src/components/Properties/PropertiesPanel.tsx` (render `OthersCodes` under `CodingNoteFields` when practice)
- Modify: `src/components/Canvas/shapes/ReviewRings.tsx` (in coding mode of a practice round, rings come from `practiceAgreement`)
- Modify: `src/components/DataView/DataView.tsx` / `DataGrid.tsx` (an optional extra trailing column, passed only by the coding copy of a practice round; `DATA_COLUMNS` and the workbook export unchanged)
- Test: `src/rounds/practiceAgreement.test.ts`

**Interfaces:**
- Consumes: `usePracticeCodes` (Task 3); `resolveCode`, `agreementFor`, `MoveAgreement` from `src/rounds/agreement.ts`; `RING_COLOR` from `reviewRows.ts`.

- [ ] **Step 1: Failing tests:** `practiceAgreement` — you Question/cat-a + other coder Question/cat-a → `agreed`; you Question + other Other → `disagreed` split `type`; both Action / other has no row → `none`; a removed coder's codes are left out of agreement (as `codesDiagram` does for review). `othersCellText` for a row with a Question move Q1 and an Other move O1 → `"Q1 — Ana: Question · Explanation; Ben: Other ⚑ | O1 — Ana: Action"` (labels resolved through the codebook; ⚑ for flagged).
- [ ] **Step 2:** `npx vitest run src/rounds/practiceAgreement.test.ts` → FAIL.
- [ ] **Step 3:** Implement the helpers, then the three views. Properties: one line per other coder (name, Type · Category · Kind, ⚑ when flagged, note beneath; "Action (not coded)" when no row; removed coders marked "(removed)"). Data view: cell text from `othersCellText`, full notes in the cell's `title`.
- [ ] **Step 4:** Rerun → PASS; `npx vitest run`, `npx tsc -b`, `npm run build` → pass (lint: no new problems in touched files).
- [ ] **Step 5:** Commit `feat(rounds): show other coders' codes while coding a practice round`.

### Task 5: Export marking and docs

**Files:**
- Modify: `src/rounds/roundExport.ts` (`roundExportFileName(roundName, date, practice = false)`; last column "Round type"), `src/api/rounds.ts` (`RoundExport.round.practice`), `server/src/routes/rounds.ts` (export includes `round.practice`)
- Modify: `docs/REQUIREMENTS.md` item 18, `server/README.md` "Coding rounds"
- Test: `src/rounds/roundExport.test.ts`, `server/src/routes/review.test.ts` (export body has `round.practice`)

- [ ] **Step 1: Failing tests:** `roundExportFileName('Week 1', new Date(2026, 11, 14), true)` → `ETD round – Week 1 (practice) – 2026-12-14.xlsx`; practice workbook's last header cell is `Round type` and every data row's last cell is `Practice`; a normal workbook has no `Round type` column.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** full client + server suites, `npm run build` → pass.
- [ ] **Step 5:** Update the two docs; commit `feat(rounds): mark practice rounds in exports; docs`.

### Finish

- [ ] Whole-branch review by a fresh reviewer; fix findings.
- [ ] Merge to `main` and push (the lab Mac deploys from `main`).
