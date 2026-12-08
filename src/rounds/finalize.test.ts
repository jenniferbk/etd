// Finalize defaults (Review Focus 5): no explicit consensus + agreed → the
// agreed code; no consensus + disagreed or nobody coded → Action; an explicit
// blank consensus → Action; merged kinds count as agreement.
import { describe, expect, it } from 'vitest';
import type { ConsensusRow, LayerCode, ReviewState, SupportType } from '../api/rounds';
import type { Codebook } from '../data/types';
import type { LiveDoc } from '../live/ops';
import { reviewMoves } from './agreement';
import { finalCodes } from './finalize';

const CB: Codebook = {
  groupId: 1,
  categories: [{ id: 'catA', label: 'Explaining', type: 'question', status: 'active', position: 0 }],
  kinds: [
    { id: 'kA', label: 'A', category: 'Explaining', categoryId: 'catA', type: 'question', status: 'active', position: 0 },
    { id: 'kB', label: 'B', category: 'Explaining', categoryId: 'catA', type: 'question', status: 'active', position: 1, mergedInto: 'kA' },
  ],
};

const moveEl = (id: string) => ({
  id, type: 'support', contributor: 'teacher', content: `move ${id}`, supportType: 'other',
  position: { x: 0, y: 0 }, size: { width: 100, height: 40 },
});
const doc = (ids: string[]): LiveDoc => ({ name: 'Episode 4', elements: ids.map(moveEl), connections: [], notes: [] });

const code = (userId: number, moveId: string, supportType: SupportType, category: string | null = null,
  subtype: string | null = null): LayerCode & { userId: number } =>
  ({ userId, moveId, supportType, category, subtype, note: '', flagged: false });

const consensus = (moveId: string, supportType: SupportType | null, category: string | null = null,
  subtype: string | null = null): ConsensusRow => ({ moveId, supportType, category, subtype, updatedBy: 'Ana', updatedAt: '2026-12-08 10:00:00' });

const review = (codes: ReviewState['codes'], cons: ConsensusRow[] = []): ReviewState => ({
  roundId: 3, roundName: 'Week 1', diagramId: 7, state: 'review',
  coders: [
    { userId: 1, displayName: 'Ana', removed: false, submitted: true },
    { userId: 2, displayName: 'Ben', removed: false, submitted: true },
  ],
  codes,
  consensus: cons,
});

const final = (r: ReviewState, ids: string[]) => finalCodes(reviewMoves(r, doc(ids), CB));
const ACTION = { supportType: 'action', category: null, subtype: null };

describe('finalCodes', () => {
  it('no consensus + agreed → the agreed code', () => {
    const r = review([code(1, 'm1', 'question', 'catA', 'kA'), code(2, 'm1', 'question', 'catA', 'kA')]);
    expect(final(r, ['m1'])).toEqual({
      codes: [{ moveId: 'm1', supportType: 'question', category: 'catA', subtype: 'kA' }], uncoded: 0,
    });
  });

  it('an agreed category-only code finalizes with no kind', () => {
    const r = review([code(1, 'm1', 'question', 'catA'), code(2, 'm1', 'question', 'catA')]);
    expect(final(r, ['m1']).codes).toEqual([{ moveId: 'm1', supportType: 'question', category: 'catA', subtype: null }]);
  });

  it('merged kinds count as agreement and finalize to the surviving kind', () => {
    const r = review([code(1, 'm1', 'question', 'catA', 'kA'), code(2, 'm1', 'question', 'catA', 'kB')]);
    expect(final(r, ['m1'])).toEqual({
      codes: [{ moveId: 'm1', supportType: 'question', category: 'catA', subtype: 'kA' }], uncoded: 0,
    });
  });

  it('no consensus + disagreed → Action, counted as uncoded', () => {
    const r = review([code(1, 'm1', 'question', 'catA'), code(2, 'm1', 'other')]);
    expect(final(r, ['m1'])).toEqual({ codes: [{ moveId: 'm1', ...ACTION }], uncoded: 1 });
  });

  it("no consensus + nobody coded → Action, not counted as uncoded (and the master's code is not kept)", () => {
    expect(final(review([]), ['m1'])).toEqual({ codes: [{ moveId: 'm1', ...ACTION }], uncoded: 0 });
  });

  it('an explicit blank consensus → Action, even on an agreed move', () => {
    const r = review([code(1, 'm1', 'question', 'catA'), code(2, 'm1', 'question', 'catA')], [consensus('m1', null)]);
    expect(final(r, ['m1'])).toEqual({ codes: [{ moveId: 'm1', ...ACTION }], uncoded: 1 });
  });

  it('an explicit consensus wins over the agreed code', () => {
    const r = review([code(1, 'm1', 'question', 'catA'), code(2, 'm1', 'question', 'catA')], [consensus('m1', 'other')]);
    expect(final(r, ['m1']).codes).toEqual([{ moveId: 'm1', supportType: 'other', category: null, subtype: null }]);
  });

  it('an explicit consensus settles a disagreement', () => {
    const r = review([code(1, 'm1', 'question', 'catA', 'kA'), code(2, 'm1', 'other')], [consensus('m1', 'question', 'catA', 'kB')]);
    expect(final(r, ['m1'])).toEqual({
      codes: [{ moveId: 'm1', supportType: 'question', category: 'catA', subtype: 'kA' }], uncoded: 0,
    });
  });

  it('one code per move in diagram order, uncoded counting only coded moves left as Action', () => {
    const r = review([
      code(1, 'm1', 'question', 'catA'), code(2, 'm1', 'question', 'catA'),
      code(1, 'm2', 'question', 'catA'),
      code(1, 'm3', 'other'), code(2, 'm3', 'question'),
    ]);
    const out = final(r, ['m1', 'm2', 'm3', 'm4']);
    expect(out.codes.map((c) => [c.moveId, c.supportType])).toEqual([
      ['m1', 'question'], ['m2', 'action'], ['m3', 'action'], ['m4', 'action'],
    ]);
    expect(out.uncoded).toBe(2);
  });
});
