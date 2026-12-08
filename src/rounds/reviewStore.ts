// The open diagram's review (spec §3.6): the server's ReviewState, refetched
// on every live 'review' event so consensus picks sync to everyone in the
// meeting. Consensus changes show at once; on failure they're undone locally,
// then refetched.
import { create } from 'zustand';
import { getReview, putConsensus, type ConsensusCode, type ConsensusRow, type ReviewState } from '../api/rounds';
import { useAuthStore } from '../api/authStore';
import { friendlyError } from '../api/friendlyError';
import { useRoundStore } from '../store/roundStore';
import { useToastStore } from '../store/toastStore';

interface ReviewStoreState {
  review: ReviewState | null;
  loading: boolean;
  /** A friendly message for the last failed load, else null. */
  error: string | null;
  /** The round and diagram `review` belongs to. */
  roundId: number | null;
  diagramId: number | null;
  load: (roundId: number, diagramId: number) => Promise<void>;
  /** Reload the current review; a no-op when none is loaded. */
  refetch: () => Promise<void>;
  setConsensus: (moveId: string, code: ConsensusCode) => Promise<void>;
}

// Only the latest request may write the review, so a slow reply for a diagram
// the user already left (or an older refetch) can't overwrite a newer one.
let seq = 0;

export const useReviewStore = create<ReviewStoreState>((set, get) => {
  async function fetchReview(roundId: number, diagramId: number, initial: boolean): Promise<void> {
    const mine = ++seq;
    if (initial) set({ roundId, diagramId, review: null, loading: true, error: null });
    try {
      const review = await getReview(roundId, diagramId);
      if (mine === seq) set({ review, loading: false, error: null });
    } catch (err) {
      if (mine !== seq) return;
      // A failed refetch keeps the review on screen; the next event retries.
      set((s) => ({ loading: false, error: s.review ? s.error : friendlyError(err) }));
    }
  }

  return {
    review: null,
    loading: false,
    error: null,
    roundId: null,
    diagramId: null,

    load: (roundId, diagramId) => fetchReview(roundId, diagramId, true),

    async refetch() {
      const { roundId, diagramId } = get();
      if (roundId === null || diagramId === null) return;
      await fetchReview(roundId, diagramId, false);
    },

    async setConsensus(moveId, code) {
      const { review } = get();
      if (!review) return;
      const row: ConsensusRow = {
        moveId, ...code,
        updatedBy: useAuthStore.getState().user?.displayName ?? '',
        updatedAt: new Date().toISOString(),
      };
      // The move's row before this pick (or none), to put back if it's refused.
      const previous = review.consensus.find((c) => c.moveId === moveId);
      set((s) => (s.review ? {
        review: { ...s.review, consensus: [...s.review.consensus.filter((c) => c.moveId !== moveId), row] },
      } : {}));
      try {
        await putConsensus(review.roundId, review.diagramId, moveId, code);
      } catch (err) {
        useToastStore.getState().addToast('error', friendlyError(err));
        // Undo locally first, so a refetch that fails too (a network drop)
        // can't leave the refused pick showing as settled. Only while our row
        // is still the one shown: a newer pick or a refetch already replaced it.
        set((s) => {
          if (!s.review || s.review.roundId !== review.roundId || s.review.diagramId !== review.diagramId) return {};
          if (!s.review.consensus.includes(row)) return {};
          const rest = s.review.consensus.filter((c) => c !== row);
          return { review: { ...s.review, consensus: previous ? [...rest, previous] : rest } };
        });
        await get().refetch();
      }
    },
  };
});

// A live 'review' event (someone changed a consensus pick) reloads the review.
useRoundStore.setState({ onReviewEvent: () => void useReviewStore.getState().refetch() });
