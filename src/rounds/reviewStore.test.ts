// The review store: load, live refetch, and optimistic consensus picks that
// roll back (locally, then by refetch) with a toast when the server refuses.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const localStorageStore = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => localStorageStore.get(k) ?? null,
  setItem: (k: string, v: string) => void localStorageStore.set(k, String(v)),
  removeItem: (k: string) => void localStorageStore.delete(k),
  clear: () => void localStorageStore.clear(),
});

import type { ReviewState } from '../api/rounds';
import { useRoundStore } from '../store/roundStore';
import { useToastStore } from '../store/toastStore';
import { useReviewStore } from './reviewStore';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

const REVIEW: ReviewState = {
  roundId: 3, roundName: 'Week 1', diagramId: 7, state: 'review',
  coders: [{ userId: 1, displayName: 'Ana', removed: false, submitted: true }],
  codes: [{ userId: 1, moveId: 'm1', supportType: 'question', category: 'catA', subtype: null, note: '', flagged: false }],
  consensus: [],
};

describe('useReviewStore', () => {
  beforeEach(() => {
    localStorage.clear();
    useReviewStore.setState({ review: null, loading: false, error: null, roundId: null, diagramId: null });
    useToastStore.getState().clearAll();
  });
  afterEach(() => vi.restoreAllMocks());

  it('loads a diagram\'s review', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(json(REVIEW));
    await useReviewStore.getState().load(3, 7);
    expect(String(fetchMock.mock.calls[0][0])).toContain('/api/rounds/3/diagrams/7/review');
    expect(useReviewStore.getState()).toMatchObject({ review: REVIEW, loading: false, error: null });
  });

  it('a failed load reports an error', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(json({ error: 'review has not started' }, 403));
    await useReviewStore.getState().load(3, 7);
    expect(useReviewStore.getState()).toMatchObject({ review: null, loading: false, error: 'review has not started' });
  });

  it('a live review event refetches the loaded review', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(json(REVIEW));
    await useReviewStore.getState().load(3, 7);
    const changed = { ...REVIEW, consensus: [{ moveId: 'm1', supportType: 'other', category: null, subtype: null, updatedBy: 'Ben', updatedAt: 'x' }] };
    fetchMock.mockResolvedValue(json(changed));
    useRoundStore.getState().onReviewEvent();
    await vi.waitFor(() => expect(useReviewStore.getState().review).toEqual(changed));
  });

  it('shows a consensus pick at once and sends it', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(json(REVIEW));
    await useReviewStore.getState().load(3, 7);
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    const pending = useReviewStore.getState().setConsensus('m1', { supportType: 'question', category: 'catA', subtype: null });
    expect(useReviewStore.getState().review?.consensus).toMatchObject([{ moveId: 'm1', supportType: 'question', category: 'catA' }]);
    await pending;
    const [url, init] = fetchMock.mock.calls[1];
    expect(String(url)).toContain('/api/rounds/3/diagrams/7/consensus/m1');
    expect(init?.method).toBe('PUT');
    expect(JSON.parse(String(init?.body))).toEqual({ supportType: 'question', category: 'catA', subtype: null });
  });

  it('a refused pick toasts and rolls back to the server\'s review', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(json(REVIEW));
    await useReviewStore.getState().load(3, 7);
    fetchMock.mockResolvedValueOnce(json({ error: 'diagram is not in review' }, 409)).mockResolvedValueOnce(json(REVIEW));
    await useReviewStore.getState().setConsensus('m1', { supportType: null, category: null, subtype: null });
    expect(useReviewStore.getState().review?.consensus).toEqual([]);
    expect(useToastStore.getState().toasts.map((t) => t.variant)).toEqual(['error']);
  });

  it('a refused pick restores the earlier consensus even when the refetch fails too', async () => {
    const earlier = { moveId: 'm1', supportType: 'other' as const, category: null, subtype: null, updatedBy: 'Ben', updatedAt: 'x' };
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(json({ ...REVIEW, consensus: [earlier] }));
    await useReviewStore.getState().load(3, 7);
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await useReviewStore.getState().setConsensus('m1', { supportType: 'question', category: 'catA', subtype: null });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(useReviewStore.getState().review?.consensus).toEqual([earlier]);
    expect(useToastStore.getState().toasts.map((t) => t.variant)).toEqual(['error']);
  });

  it('a refused first pick removes it when the refetch fails too', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(json(REVIEW));
    await useReviewStore.getState().load(3, 7);
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await useReviewStore.getState().setConsensus('m1', { supportType: 'question', category: 'catA', subtype: null });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(useReviewStore.getState().review?.consensus).toEqual([]);
  });
});
