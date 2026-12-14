# Practice rounds — design

Requested 2026-12-14. Adds to the coding rounds design (2026-12-07-coding-rounds-design.md, §3).

## Why

In a normal round each coder codes alone and sees nobody else's codes until Start review. That protects independent codes, which matters for the real rounds. The team also wants rounds where they work together: everyone sees everyone else's codes while coding, so they can talk through differences before the group meeting.

## Goals

- A **Start a practice round** button on the Rounds page, next to **Start a round**. It opens the same dialog (name, vetted diagrams, coders) titled "Start a practice round".
- In a practice round, while coding, each coder sees every other coder's code, private note, and flag for each move, updated within a few seconds of the other coder's change.
- Everything else works as in a normal round: the lock, the private coding copy (each coder still writes only their own codes), Submit / Take back, Start review, Back to coding, consensus, **Finalize into the master** (Jennifer, 2026-12-14), Reopen, and export.
- Practice rounds are labeled "Practice" wherever rounds are listed or named, so nobody mistakes one for a normal round.

## Non-goals

- A practice round can't be turned into a normal round, or a normal round into a practice round. The choice is made when the round starts.
- Coders can't edit each other's codes.
- No chat or comments beyond the existing private note and flag.

## Anti-goals

- A normal round must never show another coder's codes before review starts. The server enforces this; the practice flag only loosens it for practice rounds.

## Approaches

1. **Practice is a property of the round, set when it starts (chosen by Jennifer, from its own button).** One new column on the round. The server lets coders read each other's layers only in practice rounds. The coding copy shows the others' codes beside your own.
2. Start practice rounds straight in review. This reuses the review table, but review freezes codes and has no Submit step, so its rules would need rework.
3. A "show everyone's codes" switch on any round. One click in a normal round would break independent coding. Rejected for that reason.

## Design

### Server

- `coding_rounds.practice INTEGER NOT NULL DEFAULT 0`, added in `SCHEMA` and by an additive `migrate()` step (`ALTER TABLE coding_rounds ADD COLUMN practice …`) for the existing database. Existing rounds stay normal.
- `POST /api/groups/:gid/rounds` takes an optional `practice: boolean` (default false). The `create` log entry records it.
- The round summary (`GET /groups/:gid/rounds`, the create response) and the round context (`GET /diagrams/:id/round`, `current`) gain `practice: boolean`. My coding items gain it too, for the label.
- New `GET /api/rounds/:rid/diagrams/:did/codes`: every coder's codes for that diagram, in the same shape as the review's `coders` and `codes` (user id, display name, removed, submitted; move id, type, category, kind, note, flag), limited to moves currently in the diagram. Allowed for any group member when the round is a practice round. For a normal round it refuses with 403 `{ error: 'not a practice round' }` while the diagram is in coding. (Once review starts, the existing review route already serves this data.)
- **Finalize label (Jennifer, 2026-12-14):** finalizing a practice round writes its History version as `Practice consensus: <round name>` (a normal round keeps `Consensus: <round name>`), so History shows which master codes came from non-independent coding. `lastFinalized` in the round context gains `practice: boolean`, and the finalized-review banner and the warning before restoring an old version (`PreviewBanner.tsx`) say "Practice" for such a round. Finalize's confirmation names the practice label.
- Otherwise review, consensus, finalize, Back to coding, and export treat practice rounds exactly as normal rounds.

### Client

- **Rounds page:** a secondary **Start a practice round** button beside **Start a round**. `StartRoundDialog` takes a `practice` prop that sets the title and the confirm button ("Start practice round") and sends `practice: true`. The one-line description under the page heading adds: "In a practice round, coders see each other's codes while they code."
- **Labels:** a "Practice" tag next to the round name on the Rounds list, the round page, and My coding, and in every round banner (coding, locked master, review, finalized review). (Builder's call: every banner, 2026-12-14.) The coding banner in a practice round reads: `Practice round "<name>": everyone's codes are visible to the group.`
- **Seeing others' codes while coding** (practice rounds only, coding mode only):
  - The coding sync fetches `/codes` when the coding copy opens, every 5 s while the tab is visible, and on window focus, into a small store keyed by move id. Your own entry comes from your local codes, never from the fetch, so it never lags your edits.
  - **Properties panel:** under your code and the private note fields, a read-only "Others' codes" list: one line per other coder with name, Type · Category · Kind (via the codebook, as in review), a flag icon when flagged, and their note under it. A coder with no code shows "Action (not coded)".
  - **Data view (coding copy):** one extra read-only column, "Others", after the coding columns. A Data view row can hold up to three moves (one per move group, paired by position in `toRows`), so the cell lists the others' codes for each move on the row, prefixed by that move's short label, e.g. "Q1 — Ana: Question · Explanation; Ben: Other ⚑". Notes appear on hover. The column belongs to the coding copy's grid only; the shared `DATA_COLUMNS` and the workbook export do not change. (Builder's call, 2026-12-14.)
  - **Canvas:** the agreement rings used in review (green agree, orange disagree, gray all Action), comparing your current code with the others' codes using the review's agreement rule. This lets you find the differences quickly.
- **Normal rounds:** none of the above appears, and the client never calls `/codes`.

### Export

The round export marks practice rounds: the file name gets " (practice)" before the date, and the sheet gets a last column "Round type" reading "Practice" on every row (header stays on row 1, so the frozen header and filter keep working). A normal round's export is unchanged. Codes, consensus, and agreement columns are unchanged. (Builder's call, 2026-12-14: a column rather than a note line above the header.)

### Docs

REQUIREMENTS.md item 18 (a short "Practice rounds" paragraph) and server/README.md "Coding rounds" (the column and the route).

## Left to the builder

- Exact placement and styling of the "Practice" tag and the Others column, following the existing round UI.
- Whether the 5 s fetch pauses on hidden tabs (it should not run while the tab is hidden).
- Test coverage, following the existing rounds and review tests.
