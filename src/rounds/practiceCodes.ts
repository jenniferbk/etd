// Practice rounds (spec "Seeing others' codes while coding"): while a coder
// codes a diagram of a practice round, every other coder's codes, notes, and
// flags are fetched every 5 s while the tab is visible, on window focus, and
// when the coding copy opens. The coder's own codes are left out: views read
// them from the canvas, so they never lag the coder's edits. A failed fetch
// keeps the last data; the next tick tries again.
import { create } from 'zustand';
import { useAuthStore } from '../api/authStore';
import { getRoundCodes, type LayerCode, type ReviewState } from '../api/rounds';

export const PRACTICE_POLL_MS = 5_000;

export type OtherCode = LayerCode & { userId: number };

interface PracticeCodesState {
  roundId: number | null;
  diagramId: number | null;
  /** Every coder of the diagram, the current user included (removed ones flagged). */
  coders: ReviewState['coders'];
  /** Other coders' codes by move id. */
  byMove: Map<string, OtherCode[]>;
  /** A reply has landed for this diagram. Until then nothing is shown: an
   *  empty list would read as "everyone agrees". */
  loaded: boolean;
}

const EMPTY: PracticeCodesState = { roundId: null, diagramId: null, coders: [], byMove: new Map(), loaded: false };

export const usePracticeCodes = create<PracticeCodesState>(() => ({ ...EMPTY, byMove: new Map() }));

let generation = 0;
let timer: ReturnType<typeof setInterval> | null = null;
let detach: (() => void) | null = null;

async function fetchCodes(gen: number, roundId: number, diagramId: number): Promise<void> {
  try {
    const { coders, codes } = await getRoundCodes(roundId, diagramId);
    if (gen !== generation) return;
    const me = useAuthStore.getState().user?.id;
    const byMove = new Map<string, OtherCode[]>();
    for (const c of codes) {
      if (c.userId === me) continue;
      const list = byMove.get(c.moveId);
      if (list) list.push(c);
      else byMove.set(c.moveId, [c]);
    }
    usePracticeCodes.setState({ coders, byMove, loaded: true });
  } catch {
    // Keep the last data; the next tick or focus tries again.
  }
}

/** Start following one practice-round diagram (replaces any earlier one). */
export function startPracticePoll(roundId: number, diagramId: number): void {
  stopPracticePoll();
  const gen = generation;
  usePracticeCodes.setState({ roundId, diagramId, coders: [], byMove: new Map(), loaded: false });
  const tick = () => {
    if (typeof document === 'undefined' || document.visibilityState === 'visible') {
      void fetchCodes(gen, roundId, diagramId);
    }
  };
  void fetchCodes(gen, roundId, diagramId);
  timer = setInterval(tick, PRACTICE_POLL_MS);
  if (typeof window === 'undefined') return;
  window.addEventListener('focus', tick);
  detach = () => window.removeEventListener('focus', tick);
}

export function stopPracticePoll(): void {
  generation += 1;
  if (timer) clearInterval(timer);
  timer = null;
  detach?.();
  detach = null;
  usePracticeCodes.setState({ ...EMPTY, byMove: new Map() });
}
