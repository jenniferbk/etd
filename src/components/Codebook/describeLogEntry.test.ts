import { describe, expect, it } from 'vitest';
import type { CodebookLogEntry } from '../../api/codebook';
import type { Codebook, CodebookCategory } from '../../data/types';
import { describeEntry } from './describeLogEntry';

const cat = (over: Partial<CodebookCategory> = {}): CodebookCategory => ({
  id: 'c1', label: 'Repeating', type: 'other', status: 'active', position: 0, ...over,
});
const entry = (over: Partial<CodebookLogEntry>): CodebookLogEntry => ({
  id: 1, at: '2026-12-07 10:00:00', user: 'tester', action: 'init', kindId: null, before: null, after: null, ...over,
});
const cb: Codebook = { groupId: 1, kinds: [], categories: [cat({ label: 'Current label' })] };

describe('describeEntry: categories', () => {
  it('addCategory names the category and its type', () => {
    expect(describeEntry(entry({ action: 'addCategory', kindId: 'c1', after: cat() }), cb))
      .toBe('Added category “Repeating” (Other)');
    expect(describeEntry(entry({ action: 'addCategory', kindId: 'c1', after: cat({ type: 'question', label: 'Asking' }) }), cb))
      .toBe('Added category “Asking” (Question)');
  });

  it('updateCategory: a rename shows old → new', () => {
    const e = entry({ action: 'updateCategory', kindId: 'c1', before: cat({ label: 'A' }), after: cat({ label: 'B' }) });
    expect(describeEntry(e, cb)).toBe('Renamed category “A” → “B”');
  });

  it('updateCategory: retire and restore', () => {
    const retired = cat({ status: 'retired' });
    expect(describeEntry(entry({ action: 'updateCategory', kindId: 'c1', before: cat(), after: retired }), cb))
      .toBe('Retired category “Repeating”');
    expect(describeEntry(entry({ action: 'updateCategory', kindId: 'c1', before: retired, after: cat() }), cb))
      .toBe('Restored category “Repeating”');
  });

  it('updateCategory: a rename and a retire together list both', () => {
    const e = entry({ action: 'updateCategory', kindId: 'c1', before: cat({ label: 'A' }), after: cat({ label: 'B', status: 'retired' }) });
    expect(describeEntry(e, cb)).toBe('Renamed category “A” → “B”; Retired category “B”');
  });

  it('falls back to the codebook label by id when the entry has no snapshot', () => {
    expect(describeEntry(entry({ action: 'addCategory', kindId: 'c1' }), cb)).toBe('Added category “Current label”');
  });

  it('category entries are no longer described as setting up the codebook', () => {
    const e = entry({ action: 'updateCategory', kindId: 'c1', before: cat(), after: cat() });
    expect(describeEntry(e, cb)).toBe('Changed category “Repeating” (no change)');
  });
});
