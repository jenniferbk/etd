import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { requireAuth } from '../auth.js';
import { getRole } from '../access.js';
import type { Db } from '../db.js';
import { ensureCategory, nextCategoryPosition } from '../codebookCategories.js';

const kindType = z.enum(['question', 'other']);
const text = z.string().trim().min(1).max(200);
const status = z.enum(['active', 'retired']);
const categoryId = z.string().min(1).max(100);
// A kind names its category by id or by label (found or created within the
// kind's type); when both are sent, the id wins.
const hasCategory = (k: { category?: string; categoryId?: string }) => k.category !== undefined || k.categoryId !== undefined;
const kindFields = { label: text, category: text.optional(), categoryId: categoryId.optional(), type: kindType };
const initSchema = z.object({
  kinds: z.array(z.object({ id: z.string().trim().min(1).max(100), ...kindFields }).refine(hasCategory)).max(500),
});
const addSchema = z.object({ id: z.string().trim().min(1).max(100).optional(), ...kindFields }).refine(hasCategory);
const patchSchema = z.object({
  label: text.optional(), category: text.optional(), categoryId: categoryId.optional(), type: kindType.optional(), status: status.optional(),
});
const mergeSchema = z.object({ into: z.string().min(1) });
const addCategorySchema = z.object({ label: text, type: kindType });
const patchCategorySchema = z.object({ label: text.optional(), status: status.optional() });

interface KindRow {
  id: string; label: string; category: string; category_id: string; type: 'question' | 'other';
  status: 'active' | 'retired'; merged_into: string | null; position: number;
}
export interface CodebookKind {
  id: string; label: string; category: string; categoryId: string; type: 'question' | 'other';
  status: 'active' | 'retired'; mergedInto: string | null; position: number;
}
export interface CodebookCategory {
  id: string; label: string; type: 'question' | 'other'; status: 'active' | 'retired'; position: number;
}

function toKind(r: KindRow): CodebookKind {
  return {
    id: r.id, label: r.label, category: r.category, categoryId: r.category_id, type: r.type,
    status: r.status, mergedInto: r.merged_into, position: r.position,
  };
}

// The category label is always read from codebook_categories, so a category
// rename reaches every kind in it.
const KIND_SELECT = `SELECT k.id, k.label, c.label AS category, k.category_id, k.type, k.status, k.merged_into, k.position
  FROM codebook_kinds k JOIN codebook_categories c ON c.group_id = k.group_id AND c.id = k.category_id`;
const CATEGORY_SELECT = 'SELECT id, label, type, status, position FROM codebook_categories';

type LogAction = 'init' | 'add' | 'update' | 'merge' | 'seed' | 'addCategory' | 'updateCategory';

export function writeLog(
  db: Db, groupId: number, userId: number | null, action: LogAction, kindId: string | null, before: unknown, after: unknown,
): void {
  db.prepare('INSERT INTO codebook_log (group_id, user_id, action, kind_id, before_json, after_json) VALUES (?, ?, ?, ?, ?, ?)')
    .run(groupId, userId, action, kindId, before === undefined ? null : JSON.stringify(before), after === undefined ? null : JSON.stringify(after));
}

// Per-group codebook of move kinds. Renames keep ids; merges retire a kind and
// point it (and anything already merged into it) at the survivor. Every
// mutation commits together with its change-log row. Categories are rows of
// their own (add, rename, retire; never merged); category log rows carry the
// category id in kind_id.
export function codebookRoutes(db: Db): Router {
  const router = Router();
  router.use(requireAuth(db));

  function memberGroup(req: Request, res: Response): number | null {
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

  const listKinds = (groupId: number): CodebookKind[] =>
    (db.prepare(`${KIND_SELECT} WHERE k.group_id = ? ORDER BY k.position, k.id`).all(groupId) as KindRow[]).map(toKind);

  const getKind = (groupId: number, id: string): CodebookKind | undefined => {
    const r = db.prepare(`${KIND_SELECT} WHERE k.group_id = ? AND k.id = ?`).get(groupId, id) as KindRow | undefined;
    return r ? toKind(r) : undefined;
  };

  const listCategories = (groupId: number): CodebookCategory[] =>
    db.prepare(`${CATEGORY_SELECT} WHERE group_id = ? ORDER BY position, id`).all(groupId) as CodebookCategory[];

  const getCategory = (groupId: number, id: string): CodebookCategory | undefined =>
    db.prepare(`${CATEGORY_SELECT} WHERE group_id = ? AND id = ?`).get(groupId, id) as CodebookCategory | undefined;

  // Category labels are unique, ignoring case, within a type.
  const categoryLabelTaken = (groupId: number, type: string, label: string, exceptId = ''): boolean =>
    db.prepare('SELECT 1 FROM codebook_categories WHERE group_id = ? AND type = ? AND label = ? COLLATE NOCASE AND id != ?')
      .get(groupId, type, label, exceptId) !== undefined;

  type CategoryRef = { id: string; label: string } | { code: number; error: string };
  // The category a kind of `type` should point at: `categoryId` if given (it
  // must exist and be of that type), else the category with that label,
  // created if missing. A category created here is logged as `addCategory`
  // by `userId`, in the caller's transaction.
  const resolveCategory = (
    groupId: number, userId: number, type: 'question' | 'other', ref: { category?: string; categoryId?: string },
  ): CategoryRef => {
    if (ref.categoryId !== undefined) {
      const cat = getCategory(groupId, ref.categoryId);
      if (!cat) return { code: 400, error: 'category not found' };
      if (cat.type !== type) return { code: 400, error: 'category type does not match kind type' };
      return { id: cat.id, label: cat.label };
    }
    const id = ensureCategory(db, groupId, type, ref.category!,
      (cat) => writeLog(db, groupId, userId, 'addCategory', cat.id, null, cat));
    return { id, label: getCategory(groupId, id)!.label };
  };
  const isError = (r: CategoryRef): r is { code: number; error: string } => 'error' in r;

  // Labels are unique, ignoring case, among kinds that are not merged.
  const labelTaken = (groupId: number, label: string, exceptId = ''): boolean =>
    db.prepare('SELECT 1 FROM codebook_kinds WHERE group_id = ? AND label = ? COLLATE NOCASE AND merged_into IS NULL AND id != ?')
      .get(groupId, label, exceptId) !== undefined;

  router.get('/groups/:id/codebook', (req, res) => {
    const groupId = memberGroup(req, res);
    if (groupId === null) return;
    res.json({ kinds: listKinds(groupId), categories: listCategories(groupId) });
  });

  router.post('/groups/:id/codebook/init', (req, res) => {
    const groupId = memberGroup(req, res);
    if (groupId === null) return;
    const parsed = initSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: 'invalid body' }); return; }
    const { kinds } = parsed.data;
    const ids = new Set(kinds.map((k) => k.id));
    const labels = new Set(kinds.map((k) => k.label.toLowerCase()));
    if (ids.size !== kinds.length || labels.size !== kinds.length) {
      res.status(400).json({ error: 'duplicate id or label' });
      return;
    }
    class Abort extends Error { constructor(readonly code: number, readonly reason: string) { super(reason); } }
    let ok: boolean;
    try {
      ok = db.transaction(() => {
        if (db.prepare('SELECT 1 FROM codebook_kinds WHERE group_id = ?').get(groupId)) return false;
        const ins = db.prepare('INSERT INTO codebook_kinds (group_id, id, label, category, category_id, type, position) VALUES (?, ?, ?, ?, ?, ?, ?)');
        kinds.forEach((k, i) => {
          const cat = resolveCategory(groupId, req.user!.id, k.type, k);
          if (isError(cat)) throw new Abort(cat.code, cat.error);
          ins.run(groupId, k.id, k.label, cat.label, cat.id, k.type, i);
        });
        writeLog(db, groupId, req.user!.id, 'init', null, null, { kinds });
        return true;
      })();
    } catch (e) {
      if (e instanceof Abort) { res.status(e.code).json({ error: e.reason }); return; }
      throw e;
    }
    if (!ok) { res.status(409).json({ error: 'codebook already initialized' }); return; }
    res.json({ kinds: listKinds(groupId), categories: listCategories(groupId) });
  });

  router.post('/groups/:id/codebook/kinds', (req, res) => {
    const groupId = memberGroup(req, res);
    if (groupId === null) return;
    const parsed = addSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: 'invalid body' }); return; }
    const b = parsed.data;
    const id = b.id ?? randomUUID();
    const result = db.transaction((): CodebookKind | 'dup-id' | 'dup-label' | { code: number; error: string } => {
      if (db.prepare('SELECT 1 FROM codebook_kinds WHERE group_id = ? AND id = ?').get(groupId, id)) return 'dup-id';
      if (labelTaken(groupId, b.label)) return 'dup-label';
      const cat = resolveCategory(groupId, req.user!.id, b.type, b);
      if (isError(cat)) return cat;
      const pos = (db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM codebook_kinds WHERE group_id = ?').get(groupId) as { p: number }).p;
      db.prepare('INSERT INTO codebook_kinds (group_id, id, label, category, category_id, type, position) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(groupId, id, b.label, cat.label, cat.id, b.type, pos);
      const kind = getKind(groupId, id)!;
      writeLog(db, groupId, req.user!.id, 'add', id, null, kind);
      return kind;
    })();
    if (result === 'dup-id') { res.status(409).json({ error: 'kind id already exists' }); return; }
    if (result === 'dup-label') { res.status(409).json({ error: 'label already in use' }); return; }
    if ('error' in result) { res.status(result.code).json({ error: result.error }); return; }
    res.json(result);
  });

  router.patch('/groups/:id/codebook/kinds/:kindId', (req, res) => {
    const groupId = memberGroup(req, res);
    if (groupId === null) return;
    const parsed = patchSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: 'invalid body' }); return; }
    const b = parsed.data;
    const kindId = String(req.params.kindId);
    const result = db.transaction((): CodebookKind | 'missing' | 'dup-label' | 'merged' | { code: number; error: string } => {
      const before = getKind(groupId, kindId);
      if (!before) return 'missing';
      if (b.status === 'active' && before.mergedInto !== null) return 'merged';
      if (b.label !== undefined && before.mergedInto === null && labelTaken(groupId, b.label, kindId)) return 'dup-label';
      const type = b.type ?? before.type;
      // No category in the body: keep the current one, or, when the type
      // changes, move to the same-label category of the new type.
      let cat: CategoryRef = { id: before.categoryId, label: before.category };
      if (b.categoryId !== undefined || b.category !== undefined) cat = resolveCategory(groupId, req.user!.id, type, b);
      else if (type !== before.type) cat = resolveCategory(groupId, req.user!.id, type, { category: before.category });
      if (isError(cat)) return cat;
      db.prepare('UPDATE codebook_kinds SET label = ?, category = ?, category_id = ?, type = ?, status = ? WHERE group_id = ? AND id = ?')
        .run(b.label ?? before.label, cat.label, cat.id, type, b.status ?? before.status, groupId, kindId);
      const after = getKind(groupId, kindId)!;
      writeLog(db, groupId, req.user!.id, 'update', kindId, before, after);
      return after;
    })();
    if (result === 'missing') { res.status(404).json({ error: 'kind not found' }); return; }
    if (result === 'dup-label') { res.status(409).json({ error: 'label already in use' }); return; }
    if (result === 'merged') { res.status(400).json({ error: 'a merged kind cannot be reactivated' }); return; }
    if ('error' in result) { res.status(result.code).json({ error: result.error }); return; }
    res.json(result);
  });

  router.post('/groups/:id/codebook/categories', (req, res) => {
    const groupId = memberGroup(req, res);
    if (groupId === null) return;
    const parsed = addCategorySchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: 'invalid body' }); return; }
    const b = parsed.data;
    const result = db.transaction((): CodebookCategory | 'dup-label' => {
      if (categoryLabelTaken(groupId, b.type, b.label)) return 'dup-label';
      const id = randomUUID();
      db.prepare('INSERT INTO codebook_categories (group_id, id, label, type, position) VALUES (?, ?, ?, ?, ?)')
        .run(groupId, id, b.label, b.type, nextCategoryPosition(db, groupId));
      const cat = getCategory(groupId, id)!;
      writeLog(db, groupId, req.user!.id, 'addCategory', id, null, cat);
      return cat;
    })();
    if (result === 'dup-label') { res.status(409).json({ error: 'category label already in use' }); return; }
    res.json(result);
  });

  router.patch('/groups/:id/codebook/categories/:catId', (req, res) => {
    const groupId = memberGroup(req, res);
    if (groupId === null) return;
    const parsed = patchCategorySchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: 'invalid body' }); return; }
    const b = parsed.data;
    const catId = String(req.params.catId);
    const result = db.transaction((): CodebookCategory | 'missing' | 'dup-label' => {
      const before = getCategory(groupId, catId);
      if (!before) return 'missing';
      if (b.label !== undefined && categoryLabelTaken(groupId, before.type, b.label, catId)) return 'dup-label';
      const label = b.label ?? before.label;
      db.prepare('UPDATE codebook_categories SET label = ?, status = ? WHERE group_id = ? AND id = ?')
        .run(label, b.status ?? before.status, groupId, catId);
      // Keep the legacy text column in step (reads go through the JOIN).
      db.prepare('UPDATE codebook_kinds SET category = ? WHERE group_id = ? AND category_id = ?').run(label, groupId, catId);
      const after = getCategory(groupId, catId)!;
      writeLog(db, groupId, req.user!.id, 'updateCategory', catId, before, after);
      return after;
    })();
    if (result === 'missing') { res.status(404).json({ error: 'category not found' }); return; }
    if (result === 'dup-label') { res.status(409).json({ error: 'category label already in use' }); return; }
    res.json(result);
  });

  router.post('/groups/:id/codebook/kinds/:kindId/merge', (req, res) => {
    const groupId = memberGroup(req, res);
    if (groupId === null) return;
    const parsed = mergeSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: 'invalid body' }); return; }
    const { into } = parsed.data;
    const kindId = String(req.params.kindId);
    const err = db.transaction((): { code: number; error: string } | null => {
      const src = getKind(groupId, kindId);
      if (!src) return { code: 404, error: 'kind not found' };
      if (into === kindId) return { code: 400, error: 'cannot merge a kind into itself' };
      const target = getKind(groupId, into);
      if (!target) return { code: 400, error: 'target kind not found' };
      if (target.mergedInto !== null) return { code: 400, error: 'target is merged' };
      if (target.status === 'retired') return { code: 400, error: 'target is retired' };
      // Flatten: anything already merged into the source now points at the target.
      const repointed = (db.prepare('SELECT id FROM codebook_kinds WHERE group_id = ? AND merged_into = ?')
        .all(groupId, kindId) as { id: string }[]).map((r) => r.id);
      db.prepare('UPDATE codebook_kinds SET merged_into = ? WHERE group_id = ? AND merged_into = ?').run(into, groupId, kindId);
      db.prepare("UPDATE codebook_kinds SET merged_into = ?, status = 'retired' WHERE group_id = ? AND id = ?").run(into, groupId, kindId);
      writeLog(db, groupId, req.user!.id, 'merge', kindId, src, { ...getKind(groupId, kindId)!, repointed });
      return null;
    })();
    if (err) { res.status(err.code).json({ error: err.error }); return; }
    res.json({ kinds: listKinds(groupId), categories: listCategories(groupId) });
  });

  router.get('/groups/:id/codebook/log', (req, res) => {
    const groupId = memberGroup(req, res);
    if (groupId === null) return;
    const rows = db.prepare(
      `SELECT l.id, l.at, COALESCE(u.display_name, 'seed') AS user, l.action, l.kind_id, l.before_json, l.after_json
       FROM codebook_log l LEFT JOIN users u ON u.id = l.user_id
       WHERE l.group_id = ? ORDER BY l.id DESC`,
    ).all(groupId) as { id: number; at: string; user: string; action: LogAction; kind_id: string | null; before_json: string | null; after_json: string | null }[];
    res.json({
      entries: rows.map((r) => ({
        id: r.id, at: r.at, user: r.user, action: r.action, kindId: r.kind_id,
        before: r.before_json === null ? null : JSON.parse(r.before_json),
        after: r.after_json === null ? null : JSON.parse(r.after_json),
      })),
    });
  });

  return router;
}
