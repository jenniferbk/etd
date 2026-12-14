# Archive for deprecated diagrams — short design

Requested 2026-12-14 by Jennifer: "we want our archived diagrams to stay out of data view, basically like trash but not trash."

## Why

The group has vetted diagrams it works from, plus older versions it is retiring. Those are not just "not vetted": they are deprecated and kept only for the record. Today they still appear in the Diagrams grid, the Data view, Export all, and the list of diagrams a round can use.

## What it does

- **Archive** on every diagram's ⋯ menu (next to Move to trash). Any group member can archive or unarchive, as with the trash. It asks first: "Archive <title>? It leaves the Diagrams list, the Data view and exports, and becomes read-only. Anyone in the group can unarchive it from the Archive tab."
- **An Archive tab** in the Workspace, beside Trash. It lists archived diagrams with title, folder, who archived it and when. Each row has **Open** (read-only) and **Unarchive**. Unarchiving puts the diagram back where it was, in the same folder.
- **Archived diagrams are left out of:** the Diagrams grid and list, folder counts, search, the library Data view (whole group or one folder), Export all, Import (an import row for an archived diagram is skipped with the reason "archived"), Start a round and Add diagram, and Element styles' Apply to every diagram.
- **Opening one** is allowed from the Archive tab or a saved link. It shows a banner, "Archived · read-only", with an Unarchive button. Its History, notes and chat stay viewable.
- **Not trash.** Archived diagrams are never emptied or purged, and Trash and Archive don't mix: trashing an archived diagram is refused (unarchive it first), and archiving a trashed one is refused.
- **Rounds.** A diagram in an open round can't be archived (it's in the middle of coding). Past finalized rounds that included it keep their records and exports.

## Calls I made (for you to check)

- **Read-only, enforced by the server.** An archived diagram refuses content changes the way a diagram locked for coding does, so an older open tab can't change the record by accident. To edit it, unarchive it first. Cost: someone who wants to tweak an old version has one extra click.
- **No bulk archive** in this first version: one diagram at a time from its menu. If you're retiring many at once, I can add "Archive all in this folder" later.

## Approaches considered

- **A status value ("deprecated") next to vetted / not vetted.** Rejected: status is a coding field that the Data view shows and edits, so deprecated diagrams would still be in every list unless each view filtered on it.
- **An "Archive" folder.** Rejected: folders only organize; the Data view, exports and round candidates would still include them.
- **A separate archived state like the trash (chosen).** It is the one way that keeps them out of every list by default.

## Server sketch (for the builder)

`diagrams.archived_at`, `archived_by` (SCHEMA + `migrate()`); `POST /api/diagrams/:id/archive`, `DELETE /api/diagrams/:id/archive`; `GET /api/groups/:id/archive`. Every query that filters `deleted_at IS NULL` for a list also filters `archived_at IS NULL`. Content writes on an archived diagram are refused through the same path as the coding lock (423 / 400 for live ops) with `{ error: 'diagram is archived' }`.
