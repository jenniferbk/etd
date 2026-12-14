// The coding copy's saving (spec §3.5): debounced writes to the coder's
// layer, retries when the server is unreachable (Review Focus 3), the
// terminal 409, flush, and the backstop that undoes non-code changes.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const localStorageStore = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => localStorageStore.get(k) ?? null,
  setItem: (k: string, v: string) => void localStorageStore.set(k, String(v)),
  removeItem: (k: string) => void localStorageStore.delete(k),
  clear: () => void localStorageStore.clear(),
});

vi.mock('../utils/textMeasure', () => ({
  calculateElementSize: () => ({ width: 0, height: 0 }),
}));
vi.mock('../utils/thumbnail', () => ({ captureThumbnail: () => undefined }));

const api = vi.hoisted(() => ({
  putMyCode: vi.fn(),
  getRoundContext: vi.fn(),
  getRoundCodes: vi.fn(),
}));
vi.mock('../api/rounds', async (orig) => ({
  ...(await orig<typeof import('../api/rounds')>()),
  putMyCode: api.putMyCode,
  getRoundContext: api.getRoundContext,
  getRoundCodes: api.getRoundCodes,
}));
const reopen = vi.hoisted(() => vi.fn(async () => true));
const opening = vi.hoisted(() => ({ now: false }));
vi.mock('../components/Workspace/openLibraryDiagram', () => ({
  openLibraryDiagram: reopen,
  isOpeningDiagram: () => opening.now,
}));

import { useAuthStore } from '../api/authStore';
import { ApiError, setToken } from '../api/client';
import type { LayerCode, RoundContext } from '../api/rounds';
import type { DiagramElement } from '../types';
import { useCloudStore } from '../store/cloudStore';
import { useDiagramStore } from '../store';
import { useConfirmStore } from '../store/confirmStore';
import { useRoundStore } from '../store/roundStore';
import { useToastStore } from '../store/toastStore';
import { overlayCodes } from './coding';
import { usePracticeCodes } from './practiceCodes';
import { flushCoding, hasUnsavedCodes, isCodingCanvas, settleCoding, startCodingSync, useCodingStore } from './codingSync';

const ROUND = 3;
const DIAGRAM = 9;

const move = (id: string) => ({
  id, type: 'support', contributor: 'teacher', content: `move ${id}`, supportType: 'action',
  position: { x: 0, y: 0 }, size: { width: 100, height: 40 },
});

const context = (state: 'coding' | 'review', practice = false): RoundContext => ({
  current: {
    roundId: ROUND, roundName: 'Week 1', state, locked: true, unlockedBy: null, isCoder: true, submitted: false, practice,
  },
  lastFinalized: null,
  currentVersionId: 5,
});

const sent = () => (api.putMyCode.mock.calls as [number, number, LayerCode][]).map(([, , c]) => c);

describe('coding sync', () => {
  let stopSync: () => void;

  beforeEach(() => {
    vi.useFakeTimers();
    api.putMyCode.mockReset().mockResolvedValue(undefined);
    api.getRoundContext.mockReset().mockResolvedValue(context('coding'));
    api.getRoundCodes.mockReset().mockResolvedValue({ coders: [], codes: [] });
    reopen.mockClear();
    useToastStore.getState().clearAll();
    const doc = overlayCodes({ name: 'Episode 4', elements: [move('m1'), move('m2')], connections: [], notes: [] }, []);
    useDiagramStore.getState().loadDiagram(doc.elements as unknown as DiagramElement[], [], doc.name, null, undefined, []);
    useCloudStore.getState().setCloudTarget(DIAGRAM, 1, 5);
    useCloudStore.getState().setView('canvas');
    useRoundStore.setState({ context: context('coding'), diagramId: DIAGRAM, viewMaster: false, viewReviewRoundId: null });
    stopSync = startCodingSync();
    useCodingStore.getState().start(ROUND, DIAGRAM, []);
  });

  afterEach(() => {
    useCodingStore.getState().stop();
    stopSync();
    useCloudStore.getState().clearCloudTarget();
    vi.useRealTimers();
  });

  const code = (id: string, supportType: 'question' | 'other', category: string) =>
    useDiagramStore.getState().setMoveCode(id, { supportType, category });

  it('a normal round never fetches other coders\' codes', async () => {
    await vi.advanceTimersByTimeAsync(20_000);
    expect(api.getRoundCodes).not.toHaveBeenCalled();
    expect(usePracticeCodes.getState().diagramId).toBeNull();
  });

  it('a practice round follows other coders\' codes until the coding copy stops', async () => {
    useCodingStore.getState().stop();
    useRoundStore.setState({ context: context('coding', true) });
    api.getRoundContext.mockResolvedValue(context('coding', true));
    useCodingStore.getState().start(ROUND, DIAGRAM, []);
    await vi.advanceTimersByTimeAsync(0);
    expect(api.getRoundCodes).toHaveBeenCalledWith(ROUND, DIAGRAM);
    expect(usePracticeCodes.getState().diagramId).toBe(DIAGRAM);
    useCodingStore.getState().stop();
    expect(usePracticeCodes.getState().diagramId).toBeNull();
    const calls = api.getRoundCodes.mock.calls.length;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(api.getRoundCodes.mock.calls.length).toBe(calls);
  });

  it('debounces edits into one PUT per move', async () => {
    code('m1', 'question', 'q1');
    await vi.advanceTimersByTimeAsync(400);
    code('m1', 'other', 'o1');
    code('m2', 'question', 'q2');
    expect(api.putMyCode).not.toHaveBeenCalled();
    expect(useCodingStore.getState().saveState).toBe('saving');
    await vi.advanceTimersByTimeAsync(800);
    expect(sent()).toEqual([
      { moveId: 'm1', supportType: 'other', category: 'o1', subtype: null, note: '', flagged: false },
      { moveId: 'm2', supportType: 'question', category: 'q2', subtype: null, note: '', flagged: false },
    ]);
    expect(useCodingStore.getState().saveState).toBe('saved');
    expect(useCodingStore.getState().saved.get('m1')?.supportType).toBe('other');
  });

  it('a private note and flag save to the layer', async () => {
    useCodingStore.getState().setMeta('m2', { note: 'torn between Explanation and Justification' });
    useCodingStore.getState().setMeta('m2', { flagged: true });
    await vi.advanceTimersByTimeAsync(800);
    expect(sent()).toEqual([
      { moveId: 'm2', supportType: 'action', category: null, subtype: null, note: 'torn between Explanation and Justification', flagged: true },
    ]);
  });

  it("can't reach the server: says so, keeps the codes, and the next tick resends every unsaved move", async () => {
    api.putMyCode.mockRejectedValue(new TypeError('Failed to fetch'));
    code('m1', 'question', 'q1');
    code('m2', 'other', 'o1');
    await vi.advanceTimersByTimeAsync(800);
    expect(useCodingStore.getState().saveState).toBe('error');
    expect(useDiagramStore.getState().elements.map((e) => (e as { supportType: string }).supportType)).toEqual(['question', 'other']);

    api.putMyCode.mockClear().mockResolvedValue(undefined);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sent().map((c) => c.moveId)).toEqual(['m1', 'm2']);
    expect(useCodingStore.getState().saveState).toBe('saved');
  });

  it('a later change also retries everything unsaved', async () => {
    api.putMyCode.mockRejectedValueOnce(new ApiError(500, 'boom'));
    code('m1', 'question', 'q1');
    await vi.advanceTimersByTimeAsync(800);
    expect(useCodingStore.getState().saveState).toBe('error');
    code('m2', 'other', 'o1');
    await vi.advanceTimersByTimeAsync(800);
    expect(sent().map((c) => c.moveId)).toEqual(['m1', 'm1', 'm2']);
    expect(useCodingStore.getState().saveState).toBe('saved');
  });

  it('a 409 (review has started) stops retrying and reloads the context', async () => {
    api.putMyCode.mockRejectedValue(new ApiError(409, 'review has started'));
    api.getRoundContext.mockResolvedValue(context('review'));
    code('m1', 'question', 'q1');
    await vi.advanceTimersByTimeAsync(800);
    expect(api.putMyCode).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(api.putMyCode).toHaveBeenCalledTimes(1);
    expect(api.getRoundContext).toHaveBeenCalled();
    expect(reopen).toHaveBeenCalledWith(DIAGRAM);
  });

  it('flush() sends at once, without waiting for the debounce', async () => {
    code('m1', 'question', 'q1');
    await flushCoding();
    expect(sent().map((c) => c.moveId)).toEqual(['m1']);
    expect(useCodingStore.getState().saveState).toBe('saved');
  });

  it('reverts a change that is not a code (element text) to the loaded base', async () => {
    useDiagramStore.getState().updateElement('m1', { content: 'rewritten' } as Partial<DiagramElement>);
    await vi.advanceTimersByTimeAsync(0);
    expect(useDiagramStore.getState().elements.find((e) => e.id === 'm1')?.content).toBe('move m1');
    // A code change made alongside survives.
    code('m2', 'question', 'q2');
    useDiagramStore.getState().updateElement('m2', { content: 'also rewritten' } as Partial<DiagramElement>);
    await vi.advanceTimersByTimeAsync(0);
    const m2 = useDiagramStore.getState().elements.find((e) => e.id === 'm2') as unknown as Record<string, unknown>;
    expect(m2.content).toBe('move m2');
    expect(m2.supportType).toBe('question');
  });

  it('a 401 says "sign in again", stops retrying, and leaving still asks about the unsaved codes', async () => {
    api.putMyCode.mockRejectedValue(new ApiError(401, 'unauthorized'));
    api.getRoundContext.mockRejectedValue(new ApiError(401, 'unauthorized'));
    code('m1', 'question', 'q1');
    await vi.advanceTimersByTimeAsync(800);
    expect(useCodingStore.getState().saveState).toBe('signedOut');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(api.putMyCode).toHaveBeenCalledTimes(1);
    expect(hasUnsavedCodes()).toBe(true);

    const leaving = settleCoding();
    await vi.advanceTimersByTimeAsync(0);
    expect(useConfirmStore.getState().request?.title).toBe('Codes not saved');
    useConfirmStore.getState().resolve(false);
    expect(await leaving).toBe(false);
  });

  it('every save names the coder who opened the copy, so another user\'s session can\'t take the codes', async () => {
    useCodingStore.getState().stop();
    useAuthStore.setState({ user: { id: 7, email: 'coder@example.invalid', displayName: 'Coder' } as never });
    useCodingStore.getState().start(ROUND, DIAGRAM, []);
    code('m1', 'question', 'q1');
    await vi.advanceTimersByTimeAsync(800);
    expect(api.putMyCode).toHaveBeenCalledTimes(1);
    expect(api.putMyCode.mock.calls[0][3]).toBe(7);
    // Someone else signs in: the server refuses the save (401); the codes stay unsaved.
    api.putMyCode.mockRejectedValue(new ApiError(401, 'signed in as a different user'));
    api.getRoundContext.mockRejectedValue(new ApiError(401, 'signed in as a different user'));
    useAuthStore.setState({ user: { id: 8, email: 'other@example.invalid', displayName: 'Other' } as never });
    code('m2', 'other', 'o1');
    await vi.advanceTimersByTimeAsync(800);
    expect(api.putMyCode.mock.calls.every((c) => c[3] === 7)).toBe(true);
    expect(useCodingStore.getState().saveState).toBe('signedOut');
    expect(hasUnsavedCodes()).toBe(true);
    useAuthStore.setState({ user: null });
  });

  it('after a 401, codes are kept even when the canvas moves on; only the coder signing back in saves them', async () => {
    useCodingStore.getState().stop();
    useAuthStore.setState({ user: { id: 7, email: 'coder@example.invalid', displayName: 'Coder' } as never });
    useCodingStore.getState().start(ROUND, DIAGRAM, []);
    api.putMyCode.mockRejectedValue(new ApiError(401, 'unauthorized'));
    code('m1', 'question', 'q1');
    await vi.advanceTimersByTimeAsync(800);
    expect(useCodingStore.getState().saveState).toBe('signedOut');
    expect(api.getRoundContext).not.toHaveBeenCalled();
    // Signed out: the canvas leaves the diagram.
    useAuthStore.setState({ user: null });
    setToken(null);
    useCloudStore.getState().clearCloudTarget();
    await vi.advanceTimersByTimeAsync(0);
    expect(useCodingStore.getState().diagramId).toBe(DIAGRAM);
    expect(hasUnsavedCodes()).toBe(true);
    // Someone else signs in on this tab: nothing is sent for them.
    const calls = api.putMyCode.mock.calls.length;
    setToken('other-token');
    useAuthStore.setState({ user: { id: 8, email: 'other@example.invalid', displayName: 'Other' } as never });
    await vi.advanceTimersByTimeAsync(0);
    expect(api.putMyCode.mock.calls.length).toBe(calls);
    expect(hasUnsavedCodes()).toBe(true);
    // The coder signs back in: the codes go out under their name, and the held copy stops.
    api.putMyCode.mockReset().mockResolvedValue(undefined);
    setToken('coder-token');
    useAuthStore.setState({ user: { id: 7, email: 'coder@example.invalid', displayName: 'Coder' } as never });
    await vi.advanceTimersByTimeAsync(0);
    expect(sent().map((c) => c.moveId)).toEqual(['m1']);
    expect(api.putMyCode.mock.calls[0][3]).toBe(7);
    expect(useCodingStore.getState().diagramId).toBeNull();
    useAuthStore.setState({ user: null });
    setToken(null);
  });

  it('after a 401, signing in again resumes saving', async () => {
    api.putMyCode.mockRejectedValueOnce(new ApiError(401, 'unauthorized'));
    api.getRoundContext.mockRejectedValue(new ApiError(401, 'unauthorized'));
    code('m1', 'question', 'q1');
    await vi.advanceTimersByTimeAsync(800);
    expect(useCodingStore.getState().saveState).toBe('signedOut');
    setToken('fresh-token');
    useAuthStore.setState({ user: { id: 1, email: 'coder@example.invalid', displayName: 'Coder' } as never });
    await vi.advanceTimersByTimeAsync(0);
    expect(sent().map((c) => c.moveId)).toEqual(['m1', 'm1']);
    expect(useCodingStore.getState().saveState).toBe('saved');
    useAuthStore.setState({ user: null });
    setToken(null);
  });

  it('after a 409 (review has started) leaving does not ask: the codes are frozen', async () => {
    api.putMyCode.mockRejectedValue(new ApiError(409, 'review has started'));
    api.getRoundContext.mockResolvedValue(context('coding'));
    code('m1', 'question', 'q1');
    await vi.advanceTimersByTimeAsync(800);
    expect(useCodingStore.getState().saveState).toBe('stopped');
    expect(await settleCoding()).toBe(true);
    expect(useConfirmStore.getState().request).toBeNull();
  });

  it('the poll notices that review started: a toast, then the diagram reopens in review', async () => {
    api.getRoundContext.mockResolvedValue(context('review'));
    await vi.advanceTimersByTimeAsync(15_000);
    expect(useToastStore.getState().toasts.map((t) => t.message)).toContain('Review has started for Episode 4.');
    expect(reopen).toHaveBeenCalledWith(DIAGRAM);
  });
});

// Critical: a tab that has the master open when the diagram becomes this
// user's to code (a round started, they were added as a coder, a reconnect's
// hello reloaded the context) must reopen it as the coding copy, never leave
// the master's codes under the coding banner.
describe('entering coding from an open master', () => {
  let stopSync: () => void;

  beforeEach(() => {
    vi.useFakeTimers();
    api.putMyCode.mockReset().mockResolvedValue(undefined);
    api.getRoundContext.mockReset().mockResolvedValue(context('coding'));
    reopen.mockReset().mockResolvedValue(true);
    useToastStore.getState().clearAll();
    // The master, with its own codes, open and in no round.
    const master = { ...move('m1'), supportType: 'question', category: 'master-cat' };
    useDiagramStore.getState().loadDiagram([master, move('m2')] as unknown as DiagramElement[], [], 'Episode 4', null, undefined, []);
    useCloudStore.getState().setCloudTarget(DIAGRAM, 1, 5);
    useCloudStore.getState().setView('canvas');
    useRoundStore.setState({ context: { current: null, lastFinalized: null, currentVersionId: 5 }, diagramId: DIAGRAM, viewMaster: false, viewReviewRoundId: null });
    stopSync = startCodingSync();
  });

  afterEach(() => {
    stopSync();
    useCodingStore.getState().stop();
    useCloudStore.getState().clearCloudTarget();
    vi.useRealTimers();
  });

  it('a round context that turns coding (a round event or a hello) reopens the diagram as the coding copy', async () => {
    await useRoundStore.getState().loadContext(DIAGRAM);
    await vi.advanceTimersByTimeAsync(0);
    expect(isCodingCanvas()).toBe(true);
    expect(reopen).toHaveBeenCalledTimes(1);
    expect(reopen).toHaveBeenCalledWith(DIAGRAM);
  });

  it('nothing reopens for a non-coder, or while off the canvas until the user comes back', async () => {
    api.getRoundContext.mockResolvedValue({ ...context('coding'), current: { ...context('coding').current!, isCoder: false } });
    await useRoundStore.getState().loadContext(DIAGRAM);
    await vi.advanceTimersByTimeAsync(0);
    expect(reopen).not.toHaveBeenCalled();

    useCloudStore.getState().setView('data');
    api.getRoundContext.mockResolvedValue(context('coding'));
    await useRoundStore.getState().loadContext(DIAGRAM);
    await vi.advanceTimersByTimeAsync(0);
    expect(reopen).not.toHaveBeenCalled();
    useCloudStore.getState().setView('canvas');
    await vi.advanceTimersByTimeAsync(0);
    expect(reopen).toHaveBeenCalledWith(DIAGRAM);
  });

  it('a reopen that fails falls back to View master instead of the master under a coding banner', async () => {
    reopen.mockResolvedValue(false);
    await useRoundStore.getState().loadContext(DIAGRAM);
    await vi.advanceTimersByTimeAsync(0);
    expect(reopen).toHaveBeenCalledTimes(1);
    expect(useRoundStore.getState().viewMaster).toBe(true);
    expect(isCodingCanvas()).toBe(false);
  });

  it('a context that turns coding while another open is landing is checked again once it lands', async () => {
    opening.now = true;
    await useRoundStore.getState().loadContext(DIAGRAM);
    await vi.advanceTimersByTimeAsync(0);
    expect(reopen).not.toHaveBeenCalled();
    opening.now = false;
    await vi.advanceTimersByTimeAsync(300);
    expect(reopen).toHaveBeenCalledTimes(1);
    expect(reopen).toHaveBeenCalledWith(DIAGRAM);
  });

  it('no codes are written to the layer from the master while no coding copy is loaded', async () => {
    reopen.mockResolvedValue(true);
    await useRoundStore.getState().loadContext(DIAGRAM);
    await vi.advanceTimersByTimeAsync(0);
    expect(useCodingStore.getState().diagramId).toBeNull();
    await flushCoding();
    expect(api.putMyCode).not.toHaveBeenCalled();
  });
});
