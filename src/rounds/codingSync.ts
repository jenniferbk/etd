// Saving a coder's coding copy (spec §3.5). Coding mode never writes the
// master: there is no live session, no Save PUT, no autosave or History. Its
// only server writes are the coder's own layer rows, sent as the coder works:
//   - changes are debounced (800 ms) and every move whose code, note or flag
//     differs from what the server has saved is PUT;
//   - a failed write shows "Couldn't save — retrying", keeps everything in
//     the canvas, and retries every 10 s and on the next change;
//   - a 409 (review has started) or 403 is terminal: no more retries, and the
//     round context is reloaded, which switches the diagram out of coding;
//   - a 401 (signed out, session expired) stops retries too and says "Not
//     saved — sign in again"; signing in (or coming back to the tab) resumes;
//   - a tab that has the master open when the diagram becomes this user's to
//     code (a round started, they were added as a coder, a reconnect) reopens
//     it as the coding copy;
//   - a light poll (every 15 s and on window focus) notices review starting
//     and unlock-to-fix edits to the master;
//   - anything in the store that isn't a code is put back to the loaded base,
//     a backstop for the read-only UI.
import { create } from 'zustand';
import { useAuthStore } from '../api/authStore';
import { api, ApiError, getServerUrl, getToken } from '../api/client';
import { friendlyError } from '../api/friendlyError';
import { putMyCode, type LayerCode } from '../api/rounds';
import type { CloudDiagram } from '../api/types';
import { openLibraryDiagram, isOpeningDiagram } from '../components/Workspace/openLibraryDiagram';
import { getLiveSession } from '../live/liveSession';
import { diffDocs, type LiveDoc } from '../live/ops';
import { applyDocToStore, docFromStore } from '../live/storeBridge';
import { useDiagramStore } from '../store';
import { useCloudStore } from '../store/cloudStore';
import { confirmAsync } from '../store/confirmStore';
import { getOpenRoundContext, useRoundStore } from '../store/roundStore';
import { useToastStore } from '../store/toastStore';
import type { DiagramElement } from '../types';
import { EMPTY_META, layerCodesOf, metaOf, overlayCodes, pendingWrites, withCodesFrom, type MoveMeta } from './coding';
import { modeFor } from './modes';
import { refreshChanges, startChangesPoll, stopChangesPoll } from './masterChanges';
import { startPracticePoll, stopPracticePoll } from './practiceCodes';

const DEBOUNCE_MS = 800;
const RETRY_MS = 10_000;
const POLL_MS = 15_000;

/** `error`: retrying; `signedOut`: a 401 stopped saving until the user signs
 *  in again; `stopped`: saving ended for good (review started, no longer a coder). */
export type CodingSaveState = 'saved' | 'saving' | 'error' | 'signedOut' | 'stopped';

interface CodingState {
  /** The round and diagram being coded; null when no coding copy is open. */
  roundId: number | null;
  diagramId: number | null;
  /** What the server has for each move of the coder's layer. */
  saved: Map<string, LayerCode>;
  /** Each move's private note and meeting flag, as edited. */
  meta: Map<string, MoveMeta>;
  saveState: CodingSaveState;
  setMeta: (moveId: string, patch: Partial<MoveMeta>) => void;
  /** Begin coding the copy now in the diagram store (loaded by
   *  openLibraryDiagram); it becomes the base that non-code changes return to. */
  start: (roundId: number, diagramId: number, codes: LayerCode[]) => void;
  /** Stop at once. Callers flush first. */
  stop: () => void;
  /** Send pending writes now. */
  flush: () => Promise<void>;
}

// Internals of the one coding copy. `generation` changes on every start and
// stop, so a reply for an earlier copy can't touch the current one.
let generation = 0;
let base: LiveDoc | null = null;
/** The coding copy's elements as last seen on the canvas: still sendable
 *  after the canvas has moved on to other content. */
let elements: readonly DiagramElement[] = [];
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let inflight: { gen: number; promise: Promise<void> } | null = null;
let rerun = false;
/** A 401/403/409 ended saving for this copy; `terminalStatus` says which. */
let terminal = false;
let terminalStatus: number | null = null;
/** The signed-in user who opened this coding copy: saves name them, so a
 *  session that changed to someone else can't put these codes in their layer. */
let coderId: number | undefined;
/** The sync itself is writing the diagram store. */
let applying = false;
/** Leaving coding (review started, the round changed) is under way. */
let switching = false;
let revertQueued = false;
let detachWindow: (() => void) | null = null;

function clearTimers(): void {
  if (debounceTimer) clearTimeout(debounceTimer);
  if (retryTimer) clearTimeout(retryTimer);
  if (pollTimer) clearInterval(pollTimer);
  debounceTimer = retryTimer = pollTimer = null;
}

function reset(): void {
  generation += 1;
  stopPracticePoll();
  stopChangesPoll();
  clearTimers();
  detachWindow?.();
  detachWindow = null;
  inflight = null;
  rerun = false;
  terminal = false;
  terminalStatus = null;
  switching = false;
  revertQueued = false;
}

export const useCodingStore = create<CodingState>((set, get) => ({
  roundId: null,
  diagramId: null,
  saved: new Map(),
  meta: new Map(),
  saveState: 'saved',

  setMeta(moveId, patch) {
    if (get().diagramId === null) return;
    const meta = new Map(get().meta);
    meta.set(moveId, { ...(meta.get(moveId) ?? EMPTY_META), ...patch });
    set({ meta });
  },

  start(roundId, diagramId, codes) {
    reset();
    coderId = useAuthStore.getState().user?.id;
    base = docFromStore();
    elements = useDiagramStore.getState().elements;
    set({
      roundId, diagramId, saveState: 'saved',
      saved: new Map(codes.map((c) => [c.moveId, c])),
      meta: metaOf(codes),
    });
    const gen = generation;
    pollTimer = setInterval(() => void poll(gen), POLL_MS);
    attachWindow(gen);
    // A practice round shows the other coders' codes while coding.
    if (getOpenRoundContext()?.current?.practice) startPracticePoll(roundId, diagramId);
    // Every coding copy shows what changed in the master since the coder last checked.
    startChangesPoll(roundId, diagramId);
  },

  stop() {
    reset();
    base = null;
    elements = [];
    set({ roundId: null, diagramId: null, saved: new Map(), meta: new Map(), saveState: 'saved' });
  },

  flush: () => flushCoding(),
}));

const active = () => useCodingStore.getState().diagramId !== null;

/** The canvas shows the coding copy (not another diagram, a local file, or a past version). */
function onCanvas(diagramId: number | null): boolean {
  const cloud = useCloudStore.getState();
  return diagramId !== null && cloud.diagramId === diagramId && cloud.preview === null;
}

const pending = (): LayerCode[] => {
  const s = useCodingStore.getState();
  return s.diagramId === null ? [] : pendingWrites(s.saved, elements, s.meta);
};

/** A coding copy is open with writes the server doesn't have yet. */
export function hasUnsavedCodes(): boolean {
  return active() && (inflight !== null || pending().length > 0);
}

/** The canvas is in coding mode: a coding copy is open for its diagram, or
 *  its round context says so. Save, dirty tracking and autosave check this. */
export function isCodingCanvas(): boolean {
  const cloudId = useCloudStore.getState().diagramId;
  if (cloudId !== null && useCodingStore.getState().diagramId === cloudId) return true;
  const r = useRoundStore.getState();
  return modeFor(getOpenRoundContext(), r.viewMaster, r.viewReviewRoundId) === 'coding';
}

// ---- saving -----------------------------------------------------------------

function noteChange(): void {
  if (!active() || terminal) return;
  if (useCodingStore.getState().saveState === 'saved' && pending().length > 0) {
    useCodingStore.setState({ saveState: 'saving' });
  }
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    void run();
  }, DEBOUNCE_MS);
}

function run(): Promise<void> {
  if (inflight && inflight.gen === generation) {
    rerun = true;
    return inflight.promise;
  }
  const gen = generation;
  const promise = (async () => {
    do {
      rerun = false;
      await sendPending(gen);
    } while (rerun && gen === generation && !terminal);
  })().finally(() => {
    if (inflight?.promise === promise) inflight = null;
  });
  inflight = { gen, promise };
  return promise;
}

const isTerminal = (err: unknown) => err instanceof ApiError && [401, 403, 409].includes(err.status);

async function sendPending(gen: number): Promise<void> {
  const { roundId, diagramId } = useCodingStore.getState();
  if (gen !== generation || roundId === null || diagramId === null || terminal) return;
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
  const writes = pending();
  if (writes.length === 0) {
    useCodingStore.setState({ saveState: 'saved' });
    return;
  }
  if (useCodingStore.getState().saveState === 'saved') useCodingStore.setState({ saveState: 'saving' });
  let failed = false;
  for (const w of writes) {
    try {
      await putMyCode(roundId, diagramId, w, coderId);
    } catch (err) {
      if (gen !== generation) return;
      if (isTerminal(err)) {
        onTerminal(err);
        return;
      }
      // 404: the move was deleted in an unlock-to-fix; there is nothing to
      // save it to, and the poll reloads the base without it.
      if (!(err instanceof ApiError && err.status === 404)) {
        failed = true;
        continue;
      }
    }
    if (gen !== generation) return;
    useCodingStore.setState((s) => ({ saved: new Map(s.saved).set(w.moveId, w) }));
  }
  if (gen !== generation) return;
  if (failed) {
    useCodingStore.setState({ saveState: 'error' });
    retryTimer = setTimeout(() => {
      retryTimer = null;
      void run();
    }, RETRY_MS);
    return;
  }
  // Edits made while these were in flight go out in another pass.
  if (pending().length > 0) rerun = true;
  else useCodingStore.setState({ saveState: 'saved' });
}

/** Saving can't continue (review started, no longer a coder, signed out). */
function onTerminal(err: unknown): void {
  terminal = true;
  terminalStatus = err instanceof ApiError ? err.status : null;
  clearTimers();
  const signedOut = terminalStatus === 401;
  useCodingStore.setState({ saveState: signedOut ? 'signedOut' : 'stopped' });
  // Signed out, or the session is now someone else's: keep the codes here,
  // unsaved, until the coder signs back in. Reloading the context would ask
  // as whoever is signed in now.
  if (signedOut) return;
  if (!switching) {
    useToastStore.getState().addToast('error', friendlyError(err));
  }
  const { diagramId } = useCodingStore.getState();
  if (diagramId === null) return;
  if (useCloudStore.getState().diagramId !== diagramId) {
    useCodingStore.getState().stop();
    return;
  }
  // The new context switches the diagram to review or the master (below).
  void useRoundStore.getState().loadContext(diagramId).catch(() => undefined);
}

/** After a 401: the user may have signed in again (here or in another tab),
 *  so try once more; another 401 stops again. If someone else signed in, the
 *  server refuses with 401 too, and the codes stay here unsaved until the
 *  coder signs back in. */
function resumeAfterSignIn(): void {
  if (!active() || !terminal || terminalStatus !== 401 || getToken() === null) return;
  const user = useAuthStore.getState().user;
  if (coderId !== undefined && user !== null && user.id !== coderId) return;
  terminal = false;
  terminalStatus = null;
  useCodingStore.setState({ saveState: pending().length > 0 ? 'saving' : 'saved' });
  const gen = generation;
  if (!pollTimer) pollTimer = setInterval(() => void poll(gen), POLL_MS);
  const { diagramId } = useCodingStore.getState();
  void run().then(() => {
    // Held after the canvas moved on: done once everything is saved.
    if (gen === generation && diagramId !== null && !onCanvas(diagramId) && !hasUnsavedCodes()) {
      useCodingStore.getState().stop();
    }
  });
}

/** Send every pending write now; resolves when done (saved or not). */
export async function flushCoding(): Promise<void> {
  if (!active()) return;
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  if (terminal) return;
  await run();
}

/** Before the canvas leaves the coding copy: flush, and if some codes still
 *  couldn't be saved, ask. Resolves false when the user chose to stay. Only
 *  a 409 (review has started: the codes are frozen, the server will never
 *  take them) leaves without asking; a 401 or 403 still asks. */
export async function settleCoding(): Promise<boolean> {
  if (!active()) return true;
  await flushCoding();
  if (!hasUnsavedCodes() || (terminal && terminalStatus === 409)) return true;
  const signedOut = terminal && terminalStatus === 401;
  return confirmAsync({
    title: 'Codes not saved',
    message: signedOut
      ? "You're signed out, so some of your codes couldn't be saved yet. They'll be saved when you sign in again on this tab. Leave anyway? If someone else opens a diagram here first, those codes will be lost."
      : "Some of your codes couldn't be saved to the server yet. Leave anyway? Codes that weren't saved will be lost.",
    confirmLabel: 'Leave anyway',
    cancelLabel: 'Stay',
    variant: 'destructive',
  });
}

// ---- leaving coding, and keeping the base current -----------------------------

/** The round context no longer puts this diagram in coding (review started,
 *  the coder or diagram was removed): reopen it in its own mode. */
function switchOut(context: ReturnType<typeof getOpenRoundContext>): void {
  const { diagramId } = useCodingStore.getState();
  if (switching || diagramId === null) return;
  switching = true;
  if (context?.current?.state === 'review') {
    const title = useDiagramStore.getState().diagramName;
    useToastStore.getState().addToast('info', `Review has started for ${title}.`);
  }
  const done = () => { switching = false; };
  if (useCloudStore.getState().view === 'canvas') {
    void openLibraryDiagram(diagramId).finally(done);
  } else {
    // Not on the canvas: the next open loads the right mode.
    void flushCoding().then(() => {
      if (!hasUnsavedCodes() || (terminal && terminalStatus === 409)) useCodingStore.getState().stop();
    }).finally(done);
  }
}

// ---- entering coding from an open master ---------------------------------------

let ensuring = false;
let ensureRetry: ReturnType<typeof setTimeout> | null = null;
const ENSURE_RETRY_MS = 250;

/** The diagram on the canvas is now this user's to code (a round started or
 *  they were added as a coder while it was open on the master, or a reconnect
 *  reloaded a stale context), but no coding copy is loaded: the canvas still
 *  holds the master's codes. Reopen it through openLibraryDiagram, the one
 *  way in. If that fails, fall back to View master (locked, nothing to lose)
 *  rather than leave the master under a coding banner. */
function ensureCodingCopy(): void {
  if (ensuring || isOpeningDiagram()) {
    // Check again once that open has landed: a trigger during it isn't lost.
    if (ensureRetry) clearTimeout(ensureRetry);
    ensureRetry = setTimeout(() => { ensureRetry = null; ensureCodingCopy(); }, ENSURE_RETRY_MS);
    return;
  }
  const cloud = useCloudStore.getState();
  const id = cloud.diagramId;
  if (id === null || cloud.view !== 'canvas' || cloud.preview !== null) return;
  const r = useRoundStore.getState();
  const coding = useCodingStore.getState();
  if (coding.diagramId === id && coding.roundId === r.context?.current?.roundId) return;
  if (r.diagramId !== id || modeFor(r.context, r.viewMaster, r.viewReviewRoundId) !== 'coding') return;
  ensuring = true;
  void openLibraryDiagram(id)
    .then((ok) => {
      if (ok) return;
      const now = useRoundStore.getState();
      const c = useCloudStore.getState();
      if (c.diagramId === id && useCodingStore.getState().diagramId !== id && now.diagramId === id &&
          modeFor(now.context, now.viewMaster, now.viewReviewRoundId) === 'coding') {
        now.setViewMaster(true);
      }
    })
    .finally(() => { ensuring = false; });
}

const queueEnsure = () => queueMicrotask(ensureCodingCopy);

async function poll(gen: number): Promise<void> {
  const { diagramId } = useCodingStore.getState();
  if (gen !== generation || diagramId === null || terminal || switching) return;
  if (!onCanvas(diagramId) || useCloudStore.getState().view !== 'canvas' || isOpeningDiagram()) return;
  let context;
  try {
    context = await useRoundStore.getState().loadContext(diagramId);
  } catch {
    return;
  }
  if (gen !== generation || switching || !onCanvas(diagramId)) return;
  const r = useRoundStore.getState();
  // A mode change is handled by the round store subscription.
  if (modeFor(context, r.viewMaster, r.viewReviewRoundId) !== 'coding') return;
  if (context && context.currentVersionId !== useCloudStore.getState().baseVersionId) await refreshBase(gen, diagramId);
}

/** The master changed (an unlock-to-fix edit): load it as the new base and
 *  re-apply this coder's codes, unsaved ones included. Moves added by the fix
 *  show as uncoded. */
async function refreshBase(gen: number, diagramId: number): Promise<void> {
  let d: CloudDiagram;
  try {
    d = await api<CloudDiagram>(`/api/diagrams/${diagramId}`);
  } catch {
    return;
  }
  if (gen !== generation || !onCanvas(diagramId) || !d.snapshot.elements || !d.snapshot.connections) return;
  const store = useDiagramStore.getState();
  const doc = overlayCodes(d.snapshot as unknown as LiveDoc, layerCodesOf(elements, useCodingStore.getState().meta));
  writeStore({ ...doc, name: d.title, styleConfig: store.styleConfig });
  base = docFromStore();
  useCloudStore.getState().setBaseVersionId(d.currentVersionId);
  noteChange();
  // The copy now shows the master's latest: bring the marks up to date with it.
  void refreshChanges();
}

/** Write the coding copy into the store. Never with a live session: one
 *  would send it to the master. */
function writeStore(doc: LiveDoc): void {
  const session = getLiveSession();
  if (session) void session.stop();
  applying = true;
  try {
    applyDocToStore(doc);
  } finally {
    applying = false;
  }
  elements = useDiagramStore.getState().elements;
}

/** The backstop: put anything that isn't a code back to the base. */
function revertNonCodeChanges(): void {
  revertQueued = false;
  const { diagramId } = useCodingStore.getState();
  if (base === null || !onCanvas(diagramId)) return;
  const current = docFromStore();
  const expected: LiveDoc = { ...withCodesFrom(base, current.elements as unknown as DiagramElement[]), styleConfig: current.styleConfig };
  if (diffDocs(current, expected).length > 0) writeStore(expected);
}

// ---- leaving the page -----------------------------------------------------------

/** Best effort while the page goes away: fetch with keepalive outlives it. */
function sendWithKeepalive(): void {
  const { roundId, diagramId } = useCodingStore.getState();
  if (roundId === null || diagramId === null || terminal) return;
  const token = getToken();
  for (const w of pending()) {
    const { moveId, supportType, category, subtype, note, flagged } = w;
    void fetch(`${getServerUrl()}/api/rounds/${roundId}/diagrams/${diagramId}/my-codes/${encodeURIComponent(moveId)}`, {
      method: 'PUT',
      keepalive: true,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ supportType, category, subtype, note, flagged, coderId }),
    }).catch(() => undefined);
  }
}

function attachWindow(gen: number): void {
  if (typeof window === 'undefined') return;
  const onBeforeUnload = (e: BeforeUnloadEvent) => {
    if (!hasUnsavedCodes() || (terminal && terminalStatus === 409)) return;
    e.preventDefault();
    e.returnValue = '';
  };
  const onPageHide = () => sendWithKeepalive();
  const onFocus = () => {
    // Signed in again in another tab: try saving again. The save itself tells
    // (401) whether the session is still someone else's; don't poll until then.
    const wasSignedOut = terminal && terminalStatus === 401;
    resumeAfterSignIn();
    if (!wasSignedOut) void poll(gen);
  };
  window.addEventListener('beforeunload', onBeforeUnload);
  window.addEventListener('pagehide', onPageHide);
  window.addEventListener('focus', onFocus);
  detachWindow = () => {
    window.removeEventListener('beforeunload', onBeforeUnload);
    window.removeEventListener('pagehide', onPageHide);
    window.removeEventListener('focus', onFocus);
  };
}

// ---- following the app ------------------------------------------------------------

/** Follow the diagram store, round context and canvas while a coding copy is
 *  open. Mounted once by App; returns the unsubscribe. */
export function startCodingSync(): () => void {
  const unsubs = [
    useDiagramStore.subscribe((s, prev) => {
      const { diagramId } = useCodingStore.getState();
      if (diagramId === null || applying || !onCanvas(diagramId)) return;
      if (
        s.elements === prev.elements && s.connections === prev.connections && s.notes === prev.notes &&
        s.transcript === prev.transcript && s.episode === prev.episode && s.diagramName === prev.diagramName
      ) return;
      elements = s.elements;
      if (!revertQueued) {
        revertQueued = true;
        // After this change has reached every subscriber.
        queueMicrotask(revertNonCodeChanges);
      }
      noteChange();
    }),
    useCodingStore.subscribe((s, prev) => {
      if (s.meta !== prev.meta && s.diagramId !== null && s.diagramId === prev.diagramId) noteChange();
    }),
    useRoundStore.subscribe((s, prev) => {
      if (s.context !== prev.context || s.diagramId !== prev.diagramId || s.viewMaster !== prev.viewMaster ||
          s.viewReviewRoundId !== prev.viewReviewRoundId) queueEnsure();
      const { diagramId } = useCodingStore.getState();
      if (s.context === prev.context || diagramId === null || s.diagramId !== diagramId) return;
      if (useCloudStore.getState().diagramId !== diagramId || isOpeningDiagram()) return;
      if (modeFor(s.context, s.viewMaster, s.viewReviewRoundId) !== 'coding') switchOut(s.context);
    }),
    useCloudStore.subscribe((s, prev) => {
      if (s.diagramId !== prev.diagramId || s.view !== prev.view || s.preview !== prev.preview) queueEnsure();
      const { diagramId } = useCodingStore.getState();
      if (diagramId === null || (s.diagramId === prev.diagramId && s.view === prev.view)) return;
      // Leaving the canvas: send what's pending. The canvas moved on to
      // other content: also stop once everything is saved.
      const gen = generation;
      void flushCoding().then(() => {
        if (gen === generation && useCloudStore.getState().diagramId !== diagramId && !hasUnsavedCodes()) {
          useCodingStore.getState().stop();
        }
      });
    }),
    useAuthStore.subscribe((s, prev) => {
      if (s.user !== null && s.user !== prev.user) resumeAfterSignIn();
    }),
  ];
  return () => unsubs.forEach((u) => u());
}
