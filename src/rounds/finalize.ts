// The codes finalize writes into the master (spec §3.7): each move's
// effective review code, or Action when nothing settled it.
import type { FinalCode } from '../api/rounds';
import type { ReviewMove } from './agreement';

/** One final code per move. `uncoded` counts moves that end as Action although
 *  at least one coder coded them, for finalize's confirmation. */
export function finalCodes(moves: ReviewMove[]): { codes: FinalCode[]; uncoded: number } {
  let uncoded = 0;
  const codes = moves.map((m): FinalCode => {
    const e = m.effective;
    if (!e || e.supportType === 'action') {
      if (m.coders.some((c) => c.code !== null && c.code.supportType !== 'action')) uncoded++;
      return { moveId: m.moveId, supportType: 'action', category: null, subtype: null };
    }
    return { moveId: m.moveId, supportType: e.supportType, category: e.categoryId || null, subtype: e.kindId || null };
  });
  return { codes, uncoded };
}
