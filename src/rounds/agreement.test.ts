// Agreement between coders on a diagram's responsive moves (spec §3.6): codes
// compare after resolving the codebook (merged kinds, the kind's category),
// over the round's active coders, with a missing row counting as Action.
import { describe, expect, it } from 'vitest';
import type { ConsensusRow, LayerCode, ReviewState, SupportType } from '../api/rounds';
import type { Codebook } from '../data/types';
import type { LiveDoc } from '../live/ops';
import { agreementFor, resolveCode, reviewMoves, reviewSummary, SPLIT_LABEL, type Resolved } from './agreement';

const kind = (id: string, categoryId: string, extra: { mergedInto?: string } = {}) => ({
  id, label: id, category: categoryId, categoryId, type: 'question' as const, status: 'active' as const, position: 0, ...extra,
});
const category = (id: string) => ({ id, label: id, type: 'question' as const, status: 'active' as const, position: 0 });

// kB was merged into kA; kMoved now sits in catB although a layer stored catA with it.
const CB: Codebook = {
  groupId: 1,
  categories: [category('catA'), category('catB')],
  kinds: [kind('kA', 'catA'), kind('kB', 'catA', { mergedInto: 'kA' }), kind('kC', 'catA'), kind('kMoved', 'catB')],
};

const ACTION: Resolved = { supportType: 'action', categoryId: '', kindId: '' };
const q = (categoryId: string, kindId = ''): Resolved => ({ supportType: 'question', categoryId, kindId });

describe('resolveCode', () => {
  it('follows a kind merge to the surviving kind', () => {
    expect(resolveCode(CB, { supportType: 'question', category: 'catA', subtype: 'kB' })).toEqual(q('catA', 'kA'));
  });

  it("uses the kind's category over the stored one", () => {
    expect(resolveCode(CB, { supportType: 'question', category: 'catA', subtype: 'kMoved' })).toEqual(q('catB', 'kMoved'));
  });

  it('keeps the stored category when there is no kind', () => {
    expect(resolveCode(CB, { supportType: 'question', category: 'catB', subtype: null })).toEqual(q('catB'));
  });

  it('keeps an unknown kind and the stored category as they are', () => {
    expect(resolveCode(CB, { supportType: 'other', category: 'catX', subtype: 'kNope' }))
      .toEqual({ supportType: 'other', categoryId: 'catX', kindId: 'kNope' });
  });

  it('Action has no category or kind', () => {
    expect(resolveCode(CB, { supportType: 'action', category: 'catA', subtype: 'kA' })).toEqual(ACTION);
  });

  it('works without a codebook, using the stored ids', () => {
    expect(resolveCode(null, { supportType: 'question', category: 'catA', subtype: 'kB' })).toEqual(q('catA', 'kB'));
  });
});

describe('agreementFor', () => {
  it('unanimous Action is none (gray), not agreed', () => {
    expect(agreementFor('m1', [ACTION, ACTION])).toEqual({ moveId: 'm1', status: 'none' });
  });

  it('no active coders is none', () => {
    expect(agreementFor('m1', [])).toEqual({ moveId: 'm1', status: 'none' });
  });

  it('all the same code agrees', () => {
    expect(agreementFor('m1', [q('catA', 'kA'), q('catA', 'kA'), q('catA', 'kA')]))
      .toEqual({ moveId: 'm1', status: 'agreed', agreed: q('catA', 'kA') });
  });

  it('everyone stopping at the same category agrees', () => {
    expect(agreementFor('m1', [q('catA'), q('catA')])).toEqual({ moveId: 'm1', status: 'agreed', agreed: q('catA') });
  });

  it('everyone stopping at the same type agrees', () => {
    const other: Resolved = { supportType: 'other', categoryId: '', kindId: '' };
    expect(agreementFor('m1', [other, other])).toEqual({ moveId: 'm1', status: 'agreed', agreed: other });
  });

  it('different types split at type, including one coder still on Action', () => {
    expect(agreementFor('m1', [q('catA', 'kA'), { supportType: 'other', categoryId: '', kindId: '' }]))
      .toEqual({ moveId: 'm1', status: 'disagreed', split: 'type' });
    expect(agreementFor('m1', [q('catA', 'kA'), ACTION])).toEqual({ moveId: 'm1', status: 'disagreed', split: 'type' });
  });

  it('same type, different category', () => {
    expect(agreementFor('m1', [q('catA', 'kA'), q('catB', 'kMoved')]).split).toBe('category');
    expect(agreementFor('m1', [q('catA'), q('')]).split).toBe('category');
  });

  it('same category, different kind', () => {
    expect(agreementFor('m1', [q('catA', 'kA'), q('catA', 'kC')])).toEqual({ moveId: 'm1', status: 'disagreed', split: 'kind' });
  });

  it('same category; one coder also chose a kind', () => {
    expect(agreementFor('m1', [q('catA'), q('catA', 'kA')]).split).toBe('kindSome');
    expect(agreementFor('m1', [q('catA'), q('catA', 'kA'), q('catA', 'kA')]).split).toBe('kindSome');
  });

  it('blank kinds plus two different kinds is a kind split', () => {
    expect(agreementFor('m1', [q('catA'), q('catA', 'kA'), q('catA', 'kC')]).split).toBe('kind');
  });

  it('labels every split for the review table', () => {
    expect(SPLIT_LABEL).toEqual({
      type: 'Different type',
      category: 'Same type, different category',
      kind: 'Same category, different kind',
      kindSome: 'Same category; one coder also chose a kind',
    });
  });
});

// ---- reviewMoves / reviewSummary

const moveEl = (id: string) => ({
  id, type: 'support', contributor: 'teacher', content: `move ${id}`, supportType: 'question', category: 'catB',
  position: { x: 0, y: 0 }, size: { width: 100, height: 40 },
});
const claim = { id: 'c1', type: 'argument', argumentType: 'claim', contributor: 'student', content: 'x',
  position: { x: 0, y: 0 }, size: { width: 100, height: 40 } };

const doc = (ids: string[]): LiveDoc => ({ name: 'Episode 4', elements: [claim, ...ids.map(moveEl)], connections: [], notes: [] });

const code = (userId: number, moveId: string, supportType: SupportType, category: string | null = null,
  subtype: string | null = null, extra: Partial<LayerCode> = {}): LayerCode & { userId: number } => ({
  userId, moveId, supportType, category, subtype, note: '', flagged: false, ...extra,
});

const consensus = (moveId: string, supportType: SupportType | null, category: string | null = null,
  subtype: string | null = null): ConsensusRow => ({ moveId, supportType, category, subtype, updatedBy: 'Ana', updatedAt: '2026-12-08 10:00:00' });

const review = (over: Partial<ReviewState> = {}): ReviewState => ({
  roundId: 3, roundName: 'Week 1', diagramId: 7, state: 'review',
  coders: [
    { userId: 1, displayName: 'Ana', removed: false, submitted: true },
    { userId: 2, displayName: 'Ben', removed: false, submitted: true },
  ],
  codes: [],
  consensus: [],
  ...over,
});

describe('reviewMoves', () => {
  it('lists the moves of the current diagram in order, with each active coder', () => {
    const r = review({ codes: [code(1, 'm1', 'question', 'catA', 'kA', { note: 'torn', flagged: true })] });
    const moves = reviewMoves(r, doc(['m1', 'm2']), CB);
    expect(moves.map((m) => m.moveId)).toEqual(['m1', 'm2']);
    expect(moves[0].coders).toEqual([
      { userId: 1, displayName: 'Ana', code: q('catA', 'kA'), note: 'torn', flagged: true, submitted: true },
      { userId: 2, displayName: 'Ben', code: null, note: '', flagged: false, submitted: true },
    ]);
  });

  it("ignores the master's own codes: a move nobody coded is none", () => {
    // moveEl carries supportType 'question' on the master; only layers count.
    const [m] = reviewMoves(review(), doc(['m1']), CB);
    expect(m.agreement).toEqual({ moveId: 'm1', status: 'none' });
    expect(m.effective).toBeNull();
  });

  it('a coder with no row counts as Action', () => {
    const [m] = reviewMoves(review({ codes: [code(1, 'm1', 'question', 'catA')] }), doc(['m1']), CB);
    expect(m.agreement).toEqual({ moveId: 'm1', status: 'disagreed', split: 'type' });
  });

  it('a kind merged into the other coder\'s kind counts as agreed', () => {
    const r = review({ codes: [code(1, 'm1', 'question', 'catA', 'kA'), code(2, 'm1', 'question', 'catA', 'kB')] });
    const [m] = reviewMoves(r, doc(['m1']), CB);
    expect(m.agreement).toEqual({ moveId: 'm1', status: 'agreed', agreed: q('catA', 'kA') });
    expect(m.effective).toEqual(q('catA', 'kA'));
  });

  it("an unsubmitted coder's current codes still count", () => {
    const r = review({
      coders: [
        { userId: 1, displayName: 'Ana', removed: false, submitted: true },
        { userId: 2, displayName: 'Ben', removed: false, submitted: false },
      ],
      codes: [code(1, 'm1', 'question', 'catA'), code(2, 'm1', 'other')],
    });
    const [m] = reviewMoves(r, doc(['m1']), CB);
    expect(m.agreement.split).toBe('type');
    expect(m.coders[1]).toMatchObject({ userId: 2, submitted: false, code: { supportType: 'other' } });
  });

  it('a removed coder is left out of the move and of agreement', () => {
    const r = review({
      coders: [
        { userId: 1, displayName: 'Ana', removed: false, submitted: true },
        { userId: 2, displayName: 'Ben', removed: false, submitted: true },
        { userId: 3, displayName: 'Cy', removed: true, submitted: false },
      ],
      codes: [code(1, 'm1', 'question', 'catA'), code(2, 'm1', 'question', 'catA'), code(3, 'm1', 'other')],
    });
    const [m] = reviewMoves(r, doc(['m1']), CB);
    expect(m.coders.map((c) => c.userId)).toEqual([1, 2]);
    expect(m.agreement.status).toBe('agreed');
  });

  it('a move added during an unlock-to-fix has no rows and is none', () => {
    const r = review({ codes: [code(1, 'm1', 'question', 'catA'), code(2, 'm1', 'question', 'catA')] });
    const moves = reviewMoves(r, doc(['m1', 'mNew']), CB);
    expect(moves[1].agreement).toEqual({ moveId: 'mNew', status: 'none' });
    expect(moves[1].coders.every((c) => c.code === null)).toBe(true);
  });

  it('a deleted move leaves review even if codes for it arrive', () => {
    const r = review({ codes: [code(1, 'gone', 'question', 'catA')] });
    expect(reviewMoves(r, doc(['m1']), CB).map((m) => m.moveId)).toEqual(['m1']);
  });

  it('only responsive moves (type support) are reviewed', () => {
    const legacy = { ...moveEl('t1'), type: 'teacherSupport' };
    const d: LiveDoc = { ...doc(['m1']), elements: [...doc(['m1']).elements, legacy] };
    expect(reviewMoves(review(), d, CB).map((m) => m.moveId)).toEqual(['m1']);
  });

  it('an explicit consensus is effective, a blank one as Action', () => {
    const r = review({
      codes: [code(1, 'm1', 'question', 'catA', 'kA'), code(2, 'm1', 'question', 'catA', 'kC'),
        code(1, 'm2', 'question', 'catA'), code(2, 'm2', 'question', 'catA')],
      consensus: [consensus('m1', 'question', 'catA', 'kB'), consensus('m2', null)],
    });
    const [m1, m2] = reviewMoves(r, doc(['m1', 'm2']), CB);
    expect(m1.consensus?.subtype).toBe('kB');
    expect(m1.effective).toEqual(q('catA', 'kA'));
    expect(m2.agreement.status).toBe('agreed');
    expect(m2.effective).toEqual(ACTION);
  });
});

describe('reviewSummary', () => {
  it('counts agreement and the disagreements settled by a non-blank consensus', () => {
    const r = review({
      codes: [
        code(1, 'a1', 'question', 'catA'), code(2, 'a1', 'question', 'catA'),
        code(1, 'd1', 'question', 'catA'), code(2, 'd1', 'other'),
        code(1, 'd2', 'question', 'catA'), code(2, 'd2', 'other'),
        code(1, 'd3', 'question', 'catA'), code(2, 'd3', 'other'),
      ],
      consensus: [consensus('d1', 'question', 'catA'), consensus('d2', null), consensus('a1', 'other')],
    });
    const moves = reviewMoves(r, doc(['a1', 'd1', 'd2', 'd3', 'n1']), CB);
    expect(reviewSummary(moves)).toEqual({ agree: 1, disagree: 3, none: 1, settled: 1 });
  });
});
