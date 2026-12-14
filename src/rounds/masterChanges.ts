// Master change marks (spec 2026-12-14-master-change-marks-design.md): while
// a coder has a coding copy open, their marks are fetched when it opens, every
// 15 s while the tab is visible, and on window focus (the coding copy's own
// check for master edits runs on the same beat). Checked hides a mark at once
// and then refetches; a refusal brings it back.
import { create } from 'zustand';
import { ApiError } from '../api/client';
import { friendlyError } from '../api/friendlyError';
import { checkChange, getChanges, type MasterChange } from '../api/rounds';
import { useToastStore } from '../store/toastStore';

export const CHANGES_POLL_MS = 15_000;

interface MasterChangesState {
  roundId: number | null;
  diagramId: number | null;
  changes: MasterChange[];
  byId: Map<string, MasterChange>;
  /** A reply has landed for this diagram; until then nothing is shown. */
  loaded: boolean;
}

const EMPTY: MasterChangesState = { roundId: null, diagramId: null, changes: [], byId: new Map(), loaded: false };

export const useMasterChanges = create<MasterChangesState>(() => ({ ...EMPTY, byId: new Map() }));

let generation = 0;
/** Each request's number; a reply older than the last one shown is dropped
 *  (a poll sent before a Checked must not bring the mark back). */
let requested = 0;
let shownSeq = 0;
let timer: ReturnType<typeof setInterval> | null = null;
let detach: (() => void) | null = null;

const show = (changes: MasterChange[]) =>
  useMasterChanges.setState({ changes, byId: new Map(changes.map((c) => [c.elementId, c])), loaded: true });

async function fetchChanges(gen: number): Promise<void> {
  const { roundId, diagramId } = useMasterChanges.getState();
  if (roundId === null || diagramId === null) return;
  const seq = ++requested;
  try {
    const { changes } = await getChanges(roundId, diagramId);
    if (gen !== generation || seq < shownSeq) return;
    shownSeq = seq;
    show(changes);
  } catch {
    // Keep the last marks; the next tick or focus tries again.
  }
}

/** Follow one coding copy's marks (replaces any earlier one). */
export function startChangesPoll(roundId: number, diagramId: number): void {
  stopChangesPoll();
  const gen = generation;
  useMasterChanges.setState({ ...EMPTY, roundId, diagramId, byId: new Map() });
  const tick = () => {
    if (typeof document === 'undefined' || document.visibilityState === 'visible') void fetchChanges(gen);
  };
  void fetchChanges(gen);
  timer = setInterval(tick, CHANGES_POLL_MS);
  if (typeof window === 'undefined') return;
  window.addEventListener('focus', tick);
  detach = () => window.removeEventListener('focus', tick);
}

export function stopChangesPoll(): void {
  generation += 1;
  if (timer) clearInterval(timer);
  timer = null;
  detach?.();
  detach = null;
  useMasterChanges.setState({ ...EMPTY, byId: new Map() });
}

/** Refetch now (the coding copy just took in a master change). */
export async function refreshChanges(): Promise<void> {
  await fetchChanges(generation);
}

/** The coder clicked Checked on a mark. */
export async function markChecked(change: MasterChange): Promise<void> {
  const { roundId, diagramId, changes } = useMasterChanges.getState();
  if (roundId === null || diagramId === null) return;
  const gen = generation;
  show(changes.filter((c) => c.elementId !== change.elementId));
  try {
    await checkChange(roundId, diagramId, change.elementId, change.after);
  } catch (err) {
    // 404: the mark is already gone (a Relock put the element back as checked).
    const gone = err instanceof ApiError && err.status === 404;
    if (gen === generation && !gone) useToastStore.getState().addToast('error', friendlyError(err));
  }
  if (gen === generation) await fetchChanges(gen);
}
