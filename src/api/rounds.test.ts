import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const localStorageStore = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => localStorageStore.get(k) ?? null,
  setItem: (k: string, v: string) => void localStorageStore.set(k, String(v)),
  removeItem: (k: string) => void localStorageStore.delete(k),
  clear: () => void localStorageStore.clear(),
});

import { ApiError, setToken } from './client';
import { friendlyError } from './friendlyError';
import { finalizeDiagram, getRoundContext, putConsensus, putMyCode, type LayerCode } from './rounds';

const CODE: LayerCode = {
  moveId: 'm/1', supportType: 'question', category: 'cat-a', subtype: 'kind-b', note: 'torn', flagged: true,
};

describe('rounds API', () => {
  beforeEach(() => {
    localStorage.clear();
    setToken('tok');
  });
  afterEach(() => vi.restoreAllMocks());

  it('putMyCode sends a PUT to the move\'s path with the code body', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }));
    await expect(putMyCode(4, 9, CODE)).resolves.toBeUndefined();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://localhost:8787/api/rounds/4/diagrams/9/my-codes/m%2F1');
    expect(init?.method).toBe('PUT');
    expect(init?.headers).toEqual({ 'Content-Type': 'application/json', Authorization: 'Bearer tok' });
    expect(JSON.parse(init?.body as string)).toEqual({
      supportType: 'question', category: 'cat-a', subtype: 'kind-b', note: 'torn', flagged: true,
    });
  });

  it('a 423 rejects with an ApiError whose friendly message names the round', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      error: 'diagram is locked for coding', roundName: 'Week 1', diagramId: 9, title: 'Episode 3',
    }), { status: 423 }));
    const err = await putMyCode(4, 9, CODE).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(423);
    expect(friendlyError(err)).toBe('This diagram is locked for coding (Week 1).');
  });

  it('getRoundContext reads the diagram\'s round', async () => {
    const body = { current: null, lastFinalized: null, currentVersionId: 5 };
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify(body), { status: 200 }));
    await expect(getRoundContext(9)).resolves.toEqual(body);
    expect(fetchMock.mock.calls[0][0]).toBe('http://localhost:8787/api/diagrams/9/round');
  });

  it('putConsensus sends a blank consensus as a null type', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }));
    await putConsensus(4, 9, 'm1', { supportType: null, category: null, subtype: null });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://localhost:8787/api/rounds/4/diagrams/9/consensus/m1');
    expect(init?.method).toBe('PUT');
    expect(JSON.parse(init?.body as string)).toEqual({ supportType: null, category: null, subtype: null });
  });

  it('finalizeDiagram posts the codes and returns the new version', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ versionId: 77 }), { status: 200 }));
    const codes = [{ moveId: 'm1', supportType: 'action' as const, category: null, subtype: null }];
    await expect(finalizeDiagram(4, 9, codes)).resolves.toEqual({ versionId: 77 });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://localhost:8787/api/rounds/4/diagrams/9/finalize');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(init?.body as string)).toEqual({ codes });
  });
});
