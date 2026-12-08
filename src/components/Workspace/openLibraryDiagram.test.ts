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
import { getOpenDiagramMode, useRoundStore } from '../../store/roundStore';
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

  it('refuses while a finalized review is being viewed, so the open goes back to the master', async () => {
    reply = () => json({ current: null, lastFinalized: null, currentVersionId: 1 });
    useRoundStore.setState({ viewReviewRoundId: 5 });
    expect(await canReuseOpenDiagram(DIAGRAM)).toBe(false);
    useRoundStore.setState({ viewReviewRoundId: null });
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
  const OTHER = DIAGRAM + 1;
  let requests: string[] = [];
  let myCodesFail = false;

  beforeEach(() => {
    requests = [];
    myCodesFail = false;
    useCloudStore.getState().clearCloudTarget();
    useRoundStore.setState({ context: null, diagramId: null, viewMaster: false, viewReviewRoundId: null });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      requests.push(`${init?.method ?? 'GET'} ${url.replace(/^.*\/api/, '/api')}`);
      if (url.endsWith(`/diagrams/${DIAGRAM}/round`) || url.endsWith(`/diagrams/${OTHER}/round`)) return json(CODING);
      if (url.endsWith('/my-codes')) return myCodesFail ? json({ error: 'boom' }, 500) : json([]);
      if (url.endsWith(`/api/diagrams/${DIAGRAM}`)) {
        return json({ id: DIAGRAM, groupId: 1, title: 'Episode 4', currentVersionId: 1, snapshot: SNAPSHOT });
      }
      if (url.endsWith(`/api/diagrams/${OTHER}`)) {
        return json({ id: OTHER, groupId: 1, title: 'Episode 5', currentVersionId: 1, snapshot: SNAPSHOT });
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

  // The round store must not switch to a mode whose document never reached
  // the canvas: a coder left on the master under the coding banner would have
  // every code they pick silently dropped.
  it('Back to my coding: a failed my-codes fetch leaves View master, the context and the canvas unchanged', async () => {
    // As in the app: the coding copy first, then the banner's View master.
    await openLibraryDiagram(DIAGRAM);
    expect(await openLibraryDiagram(DIAGRAM, { viewMaster: true })).toBe(true);
    expect(useRoundStore.getState().viewMaster).toBe(true);
    const before = useRoundStore.getState();
    const elementsBefore = useDiagramStore.getState().elements;
    myCodesFail = true;
    expect(await openLibraryDiagram(DIAGRAM)).toBe(false);
    const after = useRoundStore.getState();
    expect(after.viewMaster).toBe(true);
    expect(after.diagramId).toBe(DIAGRAM);
    expect(after.context).toBe(before.context);
    expect(useDiagramStore.getState().elements).toBe(elementsBefore);
    expect((useDiagramStore.getState().elements[0] as { supportType?: string }).supportType).toBe('question');
    expect(useCodingStore.getState().diagramId).toBeNull();
    expect(useCloudStore.getState().diagramId).toBe(DIAGRAM);
  });

  it('opening another diagram: a failed my-codes fetch keeps the open diagram\'s round context', async () => {
    // As in the app: the coding copy first, then the banner's View master.
    await openLibraryDiagram(DIAGRAM);
    expect(await openLibraryDiagram(DIAGRAM, { viewMaster: true })).toBe(true);
    expect(useRoundStore.getState().viewMaster).toBe(true);
    const before = useRoundStore.getState();
    const elementsBefore = useDiagramStore.getState().elements;
    myCodesFail = true;
    expect(await openLibraryDiagram(OTHER)).toBe(false);
    const after = useRoundStore.getState();
    expect(after.diagramId).toBe(DIAGRAM);
    expect(after.context).toBe(before.context);
    expect(after.viewMaster).toBe(true);
    expect(useDiagramStore.getState().elements).toBe(elementsBefore);
    expect(useCloudStore.getState().diagramId).toBe(DIAGRAM);
  });
});

// "View review" on the round page: setViewReview(round), then open the
// diagram. That open keeps the round (the review loads read-only); any other
// open goes back to the master.
describe('openLibraryDiagram and a finalized review', () => {
  const FINALIZED = {
    current: null, lastFinalized: { roundId: 5, roundName: 'Week 1', finalizedAt: '2026-12-08 10:00:00' }, currentVersionId: 2,
  };
  const SNAPSHOT = { name: 'Episode 4', elements: [], connections: [], notes: [] };
  let diagramFails = false;

  beforeEach(() => {
    diagramFails = false;
    useCloudStore.getState().clearCloudTarget();
    useRoundStore.setState({ context: null, diagramId: null, viewMaster: false, viewReviewRoundId: null });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith(`/diagrams/${DIAGRAM}/round`)) return json(FINALIZED);
      if (url.endsWith(`/api/diagrams/${DIAGRAM}`)) {
        return diagramFails
          ? json({ error: 'boom' }, 500)
          : json({ id: DIAGRAM, groupId: 1, title: 'Episode 4', currentVersionId: 2, snapshot: SNAPSHOT });
      }
      return json({});
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    useCloudStore.getState().clearCloudTarget();
  });

  it('View review opens the diagram on that round\'s review', async () => {
    useRoundStore.getState().setViewReview(5);
    expect(await openLibraryDiagram(DIAGRAM)).toBe(true);
    expect(useRoundStore.getState().viewReviewRoundId).toBe(5);
    expect(getOpenDiagramMode()).toBe('review');
  });

  it('any other open goes back to the master', async () => {
    useRoundStore.getState().setViewReview(5);
    await openLibraryDiagram(DIAGRAM);
    expect(await openLibraryDiagram(DIAGRAM)).toBe(true);
    expect(useRoundStore.getState().viewReviewRoundId).toBeNull();
    expect(getOpenDiagramMode()).toBe('master');
  });

  it('a View review whose open fails leaves the review choice as it was', async () => {
    await openLibraryDiagram(DIAGRAM);
    diagramFails = true;
    useRoundStore.getState().setViewReview(5);
    expect(await openLibraryDiagram(DIAGRAM)).toBe(false);
    expect(useRoundStore.getState().viewReviewRoundId).toBeNull();
    expect(getOpenDiagramMode()).toBe('master');
    // And the next open is an ordinary one.
    diagramFails = false;
    expect(await openLibraryDiagram(DIAGRAM)).toBe(true);
    expect(useRoundStore.getState().viewReviewRoundId).toBeNull();
  });
});
