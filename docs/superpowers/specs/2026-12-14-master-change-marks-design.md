# Master change marks — design

Date: 2026-12-14. Status: draft for Jennifer's approval.

## Why

While coding a diagram together, the group found that the master diagram
often needs fixing mid-coding: splitting one component into two, merging two
into one, or naming a move's speaker and adding its timestamp. During a round
the master can already be fixed (Unlock to fix → edit → Relock), and every
coder's copy already picks the fix up within about 15 seconds, because a
coder's copy is the current master plus that coder's codes. Codes are never
lost: a move whose text changed keeps its codes; a new move shows up uncoded;
a deleted move's codes stay in the round record and drop out of review.

What's missing is that **nothing tells a coder what changed**. A coder can
miss a new move, or keep a code on a move whose meaning shifted. This feature
marks every change in each coder's copy and has the coder confirm each one,
so at the group meeting you can see who has looked at the changes.

## Decided with Jennifer

- Each change is marked in the coder's copy as **New**, **Changed** or
  **Removed**, and the coder clicks **Checked** on each one. The mark stays
  until they do.
- Editing the master during a round stays behind **Unlock to fix** /
  **Relock**, as today.
- If the master changes after a coder submitted a diagram, the submission
  stays. The marks appear anyway, and Start review warns about them.

## Goals

- A coder sees, in their own coding copy, every element of the master that is
  new, changed or removed since they last checked it.
- Each mark has a Checked button; the mark clears only when clicked, and comes
  back if that element changes again.
- The round page shows unchecked changes per coder and diagram; Start review
  names coders who still have unchecked changes.
- Works the same in practice rounds.

## Non-goals

- No change to how master edits reach coders (already within ~15 s).
- No change to what happens to codes when a move is changed or deleted.
- No marks in review, in the master view, or for people who aren't coders on
  the round.
- No "Check all" button (my call: checking each one is the point; easy to add
  later if it proves tedious).
- No marks in the Data view in this version (my call: the canvas and the
  changes list cover it; can be added later).

## Anti-goals

- Moving or resizing an element must never create a mark. Tidying the layout
  of the master must not hand every coder a chore.
- A coder must never lose a code or a submission because of a mark.

## What counts as a change

For each element the server compares a small set of fields — the element's
**fingerprint**:

| Aspect | Fields |
|---|---|
| Text | `content`, `label` (arguments), `image` present or not |
| Speaker | `attribution.speaker`, `contributor` (teacher / student) |
| Time | `attribution.timestamp` |
| Kind | `type`, `argumentType` (arguments) |
| Attachment | `associatedWith` (moves), `attachedTo` (arguments), `containerId`, and the element's connections (other end and connection type, both directions) |

Ignored: position, size, waypoints, image crop/settings, `sourceTranscript`,
and on moves the coded fields (`supportType`, `category`, `subtype`) — in a
coding copy those are the coder's own codes, not the master's.

- **New:** an element in the master that has no starting fingerprint and that
  the coder hasn't checked.
- **Changed:** its fingerprint differs from what the coder last checked (or,
  if they never checked it, from the starting fingerprint). The mark lists
  which aspects changed (Text, Speaker, Time, Kind, Attached to).
- **Removed:** in the starting fingerprints (or checked by the coder) and no
  longer in the master, and not yet checked as removed.

A split shows up as one Changed element (the original, if its text was edited)
plus one New element; a merge as one Changed element plus one Removed; adding
a speaker and timestamp as Changed (Speaker, Time). Any moves re-attached by a
split or merge show up as Changed (Attached to).

## Which master the marks compare (my call)

Marks compare against the **settled master**: the master as of the last
Relock, or, for a diagram that hasn't been unlocked, as it is. While a
diagram is unlocked for a fix, coders still see the edits arrive in their
copy as today, but no new marks appear until Relock. This keeps a
half-finished split or merge from marking every step and having coders check
elements that are about to change again. The server saves the settled
master's fingerprints at each Relock in `round_diagrams.settled_json`; the
round page and Start review count against it too.

## Starting point (my calls)

Starting points are **per coder and diagram**, saved in
`coder_baselines(round_id, diagram_id, user_id, fingerprints_json)`:

- When a diagram joins a round, each coder on the round gets the settled
  master's fingerprints as their starting point.
- A coder added to the round later starts from the settled master at the
  moment they're added. They never saw the earlier version, so fixes made
  before they joined aren't marked for them.
- A coder who is removed and re-added keeps their first starting point and
  their checks: they had seen the earlier version, so anything that changed
  while they were off the round is marked.
- A diagram removed from the round and added back keeps every coder's
  starting point and checks, so edits made while it was out of the round are
  marked for coders who had already coded it. Coders new to it start fresh.
- Back to coding and reopen leave starting points alone.

History versions can't serve as the starting point, because auto-saved
versions are overwritten for several minutes after each save.

Rounds already open when this ships: each coder's starting point is the
master at the first request after deploy (and the settled master is that
too). Changes made before then are not marked.

## Checked

`coder_checks(round_id, diagram_id, user_id, element_id, fingerprint_json,
checked_at)`. Clicking Checked stores the element's current fingerprint (or a
"removed" marker). An element is unchecked when its current state (fingerprint
or absence) differs from the coder's stored check, or — with no check — from
the starting fingerprint. Checks are logged in `round_log` like other round
actions.

## Server

- Fingerprinting and comparison live on the server (one source of truth for
  the coder's view, the round page and Start review). The current state
  compared is the settled master (`settled_json`), never the live document
  mid-fix.
- `GET /api/rounds/:rid/diagrams/:did/changes` → the caller's marks:
  `[{ elementId, status: 'new'|'changed'|'removed', aspects: string[],
  before: Fingerprint | null, after: Fingerprint | null }]`, plus, for removed
  moves, the caller's code on that move if any. Coders on the round only.
- `POST /api/rounds/:rid/diagrams/:did/changes/:elementId/check` → stores the
  check; 409 if the element's state changed since the client fetched it (the
  client refetches).
- The round detail response gains, per diagram and coder, `uncheckedChanges`.
  Start review's existing warning list gains coders with unchecked changes,
  the same way it names coders who haven't submitted.
- Coding copies don't join the diagram's live session, so they refetch marks
  on the existing 15-second check and on window focus (my call), the same
  way master edits already reach them. Marks change only at Relock, so this
  is at most 15 seconds late.

## Client

- **On the canvas** (coding copy only): a marked element gets an amber outline
  and a small tag above it — "New" or "Changed". Removed elements aren't on
  the canvas.
- **In Properties**, for a marked element: what changed, before → after for
  Text, Speaker and Time; "Attached to changed" for attachment; then a
  **Checked** button.
- **In the coding banner:** "N changes from the master" opening a list of all
  marks (New, Changed, Removed), each with Go to (selects and centers the
  element; not for Removed) and Checked. Removed moves show the text they had
  and the code this coder gave them.
- **On the round page:** per diagram, coders with unchecked changes, e.g.
  "Ana: 2 changes not checked".
- **Start review** confirmation names coders with unchecked changes.

## Approaches considered

1. **Server works out marks; client shows them (chosen).** One comparison
   used for the coder, the round page and Start review.
2. **Client works out marks from a saved copy of the master.** Less server
   work, but the round page and Start review couldn't count unchecked changes
   without each coder's browser being open.
3. **Mark only, no checks.** Simplest, but Jennifer chose confirmation so the
   meeting can see who reviewed the changes.

## Left to the builder

- Exact tag and outline styling (amber, consistent with the GENIUS UI
  guidelines and the existing review rings).
- Wording of labels and toasts, following the project's UI text rules.
- How the fingerprint of an element's connections is ordered (must be stable).
