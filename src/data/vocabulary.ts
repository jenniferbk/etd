// The Type → Category → Kind rules every move picker uses (spec §4.2).
// Pure: no store, no React. A Vocabulary comes from the group codebook when
// there is one, or from a diagram's styleConfig mirror otherwise.
import type { Codebook, KindType } from './types';
import type { StyleCategory, StyleConfig } from '../types/styleConfig';
import type { SupportType } from '../types/elements';
import { resolveKind } from './codebook';

export interface VocabKind { id: string; label: string; type: KindType; categoryId?: string; retired: boolean }
export interface Vocabulary { categories: StyleCategory[]; kinds: VocabKind[] }
/** A move's code. `subtype` is the kind id (the internal name stays `subtype`). */
export interface MoveCode { supportType: SupportType; category?: string; subtype?: string }
export type CodeChange = { type: SupportType } | { category: string | null } | { kind: string | null };
export interface PickerOption { value: string; label: string; group?: string; disabled?: boolean }

const KIND_TYPES: readonly KindType[] = ['question', 'other'];
const NONE: PickerOption = { value: '', label: '—' };

export function vocabularyFromStyleConfig(sc: StyleConfig): Vocabulary {
  // The kind → category link is mirrored on categories[*].kindIds.
  const categoryOf = new Map<string, string>();
  const categories: StyleCategory[] = [];
  for (const c of sc.categories ?? []) {
    for (const id of c.kindIds ?? []) categoryOf.set(id, c.id);
    const out: StyleCategory = { id: c.id, label: c.label, type: c.type };
    if (c.retired) out.retired = true;
    categories.push(out);
  }
  const kinds: VocabKind[] = [];
  for (const type of KIND_TYPES) {
    for (const s of sc.subtypes?.[type] ?? []) {
      const k: VocabKind = { id: s.id, label: s.label, type, retired: s.retired === true };
      const categoryId = categoryOf.get(s.id);
      if (categoryId) k.categoryId = categoryId;
      kinds.push(k);
    }
  }
  return { categories, kinds };
}

/** Same shape the styleConfig mirror writes: merged kinds take their final
 *  kind's label and category and count as retired. */
export function vocabularyFromCodebook(cb: Codebook): Vocabulary {
  const categories = [...cb.categories]
    .sort((a, b) => a.position - b.position)
    .map((c) => {
      const out: StyleCategory = { id: c.id, label: c.label, type: c.type };
      if (c.status === 'retired') out.retired = true;
      return out;
    });
  const kinds = [...cb.kinds]
    .sort((a, b) => a.position - b.position)
    .map((k) => {
      const final = resolveKind(cb, k.id);
      const out: VocabKind = {
        id: k.id, label: final.label, type: k.type,
        retired: k.status === 'retired' || k.mergedInto !== undefined,
      };
      if (final.categoryId) out.categoryId = final.categoryId;
      return out;
    });
  return { categories, kinds };
}

/** Whether the type has any categories (retired ones included, so a move that
 *  still carries a retired category keeps showing it). False hides the
 *  Category step. */
export function hasCategories(v: Vocabulary, type: KindType): boolean {
  return v.categories.some((c) => c.type === type);
}

const findKind = (v: Vocabulary, id: string | undefined) => (id ? v.kinds.find((k) => k.id === id) : undefined);

/** The kind's category when the move has a kind that has one; else the stored category. */
export function effectiveCategory(code: MoveCode, v: Vocabulary): string | undefined {
  if (code.supportType === 'action') return undefined;
  return findKind(v, code.subtype)?.categoryId ?? code.category;
}

function code(supportType: SupportType, category?: string, subtype?: string): MoveCode {
  const out: MoveCode = { supportType };
  if (supportType === 'action') return out;
  if (category !== undefined) out.category = category;
  if (subtype !== undefined) out.subtype = subtype;
  return out;
}

export function nextCode(cur: MoveCode, change: CodeChange, v: Vocabulary): MoveCode {
  if ('type' in change) {
    return change.type === cur.supportType ? cur : code(change.type);
  }
  if (cur.supportType === 'action') return code('action');
  if ('category' in change) {
    if (change.category === null) return code(cur.supportType);
    const keep = findKind(v, cur.subtype)?.categoryId === change.category;
    return code(cur.supportType, change.category, keep ? cur.subtype : undefined);
  }
  if (change.kind === null) return code(cur.supportType, cur.category);
  return code(cur.supportType, findKind(v, change.kind)?.categoryId ?? cur.category, change.kind);
}

/** The current value as an extra option, flagged when it isn't a live choice. */
function currentOption(
  options: PickerOption[],
  currentId: string | undefined,
  found: { label: string; type: KindType; retired?: boolean } | undefined,
  type: KindType,
): PickerOption[] {
  if (!currentId || options.some((o) => o.value === currentId)) return options;
  let label: string;
  if (!found) label = `${currentId} (not in codebook)`;
  else if (found.type !== type) label = `${found.label} (type mismatch)`;
  else if (found.retired) label = `${found.label} (retired)`;
  else label = found.label; // active, but outside the chosen category
  return [...options, { value: currentId, label }];
}

export function categoryChoices(v: Vocabulary, type: KindType, currentId?: string): PickerOption[] {
  const options = [
    NONE,
    ...v.categories.filter((c) => c.type === type && !c.retired).map((c) => ({ value: c.id, label: c.label })),
  ];
  return currentOption(options, currentId, v.categories.find((c) => c.id === currentId), type);
}

export function kindChoices(
  v: Vocabulary, type: KindType, categoryId: string | undefined, currentId?: string,
): PickerOption[] {
  const active = v.kinds.filter((k) => k.type === type && !k.retired);
  let options: PickerOption[];
  if (categoryId) {
    options = active.filter((k) => k.categoryId === categoryId).map((k) => ({ value: k.id, label: k.label }));
  } else {
    // Grouped by category, in category order; kinds with no (known) category last.
    const rank = (k: VocabKind) => {
      const i = v.categories.findIndex((c) => c.id === k.categoryId);
      return i < 0 ? v.categories.length : i;
    };
    options = [...active]
      .sort((a, b) => rank(a) - rank(b))
      .map((k) => ({
        value: k.id, label: k.label,
        group: v.categories.find((c) => c.id === k.categoryId)?.label ?? '',
      }));
  }
  return currentOption([NONE, ...options], currentId, findKind(v, currentId), type);
}

export interface PickerGroup { group: string; options: PickerOption[] }

/** Options as a picker renders them: consecutive options with the same
 *  `group` become one group (an `<optgroup>`); options with no `group` stay
 *  flat. When no option names a real group, everything stays flat. */
export function groupOptions(options: PickerOption[]): Array<PickerOption | PickerGroup> {
  if (!options.some((o) => o.group)) return options;
  const out: Array<PickerOption | PickerGroup> = [];
  for (const o of options) {
    if (o.group === undefined) { out.push(o); continue; }
    const label = o.group || '(no category)';
    const last = out[out.length - 1];
    if (last && 'options' in last && last.group === label) last.options.push(o);
    else out.push({ group: label, options: [o] });
  }
  return out;
}
