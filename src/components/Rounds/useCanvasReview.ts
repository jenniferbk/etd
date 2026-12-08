// The open diagram's review as the canvas shows it (spec §3.6): the agreement
// rings, the banner's summary and Prev / Next, and the review panel all read
// the same moves, from the same review store the review table uses.
import { useEffect, useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { ReviewState } from '../../api/rounds';
import type { Codebook } from '../../data/types';
import type { LiveDoc } from '../../live/ops';
import { reviewMoves, type ReviewMove } from '../../rounds/agreement';
import { useReviewStore } from '../../rounds/reviewStore';
import { useDiagramStore } from '../../store';
import { useCloudStore } from '../../store/cloudStore';
import { useCodebookStore } from '../../store/codebookStore';
import { useDiagramMode, useOpenRoundContext, useRoundStore } from '../../store/roundStore';
import { reviewRoundId } from './reviewRows';

/** The round and diagram whose review is open on the canvas; roundId is null outside review mode. */
function useReviewTarget() {
  const mode = useDiagramMode();
  const context = useOpenRoundContext();
  const viewReviewRoundId = useRoundStore((s) => s.viewReviewRoundId);
  const diagramId = useCloudStore((s) => s.diagramId);
  const roundId = mode === 'review' ? reviewRoundId(context, viewReviewRoundId) : null;
  return { roundId, diagramId, roundState: context?.current?.state ?? null };
}

/** Loads the open diagram's review once it is in review mode (e.g. right after
 *  Start review), and refreshes it when the round's state changes. Call once. */
export function useReviewLoader(): void {
  const { roundId, diagramId, roundState } = useReviewTarget();
  useEffect(() => {
    if (roundId === null || diagramId === null) return;
    const s = useReviewStore.getState();
    if (s.roundId === roundId && s.diagramId === diagramId && s.review) void s.refetch();
    else void s.load(roundId, diagramId);
  }, [roundId, diagramId, roundState]);
}

export interface CanvasReview {
  review: ReviewState;
  /** Each responsive move on the canvas, with its coders' codes and agreement. */
  moves: ReviewMove[];
  codebook: Codebook | null;
  /** A finalized review, opened read-only from the round page. */
  finalized: boolean;
}

/** The loaded review of the diagram on the canvas; null outside review mode or until it loads. */
export function useCanvasReview(): CanvasReview | null {
  const { roundId, diagramId } = useReviewTarget();
  const store = useReviewStore(useShallow((s) => ({ review: s.review, roundId: s.roundId, diagramId: s.diagramId })));
  const groupId = useCloudStore((s) => s.groupId);
  const codebook = useCodebookStore((s) => (groupId === null ? null : (s.byGroup[groupId] ?? null)));
  const elements = useDiagramStore((s) => s.elements);

  const review = roundId !== null && store.roundId === roundId && store.diagramId === diagramId ? store.review : null;
  return useMemo(() => {
    if (!review) return null;
    // reviewMoves reads only the elements.
    const doc = { name: '', elements, connections: [], notes: [] } as unknown as LiveDoc;
    return { review, moves: reviewMoves(review, doc, codebook), codebook, finalized: review.state === 'finalized' };
  }, [review, elements, codebook]);
}

export interface SelectedReviewMove {
  move: ReviewMove;
  codebook: Codebook | null;
  finalized: boolean;
}

/** The one selected element, when it is a responsive move in the open review. */
export function useSelectedReviewMove(): SelectedReviewMove | null {
  const review = useCanvasReview();
  const selectedIds = useDiagramStore((s) => s.selectedIds);
  if (!review || selectedIds.length !== 1) return null;
  const move = review.moves.find((m) => m.moveId === selectedIds[0]);
  return move ? { move, codebook: review.codebook, finalized: review.finalized } : null;
}
