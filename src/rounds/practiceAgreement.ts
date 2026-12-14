// Practice rounds: the coding copy compared with the other coders' codes,
// under the review's own rules (agreement.ts), so the rings, the Properties
// list, and the Data view column read the same thing a review would show.
// The current coder's codes come from the canvas, never from the server.
import type { ReviewState } from '../api/rounds';
import type { Codebook, DataRow, MoveSlot } from '../data/types';
import type { Vocabulary } from '../data/vocabulary';
import type { LiveDoc } from '../live/ops';
import type { DiagramElement } from '../types';
import { codeText } from '../components/Rounds/reviewRows';
import { reviewMoves, type ReviewMove } from './agreement';
import { codeOfElement, EMPTY_META, type MoveMeta } from './coding';
import type { OtherCode } from './practiceCodes';

/** Each responsive move with every active coder's code (mine from `elements`
 *  and `myMeta`) and the agreement between them. Removed coders are left out,
 *  as in review. */
export function practiceMoves(
  elements: readonly DiagramElement[],
  myId: number,
  myMeta: ReadonlyMap<string, MoveMeta>,
  coders: ReviewState['coders'],
  others: ReadonlyMap<string, OtherCode[]>,
  cb: Codebook | null,
): ReviewMove[] {
  const moves = elements.filter((e) => (e as { type?: unknown }).type === 'support');
  const mine: OtherCode[] = moves.map((e) => ({
    userId: myId,
    moveId: e.id,
    ...codeOfElement(e),
    ...(myMeta.get(e.id) ?? EMPTY_META),
  }));
  const allCoders = coders.some((c) => c.userId === myId)
    ? coders
    : [{ userId: myId, displayName: 'You', removed: false, submitted: false }, ...coders];
  const review: ReviewState = {
    roundId: 0, roundName: '', diagramId: 0, state: 'review',
    coders: allCoders,
    codes: [...mine, ...[...others.values()].flat().filter((c) => c.userId !== myId)],
    consensus: [],
  };
  // reviewMoves reads only the elements.
  const doc = { name: '', elements: moves, connections: [], notes: [] } as unknown as LiveDoc;
  return reviewMoves(review, doc, cb);
}

const SLOT_LABEL: Record<MoveSlot, string> = { untyped: 'Uncoded move', question: 'Question move', other: 'Other move' };
const SLOTS: MoveSlot[] = ['untyped', 'question', 'other'];

/** The Data view's "Others" cell for one row: each other coder's code for
 *  each move on the row (a row holds up to one move per slot), prefixed by
 *  the move's slot when the row has more than one move. Notes go in `title`. */
export function othersCellText(
  row: DataRow,
  moves: ReadonlyMap<string, ReviewMove>,
  myId: number,
  vocab: Vocabulary,
): { text: string; title?: string } {
  const present = SLOTS.filter((s) => row[s] && moves.has(row[s]!.id));
  const lines: string[] = [];
  const notes: string[] = [];
  for (const slot of present) {
    const move = moves.get(row[slot]!.id)!;
    const others = move.coders.filter((c) => c.userId !== myId);
    if (others.length === 0) continue;
    const codes = others.map((c) => `${c.displayName}: ${codeText(c.code, vocab)}${c.flagged ? ' ⚑' : ''}`).join('; ');
    lines.push(present.length > 1 ? `${SLOT_LABEL[slot]} — ${codes}` : codes);
    for (const c of others) {
      if (c.note) notes.push(present.length > 1 ? `${c.displayName} on ${SLOT_LABEL[slot]}: ${c.note}` : `${c.displayName}: ${c.note}`);
    }
  }
  return notes.length > 0 ? { text: lines.join('\n'), title: notes.join('\n') } : { text: lines.join('\n') };
}
