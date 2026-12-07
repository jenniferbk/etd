# Phase 1: Category-First Coding, One Picker, and View Jumps — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Categories become first-class codebook entries; a move can be coded Type → Category → Kind (category-only allowed) with one shared picker in the Data view, Properties panel, right-click menu, and Palette; "Subtype" reads "Kind" everywhere; Excel round-trips categories; and right-click jumps connect Data view rows and diagram elements.

**Architecture:** The server gains a `codebook_categories` table, and kinds point at a category id. The client mirrors categories into `styleConfig.categories` (as it already mirrors kinds into `styleConfig.subtypes`), so the canvas and local files read one *vocabulary* from styleConfig while the Data view reads it from the codebook. All Type/Category/Kind rules live in one pure module (`src/data/vocabulary.ts`, `nextCode`) used by every picker, the grid, and the import. Moves store a category id in a new optional `category` field beside `subtype`; when a move has a kind, the kind's category wins at read time.

**Tech Stack:** React 19 + TypeScript, Zustand, Konva, Vitest (frontend at repo root, `npm test`); Express + better-sqlite3 + zod, Vitest (`server/`, `cd server && npm test`); exceljs 4.4.0 (pinned).

**Spec:** `docs/superpowers/specs/2026-12-07-coding-rounds-design.md` §4, §5, §6 (phase 1 only). Coding rounds (§3) are a separate, later plan.

## Global Constraints

- UI text says **"responsive move"** (never "support move" / "responsive action") and **"Kind"** (never "Subtype"/"subtype") in every user-visible string. Internal names (`subtype`, `SupportElement`, `supportType`) do not change.
- Type labels: **Action / Question / Other**. "Action" = not yet typed; an `action` move never has a category or kind.
- **When a move has a kind, the kind's category wins.** A move coded to category only keeps its stored category.
- **No category merging.** Categories: add, rename, retire only, with the same change log as kinds.
- A category whose type doesn't match the move's type is **flagged, never silently retyped** (same as kinds today).
- Save format: bump `SAVE_SCHEMA_VERSION` from `'1.10'` to `'1.11'` (`src/utils/schema.ts`); the new move field is additive and optional.
- Excel: **plain** dropdowns only (no `INDIRECT`, no dependent lists). Bump `META_FORMAT` from `1` to `2`; older workbooks are rejected with the existing "made by a different version of ETD" message.
- The COMS server auto-pulls `main` every 15 minutes: every DB migration must be **additive and idempotent**, and the codebook API must stay **backward compatible** (an old browser tab that still sends `category: "<label>"` on add/patch kind must keep working; responses keep the kind's `category` label).
- Data view, Export/Import, and the codebook editor remain library-only (hidden when signed out), as today.
- Verification commands: frontend `npx tsc -b && npm test` and `npm run lint` (baseline ~17 existing problems: no new ones); server `cd server && npx tsc --noEmit && npm test`.

## Review Focus

1. **Kind changed in Excel, Category cell left as exported:** the kind applies and the category follows it; nothing is skipped. (Task 7 test `kind change alone carries its category`.)
2. **Moves saved before this change** (kind, no stored category): the category shows from the kind in the grid, the picker, and the export. (Task 2 `resolveMoveCategory` tests; Task 5 buildRows test.)
3. **A kind moved to another category in the codebook:** its moves follow; category-only moves don't move. (Task 2 test.)
4. **A local file with no `styleConfig.categories`:** the picker hides the Category step and kinds work as before. (Task 3 test `no categories → category step hidden`.)
5. **"Show in Data view" on an element whose row is hidden by a filter, a folded qualifier, or an unlinked move:** it lands on the right row, and the filter is cleared with a notice. (Task 8 `rowIndexForElement` tests + DataView behavior step.)

---

### Task 1: Server — categories in the codebook

**Files:**
- Create: `server/src/codebookCategories.ts`
- Modify: `server/src/db.ts` (SCHEMA + `migrate`), `server/src/routes/codebook.ts`, `server/scripts/seed-codebook.ts`
- Test: `server/src/routes/codebook.test.ts`, `server/src/db.test.ts`

**Interfaces:**
- Produces (HTTP, all under `/api/groups/:id/codebook`):
  - `GET` → `{ kinds: Kind[], categories: Category[] }` where `Kind = { id, label, category /*label, joined*/, categoryId, type, status, mergedInto: string|null, position }` and `Category = { id, label, type: 'question'|'other', status: 'active'|'retired', position }`.
  - `POST /categories` body `{ label, type }` → `Category` (409 `'category label already in use'` if the label is taken within that type, case-insensitive).
  - `PATCH /categories/:catId` body `{ label?, status? }` → `Category` (404 `'category not found'`; 409 on a duplicate label).
  - `POST /kinds` and `POST /init` kinds, and `PATCH /kinds/:kindId`: accept **either** `categoryId` **or** `category` (label). A label is found-or-created within the kind's type. `categoryId` must exist and match the kind's type (400 `'category type does not match kind type'`). PATCH `type` without a category moves the kind to the same-label category in the new type (found-or-created).
  - Log actions add `'addCategory' | 'updateCategory'` (with `kind_id` holding the category id).
- Produces (TS): `ensureCategory(db: Db, groupId: number, type: 'question'|'other', label: string): string` (returns the category id; creates at the next position if missing) in `server/src/codebookCategories.ts`.

- [ ] **Step 1: Write failing tests** in `codebook.test.ts`, using the existing helpers in `server/test/helpers.ts`:
  - `GET returns categories and each kind's categoryId and category label`
  - `adding a kind with a category label creates the category once, per type` (two kinds with `category: 'Directing'`, type `other` → one category; the same label with type `question` → a second category)
  - `POST /categories rejects a duplicate label in the same type (409) but allows it in the other type`
  - `renaming a category changes every kind's category label in GET`
  - `retiring a category sets status retired and logs updateCategory`
  - `PATCH kind with categoryId of the other type → 400`
  - `PATCH kind type without category moves it to the same-label category of the new type`
- [ ] **Step 2: Write a failing migration test** in `db.test.ts`: `migrate gives existing kinds category rows`. Create a DB with the *old* schema shape (codebook_kinds with text `category`, no `category_id`), insert kinds `{other, 'Directing'} ×2` and `{question, 'Requesting an idea'}`, call `openDb`, and assert 2 category rows, both `other` kinds share one `category_id`, and that running `openDb` again creates no more rows.
- [ ] **Step 3: Run** `cd server && npx vitest run src/routes/codebook.test.ts src/db.test.ts` → the new tests FAIL.
- [ ] **Step 4: Implement.**
  - SCHEMA: `CREATE TABLE IF NOT EXISTS codebook_categories (group_id INTEGER NOT NULL REFERENCES groups(id), id TEXT NOT NULL, label TEXT NOT NULL, type TEXT NOT NULL CHECK (type IN ('question','other')), status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','retired')), position INTEGER NOT NULL, PRIMARY KEY (group_id, id))`.
  - `migrate`: add `codebook_kinds.category_id TEXT` if missing. Then, for every kind with a NULL `category_id`, set it to `ensureCategory(db, group_id, type, category)` in one transaction. Category ids come from `randomUUID()`.
  - The legacy `codebook_kinds.category` text column stays (NOT NULL). Write the label into it on insert or update, but **always read the label through a JOIN** on `codebook_categories`.
  - Seed script: set `category_id` through `ensureCategory` wherever it inserts or updates a kind.
- [ ] **Step 5: Run** `cd server && npx tsc --noEmit && npm test` → all PASS.
- [ ] **Step 6: Commit** `feat(server): categories as codebook entries (add, rename, retire), kinds reference category ids`.

### Task 2: Client codebook model and mirror

**Files:**
- Modify: `src/data/types.ts`, `src/data/codebook.ts`, `src/api/codebook.ts`, `src/store/codebookStore.ts`, `src/types/styleConfig.ts`
- Test: `src/data/codebook.test.ts`, `src/data/mirrorSync.test.ts`

**Interfaces:**
- Produces (types, `src/data/types.ts`):
  - `CodebookCategory { id: string; label: string; type: KindType; status: 'active'|'retired'; position: number }`
  - `CodebookKind` gains `categoryId: string` (its `category: string` stays the label)
  - `Codebook` gains `categories: CodebookCategory[]`
  - `ResolvedKind` gains `categoryId: string`
  - `ResolvedCategory { id: string; label: string; type: KindType; retired: boolean; missing: boolean }`
- Produces (types, `src/types/styleConfig.ts`): `StyleCategory { id: string; label: string; type: 'question'|'other'; retired?: true }`; `StyleConfig.categories?: StyleCategory[]`; `Subtype.categoryId?: string`.
- Produces (functions, `src/data/codebook.ts`):
  - `resolveCategory(cb: Codebook, id: string): ResolvedCategory`
  - `activeCategories(cb: Codebook, type: KindType): CodebookCategory[]` (sorted by position)
  - `findCategoryByLabel(cb: Codebook, label: string, type?: KindType): CodebookCategory | undefined`
  - `resolveMoveCategory(cb: Codebook, move: { subtype?: string; category?: string }): ResolvedCategory | undefined`: the kind's category if there is a kind, else the stored category, else undefined.
  - `mirrorIntoStyleConfig` also writes `styleConfig.categories` and each `Subtype.categoryId`.
- Produces (api/store): `getCodebook` → `{ kinds, categories }`; `addCategory(groupId, {label, type})`; `updateCategory(groupId, id, {label?, status?})`; `addKind`/`updateKind` bodies accept `categoryId?` as well as `category?`. Store actions `addCategory` and `updateCategory` refresh like the kind actions. `ensure` keeps sending `category: '[uncategorized]'` (the server finds or creates it).

- [ ] **Step 1: Write failing tests** in `codebook.test.ts`:
  - `resolveMoveCategory: kind's category wins over a stored category`
  - `resolveMoveCategory: category-only move returns its stored category`
  - `resolveMoveCategory: old move with kind and no category resolves from the kind`
  - `resolveMoveCategory: after a kind is moved to another category, its moves follow` (rebuild the codebook with the kind's `categoryId` changed)
  - `resolveMoveCategory: merged kind resolves to the survivor's category`
  - `activeCategories excludes retired and sorts by position`
  - `mirrorIntoStyleConfig writes categories and subtype categoryId, and returns the same object when unchanged`
- [ ] **Step 2: Run** `npx vitest run src/data/codebook.test.ts` → FAIL.
- [ ] **Step 3: Implement** the types, functions, api, and store above. Every existing `Codebook` literal in tests and fixtures needs `categories` (keep `tsc -b` green).
- [ ] **Step 4: Run** `npx tsc -b && npx vitest run src/data` → PASS.
- [ ] **Step 5: Commit** `feat(data): categories in the client codebook and the styleConfig mirror`.

### Task 3: The vocabulary and `nextCode` rules; the move's category field

**Files:**
- Create: `src/data/vocabulary.ts`, `src/data/vocabulary.test.ts`
- Modify: `src/types/elements.ts` (`SupportElement.category?: string`), `src/utils/schema.ts` (`'1.11'`), `src/store/diagramStore.ts`
- Test: `src/store/diagramStore.test.ts`

**Interfaces:**
- Produces (`src/data/vocabulary.ts`):
  ```ts
  export interface VocabKind { id: string; label: string; type: KindType; categoryId?: string; retired: boolean }
  export interface Vocabulary { categories: StyleCategory[]; kinds: VocabKind[] }
  export interface MoveCode { supportType: SupportType; category?: string; subtype?: string }
  export type CodeChange = { type: SupportType } | { category: string | null } | { kind: string | null };
  export interface PickerOption { value: string; label: string; group?: string; disabled?: boolean }
  export function vocabularyFromStyleConfig(sc: StyleConfig): Vocabulary
  export function vocabularyFromCodebook(cb: Codebook): Vocabulary
  export function hasCategories(v: Vocabulary, type: KindType): boolean
  export function effectiveCategory(code: MoveCode, v: Vocabulary): string | undefined
  export function nextCode(cur: MoveCode, change: CodeChange, v: Vocabulary): MoveCode
  export function categoryChoices(v: Vocabulary, type: KindType, currentId?: string): PickerOption[]
  export function kindChoices(v: Vocabulary, type: KindType, categoryId: string | undefined, currentId?: string): PickerOption[]
  ```
- `nextCode` rules (spec §4.2):
  - Same type → unchanged. A different type → `{ supportType }` with no category or kind. `action` never carries either.
  - Category set → set it, and clear the kind unless the kind's `categoryId` equals the new category. Category `null` → clear both.
  - Kind set → `subtype` = kind, `category` = the kind's `categoryId` (left as is if the kind has none). Kind `null` → clear the kind and keep the category.
- Choice lists:
  - `kindChoices` with a `categoryId` lists only that category's active kinds.
  - Without a `categoryId`, it lists all active kinds of the type, with `group` = the category label (kinds with no category get group `''`).
  - Both functions append the current value if it is retired, missing, or of the wrong type, labelled `"<label> (retired|not in codebook|type mismatch)"`. A first option `{ value: '', label: '—' }` is always present.
- Produces (store): `setMoveCode(id: string, code: MoveCode): void` on the diagram store. It writes `supportType`, `category`, and `subtype` (absent fields are removed) through the same path `changeSupportType` uses, so undo and live sync behave the same.

- [ ] **Step 1: Write failing tests** in `vocabulary.test.ts`:
  - `nextCode: changing type clears category and kind`
  - `nextCode: same type is a no-op`
  - `nextCode: to action never keeps category or kind`
  - `nextCode: picking a category keeps a kind that belongs to it, clears one that doesn't`
  - `nextCode: picking a kind sets its category`
  - `nextCode: clearing the kind keeps the category (category-only code)`
  - `nextCode: clearing the category clears the kind`
  - `kindChoices without a category groups by category label`
  - `kindChoices with a category lists only its kinds`
  - `choices append a retired current value with "(retired)"`
  - `no categories → category step hidden` (`hasCategories` is false for `vocabularyFromStyleConfig` of a config with no `categories`, and `kindChoices` with no category returns every kind with group `''`)
- [ ] **Step 2: Write failing test** in `diagramStore.test.ts`: `setMoveCode writes category and subtype, and removes them when absent`.
- [ ] **Step 3: Run** `npx vitest run src/data/vocabulary.test.ts src/store/diagramStore.test.ts` → FAIL.
- [ ] **Step 4: Implement** the module, the field, the schema bump, and `setMoveCode`.
- [ ] **Step 5: Run** `npx tsc -b && npm test` → PASS.
- [ ] **Step 6: Commit** `feat: Type → Category → Kind rules (nextCode) and a category field on moves`.

### Task 4: One picker on the canvas, and the "Kind" wording

**Files:**
- Create: `src/components/Properties/CodePicker.tsx`, `src/components/Canvas/CodeMovePopover.tsx`
- Modify:
  - `src/components/Properties/PropertiesPanel.tsx`
  - `src/components/Canvas/ContextMenu.tsx`, `src/components/Canvas/Canvas.tsx`
  - `src/components/Palette/Palette.tsx`
  - `src/components/Settings/SettingsSidebar.tsx`, `SettingsModal.tsx`, `SubtypeListEditor.tsx`
  - `src/components/Canvas/shapes/SupportShape.tsx`, `TeacherSupportShape.tsx`
  - `src/components/Toolbar/AboutModal.tsx`

**Interfaces:**
- Consumes: `Vocabulary`, `MoveCode`, `nextCode`, `categoryChoices`, `kindChoices`, `hasCategories`, `vocabularyFromStyleConfig` (Task 3), `setMoveCode` (Task 3).
- Produces: `CodePicker({ vocabulary, code, onChange }: { vocabulary: Vocabulary; code: MoveCode; onChange: (next: MoveCode) => void })`. It renders three labelled selects: **Type**, **Category** (hidden when `!hasCategories` for the type, or when the type is `action`), and **Kind** (hidden for `action`). Grouped options render as `<optgroup>`.
- Produces: `CodeMovePopover({ elementId, x, y, onClose })`. It shows `CodePicker` for that move at the cursor and closes on Escape or an outside click.

- [ ] **Step 1: Properties panel.** For a responsive move, replace the Type select and the "Subtype" block with `<CodePicker vocabulary={vocabularyFromStyleConfig(styleConfig)} code={{supportType, category, subtype}} onChange={(c) => setMoveCode(id, c)} />`. Keep Contributor and Associated with. The argument element's "Convert → To responsive move…" select now lists only Action / Question / Other; the move is coded with the picker after converting.
- [ ] **Step 2: Right-click.** For `elementType === 'support'`, replace the within-group support-type list in `ContextMenu` with one item, **"Code move…"**. It calls a new `onCodeMove` prop; Canvas opens `CodeMovePopover` at the menu's position. Cross-group conversion (argument ↔ responsive move) stays.
- [ ] **Step 3: Palette.** Build the question and other kind selects from `kindChoices(vocab, type, undefined)`, grouped by category. `"(no subtype)"` becomes `"(no kind)"`. A placed move with a kind also gets `category` = that kind's `categoryId`.
- [ ] **Step 4: Wording.** Change every user-visible "subtype"/"Subtype" to "kind"/"Kind":
  - Settings sidebar: "Subtypes" → "Kinds"; "<Type> subtypes" → "<Type> kinds".
  - `SubtypeListEditor`: "New subtype" → "New kind", and its help text.
  - `SettingsModal` reset confirmation.
  - Shapes: `'[deleted subtype]'` → `'[deleted kind]'`.
  - Properties: `[Deleted Subtype — pick a new one]` → `[Deleted kind — pick a new one]`.
  - AboutModal sentence.
- [ ] **Step 5: Verify wording.** Run `grep -rnE "['\">][^'\"<>]*[Ss]ubtype[^'\"<>]*['\"<]" src/components --include=*.tsx | grep -v "SupportSubtype\|Subtype\b\s*[,>)]"`. Expected: no user-visible strings. Identifiers are fine.
- [ ] **Step 6: Run** `npx tsc -b && npm test && npm run lint` → PASS, with no new lint problems.
- [ ] **Step 7: Browser check** with Playwright against `npm run dev`. Open a library diagram, select a move, and code it Question → a category → a kind in Properties; the canvas label updates. Right-click a move → **Code move…** → set category only; Properties shows the category with no kind. Change Type → Category and Kind clear. Load a local JSON file with no categories → Properties shows Type and Kind only.
- [ ] **Step 8: Commit** `feat(ui): one Type → Category → Kind picker on the canvas; "Kind" replaces "Subtype"`.

### Task 5: Data view — Category before Kind, editable Category

**Files:**
- Modify:
  - `src/data/columns.ts`, `src/data/types.ts` (`MoveCell.category?: ResolvedCategory`; `ComponentCell.qualifierIds: string[]`), `src/data/buildRows.ts`
  - `src/data/edits.ts`, `src/data/groupView.ts`
  - `src/components/DataView/DataGrid.tsx`, `cells.tsx` (`SelectOption.group?: string`; `SelectEditor` renders optgroups), `DataToolbar.tsx`
- Test: `src/data/buildRows.test.ts`, `src/data/edits.test.ts`, `src/data/groupView.test.ts`

**Interfaces:**
- Consumes: `vocabularyFromCodebook`, `nextCode`, `categoryChoices`, `kindChoices` (Task 3); `resolveMoveCategory`, `resolveCategory` (Task 2).
- Produces (`edits.ts`):
  - `moveType` now also clears `category`.
  - New `{ kind: 'moveCategory'; moveId: string; categoryId: string | null; clearKind: boolean }`: no op on an `action` move; otherwise patch `category`, plus `subtype: null` when `clearKind`.
  - `moveKind` gains an optional `categoryId?: string | null`; when present, `category` is patched too.
- Produces (`groupView.ts`): `GroupFilter.category` is replaced by `categoryId?: string`. It matches `m.category?.id`, so two categories with the same label in different types stay distinct.
- Column order: in every move group, Category comes **before** Kind. Untyped: Move, By, Type, Category, Kind. Question/Other: Move, By, Category, Kind.

- [ ] **Step 1: Write failing tests:**
  - buildRows: `a move's category resolves from its kind, or from its stored category when it has no kind`.
  - buildRows: `ComponentCell.qualifierIds lists the folded qualifiers`.
  - edits: `moveType clears category`; `moveCategory with clearKind patches both`; `moveCategory on an action move gives no op`; `moveKind with categoryId patches category`.
  - groupView: `categoryId filter keeps groups with a move in that category`.
- [ ] **Step 2: Run** `npx vitest run src/data` → FAIL.
- [ ] **Step 3: Implement the data layer.** Reorder the columns, resolve `MoveCell.category` with `resolveMoveCategory`, add the edits, and switch the filter to `categoryId`.
- [ ] **Step 4: Implement the grid cells** through `vocabularyFromCodebook(codebook)` and `nextCode`:
  - **Untyped Category** (after a Type is picked, which is pending as today): options `categoryChoices(v, pending)`. Commit sends `[moveType, moveCategory{categoryId, clearKind:false}]`. Blur-dismiss sends `[moveType]` only.
  - **Untyped Kind:** options `kindChoices(v, pending, undefined)`, grouped. Commit sends `[moveType, moveKind{kindId, categoryId: kind's}]`.
  - **Question/Other Category:** a select. On commit, compute `nextCode` and send `moveCategory{categoryId, clearKind}`. Display the label, with `(retired)` muted, `? not in codebook` in red, or `⚠` amber on a type mismatch (the same treatment as Kind today).
  - **Question/Other Kind:** options `kindChoices(v, slot, effective category id, current)`. Commit sends `moveKind{kindId, categoryId}`.
  - **Toolbar Category filter:** lists `codebook.categories`, labelled `"<label> (Question|Other)"`, with `categoryId` as the value.
- [ ] **Step 5: Run** `npx tsc -b && npm test && npm run lint` → PASS.
- [ ] **Step 6: Browser check.** In a diagram's Data view:
  - Untyped row: Type Question → Category → the move jumps to the Question group, category-only.
  - Its Kind list shows only that category's kinds. Picking one keeps the category.
  - Changing Category to one that doesn't contain the kind clears the kind.
  - The Category filter works.
- [ ] **Step 7: Commit** `feat(data): Category before Kind in the Data view; category-only codes`.

### Task 6: Codebook page — manage categories

**Files:**
- Create: `src/components/Codebook/CategoryRow.tsx`
- Modify: `src/components/Codebook/CodebookPage.tsx`, `KindRow.tsx`, `CodebookLog.tsx`

**Interfaces:**
- Consumes: store `addCategory`, `updateCategory`, `addKind`/`updateKind` with `categoryId` (Task 2).
- Produces: `CategoryRow({ category, onRename, onRetire, onRestore })`.

- [ ] **Step 1: Implement.**
  - The page groups kinds by type, then by category **object** (its id), not by the label string.
  - Each category header is a `CategoryRow` with Rename and Retire/Restore. A retired category shows "(retired)" muted. Its kinds stay listed.
  - "Add category" per type.
  - In the add-kind form and the KindRow "change category" mode, a free-text category box becomes a select of that type's active categories plus "New category…", which prompts for a label and calls `addCategory` first.
  - There is no category merge control.
  - `CodebookLog` renders `addCategory` ("Added category “X” (Other)") and `updateCategory` (rename "A → B" / "Retired category X" / "Restored category X").
- [ ] **Step 2: Run** `npx tsc -b && npm test && npm run lint` → PASS.
- [ ] **Step 3: Browser check.** Add a category, rename it (the kinds' category label updates in the Data view), retire it (it drops out of the Category dropdowns; moves already coded with it show "(retired)"), and the log shows all three.
- [ ] **Step 4: Commit** `feat(codebook): add, rename, and retire categories`.

### Task 7: Excel — Category exported, editable, and imported

**Files:**
- Modify: `src/data/xlsx/exportWorkbook.ts`, `src/data/xlsx/importWorkbook.ts`, `src/components/DataView/ImportDialog.tsx` (only if new skip reasons need display text)
- Test: `src/data/xlsx/xlsx.test.ts`

**Interfaces:**
- Consumes: `MoveCell.category`, the `moveCategory`/`moveKind{categoryId}` edits (Task 5), and `findCategoryByLabel` (Task 2).
- Produces:
  - `META_FORMAT = 2`.
  - `metaKey.moveCategory(diagramId, moveId)` records each exported category cell's original value.
  - Import target `{ kind: 'moveCategory'; moveId: string; slot: MoveSlot }`.
  - New skip reasons `'categoryNotInCodebook' | 'categoryWrongType' | 'kindCategoryMismatch'`.

- [ ] **Step 1: Write failing tests** in `xlsx.test.ts`:
  - `category cells hold the resolved label as a value (no formula), and category-only moves export their category`
  - `Codebook sheet has a Categories table and the named ranges QuestionCategories, OtherCategories, AllCategories, QuestionKinds, OtherKinds, AllKinds; no INDIRECT anywhere`
  - `kind change alone carries its category` (sheet Kind changed, Category untouched → one `moveKind` edit with the kind's `categoryId`, no skip)
  - `category change alone → moveCategory, clearing a kind outside it`
  - `category and kind both changed and disagree → category applied, kind skipped as kindCategoryMismatch`
  - `category label of the other type → categoryWrongType`; `unknown or retired category → categoryNotInCodebook`
  - `untyped row: Type + Category → moveType then moveCategory`
  - `format 1 workbook is rejected with the different-version message`
- [ ] **Step 2: Run** `npx vitest run src/data/xlsx` → FAIL.
- [ ] **Step 3: Implement the export.**
  - Category is a plain value.
  - The Codebook sheet keeps Kind | Category | Type | Status in A–D and adds Category | Type | Status in F–H, ordered question active, other active, then retired.
  - Defined names for the six lists.
  - Validations: `untyped_category` → AllCategories, `untyped_kind` → AllKinds, `question_category` → QuestionCategories, `question_kind` → QuestionKinds, and the same for other.
  - Remove `CodebookTable` and the `INDIRECT` rule.
- [ ] **Step 4: Implement the import.** Rules:
  - A Category cell counts only if it **changed from its exported original**.
  - It is resolved by label within the move's type after any retype on the same row.
  - Ordering: type → category → kind. When both change and disagree, the category wins and the kind is skipped.
  - Conflicts with diagram changes since the export follow the existing kind rules.
- [ ] **Step 5: Run** `npx tsc -b && npm test` → PASS.
- [ ] **Step 6: Manual check.** Export a diagram. Open the file in Excel (or LibreOffice if Excel isn't available, and say which was used) and confirm the Category and Kind dropdowns list the right items. Change a Kind only and a Category only, save, import → the preview shows two changes and no skips.
- [ ] **Step 7: Commit** `feat(xlsx): export and import categories with plain dropdowns (format 2)`.

### Task 8: Jumps between the Data view and the diagram

**Files:**
- Create: `src/data/jump.ts`, `src/data/jump.test.ts`, `src/components/DataView/RowMenu.tsx`
- Modify:
  - `src/data/focusElement.ts`, `src/data/sources.ts`
  - `src/components/Workspace/LibraryDataPage.tsx`
  - `src/store/cloudStore.ts` (+ `cloudStore.test.ts`)
  - `src/components/DataView/DataView.tsx`, `DataGrid.tsx`
  - `src/components/Canvas/ContextMenu.tsx`, `Canvas.tsx`

**Interfaces:**
- Produces (`src/data/jump.ts`):
  - `READABLE_ZOOM = 0.8`.
  - `readableZoom(zoom: number): number` returns `zoom` if `zoom >= READABLE_ZOOM`, else `1`.
  - `elementForCell(row: DataRow, col: DataColumnKey): string | null`: a move column → that slot's move id; any other column → the component id; an unlinked group's non-move column → the first move in the row.
  - `rowIndexForElement(rows: DataRow[], elementId: string): number`: a move id → its row; a component id → its group's first row; a folded qualifier id (in `ComponentCell.qualifierIds`) → that component's first row; not found → `-1`.
- Produces: `focusElement(elementId: string, opts?: { readable?: boolean }): void`. When `readable` is set, it applies `readableZoom` before centering.
- Produces: `DataSource.openElement(diagramId, elementId, opts?: { readable?: boolean })`. `DataGridProps.onOpen` gets the same signature.
- Produces (`cloudStore`):
  - `dataFocus: { elementId: string; nonce: number } | null`.
  - `showInData(elementId: string): void` sets `canvasMode: 'data'` and a fresh `dataFocus`.
  - `clearDataFocus(): void`.
- Produces: `DataGridProps.focusRow?: { index: number; nonce: number }`. The grid scrolls that row into view (using its row offsets) and highlights it for 1.5 s.

- [ ] **Step 1: Write failing tests** in `jump.test.ts`:
  - `readableZoom` cases: 0.3 → 1, 0.8 → 0.8, 2 → 2.
  - `elementForCell` for a move cell, a component cell, and an unlinked-group cell.
  - `rowIndexForElement` for a move, a component, a folded qualifier, an unlinked move, and a missing id → -1.
- [ ] **Step 2: Write a failing test** in `cloudStore.test.ts`: `showInData switches to data and sets a new focus each call`.
- [ ] **Step 3: Run** `npx vitest run src/data/jump.test.ts src/store/cloudStore.test.ts` → FAIL.
- [ ] **Step 4: Implement Data view → diagram.**
  - Right-click (`onContextMenu`) on any grid cell opens `RowMenu` at the cursor with one item, **"Show on diagram"**. It calls `onOpen(diagramId, elementForCell(row, col), { readable: true })`.
  - Left-click and the existing open button keep their current behavior: no zoom change.
  - The library Data view path (`LibraryDataPage`) passes `readable` through as well.
- [ ] **Step 5: Implement diagram → Data view.**
  - `ContextMenu` gets an `onShowInData` prop. It shows **"Show in Data view"** for argument and responsive-move elements only (not info boxes, not connections), and only when the open diagram is a library diagram (`useCloudStore.getState().diagramId !== null`, the same condition as the Diagram|Data toggle). It calls `showInData(id)`.
  - `DataView` (single-diagram scope) watches `dataFocus`:
    1. Find the row in the current rows.
    2. If the row is missing but exists with no filter applied, reset the filter to `{}` and show the toast "Filters cleared to show this row."
    3. Pass `focusRow` to the grid, then `clearDataFocus()`.
- [ ] **Step 6: Run** `npx tsc -b && npm test && npm run lint` → PASS.
- [ ] **Step 7: Browser check.**
  - Zoom the canvas out to ~30%. In the Data view, right-click a move cell → **Show on diagram** → the canvas shows that move selected, centered, at 100%.
  - Right-click a component on the canvas → **Show in Data view** → its group's first row is scrolled into view and briefly highlighted.
  - Filter the grid so that row is hidden, then repeat → the filter clears with the notice.
  - Right-click a folded qualifier → it lands on its component's row.
  - An info box's menu has no "Show in Data view".
- [ ] **Step 8: Commit** `feat: right-click jumps between Data view rows and diagram elements`.

### Task 9: Final verification

- [ ] **Step 1:** `npx tsc -b && npm test && npm run lint`. Expected: tests pass; lint shows no problems beyond the existing baseline.
- [ ] **Step 2:** `cd server && npx tsc --noEmit && npm test`. Expected: pass.
- [ ] **Step 3: Migration against a copy of real data.** If a copy of a production database is available locally, start the server on a **copy** and confirm `GET /codebook` returns the categories (10 in the research group's seed) and every kind has a `categoryId`. If no copy is available, say so; don't skip silently.
- [ ] **Step 4:** Ask for a final whole-branch code review (superpowers:requesting-code-review) before merging.
