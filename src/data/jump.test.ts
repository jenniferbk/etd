import { describe, it, expect } from 'vitest';
import { buildGroups, toRows } from './buildRows';
import { elementForCell, readableZoom, rowIndexForElement } from './jump';
import type { DiagramDocInput } from './types';
import type { LiveDoc } from '../live/ops';

type E = Record<string, unknown> & { id: string };

const arg = (id: string, argumentType: string, o: Record<string, unknown> = {}): E => ({
  id, type: 'argument', argumentType, contributor: 'student', label: id, content: `content ${id}`,
  position: { x: 0, y: 0 }, size: { width: 10, height: 10 }, ...o,
});
const move = (id: string, supportType: string, assoc: string | undefined, timestamp: string): E => ({
  id, type: 'support', supportType, contributor: 'teacher', content: `move ${id}`,
  position: { x: 0, y: 0 }, size: { width: 10, height: 10 },
  attribution: { speaker: '', timestamp },
  ...(assoc ? { associatedWith: assoc } : {}),
});

// d1 (data) → c1 (claim) with qualifier q1 folded into c1. c1 has two
// untyped moves and one question; d1 has none; m9 is unlinked.
const d = {
  name: 'Doc',
  elements: [
    arg('d1', 'data', { contributor: 'given' }),
    arg('c1', 'claim', { attribution: { speaker: '', timestamp: '1:00' } }),
    arg('q1', 'qualifier', { content: 'probably', attachedTo: { connectionId: 'k1', position: 0.5 } }),
    move('u1', 'action', 'c1', '1:10'),
    move('u2', 'action', 'c1', '1:20'),
    move('qm', 'question', 'c1', '1:15'),
    move('m9', 'other', undefined, '2:00'),
  ],
  connections: [{ id: 'k1', from: 'd1', to: 'c1', type: 'support' }],
  notes: [],
} as unknown as LiveDoc;
const input: DiagramDocInput = { diagramId: 1, title: 'Episode A', versionId: 1, folderId: null, doc: d };
const rows = toRows(buildGroups(input, null));
// rows: [0] d1, [1] c1 u1+qm, [2] c1 u2, [3] unlinked m9

describe('readableZoom', () => {
  it('zooms a far-out canvas to 100% and leaves a readable one alone', () => {
    expect(readableZoom(0.3)).toBe(1);
    expect(readableZoom(0.8)).toBe(0.8);
    expect(readableZoom(2)).toBe(2);
  });
});

describe('elementForCell', () => {
  it('a move cell names that slot’s move', () => {
    expect(elementForCell(rows[1], 'untyped_move')).toBe('u1');
    expect(elementForCell(rows[1], 'question_kind')).toBe('qm');
    expect(elementForCell(rows[2], 'untyped_by')).toBe('u2');
  });

  it('a component cell names the component', () => {
    expect(elementForCell(rows[1], 'content')).toBe('c1');
    expect(elementForCell(rows[2], 'episode')).toBe('c1');
    expect(elementForCell(rows[0], 'part')).toBe('d1');
  });

  it('an unlinked group’s non-move cell names the row’s first move', () => {
    expect(elementForCell(rows[3], 'content')).toBe('m9');
    expect(elementForCell(rows[3], 'other_move')).toBe('m9');
  });
});

describe('rowIndexForElement', () => {
  it('finds a move’s own row', () => {
    expect(rowIndexForElement(rows, 'u2')).toBe(2);
    expect(rowIndexForElement(rows, 'qm')).toBe(1);
  });

  it('finds a component’s first row', () => {
    expect(rowIndexForElement(rows, 'c1')).toBe(1);
    expect(rowIndexForElement(rows, 'd1')).toBe(0);
  });

  it('finds a folded qualifier on its component’s first row', () => {
    expect(rowIndexForElement(rows, 'q1')).toBe(1);
  });

  it('finds an unlinked move', () => {
    expect(rowIndexForElement(rows, 'm9')).toBe(3);
  });

  it('returns -1 for an id with no row', () => {
    expect(rowIndexForElement(rows, 'nope')).toBe(-1);
  });
});
