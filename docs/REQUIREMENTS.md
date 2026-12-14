# Extended Toulmin Diagram Editor
## Requirements Specification Document

**Version:** 1.0  
**Date:** January 10, 2026  
**Purpose:** Web-based visual editor for creating Extended Toulmin argumentation diagrams used in mathematics education research, based on AnnaMarie Conner's framework for analyzing collective argumentation in classrooms.

---

## 1. Overview

### 1.1 Background
Extended Toulmin diagrams expand Stephen Toulmin's model of argumentation to analyze classroom discourse. They track not only argument structure (claims, data, warrants, etc.) but also **who contributed each component** (teacher vs. students) and **how teachers support argumentation** through questioning and other moves.

### 1.2 Core Use Cases
1. Researchers analyze video/transcript data of classroom mathematical discussions
2. Create diagrams showing argument flow and contributor attribution
3. Embed video screenshots as evidence within diagram elements
4. Export publication-ready diagrams for papers and presentations
5. Save/load diagrams for iterative analysis

---

## 2. Element Types

### 2.1 Argument Components (Toulmin Elements)

These are the structural components of arguments. Each can be contributed by students, teachers, or jointly.

| Component | Description | Can Connect To |
|-----------|-------------|----------------|
| **Data** | Facts, evidence, or given information | Claims, Warrants |
| **Claim** | Assertion being argued for | Other Claims (as data) |
| **Warrant** | Reasoning connecting data to claim | Claims |
| **Backing** | Support for the warrant | Warrants |
| **Qualifier** | Conditions limiting the claim | Claims |
| **Rebuttal** | Exceptions or counterarguments | Claims, Warrants, or the Data→Claim connection (perpendicular attachment) |

**Compound Types:** Elements can serve dual roles, indicated by compound labels:
- "Warrant/Data 1" — serves as warrant for one claim and data for another
- "Data/Claim 1" — functions as both

### 2.2 Contributor Styles

Each argument component is styled based on who contributed it:

| Contributor | Shape | Border Style | Border Color | Fill |
|-------------|-------|--------------|--------------|------|
| Given/Initial Data | Rectangle | Solid (3px) | Green (#228B22) | White or light green |
| Student Contribution | Rectangle | Dashed (3px) | Blue (#0000CD) | White |
| Joint (Teacher+Student) | Rectangle | Dashed (3px) | Purple (#800080) | White |
| Implicit | Cloud/Thought bubble | Solid (2px) | Black (#000000) | White |

### 2.3 Teacher Support Elements

Teacher actions that support (but are not part of) the argument structure:

| Type | Shape | Border Style | Border Color | Fill Color |
|------|-------|--------------|--------------|------------|
| Teacher Action (general) | Ellipse | Solid (2px) | Red (#CC0000) | White |
| Question (coded) | Rounded Rectangle | Solid (2px) | Aqua (#00CED1) | Light aqua (#E0FFFF) |
| Other Support (coded) | Rounded Rectangle | Solid (2px) | Gold (#DAA520) | Light yellow (#FFFACD) |
| Other Support: Displays | Ellipse | Solid (2px) | Contributor color | White (#FFFFFF) |

Each subtype can override its type's shape and fill in Settings. "Displays" defaults to a white ellipse (2026-10-12); diagrams saved before then are migrated on load.

**Other Support Subtypes** (displayed as label within element):
- Displays
- Suggests
- Summarizes
- Restates
- Highlights
- Validates
- (User should be able to add custom subtypes)

### 2.4 Element Content Structure

Each element contains:

```
┌─────────────────────────────────┐
│ [Underlined Label]              │  ← e.g., "Claim 1", "Warrant/Data 2"
│                                 │
│ [Main text content]             │  ← The actual argument content
│                                 │
│ [Optional: Embedded Image]      │  ← Video screenshot
│                                 │
│ [Optional: Attribution]         │  ← e.g., "(E1, 43:00)" or "(B, 45:25)"
└─────────────────────────────────┘
```

**Text Formatting:**
- Label: Underlined, positioned at top
- Content: Regular text, may include brackets for implied/reconstructed speech
- Attribution: Smaller text, parenthetical, typically includes speaker code and timestamp

---

## 3. Connections

### 3.1 Arrow Types

| Arrow Type | Style | Color | Use |
|------------|-------|-------|-----|
| Standard Support | Solid line, filled arrowhead | Black | Data→Claim, Warrant→Claim, etc. |
| Counterclaim | Solid line, **no** arrowhead, short slash (/) at the midpoint | Black | Two claims that counter each other (symmetric; does not change either claim's derived role) |

### 3.2 Connection Rules
- Arrows originate from: Data, Warrant, Backing, Claim (when serving as data)
- Arrows terminate at: Claims, Warrants
- Warrants typically connect to the arrow between Data and Claim (perpendicular attachment)
- Backing connects to Warrants
- Qualifiers connect to Claims
- Rebuttals connect to Claims, or attach perpendicularly to a Data→Claim connection (to rebut the inference itself)

### 3.3 Teacher Element Positioning
- Teacher questioning/support elements are positioned **adjacent to or overlapping** the argument element they relate to
- They do NOT use arrows to connect; spatial proximity indicates relationship
- Multiple teacher elements can cluster around a single argument element

---

## 4. User Interface

### 4.1 Layout

```
┌────────────────────────────────────────────────────────────────────┐
│ [Toolbar]                                                          │
│ Save | Load | Export PNG | Export SVG | Export PDF | Undo | Redo   │
├──────────────┬─────────────────────────────────────────────────────┤
│              │                                                     │
│  [Element    │              [Canvas Area]                          │
│   Palette]   │                                                     │
│              │   - Infinite/large scrollable canvas                │
│  ┌─────────┐ │   - Grid background (optional, toggleable)          │
│  │ Data    │ │   - Zoom controls                                   │
│  └─────────┘ │                                                     │
│  ┌─────────┐ │                                                     │
│  │ Claim   │ │                                                     │
│  └─────────┘ │                                                     │
│  ┌─────────┐ │                                                     │
│  │ Warrant │ │                                                     │
│  └─────────┘ │                                                     │
│  ...        │                                                     │
│              │                                                     │
│  [Contrib.  │                                                     │
│   Selector] │                                                     │
│  ○ Given    │                                                     │
│  ○ Student  │                                                     │
│  ○ Joint    │                                                     │
│  ○ Implicit │                                                     │
│              │                                                     │
│  [Teacher   │                                                     │
│   Support]  │                                                     │
│  ┌─────────┐ │                                                     │
│  │Question │ │                                                     │
│  └─────────┘ │                                                     │
│  ┌─────────┐ │                                                     │
│  │Other    │ │                                                     │
│  └─────────┘ │                                                     │
│              │                                                     │
├──────────────┴─────────────────────────────────────────────────────┤
│ [Properties Panel - appears when element selected]                 │
│ Label: [________] Type: [Claim ▼] Number: [1]                      │
│ Content: [________________________]                                │
│ Attribution: [________] Timestamp: [__:__]                         │
│ Image: [Choose File] [Clear]                                       │
└────────────────────────────────────────────────────────────────────┘
```

### 4.2 Palette Behavior
1. Click element type in palette
2. Select contributor type (for argument components) or support type (for teacher elements)
3. Click on canvas to place element
4. OR drag from palette to canvas

### 4.3 Element Interactions

**Selection:**
- Click to select single element
- Shift+click for multi-select
- Click+drag on canvas for marquee selection

**Editing:**
- Double-click element to edit text inline
- Selected element shows properties in Properties Panel
- Drag to move
- Drag handles to resize

**Connections:**
- Select source element
- Press 'C' or click "Connect" button
- Click target element
- Arrow appears connecting them
- Click on arrow to select and edit properties

**Context Menu (right-click):**
- Edit
- Duplicate
- Delete
- Bring to Front / Send to Back
- Change Contributor Type
- Add Image

### 4.4 Key/Legend Generator

**Auto-generated legend** showing all element types used in current diagram:
- Can be positioned anywhere on canvas
- Updates automatically when new element types are added
- Toggleable visibility
- Styled to match the examples (boxed, labeled)

---

## 5. Image Embedding

### 5.1 Supported Formats
- PNG, JPG, GIF
- Paste from clipboard (Cmd/Ctrl+V when element selected)
- Drag and drop onto element
- File picker in properties panel

### 5.2 Image Display
- Thumbnail within element (max height ~100px, scales proportionally)
- Click to expand/view full size in modal
- Image positioned below text content, above attribution

### 5.3 Image Source
Primary use case: Screenshots from classroom video
- User captures screenshot externally
- Pastes or imports into element
- Timestamp in attribution corresponds to video time

---

## 6. File Operations

### 6.1 Save Format
**JSON structure:**
```json
{
  "version": "1.0",
  "metadata": {
    "title": "Episode 4 Analysis",
    "author": "Researcher Name",
    "created": "2026-01-10T14:30:00Z",
    "modified": "2026-01-10T15:45:00Z"
  },
  "canvas": {
    "width": 2000,
    "height": 1500,
    "zoom": 1.0,
    "panX": 0,
    "panY": 0
  },
  "elements": [
    {
      "id": "elem-001",
      "type": "argument",
      "argumentType": "claim",
      "contributor": "student",
      "label": "Claim 1",
      "content": "It's not growth or decay.",
      "attribution": {
        "speaker": "S1",
        "timestamp": "12:34"
      },
      "image": null,
      "position": { "x": 400, "y": 100 },
      "size": { "width": 180, "height": 80 }
    },
    {
      "id": "elem-002",
      "type": "teacherSupport",
      "supportType": "question",
      "subtype": null,
      "content": "Why is this one not growing or decay?",
      "attribution": {
        "code": "ER1",
        "timestamp": null
      },
      "position": { "x": 420, "y": 50 },
      "size": { "width": 120, "height": 60 }
    }
  ],
  "connections": [
    {
      "id": "conn-001",
      "from": "elem-003",
      "to": "elem-001",
      "type": "support"
    }
  ],
  "legend": {
    "visible": true,
    "position": { "x": 900, "y": 50 }
  }
}
```

**Since 1.7 — `notes`:** an optional top-level array of analytic notes `{ id, text, author?, createdAt, updatedAt?, anchor?: { kind: 'element' | 'connection', id } }`. Notes are researcher memos: they save with the diagram (and with every library version) but are never drawn in PNG/SVG/PDF/DiagramMix exports. A note whose anchored item was deleted is kept and shown as detached.

**Since 1.10 — `episode`:** an optional top-level object `{ status?: 'vetted' | 'not vetted', sgwc?: 'SG' | 'WC', discipline?: string, clip?: string }`, saved and versioned with the diagram. Files at 1.9 or earlier load unchanged with no episode fields. Status is never inferred: it starts blank and only a person sets it. If Clip is blank, the Data view shows the bracketed time range from the diagram's info box in gray as a suggestion; it is stored only when someone confirms or edits it.

**Since 1.11 — move `category`:** a Question or Other move may carry an optional `category`, a codebook category id, so a move can be coded to a category without a kind. When the move has a kind (`subtype`), the kind's category wins and the stored one is ignored. Action moves never carry a category or kind. Files at 1.10 or earlier load unchanged.

**Note `tag` (still 1.11):** a note may carry an optional `tag: 'consensus'`, marking a coding round's discussion note on a move, written from the review (Section 8, item 18). It is otherwise an ordinary analytic note: it shows in the Notes panel and the Data view Note column and stays after finalizing. The field is optional, so the schema version is unchanged. Coders' own codes, private notes, and flags are never stored in the diagram file; they live in the server's round tables.

### 6.2 Export Formats

| Format | Use Case | Notes |
|--------|----------|-------|
| PNG | Presentations, quick sharing | Rasterized, specify DPI (default 150) |
| SVG | Publication, editing in Illustrator | Vector, editable |
| PDF | Print, publication | Vector, single page |
| JSON | Save/reload, backup | Native format |

### 6.3 Auto-save
- Local storage auto-save every 60 seconds
- Prompt to recover on reload if unsaved changes detected

---

## 7. Technical Requirements

### 7.1 Platform
- Web-based application
- Works in modern browsers (Chrome, Firefox, Safari, Edge)
- Responsive but optimized for desktop (1280px+ width)
- No server required for basic functionality (runs entirely client-side)

### 7.2 Recommended Tech Stack

**Core:**
- React 18+
- TypeScript
- Vite (build tool)

**Canvas/Diagramming:**
Option A: **Konva.js + react-konva** (recommended)
- Good performance for complex diagrams
- Built-in support for shapes, images, transforms
- Active community

Option B: **Fabric.js**
- More full-featured
- Heavier weight
- Good for complex object manipulation

Option C: **React Flow** (if connection-focused)
- Built for node-based diagrams
- May need customization for varied shapes

**State Management:**
- Zustand or Jotai (lightweight)
- Or React Context for simpler approach

**Styling:**
- Tailwind CSS for UI components
- Inline styles for canvas elements (via canvas library)

**File Handling:**
- html2canvas or canvas library native export for PNG
- svg-export utilities for SVG
- jsPDF for PDF generation

### 7.3 Performance Targets
- Support diagrams with 100+ elements smoothly
- Zoom range: 25% - 400%
- Export resolution up to 300 DPI

---

## 8. Future Enhancements (Out of Scope for V1)

These are NOT required for initial release but noted for potential future development:

1. **Collaboration** - Real-time multi-user editing
2. **Video Integration** - Direct video player with frame capture
3. **Template Library** - Pre-built diagram templates
4. **Transcript Import** - Parse transcript files to auto-suggest elements
5. **Analysis Tools** - Count elements by type, contributor statistics
6. **Cloud Storage** - Save/sync to Google Drive, Dropbox
7. **Version History** - Track changes over time
8. **Presentation Mode** - Step-through animation of argument construction
9. **Desktop App** - Locally installed editor (macOS/Windows) that runs fully offline and can optionally connect to a group library server (team request, 2026-09-21)
10. **Custom File Extension** - Save diagrams under an ETD-specific extension registered to the desktop app, so double-clicking a file opens it in the editor (team request, 2026-09-21)
11. **Resizable Embedded Images** - ~~Images embedded in elements are fixed-size today~~ **Shipped 2026-09-24:** the Scale slider goes to 300% and the element widens to fit (team request, 2026-09-21)
12. **Straighter Auto-Routing** - Auto-routed connectors sometimes carry an unnecessary jog (a small `_|-` turn); eliminate these algorithmically where possible, with a click-to-straighten fallback (team request, 2026-09-21; example picture received 2026-10-19). **Built 2026-10-19:** auto-routed lines between any two boxes that overlap vertically (or horizontally) by at least 10px draw as one straight line instead of a Z. Hand-placed routes never change on their own; **Straighten** (right-click a line, or the button beside Reset routing) clears the routing when the boxes can be joined straight, otherwise removes steps under 20px from the hand-placed route
13. **Workspace Management** - As the shared library grows: folders to organize diagrams; Finder-style display modes (thumbnail grid as today, plus a details/list view with sortable columns such as title, last edited, editor, versions); and search across diagram titles (team request, 2026-09-24). **Built 2026-10-19:** one level of folders per group (any member can create, rename, or delete; deleting moves its diagrams back to All diagrams), "Move to folder…" on every diagram's ⋯ menu, a new diagram started inside a folder is filed there on Add to library, a grid/list toggle with sortable list columns (title, last edited, editor, versions) and a sort control in grid view (both remembered per browser), and title search across all folders
14. **Live Collaboration** - Real-time multi-user editing with continuous autosave, presence avatars, and teammate selection outlines for library diagrams (requested and built 2026-10-12; see docs/superpowers/specs/2026-10-12-live-collaboration-design.md)
15. **Live Cursors, Summon, and Chat** - Requested 2026-10-19, built the same day. Teammates' pointers are shown on the canvas in their presence color with a name tag (live only, never saved or exported). Clicking the presence avatars lists who is here, with **Go to** (center on that person's pointer) and **Summon** (ask them, or everyone, to look at your current view; they see a banner and their view only moves if they choose Go). A **Chat** panel per library diagram keeps messages with the diagram (stored in the `comments` table), with an unread badge on the header button
16. **Data View, Export All / Import, and the Shared Codebook** - Requested and built 2026-11-16 (see docs/superpowers/specs/2026-11-16-data-view-design.md). Library features, hidden when signed out. **Data view:** a Diagram | Data toggle on the canvas and a Data entry in the library show one diagram or the whole group (optionally one folder; trashed diagrams excluded) in Anna Conner's layout: one row group per argument component with its responsive moves beside it in First pass (untyped), Question, and Other column groups. Every row repeats its component and episode cells, so sorting and filtering never split a group. Editable cells save as normal diagram edits (canvas, live sessions, History); Type and Kind are codebook dropdowns, and Category is always looked up from the Kind, never stored (superseded by item 17: categories are now codebook entries and can be stored on a move). Clicking a row opens the diagram and selects the element. Unlinked moves sit in a final "(not linked to a component)" group per episode. **Export all:** one .xlsx (Data and Codebook sheets) named `ETD data – <group name> – <YYYY-MM-DD>.xlsx`, with frozen headers, autofilter, hidden ID columns, a Kind dropdown that depends on Type, a Category VLOOKUP (format 1; replaced by plain dropdowns in format 2, item 17), and conditional formats that survive sorting. **Import:** reads only Clip, Status, SG/WC, Discipline, each untyped move's Type, and each move's Kind from a workbook made by Export all; rows match by hidden IDs, only cells changed since export are written, conflicts with newer diagram edits default to the diagram's value, and a preview lists changes, conflicts, and skips with reasons before anything is written. Each affected diagram gets one History version labeled "Import from <file name>". **Shared codebook:** one per group, stored on the server; moves store the kind id in `subtype`, so rename, merge (A reads as B everywhere), and retire (hidden from dropdowns, kept on coded moves) never break existing codes. Any group member can edit it from the Codebook tab; every change is logged with who, when, and old → new. A group's codebook starts from the subtypes already in its diagrams; the 34-kind research seed is applied to the research group by a one-time script (see server/README.md, "Seeding the research codebook"). Schema 1.10 adds the `episode` object (Section 6.1)
17. **Category-First Coding and View Jumps** - Requested 2026-12-07 after the team's review of the Data view; phase 1 of docs/superpowers/specs/2026-12-07-coding-rounds-design.md (§4, §5). **Categories** are codebook entries of their own: add, rename, and retire (never merged), logged like kinds; kinds reference a category id. A responsive move is coded Type, then Category, then Kind, and may stop after Type or after Category; when a move has a kind, the kind's category wins. A category or kind whose type doesn't match the move's type is flagged, never silently retyped. **One picker** (Type → Category → Kind) is used in Properties, in the canvas right-click "Code move…", and in the Data view, where Category now comes before Kind; with no category chosen, Kind lists every kind for the type grouped by category, and picking one sets its category. The Palette groups kinds by category, and "Kind" replaces "Subtype" in all UI text. **Export all** uses format 2: Category is exported and importable, with plain dropdowns from named ranges (no dependent lists); format 1 workbooks are rejected. **Jumps:** right-click a Data view row → "Show on diagram" selects and centers the element, zooming in to a readable size if far out; right-click a diagram element → "Show in Data view" opens that diagram's Data view, scrolls to its row and briefly highlights it, clearing a filter that hides it with a notice (not offered for info boxes). Schema 1.11 adds the move's `category` (Section 6.1). Multi-coder coding rounds and consensus review (spec §3) are phase 2 (item 18).
18. **Coding Rounds and Consensus Review** - Requested 2026-12-07; phase 2 of docs/superpowers/specs/2026-12-07-coding-rounds-design.md (§3), built 2026-12-07 to 2026-12-08 (plan: docs/superpowers/plans/2026-12-07-phase2-coding-rounds.md). Library features, hidden when signed out. Any group member can do every round action; hard-to-undo actions (removing a coder or diagram that has codes, finalizing) ask first, and every round action is logged with who and when. **Rounds:** the Rounds page starts a round from a name, a set of vetted diagrams not already in an open round, and a set of coders; diagrams and coders can be added or removed while it is open. The round's progress shows, per diagram, each coder's moves coded and whether they submitted, never their codes. **The lock:** while a diagram is in an open round the server refuses content changes on every write path (live edits get a 400 with the lock body so older tabs drop just that batch; every other path gets a 423). Layout, analytic notes, and episode fields other than Status stay editable, and Status stays `vetted`. A banner names the round. **Unlock to fix** lets anyone correct the diagram, then **Relock**; a move added during a fix is uncoded in every coding copy, and a deleted move's codes stay in the record and leave review. **Coding:** an assigned coder who opens the diagram from anywhere lands in their private coding copy (a "View master" link covers the rare need): only their own codes, every move starting as Action, shared notes hidden. Properties, "Code move…", and the Data view all write to the coder's layer, never the master, with a Saved / Couldn't save indicator; each move can carry a private note and a flag for meeting. The server returns only the caller's own layer until that diagram's review starts. **My coding** lists the user's diagrams in open rounds with progress ("12 of 31 moves coded") and a Submit per diagram (it can be taken back until review starts); a header badge counts the diagrams waiting on the user. **Review** (one diagram at a time): **Start review** warns and names anyone who hasn't submitted, then freezes every coder's codes for that diagram; coders in coding mode switch to the review on their next light poll (every 15 s and on window focus). The review table (Data view, one row per move) and the canvas (green / orange / gray rings and a review side panel) show the same state: each coder's code, flag, and private note, a Consensus picker, and a discussion note, with a summary bar, a "Disagreements and flagged only" filter, and Prev / Next. Agreement compares codes resolved through the codebook (merged kinds agree; the same category with no kind agrees; unanimous Action is gray, not green). Consensus picks and notes sync to everyone viewing, and every consensus change is logged. **Back to coding** (added 2026-12-14; docs/superpowers/specs/2026-12-14-back-to-coding-design.md), in the review banner and on the round page, undoes Start review for a diagram not yet finalized: it asks first, keeps every coder's codes, private notes, and flags, clears submissions and consensus picks (the log entry records what it cleared), leaves the lock as it was, and leaves discussion notes on the diagram. **Practice rounds** (added 2026-12-14; docs/superpowers/specs/2026-12-14-practice-rounds-design.md) start from **Start a practice round** on the Rounds page and are practice for their whole life. While coding, each coder still writes only their own codes but sees every other coder's code, flag, and note: under their own code in Properties, as the review's agreement rings on the diagram, and in an Others column in the coding copy's Data view, refreshed every 5 s while the tab is visible and on focus. Everything else works as in a normal round. Finalizing writes a History version labeled "Practice consensus: <round name>". A "Practice" tag marks the round wherever it is named, and its export file name says "(practice)" with a last "Round type" column reading Practice. **Delete round** (added 2026-12-14; docs/superpowers/specs/2026-12-14-delete-empty-round-design.md) is on a round's page only once no diagram is left in it (every one removed, or none added): it asks first, then the round leaves the Rounds list; its record and any codes stay on the server. **Finalize** writes the final codes into the master's moves (an explicit pick; else the agreed code; else Action) as one History version labeled "Consensus: <round name>", then unlocks the diagram. **Reopen review** relocks it, and re-finalizing writes a new version. Coder codes, private notes, flags, consensus picks, and logs are kept permanently, and a finalized review stays viewable read-only. **Export round (.xlsx)** (or **Export review (.xlsx)** for one diagram) writes one row per move with each coder's code, flag, private note, and submitted state, then the consensus code, agreement, and discussion notes, for diagrams in review or finalized only; codes of removed coders and deleted moves are kept and marked. It is read-only and cannot be imported, and ETD does not compute interrater reliability. Server tables are new and additive (server/README.md, "Coding rounds"). Discussion notes are ordinary analytic notes tagged `consensus` (Section 6.1).
19. **One look for responsive moves, applied group-wide** - Requested 2026-12-14 by Anna Conner (docs/superpowers/specs/2026-12-14-group-move-styles-design.md). New diagrams draw every responsive move as a dashed ellipse: Question and Other on white, uncoded Action on cream (#FFF8DC) so it stands out. Border color still follows the contributor (teacher red, student blue); argument elements are unchanged. Element styles (⋯ → Element styles) on a library diagram has **Apply to every diagram in the group…**: it asks first, then gives every diagram in the group that isn't in the trash the dialog's argument and responsive-move type styles, keeping each diagram's kind styles and codebook mirror, as one History version labeled "Element styles applied" per changed diagram (diagrams that already match are skipped). It also works on diagrams locked for coding. Not shown in a coding copy.
20. **Archive** - Requested 2026-12-14 by Jennifer (docs/superpowers/specs/2026-12-14-archive-design.md): deprecated diagrams kept for the record, "like trash but not trash". Library features. **Archive…** on a diagram's ⋯ menu (any group member; it asks first) takes the diagram out of the Diagrams list and folder counts, the Data view, Export all, Import (its rows are skipped), round candidates, and Element styles' Apply to every diagram. The **Archive** tab, beside Trash, lists archived diagrams with folder, who archived them and when, with **Open** and **Unarchive** (back to the same folder). An archived diagram opens read-only with an "Archived · read-only" banner and an Unarchive button; History and chat still work. The server refuses content writes to it (423, or 400 on live edits) and open tabs turn read-only at once. Archived diagrams are never emptied; a diagram in an open round can't be archived, an archived one can't be trashed or added to a round, and a trashed one can't be archived.
21. **Master change marks** - Requested 2026-12-14 by Jennifer (docs/superpowers/specs/2026-12-14-master-change-marks-design.md): the master often needs fixing mid-coding (splitting or merging a component, naming a speaker, adding a time), and coders need to see what changed. In a coder's coding copy, each master element that is new, changed (text, speaker, time, kind, or what it's attached to; never layout) or removed since the coder last checked it is marked: an amber dashed outline and a "New" or "Changed" tag on the canvas, before → after in Properties, and a "N changes from the master" button in the coding banner listing every change (removed moves show the coder's code) with Go to and **Checked**. A mark stays until Checked and comes back if the element changes again. Marks compare against the master as of the last Relock (edits while unlocked mark nothing until Relock). A coder's starting point is the master when they first need one, kept if they or the diagram are removed and added back. The round page shows each coder's unchecked changes and Start review names coders who have some; submissions are never taken back.

---

## 9. Acceptance Criteria

### 9.1 Minimum Viable Product (MVP)

The editor is complete when a user can:

- [ ] Create a new diagram
- [ ] Add all element types from Section 2
- [ ] Edit element labels and content
- [ ] Embed images in elements
- [ ] Connect elements with arrows
- [ ] Move and resize elements freely
- [ ] Position teacher support elements adjacent to argument elements
- [ ] Generate a legend/key
- [ ] Save diagram to JSON file
- [ ] Load diagram from JSON file
- [ ] Export diagram to PNG
- [ ] Export diagram to SVG

### 9.2 Quality Requirements

- [ ] Elements render with correct colors, borders, and shapes per spec
- [ ] Dashed borders render correctly (not solid)
- [ ] Cloud shape renders as thought bubble (not rectangle)
- [ ] Text is readable at default zoom
- [ ] Images scale proportionally within elements
- [ ] Arrows connect smoothly to element edges
- [ ] Undo/Redo works for all operations
- [ ] No data loss on save/load cycle

---

## 10. Reference Materials

### 10.1 Key Publications
- Conner, A. (2008). Expanded Toulmin diagrams: A tool for investigating complex activity in classrooms. *Proceedings of PME 32*, Vol. 2, pp. 361-368.
- Conner, A., Singletary, L. M., Smith, R. C., Wagner, P. A., & Francisco, R. T. (2014). Teacher support for collective argumentation. *Educational Studies in Mathematics*, 86(3), 401-429.

### 10.2 Visual References
- Screenshot examples provided show exact styling requirements
- Key box format should match examples exactly

---

## Appendix A: Color Reference

```css
/* Contributor Colors */
--given-data-green: #228B22;
--student-blue: #0000CD;
--joint-purple: #800080;
--implicit-black: #000000;

/* Teacher Support Colors */
--teacher-red: #CC0000;
--question-aqua: #00CED1;
--question-fill: #E0FFFF;
--other-support-gold: #DAA520;
--other-support-fill: #FFFACD;

/* UI Colors */
--canvas-background: #FFFFFF;
--grid-lines: #E5E5E5;
--selection-highlight: #4A90D9;
```

## Appendix B: Element Dimensions (Defaults)

| Element Type | Default Width | Default Height | Min Width | Min Height |
|--------------|---------------|----------------|-----------|------------|
| Argument (rectangle) | 180px | 80px | 100px | 50px |
| Teacher Ellipse | 140px | 60px | 80px | 40px |
| Teacher Rounded Rect | 160px | 50px | 100px | 40px |
| Implicit Cloud | 140px | 60px | 80px | 40px |

## Appendix C: Keyboard Shortcuts

| Action | Shortcut |
|--------|----------|
| Save | Cmd/Ctrl + S |
| Load | Cmd/Ctrl + O |
| Undo | Cmd/Ctrl + Z |
| Redo | Cmd/Ctrl + Shift + Z |
| Delete selected | Delete / Backspace |
| Duplicate | Cmd/Ctrl + D |
| Select All | Cmd/Ctrl + A |
| Deselect | Escape |
| Connect mode | C |
| Toggle notes panel | N |
| Zoom In | Cmd/Ctrl + Plus |
| Zoom Out | Cmd/Ctrl + Minus |
| Zoom to Fit | Cmd/Ctrl + 0 |
| Pan (when zoomed) | Space + drag |

---

*End of Requirements Document*
