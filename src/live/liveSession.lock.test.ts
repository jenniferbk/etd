// A batch the server refuses because the diagram is locked for coding
// (/live/ops answers 400 with the lock body): the batch is dropped and rolled
// back, the session stays connected, and the toast names the round.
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
const LOCK_BODY = { error: 'diagram is locked for coding', roundName: 'Week 1', diagramId: DIAGRAM, title: 'Episode 4' };

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe('LiveSession — lock refusals', () => {
  let session: LiveSession | null = null;
  let opsCalls = 0;
  let roundCalls = 0;

  beforeEach(() => {
    opsCalls = 0;
    roundCalls = 0;
    useToastStore.setState({ toasts: [] });
    useCloudStore.getState().setCloudTarget(DIAGRAM, 1, 1);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/live/ops')) {
        opsCalls++;
        return json(LOCK_BODY, 400);
      }
      if (url.endsWith(`/diagrams/${DIAGRAM}/round`)) {
        roundCalls++;
        return json({
          current: { roundId: 3, roundName: 'Week 1', state: 'coding', locked: true, unlockedBy: null, isCoder: false, submitted: false },
          lastFinalized: null,
          currentVersionId: 1,
        });
      }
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

  async function joined(): Promise<LiveSession> {
    const s = new LiveSession(DIAGRAM);
    s.start();
    await vi.waitFor(() => expect(s.isConnected).toBe(true));
    expect(useDiagramStore.getState().elements[0]?.content).toBe('What do you notice?');
    // Every hello refreshes the round context (it may be stale).
    await vi.waitFor(() => expect(roundCalls).toBe(1));
    return s;
  }

  it('drops and rolls back the refused batch, stays connected, and names the round', async () => {
    session = await joined();

    useDiagramStore.getState().updateElement('m1', { content: 'Edited while locked' });

    await vi.waitFor(() => expect(useToastStore.getState().toasts.length).toBe(1));
    expect(useToastStore.getState().toasts[0]).toMatchObject({
      variant: 'error',
      message: 'This diagram is locked for coding (Week 1).',
    });
    expect(useDiagramStore.getState().elements[0].content).toBe('What do you notice?');
    expect(session.isConnected).toBe(true);
    expect(opsCalls).toBe(1);
    // The refusal means this tab's round context is stale: it is reloaded.
    await vi.waitFor(() => expect(roundCalls).toBe(2));

    // Nothing is resent: the dropped batch is gone for good.
    await new Promise((r) => setTimeout(r, 300));
    expect(opsCalls).toBe(1);
  });

  it('reloads the round context on a round event and forwards review events', async () => {
    session = await joined();
    const onReviewEvent = vi.fn();
    useRoundStore.setState({ onReviewEvent });

    useRoundStore.setState({ context: null, diagramId: null });
    push!('round', {});
    await vi.waitFor(() => expect(roundCalls).toBe(2));
    await vi.waitFor(() => expect(useRoundStore.getState().context?.current?.roundName).toBe('Week 1'));
    expect(useRoundStore.getState().diagramId).toBe(DIAGRAM);

    push!('review', { moveId: 'm1' });
    expect(onReviewEvent).toHaveBeenCalledTimes(1);
  });

  it('reloads the round context on every hello, so a reconnect catches missed round events', async () => {
    // A tab whose cached context says "no round" (it started while the
    // canvas was out of view, or the stream was down when it changed).
    useRoundStore.setState({ context: null, diagramId: DIAGRAM });
    session = await joined();
    await vi.waitFor(() => expect(useRoundStore.getState().context?.current?.locked).toBe(true));

    // A reconnect: the server sends hello again on the new stream.
    useRoundStore.setState({ context: null, diagramId: DIAGRAM });
    push!('hello', { doc: HELLO_DOC, you: { color: '#123456' }, persistedSeq: 0, currentVersionId: 1, seq: 0 });
    await vi.waitFor(() => expect(roundCalls).toBe(2));
    await vi.waitFor(() => expect(useRoundStore.getState().context?.current?.roundName).toBe('Week 1'));
    expect(session.isConnected).toBe(true);
  });
});
