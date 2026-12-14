// Practice rounds: polling every coder's codes while coding (spec "Seeing
// others' codes while coding").
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const localStorageStore = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => localStorageStore.get(k) ?? null,
  setItem: (k: string, v: string) => void localStorageStore.set(k, String(v)),
  removeItem: (k: string) => void localStorageStore.delete(k),
  clear: () => void localStorageStore.clear(),
});

const api = vi.hoisted(() => ({ getRoundCodes: vi.fn() }));
vi.mock('../api/rounds', async (orig) => ({
  ...(await orig<typeof import('../api/rounds')>()),
  getRoundCodes: api.getRoundCodes,
}));

import { useAuthStore } from '../api/authStore';
import type { RoundCodes } from '../api/rounds';
import { startPracticePoll, stopPracticePoll, usePracticeCodes } from './practiceCodes';

const ME = 1;
const ANA = 2;
const code = (userId: number, moveId: string, over: object = {}) => ({
  userId, moveId, supportType: 'question' as const, category: 'cat-a', subtype: null, note: '', flagged: false, ...over,
});
const payload = (codes: ReturnType<typeof code>[]): RoundCodes => ({
  coders: [
    { userId: ME, displayName: 'Me', removed: false, submitted: false },
    { userId: ANA, displayName: 'Ana', removed: false, submitted: false },
  ],
  codes,
});

let visibility: DocumentVisibilityState = 'visible';
// Node test environment: a stand-in window (focus events) and document (visibility).
vi.stubGlobal('window', new EventTarget());
vi.stubGlobal('document', { get visibilityState() { return visibility; } });
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  visibility = 'visible';
  useAuthStore.setState({ user: { id: ME, email: 'me@x', displayName: 'Me' } as never });
  api.getRoundCodes.mockReset();
  api.getRoundCodes.mockResolvedValue(payload([code(ME, 'm1'), code(ANA, 'm1', { flagged: true })]));
});

afterEach(() => {
  stopPracticePoll();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('practice codes poll', () => {
  it('fetches on start, keeps only the other coders\' codes, and the coder list', async () => {
    startPracticePoll(3, 9);
    await flush();
    expect(api.getRoundCodes).toHaveBeenCalledWith(3, 9);
    const s = usePracticeCodes.getState();
    expect(s.roundId).toBe(3);
    expect(s.diagramId).toBe(9);
    expect(s.byMove.get('m1')).toEqual([code(ANA, 'm1', { flagged: true })]);
    expect(s.coders.map((c) => c.userId)).toEqual([ME, ANA]);
  });

  it('fetches again every 5 s while visible, not while hidden', async () => {
    startPracticePoll(3, 9);
    await flush();
    vi.advanceTimersByTime(5000);
    await flush();
    expect(api.getRoundCodes).toHaveBeenCalledTimes(2);
    visibility = 'hidden';
    vi.advanceTimersByTime(10000);
    await flush();
    expect(api.getRoundCodes).toHaveBeenCalledTimes(2);
  });

  it('fetches on window focus', async () => {
    startPracticePoll(3, 9);
    await flush();
    window.dispatchEvent(new Event('focus'));
    await flush();
    expect(api.getRoundCodes).toHaveBeenCalledTimes(2);
  });

  it('drops a reply that lands after stop, and clears the store', async () => {
    let resolve!: (v: RoundCodes) => void;
    api.getRoundCodes.mockReturnValueOnce(new Promise<RoundCodes>((r) => { resolve = r; }));
    startPracticePoll(3, 9);
    stopPracticePoll();
    resolve(payload([code(ANA, 'm1')]));
    await flush();
    const s = usePracticeCodes.getState();
    expect(s.diagramId).toBeNull();
    expect(s.byMove.size).toBe(0);
    vi.advanceTimersByTime(10000);
    expect(api.getRoundCodes).toHaveBeenCalledTimes(1);
  });

  it('drops a reply for a diagram it has since moved off', async () => {
    let resolve!: (v: RoundCodes) => void;
    api.getRoundCodes.mockReturnValueOnce(new Promise<RoundCodes>((r) => { resolve = r; }));
    startPracticePoll(3, 9);
    api.getRoundCodes.mockResolvedValueOnce(payload([]));
    startPracticePoll(3, 10);
    resolve(payload([code(ANA, 'm1')]));
    await flush();
    expect(usePracticeCodes.getState().diagramId).toBe(10);
    expect(usePracticeCodes.getState().byMove.size).toBe(0);
  });

  it('is not loaded until a reply lands, and stays unloaded when the first fetch fails', async () => {
    api.getRoundCodes.mockRejectedValueOnce(new Error('offline'));
    startPracticePoll(3, 9);
    expect(usePracticeCodes.getState().loaded).toBe(false);
    await flush();
    expect(usePracticeCodes.getState().loaded).toBe(false);
    vi.advanceTimersByTime(5000);
    await flush();
    expect(usePracticeCodes.getState().loaded).toBe(true);
    stopPracticePoll();
    expect(usePracticeCodes.getState().loaded).toBe(false);
  });

  it('keeps the last data when a fetch fails', async () => {
    startPracticePoll(3, 9);
    await flush();
    api.getRoundCodes.mockRejectedValueOnce(new Error('offline'));
    vi.advanceTimersByTime(5000);
    await flush();
    expect(usePracticeCodes.getState().byMove.get('m1')).toHaveLength(1);
  });
});
