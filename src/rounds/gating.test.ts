import { describe, expect, it } from 'vitest';
import type { RoundContext } from '../api/rounds';
import { DATA_COLUMNS } from '../data/columns';
import { contextMenuItemsFor, dataCellEditable, STATUS_LOCKED_TITLE } from './gating';
import { permissionsFor } from './modes';

const ctx = (locked: boolean): RoundContext => ({
  current: { roundId: 3, roundName: 'Week 1', state: 'coding', locked, unlockedBy: locked ? null : 'Ana', isCoder: false, submitted: false },
  lastFinalized: null,
  currentVersionId: 1,
});
const FREE = permissionsFor('master', null);
const LOCKED = permissionsFor('master', ctx(true));
const UNLOCKED = permissionsFor('master', ctx(false));
const CODING = permissionsFor('coding', { ...ctx(true), current: { ...ctx(true).current!, isCoder: true } });

describe('contextMenuItemsFor', () => {
  it('offers everything on a diagram in no round', () => {
    expect(contextMenuItemsFor(FREE)).toEqual({ showInData: true, edit: true, codeMove: true, layout: true });
  });

  it('a locked master keeps only layout-neutral items: no edits, no Code move', () => {
    expect(contextMenuItemsFor(LOCKED)).toEqual({ showInData: true, edit: false, codeMove: false, layout: true });
  });

  it('unlocked to fix offers everything', () => {
    expect(contextMenuItemsFor(UNLOCKED)).toEqual({ showInData: true, edit: true, codeMove: true, layout: true });
  });

  it('coding mode offers Code move but nothing that changes the master', () => {
    expect(contextMenuItemsFor(CODING)).toEqual({ showInData: true, edit: false, codeMove: true, layout: false });
  });
});

describe('dataCellEditable', () => {
  const editable = (p: typeof FREE) =>
    DATA_COLUMNS.filter((c) => !c.hidden && dataCellEditable(c.key, p)).map((c) => c.key);

  it('no round: every column may be edited', () => {
    for (const c of DATA_COLUMNS) expect(dataCellEditable(c.key, FREE)).toBe(true);
  });

  it('a locked master: episode fields other than Status only', () => {
    expect(editable(LOCKED)).toEqual(['episode', 'clip', 'sgwc', 'discipline']);
  });

  it('unlocked to fix: everything but Status', () => {
    expect(editable(UNLOCKED)).not.toContain('status');
    expect(editable(UNLOCKED)).toContain('content');
    expect(editable(UNLOCKED)).toContain('question_kind');
  });

  it('coding mode: the code columns only', () => {
    expect(editable(CODING)).toEqual([
      'untyped_type', 'untyped_category', 'untyped_kind',
      'question_category', 'question_kind', 'other_category', 'other_kind',
    ]);
  });

  it('names why Status is closed', () => {
    expect(STATUS_LOCKED_TITLE).toBe('Status stays vetted while the diagram is in a coding round.');
  });
});
