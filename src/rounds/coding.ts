// A coder's coding copy (spec §3.5): the master diagram with only that
// coder's codes on its responsive moves. Pure, so the rules are tested apart
// from the sync and the components.
import type { LayerCode, SupportType } from '../api/rounds';
import type { LiveDoc } from '../live/ops';
import type { DiagramElement } from '../types';

type Entity = LiveDoc['elements'][number];

/** A move's private note and meeting flag in the coder's layer. */
export interface MoveMeta { note: string; flagged: boolean }

export const EMPTY_META: MoveMeta = { note: '', flagged: false };

/** The three linked fields of a move's code. */
export interface MoveCodeFields { supportType: SupportType; category: string | null; subtype: string | null }

const CODE_FIELDS = ['supportType', 'category', 'subtype'] as const;

/** Moves are elements with type 'support' (legacy teacherSupport elements are ignored in rounds). */
const isMove = (el: object): boolean => (el as { type?: unknown }).type === 'support';

const asSupportType = (v: unknown): SupportType => (v === 'question' || v === 'other' ? v : 'action');
const asId = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

/** The code an element carries. Action never has a category or kind. */
export function codeOfElement(element: object): MoveCodeFields {
  const el = element as { supportType?: unknown; category?: unknown; subtype?: unknown };
  const supportType = asSupportType(el.supportType);
  if (supportType === 'action') return { supportType, category: null, subtype: null };
  return { supportType, category: asId(el.category), subtype: asId(el.subtype) };
}

/** `el` with exactly `code` as its code fields. */
function withCode(el: Entity, code: MoveCodeFields): Entity {
  const next: Entity = { ...el };
  for (const k of CODE_FIELDS) delete next[k];
  next.supportType = code.supportType;
  if (code.supportType !== 'action') {
    if (code.category !== null) next.category = code.category;
    if (code.subtype !== null) next.subtype = code.subtype;
  }
  return next;
}

/** The coding copy of `doc`: every move gets the layer's code, or Action when
 *  the layer has no row for it, so the master's codes never show (no
 *  anchoring). Non-move elements are untouched. Analytic notes are left out:
 *  shared notes stay hidden while coding. Returns a new doc. */
export function overlayCodes(doc: LiveDoc, codes: LayerCode[]): LiveDoc {
  const byMove = new Map(codes.map((c) => [c.moveId, c]));
  const elements = doc.elements.map((el) => {
    if (!isMove(el)) return el;
    const row = byMove.get(el.id);
    return withCode(el, row ? codeOfElement(row) : { supportType: 'action', category: null, subtype: null });
  });
  return { ...doc, elements, notes: [] };
}

/** `base` with each of its moves coded as the same move in `elements`: the
 *  only change a coding copy may make. Moves missing from `elements` keep
 *  their base code. */
export function withCodesFrom(base: LiveDoc, elements: readonly DiagramElement[]): LiveDoc {
  const current = new Map(elements.filter(isMove).map((el) => [el.id, el]));
  return {
    ...base,
    elements: base.elements.map((el) => {
      const now = isMove(el) ? current.get(el.id) : undefined;
      return now ? withCode(el, codeOfElement(now)) : el;
    }),
  };
}

const sameWrite = (a: LayerCode, b: LayerCode) =>
  a.supportType === b.supportType && a.category === b.category && a.subtype === b.subtype &&
  a.note === b.note && a.flagged === b.flagged;

/** The layer row for a move as it stands in the coding copy. */
export function layerCodeOf(el: DiagramElement, meta: Map<string, MoveMeta>): LayerCode {
  const m = meta.get(el.id) ?? EMPTY_META;
  return { moveId: el.id, ...codeOfElement(el), note: m.note, flagged: m.flagged };
}

/** Moves whose code, note or flag differs from what the server has saved. A
 *  move with no saved row counts as uncoded with no note, so leaving it that
 *  way writes nothing. */
export function pendingWrites(
  saved: Map<string, LayerCode>,
  elements: readonly DiagramElement[],
  meta: Map<string, MoveMeta>,
): LayerCode[] {
  const out: LayerCode[] = [];
  for (const el of elements) {
    if (!isMove(el)) continue;
    const code = layerCodeOf(el, meta);
    const prev = saved.get(el.id) ?? { moveId: el.id, supportType: 'action', category: null, subtype: null, note: '', flagged: false };
    if (!sameWrite(prev, code)) out.push(code);
  }
  return out;
}

/** Every move's current layer row (unsaved changes included), so a reloaded
 *  base can be re-coded without losing anything. */
export function layerCodesOf(elements: readonly DiagramElement[], meta: Map<string, MoveMeta>): LayerCode[] {
  return elements.filter(isMove).map((el) => layerCodeOf(el, meta));
}

/** The note and flag of each saved row. */
export function metaOf(codes: LayerCode[]): Map<string, MoveMeta> {
  return new Map(codes.map((c) => [c.moveId, { note: c.note, flagged: c.flagged }]));
}

/** Moves still Action (uncoded), in diagram order: id and text. */
export function uncodedMoves(elements: readonly DiagramElement[]): { id: string; text: string }[] {
  return elements
    .filter((el) => isMove(el) && codeOfElement(el).supportType === 'action')
    .map((el) => ({ id: el.id, text: el.content }));
}

const MAX_LISTED = 10;
const CLIP = 60;

const clip = (text: string): string => {
  const t = text.replace(/\s+/g, ' ').trim();
  if (t === '') return '(no text)';
  return t.length > CLIP ? `${t.slice(0, CLIP)}…` : t;
};

/** The uncoded moves for Submit's warning: up to 10, each clipped to 60 characters. */
export function uncodedList(moves: { text: string }[]): string {
  const lines = moves.slice(0, MAX_LISTED).map((m) => `• ${clip(m.text)}`);
  if (moves.length > MAX_LISTED) lines.push(`…and ${moves.length - MAX_LISTED} more`);
  return lines.join('\n');
}
