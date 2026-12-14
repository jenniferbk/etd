import { describe, expect, it } from 'vitest';
import type { RoundContext } from '../api/rounds';
import { modeFor, permissionsFor } from './modes';

type Current = NonNullable<RoundContext['current']>;

const ctx = (current: Partial<Current> | null): RoundContext => ({
  current: current === null ? null : {
    roundId: 3, roundName: 'Week 1', state: 'coding', locked: true, unlockedBy: null,
    isCoder: false, submitted: false, ...current,
  },
  lastFinalized: null,
  currentVersionId: 10,
});

const ALL = { content: true, layout: true, codes: true, notes: true, status: true };
const LOCKED = { content: false, layout: true, codes: false, notes: true, status: false };
const UNLOCKED = { content: true, layout: true, codes: true, notes: true, status: false };
const CODING = { content: false, layout: false, codes: true, notes: false, status: false };

describe('modeFor', () => {
  it('no round context → master', () => {
    expect(modeFor(null, false, null)).toBe('master');
  });

  it('a diagram with no open round → master', () => {
    expect(modeFor(ctx(null), false, null)).toBe('master');
  });

  it('a coder in coding → coding', () => {
    expect(modeFor(ctx({ state: 'coding', isCoder: true }), false, null)).toBe('coding');
  });

  it('a coder who chose View master → master', () => {
    expect(modeFor(ctx({ state: 'coding', isCoder: true }), true, null)).toBe('master');
  });

  it('viewing a review whose round is back in coding (Back to coding) → not review', () => {
    // A non-coder looked at the finalized review; it was reopened, then sent back to coding.
    expect(modeFor(ctx({ roundId: 3, state: 'coding', isCoder: false }), false, 3)).toBe('master');
    expect(modeFor(ctx({ roundId: 3, state: 'coding', isCoder: true }), true, 3)).toBe('master');
    // A different round's finalized review stays viewable.
    expect(modeFor(ctx({ roundId: 4, state: 'coding', isCoder: false }), false, 3)).toBe('review');
  });

  it('a non-coder while the diagram is being coded → master', () => {
    expect(modeFor(ctx({ state: 'coding', isCoder: false }), false, null)).toBe('master');
  });

  it('review started → review, for coders and non-coders, even with View master', () => {
    expect(modeFor(ctx({ state: 'review', isCoder: true }), false, null)).toBe('review');
    expect(modeFor(ctx({ state: 'review', isCoder: false }), false, null)).toBe('review');
    expect(modeFor(ctx({ state: 'review', isCoder: true }), true, null)).toBe('review');
  });

  it('a finalized review opened from the round page → review', () => {
    expect(modeFor(ctx(null), false, 3)).toBe('review');
    expect(modeFor(null, false, 3)).toBe('review');
  });

  it('unlocked to fix: a coder still codes, a non-coder sees the master', () => {
    expect(modeFor(ctx({ state: 'coding', isCoder: true, locked: false, unlockedBy: 'Ana' }), false, null)).toBe('coding');
    expect(modeFor(ctx({ state: 'coding', isCoder: false, locked: false, unlockedBy: 'Ana' }), false, null)).toBe('master');
  });
});

describe('permissionsFor', () => {
  it('no round context → everything', () => {
    expect(permissionsFor('master', null)).toEqual(ALL);
  });

  it('no open round → everything', () => {
    expect(permissionsFor('master', ctx(null))).toEqual(ALL);
  });

  it('coding → only codes (the coder\'s layer)', () => {
    expect(permissionsFor('coding', ctx({ state: 'coding', isCoder: true }))).toEqual(CODING);
    expect(permissionsFor('coding', ctx({ state: 'coding', isCoder: true, locked: false }))).toEqual(CODING);
  });

  it('a coder on View master of a locked diagram → layout and notes', () => {
    expect(permissionsFor('master', ctx({ state: 'coding', isCoder: true }))).toEqual(LOCKED);
  });

  it('a non-coder on a locked diagram being coded → layout and notes', () => {
    expect(permissionsFor('master', ctx({ state: 'coding', isCoder: false }))).toEqual(LOCKED);
  });

  it('review on a locked diagram → layout and notes', () => {
    expect(permissionsFor('review', ctx({ state: 'review' }))).toEqual(LOCKED);
  });

  it('unlocked to fix → everything except status', () => {
    expect(permissionsFor('master', ctx({ state: 'coding', locked: false, unlockedBy: 'Ana' }))).toEqual(UNLOCKED);
    expect(permissionsFor('review', ctx({ state: 'review', locked: false, unlockedBy: 'Ana' }))).toEqual(UNLOCKED);
  });
});

describe('archived diagrams', () => {
  const NONE = { content: false, layout: false, codes: false, notes: false, status: false };
  it('an archived diagram allows no changes', () => {
    expect(permissionsFor('master', { ...ctx(null), archived: true })).toEqual(NONE);
  });
  it('a context without archived (an older server) keeps today\'s permissions', () => {
    expect(permissionsFor('master', ctx(null))).toEqual(ALL);
    expect(permissionsFor('master', { ...ctx(null), archived: false })).toEqual(ALL);
  });
});
