import { describe, expect, it } from 'vitest';
import { movesOf } from './moves.js';

describe('movesOf', () => {
  it('returns support elements only', () => {
    const snapshot = {
      elements: [
        { id: 'c1', type: 'claim', content: 'C' },
        { id: 's1', type: 'support', supportType: 'action', content: 'Move 1' },
        { id: 't1', type: 'teacherSupport', content: 'Legacy' },
        { id: 'i1', type: 'infoBox', content: 'Info' },
        { id: 's2', type: 'support', supportType: 'question', content: 'Move 2' },
        { id: 'd1', type: 'data', content: 'D' },
      ],
    };
    expect(movesOf(snapshot)).toEqual([{ id: 's1' }, { id: 's2' }]);
  });

  it('tolerates a snapshot with no elements', () => {
    expect(movesOf({})).toEqual([]);
    expect(movesOf(null)).toEqual([]);
    expect(movesOf({ elements: 'nope' })).toEqual([]);
    expect(movesOf({ elements: [null, 3, { type: 'support' }] })).toEqual([]);
  });
});
