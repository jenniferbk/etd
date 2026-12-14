import { isDeepStrictEqual } from 'node:util';
import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../auth.js';
import { getRole } from '../access.js';
import { packSnapshot, unpackSnapshot } from '../snapshots.js';
import type { Db } from '../db.js';
import type { LiveRooms } from '../live.js';
import { opSchema } from '../liveOps.js';
import { currentSnapshot, openRoundFor } from '../rounds/db.js';
import { docRefusedBy, lockBody, opsRefusedBy } from '../rounds/lock.js';

const snapshotSchema = z.record(z.string(), z.unknown());

const MAX_THUMBNAIL_BYTES = 512 * 1024;
const THUMBNAIL_RE = /^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=]+)$/;

/** Decode a thumbnail data URL sent with a save. Anything malformed or too
 *  big yields null and is silently skipped — a thumbnail must never make a
 *  save fail. */
function parseThumbnail(value: unknown): { mime: string; bytes: Buffer } | null {
  if (typeof value !== 'string') return null;
  const m = THUMBNAIL_RE.exec(value);
  if (!m) return null;
  const bytes = Buffer.from(m[2], 'base64');
  if (bytes.length === 0 || bytes.length > MAX_THUMBNAIL_BYTES) return null;
  return { mime: m[1], bytes };
}

interface DiagramRow {
  id: number;
  group_id: number;
  creator_id: number;
  title: string;
  current_version_id: number;
  updated_at: string;
  deleted_at: string | null;
  archived_at: string | null;
}

export const ARCHIVED_ERROR = 'diagram is archived';
/** The refusal body for a write to an archived diagram (400 on /live/ops, 423 elsewhere). */
const archivedBody = (diagramId: number, title: string) => ({ error: ARCHIVED_ERROR, diagramId, title });

const MAX_OPS_PER_BATCH = 5000;

export function diagramRoutes(db: Db, live: LiveRooms): Router {
  const router = Router();
  router.use(requireAuth(db));

  function addVersion(diagramId: number, authorId: number, snapshot: unknown): number {
    const v = db
      .prepare('INSERT INTO diagram_versions (diagram_id, author_id, snapshot_gz) VALUES (?, ?, ?)')
      .run(diagramId, authorId, packSnapshot(snapshot));
    const versionId = Number(v.lastInsertRowid);
    db.prepare(`UPDATE diagrams SET current_version_id = ?, updated_at = datetime('now') WHERE id = ?`).run(
      versionId, diagramId,
    );
    return versionId;
  }

  function storeThumbnail(diagramId: number, value: unknown): void {
    const thumb = parseThumbnail(value);
    if (!thumb) return;
    db.prepare('UPDATE diagrams SET thumbnail = ?, thumbnail_mime = ? WHERE id = ?').run(
      thumb.bytes, thumb.mime, diagramId,
    );
  }

  // Trashed diagrams answer 410 on every route except the trash routes,
  // which pass allowTrashed.
  function getDiagramForMember(
    req: import('express').Request, res: import('express').Response,
    { allowTrashed = false }: { allowTrashed?: boolean } = {},
  ): DiagramRow | null {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: 'invalid diagram id' });
      return null;
    }
    // Explicit columns: skip the thumbnail blob on every request.
    const row = db
      .prepare(
        `SELECT id, group_id, creator_id, title, current_version_id, updated_at, deleted_at, archived_at
         FROM diagrams WHERE id = ?`,
      )
      .get(id) as DiagramRow | undefined;
    if (!row) {
      res.status(404).json({ error: 'diagram not found' });
      return null;
    }
    if (getRole(db, req.user!.id, row.group_id) === null) {
      res.status(403).json({ error: 'not a member of this diagram\'s group' });
      return null;
    }
    if (row.deleted_at !== null && !allowTrashed) {
      res.status(410).json({ error: 'this diagram is in the trash' });
      return null;
    }
    return row;
  }

  /** True when folderId is null (top level) or a folder of this group. */
  function folderBelongsToGroup(folderId: number | null, groupId: number): boolean {
    if (folderId === null) return true;
    return db.prepare('SELECT 1 FROM folders WHERE id = ? AND group_id = ?').get(folderId, groupId) !== undefined;
  }

  router.post('/diagrams', (req, res) => {
    const parsed = z
      .object({
        groupId: z.number().int(), title: z.string().trim().min(1), snapshot: snapshotSchema,
        thumbnail: z.unknown().optional(), folderId: z.number().int().nullable().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid request' });
      return;
    }
    const { groupId, title, snapshot } = parsed.data;
    const folderId = parsed.data.folderId ?? null;
    if (getRole(db, req.user!.id, groupId) === null) {
      res.status(403).json({ error: 'not a member of this group' });
      return;
    }
    if (!folderBelongsToGroup(folderId, groupId)) {
      res.status(400).json({ error: 'that folder is not in this group' });
      return;
    }
    let id = 0;
    let currentVersionId = 0;
    db.transaction(() => {
      const d = db
        .prepare('INSERT INTO diagrams (group_id, creator_id, title, folder_id) VALUES (?, ?, ?, ?)')
        .run(groupId, req.user!.id, title, folderId);
      id = Number(d.lastInsertRowid);
      currentVersionId = addVersion(id, req.user!.id, snapshot);
      storeThumbnail(id, parsed.data.thumbnail);
    })();
    res.json({ id, currentVersionId });
  });

  router.get('/groups/:id/diagrams', (req, res) => {
    const groupId = Number(req.params.id);
    if (!Number.isInteger(groupId)) {
      res.status(400).json({ error: 'invalid group id' });
      return;
    }
    if (getRole(db, req.user!.id, groupId) === null) {
      res.status(403).json({ error: 'not a member of this group' });
      return;
    }
    const rows = db
      .prepare(
        `SELECT d.id, d.title, d.updated_at AS updatedAt, u.display_name AS lastEditor,
                (SELECT COUNT(*) FROM diagram_versions v WHERE v.diagram_id = d.id) AS versionCount,
                d.thumbnail IS NOT NULL AS hasThumbnail,
                d.folder_id AS folderId, d.created_at AS createdAt, cu.display_name AS creator
         FROM diagrams d
         JOIN diagram_versions cv ON cv.id = d.current_version_id
         JOIN users u ON u.id = cv.author_id
         JOIN users cu ON cu.id = d.creator_id
         WHERE d.group_id = ? AND d.deleted_at IS NULL AND d.archived_at IS NULL
         ORDER BY d.updated_at DESC, d.id DESC`,
      )
      .all(groupId) as { hasThumbnail: number }[];
    res.json(rows.map((r) => ({ ...r, hasThumbnail: r.hasThumbnail === 1 })));
  });

  router.get('/groups/:id/data', (req, res) => {
    const groupId = Number(req.params.id);
    if (!Number.isInteger(groupId)) {
      res.status(400).json({ error: 'invalid group id' });
      return;
    }
    if (getRole(db, req.user!.id, groupId) === null) {
      res.status(403).json({ error: 'not a member of this group' });
      return;
    }
    const rows = db
      .prepare(
        `SELECT d.id, d.title, d.folder_id AS folderId, d.current_version_id AS currentVersionId, v.snapshot_gz AS gz
         FROM diagrams d JOIN diagram_versions v ON v.id = d.current_version_id
         WHERE d.group_id = ? AND d.deleted_at IS NULL AND d.archived_at IS NULL ORDER BY d.id`,
      )
      .all(groupId) as { id: number; title: string; folderId: number | null; currentVersionId: number; gz: Buffer }[];
    res.json({
      diagrams: rows.map(({ gz, ...r }) => {
        const open = live.liveDoc(r.id);
        return {
          ...r,
          currentVersionId: open ? open.currentVersionId : r.currentVersionId,
          snapshot: open ? open.doc : unpackSnapshot(gz),
        };
      }),
    });
  });

  // Bulk edit across a group's diagrams (spreadsheet import). Every target
  // is validated before any is touched; each gets one labeled version.
  router.post('/groups/:id/data/apply', (req, res) => {
    const groupId = Number(req.params.id);
    if (!Number.isInteger(groupId)) {
      res.status(400).json({ error: 'invalid group id' });
      return;
    }
    if (getRole(db, req.user!.id, groupId) === null) {
      res.status(403).json({ error: 'not a member of this group' });
      return;
    }
    const parsed = z
      .object({
        label: z.string().min(1).max(200),
        edits: z
          .array(z.object({ diagramId: z.number().int(), ops: z.array(opSchema).min(1).max(MAX_OPS_PER_BATCH) }))
          .min(1).max(500),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid bulk edit' });
      return;
    }
    const { label } = parsed.data;
    // One batch (and so one labeled version) per diagram, ops in request order.
    const merged = new Map<number, typeof parsed.data.edits[number]['ops']>();
    for (const e of parsed.data.edits) merged.set(e.diagramId, [...(merged.get(e.diagramId) ?? []), ...e.ops]);
    for (const [diagramId, ops] of merged) {
      const d = db.prepare('SELECT group_id, title, deleted_at, archived_at FROM diagrams WHERE id = ?').get(diagramId) as
        { group_id: number; title: string; deleted_at: string | null; archived_at: string | null } | undefined;
      if (!d || d.group_id !== groupId) {
        res.status(400).json({ error: `diagram ${diagramId} is not in this group`, diagramId });
        return;
      }
      if (d.deleted_at !== null) {
        res.status(410).json({ error: `diagram ${diagramId} is in the trash`, diagramId });
        return;
      }
      if (d.archived_at !== null) {
        res.status(423).json(archivedBody(diagramId, d.title));
        return;
      }
      const lockedBy = opsRefusedBy(db, diagramId, ops);
      if (lockedBy !== null) {
        res.status(423).json(lockBody(lockedBy, diagramId, d.title));
        return;
      }
    }
    // Not atomic across diagrams (each is its own version, and open editors
    // see ops live). A failure on one diagram does not undo the others: it is
    // reported in `failed`, and the status is 500 only if nothing succeeded.
    const clientId = `import:${req.user!.id}`;
    const results: { diagramId: number; versionId: number }[] = [];
    const failed: { diagramId: number; error: string }[] = [];
    let i = 0;
    for (const [diagramId, ops] of merged) {
      try {
        const versionId = live.applyAndSave(diagramId, clientId, `import:${Date.now()}:${i++}`, ops, req.user!, label);
        results.push({ diagramId, versionId });
      } catch (err) {
        failed.push({ diagramId, error: err instanceof Error ? err.message : 'apply failed' });
      }
    }
    res.status(results.length === 0 ? 500 : 200).json(failed.length > 0 ? { results, failed } : { results });
  });

  // Element styles for the whole group (Element styles → "Apply to every
  // diagram in the group"): each non-trashed diagram's argument and
  // responsive-move type styles become these; its kinds (subtypes) and
  // codebook categories are kept. One labeled version per changed diagram;
  // diagrams that already match are skipped. A `set styleConfig` op is
  // allowed on a diagram locked for coding.
  const typeStyle = z.object({
    label: z.string().min(1).max(100),
    borderStyle: z.enum(['solid', 'dashed', 'dotted']),
    borderShape: z.enum(['rectangle', 'rounded', 'ellipse']),
    backgroundColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
  });
  const elementStylesSchema = z.object({
    argumentTypes: z.object({
      data: typeStyle, claim: typeStyle, warrant: typeStyle, backing: typeStyle, qualifier: typeStyle, rebuttal: typeStyle,
    }),
    supportTypes: z.object({ action: typeStyle, question: typeStyle, other: typeStyle }),
  });
  router.post('/groups/:id/element-styles', (req, res) => {
    const groupId = Number(req.params.id);
    if (!Number.isInteger(groupId)) {
      res.status(400).json({ error: 'invalid group id' });
      return;
    }
    if (getRole(db, req.user!.id, groupId) === null) {
      res.status(403).json({ error: 'not a member of this group' });
      return;
    }
    const parsed = elementStylesSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid element styles' });
      return;
    }
    const { argumentTypes, supportTypes } = parsed.data;
    const rows = db.prepare('SELECT id, title FROM diagrams WHERE group_id = ? AND deleted_at IS NULL AND archived_at IS NULL ORDER BY id').all(groupId) as
      { id: number; title: string }[];
    let updated = 0;
    let skipped = 0;
    // A failure on one diagram doesn't stop the rest; it is reported, and
    // running it again skips the diagrams already updated.
    const failed: { diagramId: number; title: string; error: string }[] = [];
    for (const { id: diagramId, title } of rows) {
      try {
        const snap = currentSnapshot(db, live, diagramId) as { styleConfig?: unknown } | null;
        const current = snap && typeof snap.styleConfig === 'object' && snap.styleConfig !== null
          ? snap.styleConfig as Record<string, unknown>
          : {};
        if (isDeepStrictEqual(current.argumentTypes, argumentTypes) && isDeepStrictEqual(current.supportTypes, supportTypes)) {
          skipped += 1;
          continue;
        }
        const value = { ...current, argumentTypes, supportTypes };
        live.applyAndSave(
          diagramId, `styles:${req.user!.id}`, `styles:${Date.now()}:${diagramId}`,
          [{ t: 'set', k: 'styleConfig', value }], req.user!, 'Element styles applied',
        );
        updated += 1;
      } catch (err) {
        failed.push({ diagramId, title, error: err instanceof Error ? err.message : 'apply failed' });
      }
    }
    res.json(failed.length > 0 ? { updated, skipped, failed } : { updated, skipped });
  });

  router.get('/diagrams/:id/thumbnail', (req, res) => {
    const row = getDiagramForMember(req, res);
    if (!row) return;
    const t = db.prepare('SELECT thumbnail, thumbnail_mime FROM diagrams WHERE id = ?').get(row.id) as
      { thumbnail: Buffer | null; thumbnail_mime: string | null };
    if (!t.thumbnail || !t.thumbnail_mime) {
      res.status(404).json({ error: 'no thumbnail yet' });
      return;
    }
    res.set('Cache-Control', 'private, no-cache').type(t.thumbnail_mime).send(t.thumbnail);
  });

  router.get('/diagrams/:id', (req, res) => {
    const row = getDiagramForMember(req, res);
    if (!row) return;
    // While someone has it open, the live document is newer than the last autosave.
    const open = live.liveDoc(row.id);
    const snapshot = open
      ? open.doc
      : unpackSnapshot(
          (db.prepare('SELECT snapshot_gz FROM diagram_versions WHERE id = ?').get(row.current_version_id) as {
            snapshot_gz: Buffer;
          }).snapshot_gz,
        );
    res.json({
      id: row.id,
      groupId: row.group_id,
      title: row.title,
      currentVersionId: open ? open.currentVersionId : row.current_version_id,
      updatedAt: row.updated_at,
      snapshot,
    });
  });

  router.get('/diagrams/:id/versions', (req, res) => {
    const row = getDiagramForMember(req, res);
    if (!row) return;
    const versions = db
      .prepare(
        `SELECT v.id, u.display_name AS author, COALESCE(v.saved_at, v.created_at) AS createdAt, v.auto, v.label
         FROM diagram_versions v JOIN users u ON u.id = v.author_id
         WHERE v.diagram_id = ? ORDER BY v.id DESC`,
      )
      .all(row.id) as { id: number; author: string; createdAt: string; auto: number; label: string | null }[];
    res.json(versions.map((v) => ({ ...v, auto: v.auto === 1, isCurrent: v.id === row.current_version_id })));
  });

  router.get('/diagrams/:id/versions/:versionId', (req, res) => {
    const row = getDiagramForMember(req, res);
    if (!row) return;
    const versionId = Number(req.params.versionId);
    if (!Number.isInteger(versionId)) {
      res.status(400).json({ error: 'invalid version id' });
      return;
    }
    const v = db
      .prepare(
        `SELECT v.id, v.snapshot_gz, COALESCE(v.saved_at, v.created_at) AS createdAt, u.display_name AS author
         FROM diagram_versions v JOIN users u ON u.id = v.author_id
         WHERE v.id = ? AND v.diagram_id = ?`,
      )
      .get(versionId, row.id) as
      | { id: number; snapshot_gz: Buffer; createdAt: string; author: string }
      | undefined;
    if (!v) {
      res.status(404).json({ error: 'version not found' });
      return;
    }
    res.json({ id: v.id, author: v.author, createdAt: v.createdAt, snapshot: unpackSnapshot(v.snapshot_gz) });
  });

  router.put('/diagrams/:id', (req, res) => {
    const row = getDiagramForMember(req, res);
    if (!row) return;
    const parsed = z
      .object({
        snapshot: snapshotSchema, title: z.string().trim().min(1).optional(),
        baseVersionId: z.number().int().optional(), thumbnail: z.unknown().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid request' });
      return;
    }
    if (row.archived_at !== null) {
      res.status(423).json(archivedBody(row.id, row.title));
      return;
    }
    const lockedBy = docRefusedBy(db, live, row.id, parsed.data.snapshot);
    if (lockedBy !== null) {
      res.status(423).json(lockBody(lockedBy, row.id, row.title));
      return;
    }
    // While the diagram is open for live editing, its in-memory document can
    // be ahead of the database, so a version check against the database is
    // not enough. A non-forced full save is a conflict; a forced one replaces
    // the live document for everyone.
    const liveRoom = live.get(row.id);
    if (liveRoom && liveRoom.clients.size > 0 && parsed.data.baseVersionId !== undefined) {
      res.status(409).json({
        error: 'this diagram is open for live editing — reload to join the session',
        currentVersionId: liveRoom.currentVersionId,
      });
      return;
    }
    if (parsed.data.baseVersionId !== undefined && parsed.data.baseVersionId !== row.current_version_id) {
      res.status(409).json({
        error: 'someone else saved this diagram while you were editing',
        currentVersionId: row.current_version_id,
      });
      return;
    }
    let currentVersionId = 0;
    db.transaction(() => {
      currentVersionId = addVersion(row.id, req.user!.id, parsed.data.snapshot);
      storeThumbnail(row.id, parsed.data.thumbnail);
      if (parsed.data.title) {
        db.prepare('UPDATE diagrams SET title = ? WHERE id = ?').run(parsed.data.title, row.id);
      }
    })();
    live.replaced(row.id, parsed.data.snapshot, currentVersionId);
    res.json({ currentVersionId });
  });

  // ---- Live collaboration -------------------------------------------------
  const clientIdSchema = z.string().min(8).max(100);

  // Server-Sent Events stream: 'hello' (the document), then 'ops', 'presence',
  // 'persisted', 'reset', 'gone', 'cursor', 'summon', 'chat', and the coding
  // round's 'round' and 'review' events.
  router.get('/diagrams/:id/live', (req, res) => {
    const row = getDiagramForMember(req, res);
    if (!row) return;
    const clientId = clientIdSchema.safeParse(req.query.clientId);
    if (!clientId.success) {
      res.status(400).json({ error: 'clientId required' });
      return;
    }
    live.subscribe(row.id, clientId.data, req.user!, res);
  });

  router.post('/diagrams/:id/live/ops', (req, res) => {
    const row = getDiagramForMember(req, res);
    if (!row) return;
    const parsed = z
      .object({
        clientId: clientIdSchema,
        batchId: z.string().min(1).max(200),
        batchNo: z.number().int().positive().optional(),
        ops: z.array(opSchema).min(1).max(MAX_OPS_PER_BATCH),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid edit batch' });
      return;
    }
    const { clientId, batchId, batchNo, ops } = parsed.data;
    // 400, not 423: old tabs drop a batch only on 400 (any other error makes
    // them resend it forever).
    if (row.archived_at !== null) {
      res.status(400).json(archivedBody(row.id, row.title));
      return;
    }
    const lockedBy = opsRefusedBy(db, row.id, ops);
    if (lockedBy !== null) {
      res.status(400).json(lockBody(lockedBy, row.id, row.title));
      return;
    }
    const seq = live.apply(row.id, clientId, batchId, ops, req.user!, batchNo);
    res.json(seq === null ? { duplicate: true } : { seq });
  });

  router.post('/diagrams/:id/live/presence', (req, res) => {
    const row = getDiagramForMember(req, res);
    if (!row) return;
    const parsed = z
      .object({ clientId: clientIdSchema, selectedIds: z.array(z.string()).max(1000) })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid presence update' });
      return;
    }
    live.setSelection(row.id, parsed.data.clientId, parsed.data.selectedIds);
    res.status(204).end();
  });

  const coord = z.number().finite().min(-1e7).max(1e7);

  router.post('/diagrams/:id/live/cursor', (req, res) => {
    const row = getDiagramForMember(req, res);
    if (!row) return;
    const parsed = z
      .object({ clientId: clientIdSchema, x: coord.nullable(), y: coord.nullable() })
      .refine((b) => (b.x === null) === (b.y === null))
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid cursor' });
      return;
    }
    const { clientId, x, y } = parsed.data;
    if (!live.setCursor(row.id, clientId, x, y)) {
      res.status(409).json({ error: 'not connected to this diagram' });
      return;
    }
    res.status(204).end();
  });

  router.post('/diagrams/:id/live/summon', (req, res) => {
    const row = getDiagramForMember(req, res);
    if (!row) return;
    const parsed = z
      .object({
        clientId: clientIdSchema,
        toUserId: z.number().int().optional(),
        view: z.object({ x: coord, y: coord, width: coord.positive(), height: coord.positive() }),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid summon' });
      return;
    }
    const { clientId, toUserId, view } = parsed.data;
    if (!live.summon(row.id, clientId, toUserId, view)) {
      res.status(409).json({ error: 'not connected to this diagram' });
      return;
    }
    res.status(204).end();
  });

  // Per-diagram chat, kept in the comments table. Saved whether or not
  // anyone has the diagram open; broadcast to those who do.
  const MAX_CHAT_LENGTH = 4000;
  const CHAT_HISTORY = 500;

  router.get('/diagrams/:id/chat', (req, res) => {
    const row = getDiagramForMember(req, res);
    if (!row) return;
    const rows = db
      .prepare(
        `SELECT * FROM (
           SELECT c.id, c.body, c.author_id AS authorId, u.display_name AS author, c.created_at AS createdAt
           FROM comments c JOIN users u ON u.id = c.author_id
           WHERE c.diagram_id = ? ORDER BY c.id DESC LIMIT ?
         ) ORDER BY id`,
      )
      .all(row.id, CHAT_HISTORY);
    res.json(rows);
  });

  router.post('/diagrams/:id/chat', (req, res) => {
    const row = getDiagramForMember(req, res);
    if (!row) return;
    const parsed = z.object({ body: z.string().trim().min(1).max(MAX_CHAT_LENGTH) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: `messages must be 1–${MAX_CHAT_LENGTH} characters` });
      return;
    }
    const r = db
      .prepare('INSERT INTO comments (diagram_id, author_id, body) VALUES (?, ?, ?)')
      .run(row.id, req.user!.id, parsed.data.body);
    const message = db
      .prepare(
        `SELECT c.id, c.body, c.author_id AS authorId, u.display_name AS author, c.created_at AS createdAt
         FROM comments c JOIN users u ON u.id = c.author_id WHERE c.id = ?`,
      )
      .get(Number(r.lastInsertRowid));
    live.chatPosted(row.id, message);
    res.json(message);
  });

  // Save (⌘S) during a live session: write the live document as a new,
  // named-in-history version right now.
  router.post('/diagrams/:id/checkpoint', (req, res) => {
    const row = getDiagramForMember(req, res);
    if (!row) return;
    // Save writes a version; an archived diagram is read-only.
    if (row.archived_at !== null) {
      res.status(423).json(archivedBody(row.id, row.title));
      return;
    }
    const versionId = live.checkpoint(row.id, req.user!.id);
    res.json({ currentVersionId: versionId ?? row.current_version_id });
  });

  router.put('/diagrams/:id/thumbnail', (req, res) => {
    const row = getDiagramForMember(req, res);
    if (!row) return;
    storeThumbnail(row.id, (req.body as { thumbnail?: unknown } | undefined)?.thumbnail);
    res.status(204).end();
  });

  // Metadata only, no version row: rename (title) and/or move (folderId,
  // null = top level). A move is filing, not editing, so it leaves updated_at.
  router.patch('/diagrams/:id', (req, res) => {
    const row = getDiagramForMember(req, res);
    if (!row) return;
    const parsed = z
      .object({ title: z.string().trim().min(1).optional(), folderId: z.number().int().nullable().optional() })
      .refine((b) => b.title !== undefined || b.folderId !== undefined)
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'title must not be empty' });
      return;
    }
    const { title, folderId } = parsed.data;
    if (folderId !== undefined && !folderBelongsToGroup(folderId, row.group_id)) {
      res.status(400).json({ error: 'that folder is not in this group' });
      return;
    }
    if (folderId !== undefined) {
      db.prepare('UPDATE diagrams SET folder_id = ? WHERE id = ?').run(folderId, row.id);
    }
    if (title !== undefined) {
      db.prepare(`UPDATE diagrams SET title = ?, updated_at = datetime('now') WHERE id = ?`).run(title, row.id);
      live.renamed(row.id, title);
    }
    res.json({ ok: true });
  });

  function requireMemberOfGroup(
    req: import('express').Request, res: import('express').Response,
  ): number | null {
    const groupId = Number(req.params.id);
    if (!Number.isInteger(groupId)) {
      res.status(400).json({ error: 'invalid group id' });
      return null;
    }
    if (getRole(db, req.user!.id, groupId) === null) {
      res.status(403).json({ error: 'not a member of this group' });
      return null;
    }
    return groupId;
  }

  /** A diagram in an open round can't be trashed or erased, even while
   *  unlocked to fix. Sends 423 and returns true when refused. */
  function refuseIfInOpenRound(row: DiagramRow, res: import('express').Response): boolean {
    const open = openRoundFor(db, row.id);
    if (!open) return false;
    res.status(423).json(lockBody(open.roundName, row.id, row.title));
    return true;
  }

  // Delete = move to the group's trash. Versions and comments are kept so
  // the diagram can be restored intact.
  router.delete('/diagrams/:id', (req, res) => {
    const row = getDiagramForMember(req, res);
    if (!row) return;
    const isCreator = row.creator_id === req.user!.id;
    const isGroupAdmin = getRole(db, req.user!.id, row.group_id) === 'admin';
    if (!isCreator && !isGroupAdmin && !req.user!.isSiteAdmin) {
      res.status(403).json({ error: 'only the creator or a group admin can delete a diagram' });
      return;
    }
    if (refuseIfInOpenRound(row, res)) return;
    if (row.archived_at !== null) {
      res.status(409).json({ error: 'unarchive this diagram first' });
      return;
    }
    live.close(row.id, 'trashed');
    db.prepare(`UPDATE diagrams SET deleted_at = datetime('now'), deleted_by = ? WHERE id = ?`).run(
      req.user!.id, row.id,
    );
    res.status(204).end();
  });

  router.get('/groups/:id/trash', (req, res) => {
    const groupId = requireMemberOfGroup(req, res);
    if (groupId === null) return;
    const rows = db
      .prepare(
        `SELECT d.id, d.title, d.deleted_at AS deletedAt, u.display_name AS deletedBy,
                (SELECT COUNT(*) FROM diagram_versions v WHERE v.diagram_id = d.id) AS versionCount
         FROM diagrams d
         LEFT JOIN users u ON u.id = d.deleted_by
         WHERE d.group_id = ? AND d.deleted_at IS NOT NULL
         ORDER BY d.deleted_at DESC, d.id DESC`,
      )
      .all(groupId);
    res.json(rows);
  });

  // Archive: a deprecated diagram kept for the record. Any group member may
  // archive or unarchive. It leaves every list and refuses content writes
  // until unarchived; open tabs learn through the round event, which reloads
  // the round context (it carries `archived`).
  router.post('/diagrams/:id/archive', (req, res) => {
    const row = getDiagramForMember(req, res);
    if (!row) return;
    if (row.archived_at !== null) {
      res.status(409).json({ error: 'already archived' });
      return;
    }
    if (openRoundFor(db, row.id)) {
      res.status(409).json({ error: 'diagram is in an open round' });
      return;
    }
    db.prepare(`UPDATE diagrams SET archived_at = datetime('now'), archived_by = ? WHERE id = ?`).run(req.user!.id, row.id);
    live.notify(row.id, 'round', {});
    res.status(204).end();
  });

  router.delete('/diagrams/:id/archive', (req, res) => {
    const row = getDiagramForMember(req, res);
    if (!row) return;
    if (row.archived_at === null) {
      res.status(409).json({ error: 'not archived' });
      return;
    }
    db.prepare('UPDATE diagrams SET archived_at = NULL, archived_by = NULL WHERE id = ?').run(row.id);
    live.notify(row.id, 'round', {});
    res.status(204).end();
  });

  router.get('/groups/:id/archive', (req, res) => {
    const groupId = requireMemberOfGroup(req, res);
    if (groupId === null) return;
    const rows = db
      .prepare(
        `SELECT d.id, d.title, d.folder_id AS folderId, f.name AS folderName,
                d.archived_at AS archivedAt, u.display_name AS archivedBy
         FROM diagrams d
         LEFT JOIN folders f ON f.id = d.folder_id
         LEFT JOIN users u ON u.id = d.archived_by
         WHERE d.group_id = ? AND d.deleted_at IS NULL AND d.archived_at IS NOT NULL
         ORDER BY d.archived_at DESC, d.id DESC`,
      )
      .all(groupId);
    res.json(rows);
  });

  // Any group member may restore — restoring can't lose data.
  router.post('/diagrams/:id/restore', (req, res) => {
    const row = getDiagramForMember(req, res, { allowTrashed: true });
    if (!row) return;
    if (row.deleted_at === null) {
      res.status(409).json({ error: 'this diagram is not in the trash' });
      return;
    }
    db.prepare('UPDATE diagrams SET deleted_at = NULL, deleted_by = NULL WHERE id = ?').run(row.id);
    res.json({ ok: true });
  });

  // Permanent erase: group admins and site admins only, and only for a
  // diagram already in the trash.
  router.delete('/diagrams/:id/permanent', (req, res) => {
    const row = getDiagramForMember(req, res, { allowTrashed: true });
    if (!row) return;
    const isGroupAdmin = getRole(db, req.user!.id, row.group_id) === 'admin';
    if (!isGroupAdmin && !req.user!.isSiteAdmin) {
      res.status(403).json({ error: 'only a group admin can permanently delete a diagram' });
      return;
    }
    if (refuseIfInOpenRound(row, res)) return;
    if (row.deleted_at === null) {
      res.status(409).json({ error: 'move this diagram to the trash first' });
      return;
    }
    db.transaction(() => {
      // current_version_id references diagram_versions; clear it before deleting versions
      db.prepare('UPDATE diagrams SET current_version_id = NULL WHERE id = ?').run(row.id);
      db.prepare('DELETE FROM comments WHERE diagram_id = ?').run(row.id);
      db.prepare('DELETE FROM diagram_versions WHERE diagram_id = ?').run(row.id);
      db.prepare('DELETE FROM diagrams WHERE id = ?').run(row.id);
      // Its round records stay (codes are kept) but leave every round view,
      // so a new diagram that reuses this id never inherits them.
      db.prepare(`UPDATE round_diagrams SET removed_at = datetime('now') WHERE diagram_id = ? AND removed_at IS NULL`).run(row.id);
      // Change-mark fingerprints hold its text (speaker names too): erased with it.
      db.prepare('UPDATE round_diagrams SET settled_json = NULL WHERE diagram_id = ?').run(row.id);
      db.prepare('DELETE FROM coder_baselines WHERE diagram_id = ?').run(row.id);
      db.prepare('DELETE FROM coder_checks WHERE diagram_id = ?').run(row.id);
    })();
    res.status(204).end();
  });

  return router;
}
