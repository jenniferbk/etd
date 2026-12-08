// The review table's rows (spec §3.6): one row per move, grouped under its
// component in Data view order. This is the one place the Data view doesn't
// use its three move-type column groups: coders may have typed a move
// differently, so a move can't sit in a single group.
import type { RoundContext } from '../../api/rounds';
import { parseTimeSeconds } from '../../data/buildRows';
import type { ComponentGroup, MoveCell } from '../../data/types';
import type { Vocabulary } from '../../data/vocabulary';
import type { MoveAgreement, Resolved, ReviewMove } from '../../rounds/agreement';

export interface ReviewRow {
  move: ReviewMove;
  /** The move's text, speaker and time. */
  cell: MoveCell;
  /** The move's component group (`component` null = unlinked moves); repeated on each of its rows. */
  group: ComponentGroup;
  firstOfGroup: boolean;
}

/** Ascending by time, blank times last. */
function byTime(a: string, b: string): number {
  const x = parseTimeSeconds(a);
  const y = parseTimeSeconds(b);
  if (x === y) return 0;
  if (x === null) return 1;
  if (y === null) return -1;
  return x - y;
}

/** One row per move, groups in the given (Data view) order with unlinked moves
 *  last, a group's moves by time (ties in diagram order). Components with no
 *  moves have no rows. */
export function reviewRows(groups: ComponentGroup[], moves: ReviewMove[]): ReviewRow[] {
  const byId = new Map(moves.map((m, i) => [m.moveId, { move: m, order: i }]));
  const ordered = [...groups.filter((g) => g.component !== null), ...groups.filter((g) => g.component === null)];
  const rows: ReviewRow[] = [];
  for (const group of ordered) {
    const cells = [...group.moves.untyped, ...group.moves.question, ...group.moves.other]
      .filter((c) => byId.has(c.id))
      .sort((a, b) => byTime(a.time, b.time) || byId.get(a.id)!.order - byId.get(b.id)!.order);
    cells.forEach((cell, i) => rows.push({ move: byId.get(cell.id)!.move, cell, group, firstOfGroup: i === 0 }));
  }
  return rows;
}

/** "Disagreements and flagged only": a disagreed move, or one any coder flagged. */
export function needsDiscussion(move: ReviewMove): boolean {
  return move.agreement.status === 'disagreed' || move.coders.some((c) => c.flagged);
}

/** The row for an element: a move's own row, or a component's first row (a
 *  folded qualifier counts as its component); -1 when it has none. */
export function reviewRowIndexForElement(rows: ReviewRow[], elementId: string): number {
  return rows.findIndex((r) => {
    if (r.move.moveId === elementId) return true;
    const c = r.group.component;
    return r.firstOfGroup && c !== null && (c.id === elementId || c.qualifierIds.includes(elementId));
  });
}

const TYPE_LABEL = { action: 'Action', question: 'Question', other: 'Other' } as const;

/** `Type · Category · Kind` (e.g. `Question · Requesting a method · Calculation`);
 *  Action, or no code, is `—`. An id the vocabulary doesn't know shows as itself. */
export function codeText(code: Resolved | null, vocab: Vocabulary): string {
  if (!code || code.supportType === 'action') return '—';
  const parts: string[] = [TYPE_LABEL[code.supportType]];
  if (code.categoryId) parts.push(vocab.categories.find((c) => c.id === code.categoryId)?.label ?? code.categoryId);
  if (code.kindId) parts.push(vocab.kinds.find((k) => k.id === code.kindId)?.label ?? code.kindId);
  return parts.join(' · ');
}

/** The round whose review is open: a finalized review chosen from the round
 *  page, else the diagram's open round once its review has started. */
export function reviewRoundId(ctx: RoundContext | null, viewReviewRoundId: number | null): number | null {
  if (viewReviewRoundId !== null) return viewReviewRoundId;
  return ctx?.current?.state === 'review' ? ctx.current.roundId : null;
}

/** The canvas's Prev / Next stops: disagreed moves in reading order (top to
 *  bottom by their top edge, then left to right). Moves not on the canvas are left out. */
export function disagreementOrder(
  moves: ReviewMove[],
  elements: readonly { id: string; position: { x: number; y: number } }[],
): string[] {
  const byId = new Map(elements.map((e) => [e.id, e]));
  return moves
    .filter((m) => m.agreement.status === 'disagreed' && byId.has(m.moveId))
    .map((m) => byId.get(m.moveId)!)
    .sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x)
    .map((e) => e.id);
}

/** The next (1) or previous (-1) stop after `currentId`, wrapping around; from
 *  anywhere else, the first (Next) or last (Prev). Null when there are none. */
export function stepDisagreement(order: string[], currentId: string | null, dir: 1 | -1): string | null {
  if (order.length === 0) return null;
  const at = currentId === null ? -1 : order.indexOf(currentId);
  if (at < 0) return dir === 1 ? order[0] : order[order.length - 1];
  return order[(at + dir + order.length) % order.length];
}

/** The canvas's ring color by agreement (spec §3.6): agreed, disagreed, nobody coded. */
export const RING_COLOR: Record<MoveAgreement['status'], string> = {
  agreed: '#2e7d32',
  disagreed: '#e07a1f',
  none: '#9e9e9e',
};
