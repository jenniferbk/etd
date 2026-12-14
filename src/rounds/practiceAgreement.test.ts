// Practice rounds: the coder's own (local) codes against the other coders'
// codes, under the review's agreement rules.
import { describe, expect, it } from 'vitest';
import type { ReviewState } from '../api/rounds';
import type { DataRow, MoveCell } from '../data/types';
import type { Vocabulary } from '../data/vocabulary';
import type { DiagramElement } from '../types';
import { othersCellText, practiceMoves } from './practiceAgreement';
import type { OtherCode } from './practiceCodes';

const ME = 1;
const ANA = 2;
const BEN = 3;
const coders: ReviewState['coders'] = [
  { userId: ME, displayName: 'Me', removed: false, submitted: false },
  { userId: ANA, displayName: 'Ana', removed: false, submitted: false },
  { userId: BEN, displayName: 'Ben', removed: true, submitted: false },
];
const el = (id: string, code: object = {}) =>
  ({ id, type: 'support', supportType: 'action', content: id, ...code }) as unknown as DiagramElement;
const other = (userId: number, moveId: string, over: Partial<OtherCode> = {}): OtherCode => ({
  userId, moveId, supportType: 'question', category: 'cat-a', subtype: null, note: '', flagged: false, ...over,
});
const byMove = (codes: OtherCode[]) => {
  const m = new Map<string, OtherCode[]>();
  for (const c of codes) m.set(c.moveId, [...(m.get(c.moveId) ?? []), c]);
  return m;
};
const status = (moves: ReturnType<typeof practiceMoves>, id: string) => moves.find((m) => m.moveId === id)?.agreement;

describe('practiceMoves', () => {
  it('agrees when my local code matches the other coder', () => {
    const moves = practiceMoves([el('m1', { supportType: 'question', category: 'cat-a' })], ME, new Map(), coders,
      byMove([other(ANA, 'm1')]), null);
    expect(status(moves, 'm1')?.status).toBe('agreed');
  });

  it('disagrees on type', () => {
    const moves = practiceMoves([el('m1', { supportType: 'question', category: 'cat-a' })], ME, new Map(), coders,
      byMove([other(ANA, 'm1', { supportType: 'other', category: null })]), null);
    expect(status(moves, 'm1')).toMatchObject({ status: 'disagreed', split: 'type' });
  });

  it('nobody coded when I am Action and the other coder has no row', () => {
    const moves = practiceMoves([el('m1')], ME, new Map(), coders, new Map(), null);
    expect(status(moves, 'm1')?.status).toBe('none');
  });

  it('leaves a removed coder out of agreement and of the move\'s coders', () => {
    const moves = practiceMoves([el('m1', { supportType: 'question', category: 'cat-a' })], ME, new Map(), coders,
      byMove([other(ANA, 'm1'), other(BEN, 'm1', { supportType: 'other', category: null })]), null);
    expect(status(moves, 'm1')?.status).toBe('agreed');
    expect(moves[0].coders.map((c) => c.userId)).toEqual([ME, ANA]);
  });

  it('carries my own note and flag from the coding copy', () => {
    const moves = practiceMoves([el('m1')], ME, new Map([['m1', { note: 'hmm', flagged: true }]]), coders, new Map(), null);
    expect(moves[0].coders.find((c) => c.userId === ME)).toMatchObject({ note: 'hmm', flagged: true });
  });
});

describe('othersCellText', () => {
  const vocab: Vocabulary = {
    categories: [{ id: 'cat-a', label: 'Explanation', type: 'question' }],
    kinds: [],
  };
  const cell = (id: string) => ({ id }) as MoveCell;

  it('lists each other coder\'s code by move, flagged ones marked, notes in the title', () => {
    const moves = practiceMoves(
      [el('q1', { supportType: 'question', category: 'cat-a' }), el('o1', { supportType: 'other' })],
      ME, new Map(), coders,
      byMove([other(ANA, 'q1', { flagged: true, note: 'not sure' }), other(ANA, 'o1', { supportType: 'action', category: null })]),
      null,
    );
    const row = { question: cell('q1'), other: cell('o1') } as DataRow;
    const out = othersCellText(row, new Map(moves.map((m) => [m.moveId, m])), ME, vocab);
    expect(out.text).toBe('Question move — Ana: Question · Explanation ⚑\nOther move — Ana: —');
    expect(out.title).toBe('Ana on Question move: not sure');
  });

  it('a row with one move has no move prefix', () => {
    const moves = practiceMoves([el('q1')], ME, new Map(), coders, byMove([other(ANA, 'q1')]), null);
    const out = othersCellText({ untyped: cell('q1') } as DataRow, new Map(moves.map((m) => [m.moveId, m])), ME, vocab);
    expect(out.text).toBe('Ana: Question · Explanation');
    expect(out.title).toBeUndefined();
  });
});
