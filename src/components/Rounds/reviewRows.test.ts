// The review table's rows (spec §3.6): one row per move, grouped under its
// component in Data view order, unlinked moves last; and its filter.
import { describe, expect, it } from 'vitest';
import type { LiveDoc } from '../../live/ops';
import { buildDataset } from '../../data/buildRows';
import type { Resolved, ReviewMove, ReviewMoveCoder } from '../../rounds/agreement';
import type { Vocabulary } from '../../data/vocabulary';
import { codeText, needsDiscussion, reviewRowIndexForElement, reviewRows } from './reviewRows';

type E = Record<string, unknown> & { id: string };

const arg = (id: string, argumentType: string, o: Record<string, unknown> = {}): E => ({
  id, type: 'argument', argumentType, contributor: 'student', label: id, content: `content ${id}`,
  position: { x: 0, y: 0 }, size: { width: 10, height: 10 }, ...o,
});
const move = (id: string, supportType: string, assoc: string | undefined, o: Record<string, unknown> = {}): E => ({
  id, type: 'support', supportType, contributor: 'teacher', content: `move ${id}`,
  position: { x: 0, y: 0 }, size: { width: 10, height: 10 }, ...(assoc ? { associatedWith: assoc } : {}), ...o,
});
const at = (timestamp: string) => ({ attribution: { speaker: '', timestamp } });
const doc = (elements: E[]): LiveDoc => ({ name: 'Doc', elements, connections: [], notes: [] }) as unknown as LiveDoc;
const groupsOf = (d: LiveDoc) => buildDataset([{ diagramId: 1, title: 'Episode A', versionId: 1, folderId: null, doc: d }], null);

const coder = (over: Partial<ReviewMoveCoder> = {}): ReviewMoveCoder => ({
  userId: 1, displayName: 'Ana', code: null, note: '', flagged: false, submitted: true, ...over,
});
const reviewMove = (moveId: string, over: Partial<ReviewMove> = {}): ReviewMove => ({
  moveId, coders: [coder()], agreement: { moveId, status: 'none' }, consensus: undefined, effective: null, ...over,
});
const movesFor = (d: LiveDoc) =>
  d.elements.filter((e) => (e as { type?: unknown }).type === 'support').map((e) => reviewMove(e.id));

describe('reviewRows', () => {
  it('gives one row per move, under its component in Data view order, moves by time', () => {
    const d = doc([
      arg('c2', 'claim', at('5:00')),
      arg('c1', 'claim', at('1:00')),
      // Different master types still share the component's rows, by time.
      move('m3', 'other', 'c1', at('3:00')),
      move('m1', 'action', 'c1', at('1:30')),
      move('m2', 'question', 'c1', at('2:00')),
      move('m4', 'action', 'c2', at('6:00')),
    ]);
    const rows = reviewRows(groupsOf(d), movesFor(d));
    expect(rows.map((r) => r.move.moveId)).toEqual(['m1', 'm2', 'm3', 'm4']);
    expect(rows.map((r) => r.group.component?.id)).toEqual(['c1', 'c1', 'c1', 'c2']);
    expect(rows.map((r) => r.firstOfGroup)).toEqual([true, false, false, true]);
    expect(rows[1].cell.content).toBe('move m2');
  });

  it('repeats the component on every row of its group', () => {
    const d = doc([arg('c1', 'claim'), move('m1', 'action', 'c1', at('1:00')), move('m2', 'action', 'c1', at('2:00'))]);
    const [a, b] = reviewRows(groupsOf(d), movesFor(d));
    expect(a.group.component).toBe(b.group.component);
    expect(b.group.component?.content).toBe('content c1');
  });

  it('puts unlinked moves last', () => {
    const d = doc([
      move('u1', 'action', undefined, at('0:10')),
      arg('c1', 'claim'),
      move('m1', 'action', 'c1', at('9:00')),
    ]);
    // Even when the unlinked group comes first in the input.
    const groups = groupsOf(d);
    const rows = reviewRows([...groups].reverse(), movesFor(d));
    expect(rows.map((r) => r.move.moveId)).toEqual(['m1', 'u1']);
    expect(rows[1].group.component).toBeNull();
  });

  it('keeps diagram order for moves with the same or no time', () => {
    const d = doc([arg('c1', 'claim'), move('b', 'other', 'c1'), move('a', 'action', 'c1'), move('c', 'question', 'c1')]);
    expect(reviewRows(groupsOf(d), movesFor(d)).map((r) => r.move.moveId)).toEqual(['b', 'a', 'c']);
  });

  it('leaves out components with no moves', () => {
    const d = doc([arg('c1', 'claim'), arg('c2', 'claim'), move('m1', 'action', 'c2')]);
    expect(reviewRows(groupsOf(d), movesFor(d)).map((r) => r.group.component?.id)).toEqual(['c2']);
  });
});

describe('needsDiscussion (the "Disagreements and flagged only" filter)', () => {
  it('keeps a disagreed move', () => {
    expect(needsDiscussion(reviewMove('m', { agreement: { moveId: 'm', status: 'disagreed', split: 'type' } }))).toBe(true);
  });

  it('keeps a move any coder flagged, even when agreed or uncoded', () => {
    const flagged = [coder(), coder({ userId: 2, flagged: true })];
    expect(needsDiscussion(reviewMove('m', { coders: flagged, agreement: { moveId: 'm', status: 'agreed' } }))).toBe(true);
    expect(needsDiscussion(reviewMove('m', { coders: flagged }))).toBe(true);
  });

  it('drops an agreed or uncoded move nobody flagged', () => {
    expect(needsDiscussion(reviewMove('m', { agreement: { moveId: 'm', status: 'agreed' } }))).toBe(false);
    expect(needsDiscussion(reviewMove('m'))).toBe(false);
  });
});

describe('reviewRowIndexForElement', () => {
  const d = doc([
    arg('c1', 'claim'),
    move('m1', 'action', 'c1', at('1:00')),
    move('m2', 'action', 'c1', at('2:00')),
  ]);
  const rows = reviewRows(groupsOf(d), movesFor(d));

  it("finds a move's own row and a component's first row", () => {
    expect(reviewRowIndexForElement(rows, 'm2')).toBe(1);
    expect(reviewRowIndexForElement(rows, 'c1')).toBe(0);
  });

  it('returns -1 for an element with no row', () => {
    expect(reviewRowIndexForElement(rows, 'nope')).toBe(-1);
  });
});

describe('codeText', () => {
  const vocab: Vocabulary = {
    categories: [{ id: 'cat', label: 'Requesting a method', type: 'question' }],
    kinds: [{ id: 'k', label: 'Calculation', type: 'question', categoryId: 'cat', retired: false }],
  };
  const r = (supportType: Resolved['supportType'], categoryId = '', kindId = ''): Resolved => ({ supportType, categoryId, kindId });

  it('reads Type · Category · Kind', () => {
    expect(codeText(r('question', 'cat', 'k'), vocab)).toBe('Question · Requesting a method · Calculation');
    expect(codeText(r('question', 'cat'), vocab)).toBe('Question · Requesting a method');
    expect(codeText(r('other'), vocab)).toBe('Other');
  });

  it('shows — for Action or no code', () => {
    expect(codeText(r('action'), vocab)).toBe('—');
    expect(codeText(null, vocab)).toBe('—');
  });

  it('shows an id the vocabulary does not know', () => {
    expect(codeText(r('question', 'gone', 'kGone'), vocab)).toBe('Question · gone · kGone');
  });
});
