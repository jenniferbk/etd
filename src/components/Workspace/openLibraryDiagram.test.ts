// The Data view's "already open" fast path (LibraryDataPage) may show the
// canvas's diagram again only when a freshly loaded round context shows no
// open round: the cached one can say "no round" after a round started.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const localStorageStore = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => localStorageStore.get(k) ?? null,
  setItem: (k: string, v: string) => void localStorageStore.set(k, String(v)),
  removeItem: (k: string) => void localStorageStore.delete(k),
  clear: () => void localStorageStore.clear(),
});

import { canReuseOpenDiagram } from './openLibraryDiagram';
import { useCloudStore } from '../../store/cloudStore';
import { useRoundStore } from '../../store/roundStore';

const DIAGRAM = 7;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const LOCKED = {
  current: { roundId: 3, roundName: 'Week 1', state: 'coding', locked: true, unlockedBy: null, isCoder: false, submitted: false },
  lastFinalized: null,
  currentVersionId: 1,
};

describe('canReuseOpenDiagram', () => {
  let reply: () => Response;
  let roundCalls = 0;

  beforeEach(() => {
    roundCalls = 0;
    useCloudStore.getState().setCloudTarget(DIAGRAM, 1, 1);
    // The cache says this diagram is in no round.
    useRoundStore.setState({ context: null, diagramId: DIAGRAM, viewMaster: false });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      if (String(input).endsWith(`/diagrams/${DIAGRAM}/round`)) {
        roundCalls++;
        return reply();
      }
      return json({});
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    useCloudStore.getState().clearCloudTarget();
  });

  it('refuses when a round started since the context was cached', async () => {
    reply = () => json(LOCKED);
    expect(await canReuseOpenDiagram(DIAGRAM)).toBe(false);
    expect(roundCalls).toBe(1);
    expect(useRoundStore.getState().context?.current?.locked).toBe(true);
  });

  it('allows it when the reloaded context shows no open round', async () => {
    reply = () => json({ current: null, lastFinalized: null, currentVersionId: 1 });
    expect(await canReuseOpenDiagram(DIAGRAM)).toBe(true);
    expect(roundCalls).toBe(1);
  });

  it('refuses when the context cannot be loaded', async () => {
    reply = () => json({ error: 'boom' }, 500);
    expect(await canReuseOpenDiagram(DIAGRAM)).toBe(false);
  });

  it('refuses, without asking the server, for a diagram that is not on the canvas', async () => {
    reply = () => json({ current: null, lastFinalized: null, currentVersionId: 1 });
    expect(await canReuseOpenDiagram(DIAGRAM + 1)).toBe(false);
    expect(roundCalls).toBe(0);
  });
});
