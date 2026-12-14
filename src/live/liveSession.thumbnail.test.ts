// Thumbnails: a tab captures one after its own edits or on opening, never
// for a teammate's edit. A capture redraws
// the whole stage several times, and with three people editing, every tab
// capturing for every teammate's edit froze the page.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const localStorageStore = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => localStorageStore.get(k) ?? null,
  setItem: (k: string, v: string) => void localStorageStore.set(k, String(v)),
  removeItem: (k: string) => void localStorageStore.delete(k),
  clear: () => void localStorageStore.clear(),
});

// Node has no canvas: loadDiagram's auto-size and the thumbnail need stubs.
vi.mock('../utils/textMeasure', () => ({
  calculateElementSize: () => ({ width: 0, height: 0 }),
}));
const capture = vi.fn(() => 'data:image/png;base64,AAAA');
vi.mock('../utils/thumbnail', () => ({ captureThumbnail: () => capture() }));

// The event stream: one hello frame, then quiet until the session aborts it.
// Frames pushed later through `push` reach the open stream.
let push: ((event: string, data: unknown) => void) | null = null;
vi.mock('./sse', () => ({
  readEventStream: (
    _url: string, _token: string | null, signal: AbortSignal,
    onFrame: (f: { event: string; data: string }) => void,
  ) => new Promise<void>((resolve) => {
    push = (event, data) => onFrame({ event, data: JSON.stringify(data) });
    push('hello', { doc: HELLO_DOC, you: { color: '#123456' }, persistedSeq: 0, currentVersionId: 1, seq: 0 });
    signal.addEventListener('abort', () => resolve());
  }),
}));

import { LiveSession } from './liveSession';
import type { LiveDoc } from './ops';
import { docFromStore } from './storeBridge';
import { useCloudStore } from '../store/cloudStore';
import { useDiagramStore } from '../store';
import { useRoundStore } from '../store/roundStore';
import { useToastStore } from '../store/toastStore';

const DIAGRAM = 5;
// The server's document, already in the shape loadDiagram normalizes to, so
// joining sends nothing and the only batch is the test's edit.
let HELLO_DOC: LiveDoc;
beforeAll(() => {
  useDiagramStore.getState().loadDiagram([{
    id: 'm1', type: 'support', contributor: 'teacher', supportType: 'action', content: 'What do you notice?',
    position: { x: 10, y: 20 }, size: { width: 140, height: 60 },
  }], [], 'Episode 4', null);
  HELLO_DOC = docFromStore();
});
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe('LiveSession — thumbnails', () => {
  let session: LiveSession | null = null;

  beforeEach(() => {
    capture.mockClear();
    useCloudStore.getState().setCloudTarget(DIAGRAM, 1, 1);
    useRoundStore.setState({ context: { current: null, lastFinalized: null, currentVersionId: 1 }, diagramId: DIAGRAM });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/live/ops')) return json({ seq: 1 });
      if (url.endsWith(`/diagrams/${DIAGRAM}/round`)) return json({ current: null, lastFinalized: null, currentVersionId: 1 });
      if (url.endsWith('/chat')) return json([]);
      return json({});
    });
  });

  afterEach(() => {
    session = null;
    push = null;
    vi.restoreAllMocks();
  });

  async function joined(): Promise<LiveSession> {
    const s = new LiveSession(DIAGRAM);
    s.start();
    await vi.waitFor(() => expect(s.isConnected).toBe(true));
    return s;
  }

  it("a teammate's edit doesn't make this tab capture a thumbnail", async () => {
    session = await joined();
    // Opening marks it once (a stale thumbnail refreshes); start from clean.
    (session as unknown as { thumbDirty: boolean }).thumbDirty = false;
    push!('ops', { seq: 1, clientId: 'teammate-0001', batchId: 't:1',
      ops: [{ t: 'patch', c: 'elements', id: 'm1', fields: { content: 'Teammate edit' } }] });
    await vi.waitFor(() => expect(useDiagramStore.getState().elements[0].content).toBe('Teammate edit'));
    await session.stop();
    expect(capture).not.toHaveBeenCalled();
  });

  it('an edit made here does', async () => {
    session = await joined();
    useDiagramStore.getState().updateElement('m1', { content: 'My edit' });
    await session.stop();
    expect(capture).toHaveBeenCalledTimes(1);
  });
});
