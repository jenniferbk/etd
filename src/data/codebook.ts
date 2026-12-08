import type { Codebook, CodebookCategory, CodebookKind, KindType, ResolvedCategory, ResolvedKind } from './types';
import type { StyleCategory, StyleConfig, Subtype } from '../types/styleConfig';
import type { LiveDoc } from '../live/ops';
import { jsonEqual } from '../live/ops';

const byId = (cb: Codebook, id: string) => cb.kinds.find((k) => k.id === id);

/** Follows `mergedInto` to the surviving kind. Unknown ids come back flagged missing. */
export function resolveKind(cb: Codebook, id: string): ResolvedKind {
  let cur = byId(cb, id);
  if (!cur) return { id, label: id, category: '', categoryId: '', type: 'other', retired: false, missing: true };
  const seen = new Set<string>();
  while (cur.mergedInto !== undefined && !seen.has(cur.id)) {
    seen.add(cur.id);
    const next = byId(cb, cur.mergedInto);
    if (!next) break;
    cur = next;
  }
  return {
    id: cur.id, label: cur.label, category: cur.category, categoryId: cur.categoryId, type: cur.type,
    retired: cur.status === 'retired', missing: false,
  };
}

/** Unknown ids come back flagged missing. */
export function resolveCategory(cb: Codebook, id: string): ResolvedCategory {
  const c = cb.categories.find((x) => x.id === id);
  if (!c) return { id, label: id, type: 'other', retired: false, missing: true };
  return { id: c.id, label: c.label, type: c.type, retired: c.status === 'retired', missing: false };
}

/** A move's category: its kind's (after merges) when it has a kind the codebook
 *  knows, so moves follow a kind moved to another category; otherwise the
 *  category stored on the move; otherwise none. */
export function resolveMoveCategory(
  cb: Codebook, move: { subtype?: string; category?: string },
): ResolvedCategory | undefined {
  if (move.subtype) {
    const kind = resolveKind(cb, move.subtype);
    if (!kind.missing) return resolveCategory(cb, kind.categoryId);
  }
  return move.category ? resolveCategory(cb, move.category) : undefined;
}

export function activeKinds(cb: Codebook, type: KindType): CodebookKind[] {
  return cb.kinds
    .filter((k) => k.type === type && k.status === 'active' && k.mergedInto === undefined)
    .sort((a, b) => a.position - b.position);
}

export function activeCategories(cb: Codebook, type: KindType): CodebookCategory[] {
  return cb.categories.filter((c) => c.type === type && c.status === 'active').sort((a, b) => a.position - b.position);
}

/** Case- and whitespace-insensitive; retired categories are found too. */
export function findCategoryByLabel(cb: Codebook, label: string, type?: KindType): CodebookCategory | undefined {
  const want = label.trim().toLowerCase();
  return cb.categories.find((c) => (type === undefined || c.type === type) && c.label.trim().toLowerCase() === want);
}

export function findKindByLabel(cb: Codebook, label: string, type?: KindType): CodebookKind | undefined {
  const want = label.trim().toLowerCase();
  return cb.kinds.find(
    (k) => k.mergedInto === undefined && (type === undefined || k.type === type) && k.label.trim().toLowerCase() === want,
  );
}

function mirrorList(existing: Subtype[], cb: Codebook, type: KindType): Subtype[] {
  const styles = new Map(existing.map((s) => [s.id, s.style]));
  // Kinds the codebook doesn't know yet (a custom kind not yet discovered) stay
  // as they are, after the codebook's kinds, until ensure adds them.
  const unknown = existing.filter((s) => !byId(cb, s.id));
  const mirrored = cb.kinds
    .filter((k) => k.type === type)
    .sort((a, b) => a.position - b.position)
    .map((k) => {
      const final = resolveKind(cb, k.id);
      const out: Subtype = { id: k.id, label: final.label, category: final.category };
      const style = styles.get(k.id);
      if (style !== undefined) out.style = style;
      if (k.status === 'retired' || k.mergedInto !== undefined) out.retired = true;
      return out;
    });
  return [...mirrored, ...unknown];
}

function mirrorCategories(cb: Codebook): StyleCategory[] {
  // Kind → category links go here, not on subtypes[*]: see Subtype in types/styleConfig.
  const kindIds = new Map<string, string[]>();
  for (const k of [...cb.kinds].sort((a, b) => a.position - b.position)) {
    const catId = resolveKind(cb, k.id).categoryId;
    if (!catId) continue;
    const list = kindIds.get(catId);
    if (list) list.push(k.id);
    else kindIds.set(catId, [k.id]);
  }
  return [...cb.categories]
    .sort((a, b) => a.position - b.position)
    .map((c) => {
      const out: StyleCategory = { id: c.id, label: c.label, type: c.type };
      if (c.status === 'retired') out.retired = true;
      const ids = kindIds.get(c.id);
      if (ids) out.kindIds = ids;
      return out;
    });
}

/** Rebuilds question/other subtypes and the category list (with each
 *  category's kind ids) from the codebook,
 *  keeping subtypes the codebook doesn't know yet; `action` is untouched.
 *  Returns the same object when nothing changed. */
export function mirrorIntoStyleConfig(sc: StyleConfig, cb: Codebook): StyleConfig {
  const question = mirrorList(sc.subtypes.question ?? [], cb, 'question');
  const other = mirrorList(sc.subtypes.other ?? [], cb, 'other');
  const categories = mirrorCategories(cb);
  // A codebook with no categories adds no empty list to a config that never had one.
  const categoriesSame = jsonEqual(categories, sc.categories) || (categories.length === 0 && sc.categories === undefined);
  if (jsonEqual(question, sc.subtypes.question) && jsonEqual(other, sc.subtypes.other) && categoriesSame) return sc;
  const next: StyleConfig = { ...sc, subtypes: { ...sc.subtypes, question, other } };
  if (!categoriesSame) next.categories = categories;
  return next;
}

/** Kinds used by the docs' style configs, deduped by id, most common label wins. */
export function discoverKinds(docs: LiveDoc[]): { id: string; label: string; type: KindType }[] {
  const found = new Map<string, { type: KindType; labels: Map<string, number> }>();
  for (const doc of docs) {
    const sub = (doc.styleConfig as Partial<StyleConfig> | undefined)?.subtypes;
    if (!sub) continue;
    for (const type of ['question', 'other'] as const) {
      for (const s of sub[type] ?? []) {
        let e = found.get(s.id);
        if (!e) found.set(s.id, (e = { type, labels: new Map() }));
        e.labels.set(s.label, (e.labels.get(s.label) ?? 0) + 1);
      }
    }
  }
  return [...found].map(([id, { type, labels }]) => {
    let label = '';
    let best = 0;
    for (const [l, n] of labels) if (n > best) { best = n; label = l; }
    return { id, label, type };
  });
}

export function unknownSubtypes(docs: LiveDoc[], cb: Codebook) {
  return discoverKinds(docs).filter((k) => !byId(cb, k.id));
}

export interface PlannedKind { id: string; label: string; type: KindType }

const labelKey = (label: string, id: string) => (label.trim() || id).toLowerCase();

/** Plans how to bring discovered kinds into a group's codebook while keeping labels
 *  unique. Same label (trimmed, case-insensitive) means the same concept: the first id
 *  keeps the label; later ids are added under `label (idprefix)` and merged into it, so
 *  every id still resolves. `existing` null means the codebook is empty (init path). */
export function planCodebookAdditions(
  existing: Codebook | null,
  discovered: PlannedKind[],
): { init: PlannedKind[]; add: PlannedKind[]; mergeInto: { id: string; into: string }[] } {
  const owner = new Map<string, { id: string; mergeable: boolean }>(); // label key -> kind holding the label
  const known = new Set<string>();
  for (const k of existing?.kinds ?? []) {
    known.add(k.id);
    if (k.mergedInto === undefined) owner.set(labelKey(k.label, k.id), { id: k.id, mergeable: k.status === 'active' });
  }
  const init: PlannedKind[] = [];
  const add: PlannedKind[] = [];
  const mergeInto: { id: string; into: string }[] = [];
  for (const d of discovered) {
    if (known.has(d.id)) continue;
    known.add(d.id);
    const label = d.label.trim() || d.id;
    const key = label.toLowerCase();
    const holder = owner.get(key);
    if (holder === undefined) {
      owner.set(key, { id: d.id, mergeable: true });
      (existing === null ? init : add).push({ id: d.id, label, type: d.type });
    } else {
      add.push({ id: d.id, label: `${label} (${d.id.slice(0, 8)})`, type: d.type });
      // A retired holder is not a valid merge target; add the suffixed kind and leave it unmerged.
      if (holder.mergeable) mergeInto.push({ id: d.id, into: holder.id });
    }
  }
  return { init, add, mergeInto };
}
