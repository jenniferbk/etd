# Delete an empty round — short design

Requested 2026-12-14. Adds to the coding rounds design (2026-12-07-coding-rounds-design.md, §3.3).

## Why

Jennifer started a round ("test round hi guys") to show colleagues, then removed every coder and diagram. Nothing can take the round off the Rounds list.

## Design (approved by Jennifer, 2026-12-14)

- **Delete round** on a round's page, shown only when the round has no diagrams left in it (every diagram removed, or none ever added). A round that still holds a diagram (coding, review, or finalized) can't be deleted: it is part of the coding record.
- It asks first (destructive): "Delete <name>? It has no diagrams left, so it disappears from the Rounds list. Its record (including any codes from removed diagrams) stays on the server."
- **Server:** `DELETE /api/rounds/:rid`. Any group member. 409 `{ error: 'round still has diagrams' }` when any of its diagrams isn't removed. Soft delete: `coding_rounds.deleted_at` and `deleted_by` (added in SCHEMA and `migrate()`); a `delete` round log entry. A deleted round is left out of `GET /groups/:gid/rounds`, and every route for it answers 404 `round not found`. Nothing else is deleted.
- **Client:** the button sits with the round page's other round actions; after deleting, the page returns to the Rounds list and shows "Deleted <name>.".

## Approaches

Only one fits: a hard delete would drop the round log and any codes, which the rounds design keeps permanently; hiding any round (not just empty ones) was not asked for.

## Left to the builder

Button placement and test coverage.
