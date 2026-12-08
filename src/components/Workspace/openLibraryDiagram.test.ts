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

// Node has no canvas: loadDiagram's auto-size needs a stub.
vi.mock('../../utils/textMeasure', () => ({
  calculateElementSize: () => ({ width: 0, height: 0 }),
}));

import { canReuseOpenDiagram, openLibraryDiagram } from './openLibraryDiagram';
import { useCloudStore } from '../../store/cloudStore';
import { useDiagramStore } from '../../store';
import { useRoundStore } from '../../store/roundStore';
import { useCodingStore } from '../../rounds/codingSync';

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

describe('openLibraryDiagram for an assigned coder', () => {
  const CODING = { ...LOCKED, current: { ...LOCKED.current, isCoder: true } };
  const SNAPSHOT = {
    name: 'Episode 4',
    elements: [{
      id: 'm1', type: 'support', contributor: 'teacher', content: 'move one', supportType: 'question',
      category: 'cat-q', subtype: 'kind-q', position: { x: 0, y: 0 }, size: { width: 100, height: 40 },
    }],
    connections: [],
    notes: [{ id: 'n1', text: 'shared', createdAt: '2026-12-01T00:00:00Z' }],
  };
  let requests: string[] = [];

  beforeEach(() => {
    requests = [];
    useCloudStore.getState().clearCloudTarget();
    useRoundStore.setState({ context: null, diagramId: null, viewMaster: false, viewReviewRoundId: null });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      requests.push(`${init?.method ?? 'GET'} ${url.replace(/^.*\/api/, '/api')}`);
      if (url.endsWith(`/diagrams/${DIAGRAM}/round`)) return json(CODING);
      if (url.endsWith(`/diagrams/${DIAGRAM}/my-codes`)) return json([]);
      if (url.endsWith(`/api/diagrams/${DIAGRAM}`)) {
        return json({ id: DIAGRAM, groupId: 1, title: 'Episode 4', currentVersionId: 1, snapshot: SNAPSHOT });
      }
      return json({});
    });
  });

  afterEach(() => {
    useCodingStore.getState().stop();
    vi.restoreAllMocks();
    useCloudStore.getState().clearCloudTarget();
  });

  it('lands in the coding copy: every move uncoded, no notes, the coding sync started', async () => {
    expect(await openLibraryDiagram(DIAGRAM)).toBe(true);
    const d = useDiagramStore.getState();
    expect(d.elements.map((e) => (e as { supportType?: string }).supportType)).toEqual(['action']);
    expect('category' in d.elements[0]).toBe(false);
    expect(d.notes).toEqual([]);
    expect(useCodingStore.getState()).toMatchObject({ roundId: 3, diagramId: DIAGRAM });
    expect(requests).toContain(`GET /api/rounds/3/diagrams/${DIAGRAM}/my-codes`);
  });

  it('View master opens the master instead and stops the coding copy', async () => {
    await openLibraryDiagram(DIAGRAM);
    expect(await openLibraryDiagram(DIAGRAM, { viewMaster: true })).toBe(true);
    expect((useDiagramStore.getState().elements[0] as { supportType?: string }).supportType).toBe('question');
    expect(useCodingStore.getState().diagramId).toBeNull();
    expect(useRoundStore.getState().viewMaster).toBe(true);
  });
});
