import { create } from 'zustand';
import { ApiError } from '../api/client';
import { getMyCoding, getRoundContext, type RoundContext } from '../api/rounds';
import { modeFor, permissionsFor, type DiagramMode, type Permissions } from '../rounds/modes';

interface RoundState {
  /** The open diagram's round context; null when it has none or isn't a library diagram. */
  context: RoundContext | null;
  /** The diagram `context` belongs to. */
  diagramId: number | null;
  /** A coder chose "View master" on the diagram they are coding. */
  viewMaster: boolean;
  /** Items needing the user's attention on the My coding page (the header badge). */
  myCodingCount: number;
  /** Load (or reload) a diagram's round context. A 404 (an older server) means no
   *  rounds; network and other errors are rethrown so the caller can refuse to open
   *  the diagram rather than open an assigned coder on the master. */
  loadContext: (diagramId: number | null) => Promise<RoundContext | null>;
  setViewMaster: (v: boolean) => void;
  /** A finalized review opened read-only from the round page. */
  viewReviewRoundId: number | null;
  setViewReview: (roundId: number | null) => void;
  refreshMyCoding: (groupId: number) => Promise<void>;
  /** Called on a live 'review' event; a no-op until the review store sets it. */
  onReviewEvent: () => void;
}

// Only the latest loadContext call may write the context, so a slow reply for
// a diagram the user already left can't overwrite the one they opened.
let loadSeq = 0;

export const useRoundStore = create<RoundState>((set, get) => ({
  context: null,
  diagramId: null,
  viewMaster: false,
  myCodingCount: 0,
  viewReviewRoundId: null,

  async loadContext(diagramId) {
    const seq = ++loadSeq;
    let context: RoundContext | null = null;
    if (diagramId !== null) {
      try {
        context = await getRoundContext(diagramId);
      } catch (e) {
        if (!(e instanceof ApiError && e.status === 404)) throw e;
      }
    }
    if (seq === loadSeq) {
      // View master is a choice for one diagram; another diagram opens in its own mode.
      const viewMaster = diagramId === get().diagramId && get().viewMaster;
      set({ context, diagramId, viewMaster });
    }
    return context;
  },

  setViewMaster: (viewMaster) => set({ viewMaster }),
  setViewReview: (viewReviewRoundId) => set({ viewReviewRoundId }),

  async refreshMyCoding(groupId) {
    const items = await getMyCoding(groupId);
    const myCodingCount = items.filter((i) => (i.state === 'coding' && !i.submitted) || i.state === 'review').length;
    set({ myCodingCount });
  },

  onReviewEvent: () => {},
}));

export const useDiagramMode = (): DiagramMode =>
  useRoundStore((s) => modeFor(s.context, s.viewMaster, s.viewReviewRoundId));

/** The open diagram's edit permissions. Returns one of a few shared objects, so
 *  the selector result is stable between renders. */
export const usePermissions = (): Permissions => {
  const mode = useDiagramMode();
  const context = useRoundStore((s) => s.context);
  return permissionsFor(mode, context);
};
