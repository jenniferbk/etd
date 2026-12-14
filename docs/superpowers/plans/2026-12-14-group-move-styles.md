# Responsive-move look for every diagram — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** New diagrams get dashed-ellipse responsive moves (Action cream, Question/Other white), and Element styles can apply its type styles to every diagram in the group.

**Architecture:** Change `createCurrentDefaults()`; add `POST /api/groups/:id/element-styles` beside the group data apply route; add a confirm-then-call button to the Settings modal for library diagrams.

**Tech Stack:** React + Zustand, Express + zod + better-sqlite3, Vitest + supertest.

**Spec:** docs/superpowers/specs/2026-12-14-group-move-styles-design.md

## Global Constraints

- Defaults: action `{ borderStyle: 'dashed', borderShape: 'ellipse', backgroundColor: '#FFF8DC' }`; question and other `{ borderStyle: 'dashed', borderShape: 'ellipse', backgroundColor: '#FFFFFF' }`; labels unchanged; argument types unchanged; `createV1_2_MigrationDefaults` unchanged.
- Version label: `Element styles applied`.
- Response: `{ updated: number, skipped: number }`.
- Keeps `subtypes` and `categories` of each diagram's `styleConfig`; replaces only `argumentTypes` and `supportTypes`.
- Skips trashed diagrams (not counted) and diagrams whose two type maps already match (counted in `skipped`).
- Confirmation copy: "Apply these element styles to all N diagrams in <group>? Each diagram gets a History version labeled 'Element styles applied'. Kind styles and the codebook are not changed."

## Review Focus

- A diagram whose stored `styleConfig` is `{}` or missing fields: the route writes a full `argumentTypes`/`supportTypes` and keeps whatever else is there.
- A diagram open in a live room while styles are applied: open editors receive the change (applyAndSave path).
- A diagram locked in a coding round: the change is accepted (set ops are allowed under the lock).
- Malformed body (a missing type, a bad shape value): 400 and nothing written.
- The Settings modal used on a local (unsaved, non-library) diagram: no Apply-to-all button.

---

### Task 1: New defaults

**Files:** Modify `src/utils/styleConfigDefaults.ts`; Test: `src/utils/styleConfigDefaults.test.ts` (create if absent)

- [ ] Failing test `current defaults draw responsive moves as dashed ellipses; Action cream, Question and Other white` asserting the three support type styles exactly as in Global Constraints, and `createV1_2_MigrationDefaults().supportTypes.question.backgroundColor === '#E0FFFF'` (frozen).
- [ ] Run `npx vitest run src/utils/styleConfigDefaults.test.ts` → FAIL; change the defaults; rerun → PASS; `npx vitest run src/utils src/components/Settings` → PASS (update any test that pinned the old defaults, with a ledger ruling).
- [ ] Commit `feat(style): responsive moves default to dashed ellipses; uncoded Action cream`.

### Task 2: Server route

**Files:** Modify `server/src/routes/diagrams.ts`; Test: `server/src/routes/groupData.test.ts`

**Interfaces:** Produces `POST /api/groups/:id/element-styles` body `{ argumentTypes: Record<ArgumentType, TypeStyle>, supportTypes: Record<SupportType, TypeStyle> }` → `{ updated, skipped }`.

- [ ] Failing tests: `element-styles replaces type styles on every non-trashed diagram, keeps kinds and categories, one labeled version each`; `element-styles skips diagrams that already match`; `element-styles validates the body (400) and refuses non-members (403)`; `element-styles applies to a diagram locked in a coding round`.
- [ ] Run → FAIL; implement (zod `TypeStyle` schema: label string, borderStyle enum solid|dashed|dotted, borderShape enum rectangle|rounded|ellipse, backgroundColor `/^#[0-9A-Fa-f]{6}$/`); rerun → PASS; full server suite + `npx tsc --noEmit -p .`.
- [ ] Commit `feat(style): apply element styles to every diagram in a group`.

### Task 3: Button

**Files:** Modify `src/components/Settings/SettingsModal.tsx`; Create `src/api/elementStyles.ts` (`applyElementStylesToGroup(groupId, { argumentTypes, supportTypes }): Promise<{ updated: number; skipped: number }>`), `src/components/Settings/applyAllLabels.ts` (`applyAllMessage(count: number, group: string): string`); Test: `src/components/Settings/applyAllLabels.test.ts`

- [ ] Failing test for `applyAllMessage(12, 'COMS')` = the Global Constraints copy with N=12 and group COMS.
- [ ] Implement; button "Apply to every diagram in the group…" in the modal footer when `useCloudStore` has a `diagramId` and `groupId` and the user is signed in. On confirm: apply locally (`replaceStyleConfig(workingConfig)`), call the API with the working type styles, toast `Updated N diagrams.` (skipped noted when > 0). N comes from the group's diagram count (`listDiagrams`/workspace store; builder's choice of the existing source).
- [ ] `npx vitest run`, `npx tsc -b`, `npm run build` → pass. Update REQUIREMENTS.md (style settings section) with the new defaults and the button. Commit `feat(style): Apply to every diagram in the group button`.
