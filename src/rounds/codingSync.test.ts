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
}));
vi.mock('../api/rounds', async (orig) => ({
  ...(await orig<typeof import('../api/rounds')>()),
  putMyCode: api.putMyCode,
  getRoundContext: api.getRoundContext,
}));
const reopen = vi.hoisted(() => vi.fn(async () => true));
vi.mock('../components/Workspace/openLibraryDiagram', () => ({
  openLibraryDiagram: reopen,
  isOpeningDiagram: () => false,
}));

import { ApiError } from '../api/client';
import type { LayerCode, RoundContext } from '../api/rounds';
import type { DiagramElement } from '../types';
import { useCloudStore } from '../store/cloudStore';
import { useDiagramStore } from '../store';
import { useRoundStore } from '../store/roundStore';
import { useToastStore } from '../store/toastStore';
import { overlayCodes } from './coding';
import { flushCoding, startCodingSync, useCodingStore } from './codingSync';

const ROUND = 3;
const DIAGRAM = 9;

const move = (id: string) => ({
  id, type: 'support', contributor: 'teacher', content: `move ${id}`, supportType: 'action',
  position: { x: 0, y: 0 }, size: { width: 100, height: 40 },
});

const context = (state: 'coding' | 'review'): RoundContext => ({
  current: { roundId: ROUND, roundName: 'Week 1', state, locked: true, unlockedBy: null, isCoder: true, submitted: false },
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

  it('the poll notices that review started: a toast, then the diagram reopens in review', async () => {
    api.getRoundContext.mockResolvedValue(context('review'));
    await vi.advanceTimersByTimeAsync(15_000);
    expect(useToastStore.getState().toasts.map((t) => t.message)).toContain('Review has started for Episode 4.');
    expect(reopen).toHaveBeenCalledWith(DIAGRAM);
  });
});
