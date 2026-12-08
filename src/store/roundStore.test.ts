import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const localStorageStore = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => localStorageStore.get(k) ?? null,
  setItem: (k: string, v: string) => void localStorageStore.set(k, String(v)),
  removeItem: (k: string) => void localStorageStore.delete(k),
  clear: () => void localStorageStore.clear(),
});

import { ApiError } from '../api/client';
import type { MyCodingItem, RoundContext } from '../api/rounds';
import { getOpenDiagramMode, getOpenRoundContext, useRoundStore } from './roundStore';
import { useCloudStore } from './cloudStore';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

const CODING_CTX: RoundContext = {
  current: { roundId: 3, roundName: 'Week 1', state: 'coding', locked: true, unlockedBy: null, isCoder: true, submitted: false },
  lastFinalized: null,
  currentVersionId: 10,
};

const item = (over: Partial<MyCodingItem>): MyCodingItem => ({
  roundId: 3, roundName: 'Week 1', diagramId: 1, title: 'Ep', state: 'coding', coded: 0, total: 4, submitted: false, ...over,
});

describe('useRoundStore', () => {
  beforeEach(() => {
    localStorage.clear();
    useRoundStore.setState({ context: null, diagramId: null, viewMaster: false, viewReviewRoundId: null, myCodingCount: 0 });
  });
  afterEach(() => vi.restoreAllMocks());

  it('loadContext stores and returns the diagram\'s round context', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(json(CODING_CTX));
    await expect(useRoundStore.getState().loadContext(9)).resolves.toEqual(CODING_CTX);
    expect(useRoundStore.getState().context).toEqual(CODING_CTX);
  });

  it('loadContext(null) clears the context without a request', async () => {
    useRoundStore.setState({ context: CODING_CTX, diagramId: 9 });
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    await expect(useRoundStore.getState().loadContext(null)).resolves.toBeNull();
    expect(useRoundStore.getState().context).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('treats a 404 (an older server) as no rounds', async () => {
    useRoundStore.setState({ context: CODING_CTX, diagramId: 9 });
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(json({ error: 'not found' }, 404));
    await expect(useRoundStore.getState().loadContext(9)).resolves.toBeNull();
    expect(useRoundStore.getState().context).toBeNull();
  });

  it('rethrows network errors and other refusals', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(useRoundStore.getState().loadContext(9)).rejects.toBeInstanceOf(TypeError);
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(json({ error: 'not a member of this diagram\'s group' }, 403));
    await expect(useRoundStore.getState().loadContext(9)).rejects.toBeInstanceOf(ApiError);
  });

  it('keeps View master while the same diagram reloads, and drops it for another diagram', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => json(CODING_CTX));
    await useRoundStore.getState().loadContext(9);
    useRoundStore.getState().setViewMaster(true);
    await useRoundStore.getState().loadContext(9);
    expect(useRoundStore.getState().viewMaster).toBe(true);
    await useRoundStore.getState().loadContext(10);
    expect(useRoundStore.getState().viewMaster).toBe(false);
  });

  it('a slower, older loadContext does not overwrite a newer one', async () => {
    let releaseFirst: (r: Response) => void = () => {};
    const other: RoundContext = { current: null, lastFinalized: null, currentVersionId: 4 };
    vi.spyOn(globalThis, 'fetch')
      .mockImplementationOnce(() => new Promise<Response>((r) => { releaseFirst = r; }))
      .mockResolvedValueOnce(json(other));
    const first = useRoundStore.getState().loadContext(9);
    await useRoundStore.getState().loadContext(10);
    releaseFirst(json(CODING_CTX));
    await first;
    expect(useRoundStore.getState().context).toEqual(other);
  });

  it('setViewReview sets and clears the finalized review being viewed', () => {
    useRoundStore.getState().setViewReview(5);
    expect(useRoundStore.getState().viewReviewRoundId).toBe(5);
    useRoundStore.getState().setViewReview(null);
    expect(useRoundStore.getState().viewReviewRoundId).toBeNull();
  });

  it('refreshMyCoding counts unsubmitted coding items plus review items', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(json([
      item({ diagramId: 1 }),
      item({ diagramId: 2, submitted: true }),
      item({ diagramId: 3, state: 'review', submitted: true }),
      item({ diagramId: 4, state: 'review' }),
    ]));
    await useRoundStore.getState().refreshMyCoding(7);
    expect(fetchMock.mock.calls[0][0]).toBe('http://localhost:8787/api/groups/7/my-coding');
    expect(useRoundStore.getState().myCodingCount).toBe(3);
  });

  it('onReviewEvent defaults to a no-op', () => {
    expect(() => useRoundStore.getState().onReviewEvent()).not.toThrow();
  });

  it('the open context is the stored one only while its diagram is on the canvas', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(json(CODING_CTX));
    await useRoundStore.getState().loadContext(9);
    useCloudStore.getState().setCloudTarget(9, 1, 10);
    expect(getOpenRoundContext()).toEqual(CODING_CTX);
    // A local file (or a new, unsaved diagram) replaces the library diagram.
    useCloudStore.getState().clearCloudTarget();
    expect(getOpenRoundContext()).toBeNull();
    useCloudStore.getState().setCloudTarget(12, 1, 3);
    expect(getOpenRoundContext()).toBeNull();
  });

  it('a finalized review being viewed counts only while its diagram is on the canvas', async () => {
    const finalized: RoundContext = {
      current: null, lastFinalized: { roundId: 5, roundName: 'Week 1', finalizedAt: '2026-12-08 10:00:00' }, currentVersionId: 11,
    };
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(json(finalized));
    await useRoundStore.getState().loadContext(9);
    useCloudStore.getState().setCloudTarget(9, 1, 11);
    expect(getOpenDiagramMode()).toBe('master');
    useRoundStore.getState().setViewReview(5);
    expect(getOpenDiagramMode()).toBe('review');
    // A local file (or a new, unsaved diagram) is never shown as a review.
    useCloudStore.getState().clearCloudTarget();
    expect(getOpenDiagramMode()).toBe('master');
  });
});
