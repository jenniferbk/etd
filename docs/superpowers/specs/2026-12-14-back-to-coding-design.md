# Back to coding (undo Start review) — short design

Requested 2026-12-14. Adds to the coding rounds design (2026-12-07-coding-rounds-design.md, §3.6).

## Why

The team tried the round flow end to end on Y1_4M_Ava_Day2_Triangle_Final: everyone submitted and someone clicked Start review. That was a test. Nothing in the app can take a diagram from review back to coding, so the diagram is stuck in review with frozen codes. The team wants it back in coding with their codes kept, and wants the same way out the next time a review starts too early.

## Goals

- A **Back to coding** action on a diagram whose review has started but is not finalized.
- Each coder's codes, private notes, and flags stay as they are.
- Submissions are cleared: everyone is back to "in progress" and submits again.
- Consensus picks from the review are cleared, so a later review starts clean. Each cleared pick is written into the round log entry for this action, so nothing is lost from the record.
- Like every round action: any group member can do it, it asks first, and it is logged with who and when.

## Non-goals

- Discussion notes are ordinary analytic notes on the diagram (tagged `consensus`). They stay. The team deletes any they don't want by hand.
- No undo for Finalize. Reopen review already covers that, and the master's History holds the earlier version.
- No change to how a diagram enters review.

## Approaches

- **A. In-app action (chosen by Jennifer).** A new server action and a button in the review banner and on the round page. Logged, reusable, and it reaches the lab Mac through the normal self-update from `main`.
- B. One-time database fix run by hand on the lab Mac. Faster to write, but it needs someone at the Mac, leaves no trace in the app, and can't be reused.

## Design

- **Server:** `DELETE /api/rounds/:rid/diagrams/:did/review`. Refused with 409 unless the diagram's state in that round is `review`. In one transaction it clears `review_started_at` and `review_started_by`, deletes the diagram's `coder_submissions` and `consensus_codes` rows for that round, and writes a `backToCoding` round log entry whose detail holds the review's start time and starter, the cleared submissions, and the cleared consensus picks. It then sends the diagram's live `round` event. The lock is unchanged: the diagram stays locked (or unlocked to fix) as it was.
- **Clients:** the `round` event makes open sessions reload the round context. A coder's diagram mode goes back to coding and their coding copy reopens, using the path that already handles a stale context. Others see the locked master.
- **UI:** a **Back to coding** button in the open review's banner (next to Finalize) and on the round page's row for a diagram In review. Confirmation (destructive style): "Send {title} back to coding? Everyone's codes stay and can be changed again. Submissions and consensus picks are cleared; discussion notes stay on the diagram."
- **Export:** export covers diagrams in review or finalized only, so a diagram sent back to coding drops out of the export until its review starts again. That is the current rule, unchanged.
- **Docs:** REQUIREMENTS.md item 18 and server/README.md "Coding rounds" mention the action.

## Left to the builder

Button placement within the banner, and test coverage, following the existing rounds tests.
