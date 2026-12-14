# Delete an empty round — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Delete a round once no diagram is left in it. **Spec:** docs/superpowers/specs/2026-12-14-delete-empty-round-design.md

## Global Constraints
- Route `DELETE /api/rounds/:rid` → 204; 409 `{ error: 'round still has diagrams' }`; deleted rounds 404 `round not found` everywhere and absent from the list.
- Columns `coding_rounds.deleted_at TEXT`, `deleted_by INTEGER`; log action `delete`.
- Confirm copy as in the spec; toast `Deleted <name>.`

## Review Focus
- A round whose only diagram was finalized: 409 (finalized is not removed).
- A deleted round's diagram can join a new round (it was removed already).
- My coding and the header badge never list a deleted round's diagrams (they are all removed already).
- Two deletes at once: the second gets 404, one log entry.
- Old database: migration adds the columns, existing rounds stay listed.

### Task 1: Server
Files: `server/src/db.ts`, `server/src/rounds/db.ts` (RoundRow fields, `'delete'` action), `server/src/routes/rounds.ts`; Test: `server/src/routes/rounds.test.ts`, `server/src/db.test.ts`.
- [ ] Failing tests: `deletes a round with no diagrams left; it leaves the list and 404s; logged`; `refuses to delete a round that still has a diagram in coding, review, or finalized (409)`; `a second delete is 404`; `migrate adds coding_rounds.deleted_at and deleted_by`.
- [ ] Implement (`roundForMember` treats `deleted_at IS NOT NULL` as not found; list filters it). Full server suite + tsc. Commit.

### Task 2: Client
Files: `src/api/rounds.ts` (`deleteRound(rid: number): Promise<void>`), `src/components/Rounds/roundLabels.ts` (`deleteRoundMessage(name: string): string`, `canDeleteRound(round: RoundSummary): boolean`), `src/components/Rounds/RoundDetail.tsx`, `src/components/Rounds/RoundsPage.tsx` (back to list after delete); Test: `roundLabels.test.ts`.
- [ ] Failing tests for the message and for `canDeleteRound` (true with no diagrams or all removed; false with any coding/review/finalized diagram).
- [ ] Implement; `npx vitest run`, `npx tsc -b`, `npm run build`. Update REQUIREMENTS item 18 and server/README "Coding rounds". Commit.
