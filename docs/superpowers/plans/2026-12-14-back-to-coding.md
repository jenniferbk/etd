# Back to coding Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let any group member send a diagram whose review has started back to coding, keeping coders' codes and clearing submissions and consensus picks.

**Architecture:** One new server route beside Start review in `server/src/routes/rounds.ts`, one API client function, and a confirm-then-call button in the review banner and the round page. Open clients follow through the existing live `round` event.

**Tech Stack:** Express + better-sqlite3 (server), React + Zustand (client), Vitest + supertest.

**Spec:** docs/superpowers/specs/2026-12-14-back-to-coding-design.md

## Global Constraints

- Round log action name: `backToCoding`.
- Route: `DELETE /api/rounds/:rid/diagrams/:did/review`; 204 on success; 409 `{ error: 'diagram is not in review', diagramId }` otherwise.
- Confirmation copy: "Send {title} back to coding? Everyone's codes stay and can be changed again. Submissions and consensus picks are cleared; discussion notes stay on the diagram."
- The lock state (`unlocked_by`, `unlocked_at`) is untouched.

## Review Focus

- Two members click Back to coding at once: the second gets 409, not a 500, and the log has one entry.
- A coder edits a code right after Back to coding: PUT my-codes succeeds (layer unfrozen).
- Review started again after Back to coding: review shows no old consensus picks and no submissions.
- Back to coding on a finalized or removed diagram: 409, nothing changes.
- A coder removed before the review keeps their codes; nothing about coders changes.

---

### Task 1: Server route

**Files:**
- Modify: `server/src/rounds/db.ts` (add `'backToCoding'` to `RoundAction`)
- Modify: `server/src/routes/rounds.ts` (new route after `POST .../review`)
- Test: `server/src/routes/review.test.ts` (add `backToCoding` helper and tests)

**Interfaces:**
- Produces: `DELETE /api/rounds/:rid/diagrams/:did/review` → 204.

- [ ] **Step 1: Write failing tests** in `review.test.ts`:
  - `back to coding keeps codes, clears submissions and consensus, logs what it cleared`: A and B code m1, A submits, start review, consensus on m1; `backToCoding(other.token)` → 204; `coderRows()` unchanged; `consensusRows()` → `[]`; GET review → 403 `review has not started`; A's PUT my-codes → 204; `logRows('backToCoding')` → one row by `other.id` with `detail.submissions` holding A's user id and `detail.consensus` holding the m1 pick, and `detail.reviewStartedBy` equal to the starter's id.
  - `back to coding is refused outside review (409) and for non-members (403)`: in coding → 409; after finalize → 409; outsider → 403; a second call after a successful one → 409.
- [ ] **Step 2:** Run `cd server && npx vitest run src/routes/review.test.ts`. Expected: new tests FAIL (404 from the route).
- [ ] **Step 3: Implement the route** using `roundDiagramFor` and `mutate`; re-read the row inside the transaction and throw `RoundError(409, …)` unless `diagramState` is `review`; collect submissions and consensus rows, delete them, null the two review columns, `writeRoundLog(…, 'backToCoding', { reviewStartedAt, reviewStartedBy, submissions, consensus })`; then `live.notify(did, 'round', {})`.
- [ ] **Step 4:** Rerun; expected PASS. Run the whole server suite: `cd server && npx vitest run`.
- [ ] **Step 5: Commit** `feat(rounds): back to coding — undo Start review, keeping codes`.

### Task 2: Client button and docs

**Files:**
- Modify: `src/api/rounds.ts` (`backToCoding(rid: number, did: number): Promise<void>`)
- Modify: `src/components/Rounds/roundLabels.ts` (`backToCodingMessage(title: string): string`, copy from Global Constraints)
- Test: `src/components/Rounds/roundLabels.test.ts`
- Modify: `src/components/Rounds/RoundBanner.tsx` (ReviewBar, open review only, beside Finalize)
- Modify: `src/components/Rounds/RoundDetail.tsx` (row action when `d.state === 'review'`)
- Modify: `docs/REQUIREMENTS.md` item 18, `server/README.md` "Coding rounds"

- [ ] **Step 1:** Test `backToCodingMessage('Episode 4')` equals the exact copy. Run `npx vitest run src/components/Rounds/roundLabels.test.ts`; expected FAIL.
- [ ] **Step 2:** Implement the function and API call; add both buttons with `confirmAsync({ title: 'Back to coding', message, confirmLabel: 'Back to coding', variant: 'destructive' })`, then reload round context (banner) or `onChanged` (round page).
- [ ] **Step 3:** `npx vitest run`, `npm run typecheck`, `npm run lint`, `npm run build`: all pass.
- [ ] **Step 4:** Update the two docs. Commit `feat(rounds): Back to coding button in review banner and round page`.
