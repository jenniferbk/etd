# Coding Rounds, Consensus Review, Category-First Coding, and View Jumps: Design

**Date:** 2026-12-07
**Status:** Design, revised after second-opinion reviews (§8). Pending Jennifer's approval. My calls (proposed by me, or taken from a reviewer, and not separately discussed) are marked ⚑. Everything unmarked was decided by Jennifer in conversation on 2026-12-07.
**Builds on:** `2026-11-16-data-view-design.md` (Data view, Export all / Import, shared codebook) and `2026-10-12-live-collaboration-design.md`.
**Guiding principle (Jennifer):** don't overcomplicate it. Keep it streamlined, easy, and intuitive from the users' point of view: a small, trusted research group of education researchers, not software people.

## 1. Why

Jennifer and Anna Conner reviewed ETD and the Data view, and the group is ready to code the vetted episodes. They want several coders to code each diagram independently, then meet to reconcile, the way a Word document goes through review mode. Each coder makes their own coding copy of a vetted diagram and codes every responsive move: Type (Question or Other), then Category, then Kind. Nobody sees anyone else's codes while coding. Afterward a master view shows every coder's codes side by side for each move: green where they agreed, highlighted where they didn't. The group meets, discusses, keeps notes, and sets a consensus code for each disagreement. Then the master is finalized. They expect to work in weekly batches of 3–4 diagrams.

Coders' original codes are kept permanently and can be exported. The group may want to look at interrater reliability later, and may or may not report it. ETD does not compute it.

The same meeting raised three smaller requests:
- In the Data view, choose **Category before Kind** (category is the higher level), and allow a move to be coded to **category only**.
- **Align the diagram side with the coding**: the canvas's choices should match the Data view's coding choices.
- **Jump between views**: right-click a Data view row to go to that element on the diagram, and right-click an element on the diagram to go to its row.

**Terminology:** keep "responsive move" in all UI text (unchanged from the 2026-11-16 decision). The uncoded type stays labeled "Action." "Subtype" becomes "Kind" everywhere in the UI (§4.2).

## 2. Goals, non-goals, anti-goals

**Goals**
1. **Coding rounds:** a round covers a set of vetted diagrams and a set of coders. Each coder codes every responsive move in those diagrams independently, in the app.
2. **Consensus review:** per diagram, a review that shows every coder's code for each move, marks agreement and disagreement, records discussion notes, and lets the group set consensus codes, then finalize.
3. **Permanent record:** every coder's original codes are kept after finalizing and can be exported alongside the consensus codes.
4. **Category-first coding** with category-only codes allowed, in the Data view, on the canvas, and in Excel.
5. **One coding vocabulary** across the Data view, Properties panel, Palette, and right-click menu.
6. **Right-click jumps** between a Data view row and its element on the diagram, in both directions.

**Non-goals (this round)**
- Computing interrater reliability (percent agreement, kappa, etc.). The export makes it possible outside ETD.
- Coding in Excel during a round. Coders code in the app. Excel is for analysis afterward (§3.9).
- Coders changing the diagram in their coding copy. Codes only. Fixes to the diagram itself go through "Unlock to fix" (§3.4).
- Coding argument components. Only responsive moves are coded.
- A review spanning several diagrams. Review is one diagram at a time.
- Role-based permissions. Any group member can do any round action (§3.3).
- Hiding older codes everywhere in the app. Independence is protected where coders actually work (§3.5), and beyond that the group is trusted.

**Anti-goals (failure even if it technically works)**
- A coder can see another coder's codes for a diagram before that diagram's review starts, whether on screen or by fetching them from the server.
- A coder, doing the normal thing (opening the diagram to code it), sees the master's existing codes or the shared analytic notes for that diagram.
- Any coder's original code is lost or overwritten, including by finalizing, reopening, unlocking to fix, removing a coder or diagram, a codebook merge, or a later round.
- The diagram changes under the coders mid-round without an explicit "Unlock to fix."
- After finalizing, the official codes live only outside the diagram, so today's Data view, Export all, and canvas don't show them.
- Busywork: steps the group must click through that don't change any outcome.

## 3. Coding rounds

### 3.1 Approach (chosen by Jennifer: approach 1)

| Approach | Trade-off | Outcome |
|---|---|---|
| **1. Separate code layers on the server.** The vetted diagram stays the only diagram. Each coder's codes are stored per (round, diagram, move, coder). Coding mode shows the locked diagram with that coder's codes on top. | The server enforces independence; every coder codes exactly the same moves, so matching is exact; review and per-coder export are simple queries; finalizing writes consensus into the diagram, so existing features keep working. Cost: canvas and Data view need a "whose codes am I showing" mode. | **Chosen** |
| 2. Real duplicate diagrams per coder | Canvas, autosave, and history work in copies almost unchanged. But every group member can open every library diagram today, so privacy would need a new permission system; copies clutter the library (4 diagrams × 3 coders = 12 extra cards a week); copied styles and notes can drift. | Rejected |
| 3. All coders' codes stored inside the one diagram document | Live collaboration sends the whole document to every open client, so every coder's codes would reach every browser. Breaks independence. | Ruled out |

In the UI, a coder's layer is still called their **coding copy** or **my coding**. That's how the team talks about it, even though no diagram is duplicated.

### 3.2 What a code is

A code on a responsive move is three linked fields: **Type** (Action / Question / Other), **Category**, **Kind**. A move can be coded to Type only, Type + Category, or Type + Category + Kind (§4.1). "Action" means not yet typed. Each coder's code on each move can also carry an optional **private note** with a **flag for meeting** checkbox (§3.5).

### 3.3 Rounds: starting, changing, finishing

- **Anyone in the group can do every round action:** start, add or remove diagrams and coders, unlock to fix, start review, set consensus, finalize, reopen. ⚑ Actions that are hard to undo (removing a coder or diagram that has codes, finalizing) ask for confirmation. Every round action is logged with who and when. ⚑
- **Starting:** pick a name (e.g., "Week of Dec 7: episodes 4–7"), a set of diagrams, and a set of coders (group members; the starter may be one).
- **Which diagrams qualify:** only diagrams whose episode Status is `vetted` (Jennifer: a diagram must be vetted before coding), and that aren't in another open round. A diagram can be in only one open round at a time. ⚑
- **Changing an open round:** diagrams and coders can be added or removed at any time. ⚑
  - A coder added later starts with a blank coding copy.
  - Removing a coder keeps their codes in the record (the database and the round export, marked "removed from round"). Their codes are left out of agreement and review.
  - Removing a diagram unlocks it. Its codes are kept in the record and shown nowhere else.
- **Round progress page:** for each diagram, each coder's status (not started / in progress, with "12 of 31 moves coded" / submitted) and the review state. No codes are shown. ⚑
- **When a round is done:** when every diagram in it is finalized or removed. A round has no status of its own beyond that. ⚑
- Rounds can overlap: next week's round can start while this week's review is still open. ⚑
- Coding rounds are library features. They are hidden when signed out and don't apply to local files. ⚑

### 3.4 The lock, and "Unlock to fix"

- **What's locked:** while a diagram is in an open round, its content is locked: elements, connections, text, attribution, time, and the master's codes. The lock is enforced by the server on every write path: saves, live ops, full-document writes, History restore, library import (`/data/apply`), and trash. It isn't enforced only by hiding buttons. ⚑
- **Still allowed:** moving and resizing elements (layout doesn't affect coding) ⚑, analytic notes (hidden from coders while they code; see §3.5), and episode fields except Status. Status stays `vetted` while locked, so a diagram can't be un-vetted mid-round. ⚑
- **A clear banner** on a locked diagram names the round and says it's locked for coding.
- **Unlock to fix (replaces cancel-and-restart):** anyone can unlock a diagram to fix a mistake (a typo, a wrong speaker, a missing or extra move), then relock it. ⚑ While it's unlocked, the banner says who unlocked it. Everyone's codes stay:
  - A move whose text was fixed keeps every coder's code.
  - A move added during the fix appears uncoded in every coding copy.
  - A deleted move's codes are kept in the record (round export, marked "move deleted") and leave review.

  Fixing is allowed at any stage, including during the review meeting. ⚑ Coding mode always shows the current diagram.

### 3.5 Coding

- **One way in (both reviewers):** a coder assigned to a diagram who opens it from anywhere (the library, the round, My coding, a jump) lands in **their coding copy**, until that diagram's review starts. The banner says "You're coding this for Week of Dec 7." There is a small "View master" link for the rare case they need it. ⚑ Coders never land on the locked master by habit.
- **What a coder sees:** the diagram with only their own codes. Every move starts as Action (uncoded), even moves the master already codes, so existing codes don't anchor anyone. ⚑ Shared analytic notes are hidden in coding mode, so one coder's note can't influence another, and an earlier round's consensus notes can't either. ⚑ The canvas draws each move by the coder's own type and kind (shapes and per-kind styles), so they see their own coding.
- **How they code:** all the normal ways to set a code work: the Properties panel, "Code move…" on right-click, and the Data view cells. They write to the coder's layer, not the master.
- **Private note and flag:** each move in a coding copy can carry a short private note ("torn between Explanation and Justification") and a "flag for meeting" checkbox. They appear beside that coder's code once review starts. ⚑
- **Privacy:** the server returns only the requesting coder's own layer until that diagram's review starts. Jennifer chose not to hide older codes anywhere else. The library Data view, Export all, History, and earlier rounds' records stay visible to everyone. Because of the one-way-in rule above, a coder doing the normal thing never sees them.
- **Saving:** coding mode saves to the server as the coder works, with a visible "Saved" / "Couldn't save" indicator. Losing work in a closed tab is not acceptable. Coding mode does not use live collaboration (nobody else edits your layer). ⚑
- **My coding page:** lists every diagram the user is coding in open rounds, with progress ("12 of 31 moves coded"; a move counts as coded once its type is Question or Other) and a Submit button per diagram. A badge in the app header shows when something new is assigned or a review has started. ⚑
- **Submit:** per diagram. A coder can take back a submission any time before review starts. Submitting with uncoded moves is allowed, after a warning that lists them. ⚑
- **Codebook changes mid-round:** layers store kind and category ids, so renames and kind merges show up immediately, as with diagrams today. Agreement (§3.6) compares *resolved* ids: if B's kind was merged into A's, they agree.

### 3.6 Review (one diagram at a time)

- **Starting review (both reviewers; replaces automatic opening):** anyone presses **Start review** on the diagram. The button is highlighted once every coder has submitted. Pressed earlier, it warns and names who hasn't submitted. Starting review **freezes every coder's codes and notes for that diagram**, and the coders' view of the diagram switches to the review. ⚑
- **Who can see it:** any group member, once it has started.
- **Two views of one review (Jennifer: option C, with consensus picking in both from the start):** a table and the diagram. They show the same review state, and a change in either shows up in the other.
  - **Table (Data view, review mode):** **one row per move**, grouped under its component, with the component's cells repeated on each row (the layout Jennifer saw in the review mockup). This is the one place the Data view doesn't use its three move-type column groups: each coder may have typed the move differently, so a move can't sit in a single group. For each move: one cell per coder showing `Type · Category · Kind` with that coder's flag and private note, then a **Consensus** picker, then a **Discussion note**. Green = agreed, orange = disagreed, gray = nobody coded it. A summary bar ("18 agree · 4 disagree · 2 of 4 settled"), a "Disagreements and flagged only" filter, and Prev / Next buttons. The table has to stay readable on a laptop or a shared Zoom screen: compact component columns, and coder cells that wrap instead of scrolling sideways. ⚑
  - **Diagram (canvas, review mode):** each move gets a green, orange, or gray ring. Clicking a move opens a side panel with each coder's code and note, the consensus picker, and the discussion note. Prev / Next pans to each disagreement.
  - Right-click jumps (§5) go between the two.
- **Agreement:** a move agrees only when every coder in the round has the same code at every level, after resolving merges. If everyone stopped at the same category, that counts as agreement. If review started early, an unsubmitted coder's current codes count too, so a coder who didn't submit can't make a move look agreed. ⚑ Unanimous Action (nobody coded the move) is gray, not green. For a disagreement, the cell says where the coders split: "Different type," "Same type, different category," "Same category, different kind," or "Same category; one coder also chose a kind." ⚑
- **Consensus picker:** the same Type → Category → Kind picker as everywhere else (§4). An agreed move's consensus starts as the agreed code and can be changed. A disagreed or gray move starts blank. ⚑
- **Discussion notes:** stored as ordinary analytic notes on the master, anchored to the move and tagged `consensus`. They appear in the Notes panel and the Data view Note column, and they stay after finalizing. ⚑
- **During the meeting:** consensus picks and notes sync to everyone viewing the review, in both views. If two people change the same move at once, the last change wins. That's fine for a meeting where one person usually drives. ⚑ Every consensus change is logged with who and when (Fable kept this, Gemini would cut it; I kept it because nobody sees it day to day, it costs little, and it records how each disagreement was settled). ⚑

### 3.7 Finalizing and reopening

- **Finalize:** anyone can press it. A confirmation states what will happen, e.g. "3 moves have no consensus code and will be left uncoded. Finalize anyway?" Finalize is never blocked, and no one has to click through uncoded moves first. ⚑ Finalizing writes the consensus codes into the master diagram's moves (type, category, kind; blank → Action) as one labeled version, e.g. "Consensus: Week of Dec 7." It shows in History and can be restored. Then the diagram unlocks. Afterward, today's Data view, Export all, Import, and canvas show the consensus codes with no other changes.
- **Reopen review:** anyone can reopen a finalized review to fix a consensus mistake. That relocks the diagram. Re-finalizing writes a new labeled version. Coder codes stay frozen. ⚑ This keeps the round record and the master in agreement.
- **Restoring an older version from History** on a finalized diagram warns that it may undo the round's consensus codes. ⚑
- Coder layers, notes, flags, consensus picks, and the logs are kept permanently. A finalized review stays viewable read-only.
- A finalized diagram can go into a later round (e.g., recoding after a scheme revision). The earlier round's records are untouched.

### 3.8 (Removed)

Cancel-and-restart with archived layers and pre-fill was removed after review. "Unlock to fix" (§3.4) and removing a diagram from a round (§3.3) cover the same needs more simply.

### 3.9 Export for analysis

- From a round, or from a diagram's review: an .xlsx with one row per move (the review-table layout). For each coder: `Type / Category / Kind`, flag, private note, and submitted yes/no. Then the consensus code, Agreement (agreed / where they split / nobody coded), and the discussion notes. ⚑ It covers every diagram in the round whose review has started or that is finalized. Coders' codes for diagrams still being coded are never exported. Codes kept for removed coders or deleted moves appear, marked as such.
- Read-only. Not importable. ⚑
- Coders are identified by display name. ⚑ (The data holds de-identified transcripts only. Coder names are the team's own.)

## 4. Category-first coding and one vocabulary

### 4.1 Codebook and move changes

- **Categories become codebook entries.** Each category has a stable `id`, `label`, `type` (question / other), `status` (active / retired), and position. Kinds reference their category by **id** instead of by label. Categories can be added, renamed, and retired, with the same change log as kinds. **No category merging** ⚑ (with about 10 categories, rename and retire are enough). Kind merging stays as it is. The existing data migrates by creating one category per distinct (type, category label) and pointing each kind at it. ⚑
- **Moves store a category.** A new optional field on responsive moves holds the category id, next to the existing `subtype` (kind id). Additive schema change: bump `SAVE_SCHEMA_VERSION`. Old files load with no category, and the category is resolved from the kind when there is one. ⚑
- **Rule:** when a move has a kind, the kind's category wins. If a kind is moved to another category in the codebook, its moves follow. A move coded to category only keeps that category. ⚑
- **Type mismatch:** a category whose type doesn't match the move's type is flagged in the Data view, the same way a mismatched kind is flagged today. It is never silently retyped.
- Downloaded JSON files carry categories as well as kinds in their `styleConfig`, so the file stays readable outside the library (extends the 2026-11-16 rule). ⚑

### 4.2 One picker everywhere

The same three linked choices, in the same order, everywhere a move is coded:

1. **Type:** Action / Question / Other.
2. **Category:** the active categories for that type.
3. **Kind:** the active kinds in the chosen category. If no category is chosen yet, the list shows every kind for the type, grouped by category, and picking one also sets its category. ⚑ Changing the category clears a kind that isn't in it. Changing the type clears both. ⚑

Where it appears:
- **Data view:** columns reordered to Category, then Kind, in every move group. In the untyped group: Move, By, Type, Category, Kind. Category is now editable (it was a lookup).
- **Properties panel:** the single "Subtype" dropdown is replaced by Type / Category / Kind.
- **Right-click menu on a move:** one item, **"Code move…"**, opens the same picker in a small popover. There are no three-level submenus (hard to use on a trackpad, and awkward for category-only codes). ⚑
- **Palette:** kinds grouped by category. ⚑
- **Settings:** the subtype list/style editor says "Kind." Per-kind styles stay keyed by kind id, as today.
- **Every UI label** says "Kind," not "Subtype." Internal names (`subtype`) don't change.

### 4.3 Excel

- **Export:** Category becomes an editable column. Both Category and Kind use **plain dropdowns** (the categories for that column group's type; the kinds for that type), not dropdowns that depend on each other. Dependent dropdowns are fragile in Mac Excel and other spreadsheet apps, and Excel isn't used for coding during rounds. The import catches mismatches. ⚑ The Codebook sheet gains a Categories table.
- **Import:** reads Category as well as Type and Kind, with the same conflict and preview rules as 2026-11-16 §6.2. A Kind whose category disagrees with the row's Category, or a Category that doesn't match the move's type, is skipped with a reason. ⚑
- **Workbooks exported before this change** are rejected with a plain message asking for a fresh export. ⚑

## 5. Jumps between Data view and diagram

- **Data view → diagram:** right-click a row (component or move cell) → **Show on diagram**. Switches to the diagram, selects the element, centers it, and zooms in to a readable level if the canvas is zoomed far out. Left-click keeps today's behavior (select and center). ⚑ The "readable level" is the builder's call.
- **Diagram → Data view:** right-click an element → **Show in Data view**. Always goes to that diagram's own Data view. ⚑ It scrolls to the element's row and highlights it briefly. A move goes to its own row. A component goes to the first row of its group. A qualifier folded into a component's row goes to that row. Info boxes have no row, so the item isn't offered. If an active filter hides the row, the filter is cleared, with a notice. ⚑
- In the library-wide Data view, "Show on diagram" opens the diagram if it isn't open.
- Both work in coding mode and review mode, and keep the mode: you land on the same person's codes or the same review you were looking at.

## 6. Delivery order

1. **First:** §4 (category-first, categories in the codebook, one picker, "Kind" wording, Excel) and §5 (jumps). Useful immediately, and the rounds build on them. ⚑
2. **Then:** §3 (coding rounds, review, finalize, export).

## 7. Left to the builder

Server tables and endpoints for rounds, layers, submissions, consensus, and the logs. How coding mode and review mode plug into the store and canvas rendering. How the lock is enforced in each write path listed in §3.4. The live transport for review state (reuse the SSE rooms or not). The codebook category migration details within §4.1. Exact UI placement of the round, My coding, progress, and review entry points. The zoom level for "Show on diagram." The review table's compact layout.

## 8. Second-opinion reviews (2026-12-07)

At Jennifer's request, the first draft was reviewed by Gemini 4 Neon (through Antigravity) and Fable, both asked to judge it from the users' point of view and cut complexity. They agreed on most points, and these changes came from them:
- Coders always land in their own coding copy.
- An explicit Start review button. Starting review freezes everyone's codes. Agreement counts unsubmitted coders.
- Reopen review after finalizing.
- A private note and meeting flag per move. Shared analytic notes are hidden while coding.
- Finalize is never blocked by uncoded moves.
- No role restrictions.
- Unlock to fix instead of cancel, archive, and pre-fill.
- Add or remove coders and diagrams in an open round, plus a round progress page.
- No category merging, plain Excel dropdowns, a single "Code move…" menu item.
- "Show in Data view" always goes to the single diagram's table.
- The export includes notes.

Jennifer's decisions on the reviews: take Gemini's version of protecting independence (one way in for coders; no app-wide hiding of older codes), and keep consensus picking in both the table and the diagram from the start.
