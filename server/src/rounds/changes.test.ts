import { describe, expect, it } from 'vitest';
import { compareChanges, fingerprintsOf, type Fingerprint, type Reference } from './changes.js';

const claim = (id: string, extra: Record<string, unknown> = {}) => ({
  id, type: 'argument', argumentType: 'claim', contributor: 'student', label: 'Claim', content: `${id} text`,
  position: { x: 0, y: 0 }, size: { width: 100, height: 60 }, ...extra,
});
const move = (id: string, extra: Record<string, unknown> = {}) => ({
  id, type: 'support', contributor: 'teacher', supportType: 'question', content: `${id} move`,
  position: { x: 0, y: 0 }, size: { width: 80, height: 40 }, ...extra,
});
const doc = (elements: unknown[], connections: unknown[] = []) => ({ elements, connections });

describe('fingerprintsOf', () => {
  it('ignores layout and the coded fields of moves', () => {
    const a = fingerprintsOf(doc([claim('C'), move('m', { associatedWith: 'C' })]));
    const b = fingerprintsOf(doc([
      claim('C', { position: { x: 300, y: 90 }, size: { width: 140, height: 90 } }),
      move('m', { associatedWith: 'C', supportType: 'action', category: 'press', subtype: 'x', position: { x: 9, y: 9 } }),
    ]));
    expect(b).toEqual(a);
  });

  it('ignores where on an arrow an element is attached, and connection order', () => {
    const conns = [
      { id: 'k1', from: 'D', to: 'C', type: 'data' },
      { id: 'k2', from: 'W', to: { connectionId: 'k1', position: 0.3 }, type: 'warrant' },
    ];
    const a = fingerprintsOf(doc([claim('C'), claim('D'), claim('W', { attachedTo: { connectionId: 'k1', position: 0.3 } })], conns));
    const b = fingerprintsOf(doc(
      [claim('C'), claim('D'), claim('W', { attachedTo: { connectionId: 'k1', position: 0.8 } })],
      [conns[1], { ...conns[0], waypoints: [{ x: 1, y: 2 }] }],
    ));
    expect(b).toEqual(a);
  });

  it('tolerates any snapshot shape', () => {
    expect(fingerprintsOf(null)).toEqual({});
    expect(fingerprintsOf({ elements: 'x' })).toEqual({});
  });
});

describe('compareChanges', () => {
  const base = fingerprintsOf(doc([claim('A'), claim('B'), move('m', { associatedWith: 'A' })]));
  const none: Record<string, Reference> = {};

  it('no change, no marks', () => {
    expect(compareChanges(base, none, base)).toEqual([]);
  });

  it('naming a speaker and adding a time marks the move Changed (Speaker, Time)', () => {
    const settled = fingerprintsOf(doc([claim('A'), claim('B'),
      move('m', { associatedWith: 'A', attribution: { speaker: 'T1', timestamp: '3:05' } })]));
    const [c, ...rest] = compareChanges(base, none, settled);
    expect(rest).toEqual([]);
    expect(c).toMatchObject({ elementId: 'm', status: 'changed', aspects: ['speaker', 'time'] });
    expect(c.before).toEqual(base.m);
    expect(c.after).toEqual(settled.m);
  });

  it('a split marks the edited component Changed and the new one New', () => {
    const settled = fingerprintsOf(doc([claim('A', { content: 'first half' }), claim('A2', { content: 'second half' }),
      claim('B'), move('m', { associatedWith: 'A' })]));
    const changes = compareChanges(base, none, settled);
    expect(changes.map((c) => [c.elementId, c.status, c.aspects])).toEqual([
      ['A', 'changed', ['text']],
      ['A2', 'new', []],
    ]);
  });

  it('a merge marks one Changed and one Removed; moved-over moves are Changed (Attached to)', () => {
    const settled = fingerprintsOf(doc([claim('A', { content: 'A and B' }), move('m', { associatedWith: 'A' }),
      move('n', { associatedWith: 'A' })]));
    const before = fingerprintsOf(doc([claim('A'), claim('B'), move('m', { associatedWith: 'A' }), move('n', { associatedWith: 'B' })]));
    const changes = compareChanges(before, none, settled);
    expect(changes.map((c) => [c.elementId, c.status, c.aspects])).toEqual([
      ['A', 'changed', ['text']],
      ['B', 'removed', []],
      ['n', 'changed', ['attached']],
    ]);
    expect(changes[1].after).toBeNull();
  });

  it('a checked element stays clear until it changes again, then compares with what was checked', () => {
    const v2 = fingerprintsOf(doc([claim('A', { content: 'v2' }), claim('B'), move('m', { associatedWith: 'A' })]));
    const checks = { A: v2.A };
    expect(compareChanges(base, checks, v2)).toEqual([]);
    const v3 = fingerprintsOf(doc([claim('A', { content: 'v3' }), claim('B'), move('m', { associatedWith: 'A' })]));
    const [c] = compareChanges(base, checks, v3);
    expect(c).toMatchObject({ elementId: 'A', status: 'changed', before: v2.A, after: v3.A });
  });

  it('a removal checked and then undone shows the element as New', () => {
    const gone = fingerprintsOf(doc([claim('A'), move('m', { associatedWith: 'A' })]));
    const checks: Record<string, Reference> = { B: { removed: true } };
    expect(compareChanges(base, checks, gone)).toEqual([]);
    expect(compareChanges(base, checks, base).map((c) => [c.elementId, c.status])).toEqual([['B', 'new']]);
  });

  it('kind changes are their own aspect', () => {
    const settled: Record<string, Fingerprint> = { ...base, A: { ...base.A, kind: 'argument:data' } };
    expect(compareChanges(base, none, settled)[0].aspects).toEqual(['kind']);
  });
});
