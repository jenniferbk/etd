// Agreement between coders on a diagram's responsive moves (spec §3.6). Pure,
// so the review table, the canvas rings, and finalize all read the same rules.
import type { ConsensusRow, ReviewState, SupportType } from '../api/rounds';
import type { Codebook } from '../data/types';
import type { LiveDoc } from '../live/ops';
import { resolveKind, resolveMoveCategory } from '../data/codebook';

/** A code after resolving the codebook; '' = none. */
export interface Resolved { supportType: SupportType; categoryId: string; kindId: string }

const ACTION: Resolved = { supportType: 'action', categoryId: '', kindId: '' };

/** A code compared as the codebook stands now: a merged kind becomes the kind
 *  it was merged into, and a known kind's category wins over the stored one.
 *  Unknown ids are kept as stored. Action has no category or kind. */
export function resolveCode(
  cb: Codebook | null,
  c: { supportType: SupportType; category: string | null; subtype: string | null },
): Resolved {
  if (c.supportType === 'action') return ACTION;
  if (!cb) return { supportType: c.supportType, categoryId: c.category ?? '', kindId: c.subtype ?? '' };
  const kindId = c.subtype ? resolveKind(cb, c.subtype).id : '';
  const categoryId = resolveMoveCategory(cb, { subtype: c.subtype ?? undefined, category: c.category ?? undefined })?.id ?? '';
  return { supportType: c.supportType, categoryId, kindId };
}

/** Where coders split on a disagreed move: the first level that differs. */
export type Split = 'type' | 'category' | 'kind' | 'kindSome';

export const SPLIT_LABEL: Record<Split, string> = {
  type: 'Different type',
  category: 'Same type, different category',
  kind: 'Same category, different kind',
  kindSome: 'Same category; one coder also chose a kind',
};

export interface MoveAgreement {
  moveId: string;
  status: 'agreed' | 'disagreed' | 'none';
  split?: Split;
  agreed?: Resolved;
}

const distinct = (values: string[]) => new Set(values).size;

/** Agreement over the round's active coders' codes for one move (a coder with
 *  no row is passed as Action). Unanimous Action, or no coders, is `none`. */
export function agreementFor(moveId: string, coderCodes: Resolved[]): MoveAgreement {
  if (coderCodes.every((c) => c.supportType === 'action')) return { moveId, status: 'none' };
  const disagreed = (split: Split): MoveAgreement => ({ moveId, status: 'disagreed', split });
  if (distinct(coderCodes.map((c) => c.supportType)) > 1) return disagreed('type');
  if (distinct(coderCodes.map((c) => c.categoryId)) > 1) return disagreed('category');
  const kinds = coderCodes.map((c) => c.kindId);
  if (distinct(kinds) > 1) {
    const chosen = kinds.filter((k) => k !== '');
    return disagreed(chosen.length < kinds.length && distinct(chosen) === 1 ? 'kindSome' : 'kind');
  }
  return { moveId, status: 'agreed', agreed: coderCodes[0] };
}

export interface ReviewMoveCoder {
  userId: number;
  displayName: string;
  /** null = no row (counts as Action). */
  code: Resolved | null;
  note: string;
  flagged: boolean;
  submitted: boolean;
}

export interface ReviewMove {
  moveId: string;
  coders: ReviewMoveCoder[];
  agreement: MoveAgreement;
  consensus: ConsensusRow | undefined;
  /** What finalize writes unless changed: the explicit consensus (blank → Action),
   *  else the agreed code; null = nothing settled (finalizes as Action). */
  effective: Resolved | null;
}

/** The review of each responsive move in the current diagram, in diagram
 *  order. Moves deleted during a fix leave review; removed coders are left out. */
export function reviewMoves(review: ReviewState, doc: LiveDoc, cb: Codebook | null): ReviewMove[] {
  const coders = review.coders.filter((c) => !c.removed);
  const rows = new Map(review.codes.map((c) => [`${c.userId}\u0000${c.moveId}`, c]));
  const consensusByMove = new Map(review.consensus.map((c) => [c.moveId, c]));
  return doc.elements
    .filter((el) => (el as { type?: unknown }).type === 'support')
    .map((el) => {
      const moveId = el.id;
      const moveCoders = coders.map((c): ReviewMoveCoder => {
        const row = rows.get(`${c.userId}\u0000${moveId}`);
        return {
          userId: c.userId,
          displayName: c.displayName,
          code: row ? resolveCode(cb, row) : null,
          note: row?.note ?? '',
          flagged: row?.flagged ?? false,
          submitted: c.submitted,
        };
      });
      const agreement = agreementFor(moveId, moveCoders.map((c) => c.code ?? ACTION));
      const consensus = consensusByMove.get(moveId);
      let effective: Resolved | null = null;
      if (consensus) {
        effective = consensus.supportType === null ? ACTION : resolveCode(cb, { ...consensus, supportType: consensus.supportType });
      } else if (agreement.status === 'agreed') {
        effective = agreement.agreed ?? null;
      }
      return { moveId, coders: moveCoders, agreement, consensus, effective };
    });
}

export interface ReviewSummary { agree: number; disagree: number; none: number; settled: number }

/** Counts for the summary bar: "18 agree · 4 disagree · 2 of 4 settled".
 *  A disagreement is settled by an explicit consensus that isn't blank. */
export function reviewSummary(moves: ReviewMove[]): ReviewSummary {
  const out: ReviewSummary = { agree: 0, disagree: 0, none: 0, settled: 0 };
  for (const m of moves) {
    if (m.agreement.status === 'agreed') out.agree++;
    else if (m.agreement.status === 'none') out.none++;
    else {
      out.disagree++;
      if (m.consensus && m.consensus.supportType !== null) out.settled++;
    }
  }
  return out;
}
