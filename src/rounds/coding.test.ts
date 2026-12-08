// The coding copy (spec §3.5): the overlay that hides the master's codes, the
// writes a coder's layer still needs, and Save in coding mode never writing
// the master (Review Focus 6).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

import type { LayerCode } from '../api/rounds';
import type { LiveDoc } from '../live/ops';
import type { DiagramElement } from '../types';
import { codeOfElement, overlayCodes, pendingWrites, uncodedList, uncodedMoves, type MoveMeta } from './coding';
import { saveToLibrary } from '../hooks/librarySave';
import { useAuthStore } from '../api/authStore';
import { useCloudStore } from '../store/cloudStore';
import { useDiagramStore } from '../store';
import { useCodingStore, startCodingSync } from './codingSync';

const move = (id: string, code: Record<string, unknown> = { supportType: 'action' }) => ({
  id, type: 'support', contributor: 'teacher', content: `move ${id}`,
  position: { x: 0, y: 0 }, size: { width: 100, height: 40 }, ...code,
});
const claim = { id: 'c1', type: 'argument', argumentType: 'claim', contributor: 'student', label: 'Claim 1', content: 'x',
  position: { x: 0, y: 0 }, size: { width: 100, height: 40 } };

const masterDoc = (): LiveDoc => ({
  name: 'Episode 4',
  elements: [
    claim,
    move('m1', { supportType: 'question', category: 'cat-q', subtype: 'kind-q' }),
    move('m2', { supportType: 'other', category: 'cat-o' }),
    move('m3'),
  ],
  connections: [{ id: 'k1', from: 'c1', to: 'm1' }],
  notes: [{ id: 'n1', text: 'shared note', anchor: { kind: 'element', id: 'm1' } }],
});

const layer = (moveId: string, fields: Partial<LayerCode> = {}): LayerCode => ({
  moveId, supportType: 'action', category: null, subtype: null, note: '', flagged: false, ...fields,
});

describe('overlayCodes', () => {
  it('shows a master-coded move with no layer row as Action (no anchoring)', () => {
    const out = overlayCodes(masterDoc(), []);
    const m1 = out.elements.find((e) => e.id === 'm1')!;
    expect(m1.supportType).toBe('action');
    expect('category' in m1).toBe(false);
    expect('subtype' in m1).toBe(false);
  });

  it("replaces the master's codes with the layer's", () => {
    const out = overlayCodes(masterDoc(), [
      layer('m1', { supportType: 'other', category: 'cat-o', subtype: null }),
      layer('m3', { supportType: 'question', category: 'cat-q', subtype: 'kind-q' }),
    ]);
    const byId = new Map(out.elements.map((e) => [e.id, e]));
    expect(codeOfElement(byId.get('m1')!)).toEqual({ supportType: 'other', category: 'cat-o', subtype: null });
    expect('subtype' in byId.get('m1')!).toBe(false);
    expect(codeOfElement(byId.get('m2')!)).toEqual({ supportType: 'action', category: null, subtype: null });
    expect(codeOfElement(byId.get('m3')!)).toEqual({ supportType: 'question', category: 'cat-q', subtype: 'kind-q' });
  });

  it('leaves non-move elements and connections untouched', () => {
    const doc = masterDoc();
    const out = overlayCodes(doc, [layer('m1', { supportType: 'question', category: 'cat-q' })]);
    expect(out.elements[0]).toBe(doc.elements[0]);
    expect(out.connections).toBe(doc.connections);
    expect(out.name).toBe('Episode 4');
  });

  it('empties the analytic notes', () => {
    expect(overlayCodes(masterDoc(), []).notes).toEqual([]);
  });

  it('does not mutate its input', () => {
    const doc = masterDoc();
    const before = JSON.stringify(doc);
    overlayCodes(doc, [layer('m2', { supportType: 'question', category: 'cat-q' })]);
    expect(JSON.stringify(doc)).toBe(before);
  });
});

describe('pendingWrites', () => {
  const elements = (code: Record<string, unknown>) =>
    [claim, move('m1', code)] as unknown as DiagramElement[];
  const saved = new Map([['m1', layer('m1', { supportType: 'question', category: 'cat-q', note: 'hm' })]]);
  const meta = (m: Partial<MoveMeta> = {}) => new Map([['m1', { note: 'hm', flagged: false, ...m }]]);
  const coded = { supportType: 'question', category: 'cat-q' };

  it('nothing when code and meta match what was saved', () => {
    expect(pendingWrites(saved, elements(coded), meta())).toEqual([]);
  });

  it('nothing for an uncoded move with no row, no note and no flag', () => {
    expect(pendingWrites(new Map(), elements({ supportType: 'action' }), new Map())).toEqual([]);
  });

  it('a code change', () => {
    expect(pendingWrites(saved, elements({ supportType: 'question', category: 'cat-q', subtype: 'k' }), meta())).toEqual([
      layer('m1', { supportType: 'question', category: 'cat-q', subtype: 'k', note: 'hm' }),
    ]);
  });

  it('a note change', () => {
    expect(pendingWrites(saved, elements(coded), meta({ note: 'torn' }))).toEqual([
      layer('m1', { supportType: 'question', category: 'cat-q', note: 'torn' }),
    ]);
  });

  it('a flag change', () => {
    expect(pendingWrites(saved, elements(coded), meta({ flagged: true }))).toEqual([
      layer('m1', { supportType: 'question', category: 'cat-q', note: 'hm', flagged: true }),
    ]);
  });
});

describe('uncoded moves for Submit', () => {
  it('lists Action moves, up to 10, clipped to 60 characters', () => {
    const els = [
      claim,
      move('m0', { supportType: 'question', category: 'q' }),
      ...Array.from({ length: 12 }, (_, i) => ({ ...move(`u${i}`), content: i === 0 ? 'x'.repeat(80) : `move u${i}` })),
    ] as unknown as DiagramElement[];
    const moves = uncodedMoves(els);
    expect(moves).toHaveLength(12);
    const text = uncodedList(moves);
    const lines = text.split('\n');
    expect(lines).toHaveLength(11);
    expect(lines[0]).toBe(`• ${'x'.repeat(60)}…`);
    expect(lines[10]).toBe('…and 2 more');
  });
});

describe('Save in coding mode', () => {
  const ROUND = 3;
  const DIAGRAM = 9;
  let stopSync: () => void;

  beforeEach(() => {
    useAuthStore.setState({ user: { id: 1, email: 'a@example.invalid', displayName: 'A', isSiteAdmin: false }, groups: [] });
    const doc = overlayCodes(masterDoc(), []);
    useDiagramStore.getState().loadDiagram(
      doc.elements as unknown as DiagramElement[], doc.connections as never, doc.name, null, undefined, [],
    );
    useCloudStore.getState().setCloudTarget(DIAGRAM, 1, 5);
    useCloudStore.getState().setView('canvas');
    stopSync = startCodingSync();
    useCodingStore.getState().start(ROUND, DIAGRAM, []);
  });

  afterEach(() => {
    useCodingStore.getState().stop();
    stopSync();
    useCloudStore.getState().clearCloudTarget();
    vi.restoreAllMocks();
  });

  it('⌘S issues no PUT /diagrams/:id and flushes the coding sync instead', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(null, { status: 204 }));
    useDiagramStore.getState().setMoveCode('m2', { supportType: 'question', category: 'cat-q' });
    await saveToLibrary();
    const calls = fetchSpy.mock.calls.map(([url, init]) => `${init?.method ?? 'GET'} ${String(url)}`);
    expect(calls.some((c) => c.startsWith('PUT') && c.endsWith(`/api/diagrams/${DIAGRAM}`))).toBe(false);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatch(new RegExp(`^PUT .*/api/rounds/${ROUND}/diagrams/${DIAGRAM}/my-codes/m2$`));
    expect(useCodingStore.getState().saveState).toBe('saved');
  });
});
