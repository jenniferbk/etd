import { create } from 'zustand';
import { ApiError } from '../api/client';
import { getMyCoding, getRoundContext, type RoundContext } from '../api/rounds';
import { modeFor, permissionsFor, type DiagramMode, type Permissions } from '../rounds/modes';
import { useCloudStore } from './cloudStore';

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
  /** A finalized review opened read-only from the round page ("View review"). */
  viewReviewRoundId: number | null;
  /** Choose the finalized review the next openLibraryDiagram shows; that open
   *  keeps it, and every other open clears it. */
  setViewReview: (roundId: number | null) => void;
  refreshMyCoding: (groupId: number) => Promise<void>;
  /** Called on a live 'review' event; a no-op until the review store sets it. */
  onReviewEvent: () => void;
}

// Only the latest loadContext call may write the context, so a slow reply for
// a diagram the user already left can't overwrite the one they opened.
let loadSeq = 0;

// "View review" sets the round just before it opens the diagram. `previous`
// is the value it replaced, put back if that open fails.
let viewReviewJustSet: { previous: number | null } | null = null;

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
  setViewReview: (viewReviewRoundId) => {
    viewReviewJustSet = viewReviewRoundId === null
      ? null
      : { previous: viewReviewJustSet ? viewReviewJustSet.previous : get().viewReviewRoundId };
    set({ viewReviewRoundId });
  },

  async refreshMyCoding(groupId) {
    const items = await getMyCoding(groupId);
    const myCodingCount = items.filter((i) => (i.state === 'coding' && !i.submitted) || i.state === 'review').length;
    set({ myCodingCount });
  },

  onReviewEvent: () => {},
}));

/** For openLibraryDiagram, once per open: `keep` when a View review was just
 *  chosen for it (else the open clears the review), and the value to put back
 *  if the open fails. */
export function takeViewReview(): { keep: boolean; previous: number | null } {
  const just = viewReviewJustSet;
  viewReviewJustSet = null;
  return just
    ? { keep: true, previous: just.previous }
    : { keep: false, previous: useRoundStore.getState().viewReviewRoundId };
}

// The stored context counts only while it belongs to the diagram open on the
// canvas. Opening a local file or a new diagram leaves the cloud store's
// diagram behind without touching this store, and a locked diagram's rules
// must not follow the user there.
const openContext = (s: RoundState, cloudDiagramId: number | null): RoundContext | null =>
  s.diagramId !== null && s.diagramId === cloudDiagramId ? s.context : null;
// Likewise a finalized review being viewed: never a local file's mode.
const openViewReview = (s: RoundState, cloudDiagramId: number | null): number | null =>
  s.diagramId !== null && s.diagramId === cloudDiagramId ? s.viewReviewRoundId : null;

/** The round context of the library diagram open on the canvas, if any. */
export function getOpenRoundContext(): RoundContext | null {
  return openContext(useRoundStore.getState(), useCloudStore.getState().diagramId);
}

/** The mode of the diagram open on the canvas. */
export function getOpenDiagramMode(): DiagramMode {
  const s = useRoundStore.getState();
  const cloudDiagramId = useCloudStore.getState().diagramId;
  return modeFor(openContext(s, cloudDiagramId), s.viewMaster, openViewReview(s, cloudDiagramId));
}

export const useOpenRoundContext = (): RoundContext | null => {
  const cloudDiagramId = useCloudStore((s) => s.diagramId);
  return useRoundStore((s) => openContext(s, cloudDiagramId));
};

export const useDiagramMode = (): DiagramMode => {
  const context = useOpenRoundContext();
  const viewMaster = useRoundStore((s) => s.viewMaster);
  const cloudDiagramId = useCloudStore((s) => s.diagramId);
  const viewReviewRoundId = useRoundStore((s) => openViewReview(s, cloudDiagramId));
  return modeFor(context, viewMaster, viewReviewRoundId);
};

/** The open diagram's edit permissions. Returns one of a few shared objects, so
 *  the selector result is stable between renders. */
export const usePermissions = (): Permissions => {
  const mode = useDiagramMode();
  const context = useOpenRoundContext();
  return permissionsFor(mode, context);
};
