// An archived diagram is read-only: the session sends nothing, not even the
// open-time normalization, and a local change is quietly rolled back (the
// server would refuse it).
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
vi.mock('../utils/thumbnail', () => ({ captureThumbnail: () => undefined }));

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
const ARCHIVED_CONTEXT = { current: null, lastFinalized: null, currentVersionId: 1, archived: true };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe('LiveSession — archived diagram', () => {
  let session: LiveSession | null = null;
  let opsCalls = 0;

  beforeEach(() => {
    opsCalls = 0;
    useToastStore.setState({ toasts: [] });
    useCloudStore.getState().setCloudTarget(DIAGRAM, 1, 1);
    // openLibraryDiagram loads the round context before the session starts.
    useRoundStore.setState({ context: ARCHIVED_CONTEXT, diagramId: DIAGRAM });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/live/ops')) {
        opsCalls++;
        return json({ error: 'diagram is archived', diagramId: DIAGRAM, title: 'Episode 4' }, 400);
      }
      if (url.endsWith(`/diagrams/${DIAGRAM}/round`)) return json(ARCHIVED_CONTEXT);
      if (url.endsWith('/chat')) return json([]);
      return json({});
    });
  });

  afterEach(async () => {
    await session?.stop();
    session = null;
    push = null;
    vi.restoreAllMocks();
  });

  it('sends nothing on open, even when the store normalized the document (a renamed title)', async () => {
    // The title from the diagrams table differs from the snapshot's embedded name.
    useDiagramStore.setState({ diagramName: 'Episode 4 OLD' });
    session = new LiveSession(DIAGRAM);
    session.start();
    await vi.waitFor(() => expect(session!.isConnected).toBe(true));
    await new Promise((r) => setTimeout(r, 300));
    expect(opsCalls).toBe(0);
    expect(useToastStore.getState().toasts).toEqual([]);
    expect(useDiagramStore.getState().diagramName).toBe('Episode 4 OLD');
  });

  it('rolls a local change back without sending it or showing an error', async () => {
    session = new LiveSession(DIAGRAM);
    session.start();
    await vi.waitFor(() => expect(session!.isConnected).toBe(true));
    useDiagramStore.getState().updateElement('m1', { content: 'Edited while archived' });
    await vi.waitFor(() => expect(useDiagramStore.getState().elements[0].content).toBe('What do you notice?'));
    await new Promise((r) => setTimeout(r, 300));
    expect(opsCalls).toBe(0);
    expect(useToastStore.getState().toasts).toEqual([]);
  });
});
