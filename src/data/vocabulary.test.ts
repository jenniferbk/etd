import { describe, it, expect } from 'vitest';
import {
  categoryChoices, effectiveCategory, groupOptions, hasCategories, kindChoices, nextCode,
  vocabularyFromCodebook, vocabularyFromStyleConfig,
} from './vocabulary';
import type { Vocabulary } from './vocabulary';
import type { Codebook } from './types';
import type { StyleConfig } from '../types/styleConfig';
import { mirrorIntoStyleConfig } from './codebook';

// Two question categories, one other category; kinds in each, plus a retired
// kind, a kind with no category, and a retired category.
const v: Vocabulary = {
  categories: [
    { id: 'c1', label: 'Cat One', type: 'question' },
    { id: 'c2', label: 'Cat Two', type: 'question' },
    { id: 'c3', label: 'Cat Three', type: 'other' },
    { id: 'cOld', label: 'Old Cat', type: 'question', retired: true },
  ],
  kinds: [
    { id: 'k1', label: 'Kind One', type: 'question', categoryId: 'c1', retired: false },
    { id: 'k2', label: 'Kind Two', type: 'question', categoryId: 'c2', retired: false },
    { id: 'k3', label: 'Kind Three', type: 'question', categoryId: 'c1', retired: false },
    { id: 'kNone', label: 'Loose', type: 'question', retired: false },
    { id: 'kOld', label: 'Old Kind', type: 'question', categoryId: 'c1', retired: true },
    { id: 'o1', label: 'Other One', type: 'other', categoryId: 'c3', retired: false },
  ],
};

describe('nextCode', () => {
  it('nextCode: changing type clears category and kind', () => {
    expect(nextCode({ supportType: 'question', category: 'c1', subtype: 'k1' }, { type: 'other' }, v))
      .toEqual({ supportType: 'other' });
  });

  it('nextCode: same type is a no-op', () => {
    const cur = { supportType: 'question' as const, category: 'c1', subtype: 'k1' };
    expect(nextCode(cur, { type: 'question' }, v)).toEqual(cur);
  });

  it('nextCode: to action never keeps category or kind', () => {
    expect(nextCode({ supportType: 'question', category: 'c1', subtype: 'k1' }, { type: 'action' }, v))
      .toEqual({ supportType: 'action' });
    expect(nextCode({ supportType: 'action' }, { category: 'c1' }, v)).toEqual({ supportType: 'action' });
    expect(nextCode({ supportType: 'action' }, { kind: 'k1' }, v)).toEqual({ supportType: 'action' });
  });

  it("nextCode: picking a category keeps a kind that belongs to it, clears one that doesn't", () => {
    expect(nextCode({ supportType: 'question', category: 'c1', subtype: 'k1' }, { category: 'c1' }, v))
      .toEqual({ supportType: 'question', category: 'c1', subtype: 'k1' });
    expect(nextCode({ supportType: 'question', subtype: 'k1' }, { category: 'c1' }, v))
      .toEqual({ supportType: 'question', category: 'c1', subtype: 'k1' });
    expect(nextCode({ supportType: 'question', category: 'c1', subtype: 'k1' }, { category: 'c2' }, v))
      .toEqual({ supportType: 'question', category: 'c2' });
    // A kind the vocabulary doesn't know has no category, so it is cleared.
    expect(nextCode({ supportType: 'question', subtype: 'ghost' }, { category: 'c1' }, v))
      .toEqual({ supportType: 'question', category: 'c1' });
  });

  it('nextCode: picking a kind sets its category', () => {
    expect(nextCode({ supportType: 'question' }, { kind: 'k2' }, v))
      .toEqual({ supportType: 'question', category: 'c2', subtype: 'k2' });
    expect(nextCode({ supportType: 'question', category: 'c1', subtype: 'k1' }, { kind: 'k2' }, v))
      .toEqual({ supportType: 'question', category: 'c2', subtype: 'k2' });
    // A kind with no category leaves the category as is.
    expect(nextCode({ supportType: 'question', category: 'c1' }, { kind: 'kNone' }, v))
      .toEqual({ supportType: 'question', category: 'c1', subtype: 'kNone' });
  });

  it('nextCode: clearing the kind keeps the category (category-only code)', () => {
    expect(nextCode({ supportType: 'question', category: 'c1', subtype: 'k1' }, { kind: null }, v))
      .toEqual({ supportType: 'question', category: 'c1' });
  });

  it('nextCode: clearing the category clears the kind', () => {
    expect(nextCode({ supportType: 'question', category: 'c1', subtype: 'k1' }, { category: null }, v))
      .toEqual({ supportType: 'question' });
  });
});

describe('effectiveCategory', () => {
  it("is the kind's category when the kind has one, else the stored category", () => {
    expect(effectiveCategory({ supportType: 'question', category: 'c2', subtype: 'k1' }, v)).toBe('c1');
    expect(effectiveCategory({ supportType: 'question', category: 'c2', subtype: 'kNone' }, v)).toBe('c2');
    expect(effectiveCategory({ supportType: 'question', category: 'c2' }, v)).toBe('c2');
    expect(effectiveCategory({ supportType: 'question' }, v)).toBeUndefined();
    expect(effectiveCategory({ supportType: 'action', category: 'c1' }, v)).toBeUndefined();
  });
});

describe('choice lists', () => {
  it('kindChoices without a category groups by category label', () => {
    expect(kindChoices(v, 'question', undefined)).toEqual([
      { value: '', label: '—' },
      { value: 'k1', label: 'Kind One', group: 'Cat One' },
      { value: 'k3', label: 'Kind Three', group: 'Cat One' },
      { value: 'k2', label: 'Kind Two', group: 'Cat Two' },
      { value: 'kNone', label: 'Loose', group: '' },
    ]);
  });

  it('kindChoices with a category lists only its kinds', () => {
    expect(kindChoices(v, 'question', 'c1')).toEqual([
      { value: '', label: '—' },
      { value: 'k1', label: 'Kind One' },
      { value: 'k3', label: 'Kind Three' },
    ]);
    expect(kindChoices(v, 'other', 'c3')).toEqual([
      { value: '', label: '—' },
      { value: 'o1', label: 'Other One' },
    ]);
  });

  it('categoryChoices lists the active categories of the type', () => {
    expect(categoryChoices(v, 'question')).toEqual([
      { value: '', label: '—' },
      { value: 'c1', label: 'Cat One' },
      { value: 'c2', label: 'Cat Two' },
    ]);
  });

  it('choices append a retired current value with "(retired)"', () => {
    expect(kindChoices(v, 'question', 'c1', 'kOld').at(-1)).toEqual({ value: 'kOld', label: 'Old Kind (retired)' });
    expect(categoryChoices(v, 'question', 'cOld').at(-1)).toEqual({ value: 'cOld', label: 'Old Cat (retired)' });
  });

  it('choices append a missing or mistyped current value', () => {
    expect(kindChoices(v, 'question', undefined, 'ghost').at(-1)).toEqual({ value: 'ghost', label: 'ghost (not in codebook)' });
    expect(kindChoices(v, 'question', undefined, 'o1').at(-1)).toEqual({ value: 'o1', label: 'Other One (type mismatch)' });
    expect(categoryChoices(v, 'question', 'gone').at(-1)).toEqual({ value: 'gone', label: 'gone (not in codebook)' });
    expect(categoryChoices(v, 'question', 'c3').at(-1)).toEqual({ value: 'c3', label: 'Cat Three (type mismatch)' });
  });

  it('a current value already listed is not appended again', () => {
    expect(kindChoices(v, 'question', 'c1', 'k1')).toHaveLength(3);
    expect(categoryChoices(v, 'question', 'c2')).toHaveLength(3);
  });

  it('no categories → category step hidden', () => {
    const sc = {
      argumentTypes: {}, supportTypes: {},
      subtypes: {
        action: [],
        question: [{ id: 'q1', label: 'Q One' }, { id: 'q2', label: 'Q Two' }],
        other: [{ id: 'displays', label: 'Displays' }],
      },
    } as unknown as StyleConfig;
    const plain = vocabularyFromStyleConfig(sc);
    expect(hasCategories(plain, 'question')).toBe(false);
    expect(hasCategories(plain, 'other')).toBe(false);
    expect(kindChoices(plain, 'question', undefined)).toEqual([
      { value: '', label: '—' },
      { value: 'q1', label: 'Q One', group: '' },
      { value: 'q2', label: 'Q Two', group: '' },
    ]);
    expect(hasCategories(v, 'question')).toBe(true);
  });
});

describe('vocabulary sources', () => {
  it('vocabularyFromStyleConfig reads categories, kinds, and retired flags', () => {
    const sc = {
      argumentTypes: {}, supportTypes: {},
      subtypes: {
        action: [{ id: 'a', label: 'A' }],
        question: [{ id: 'q1', label: 'Q One', category: 'Cat One' }],
        other: [{ id: 'o1', label: 'O One', retired: true }],
      },
      categories: [{ id: 'c1', label: 'Cat One', type: 'question', kindIds: ['q1'] }],
    } as unknown as StyleConfig;
    expect(vocabularyFromStyleConfig(sc)).toEqual({
      categories: [{ id: 'c1', label: 'Cat One', type: 'question' }],
      kinds: [
        { id: 'q1', label: 'Q One', type: 'question', categoryId: 'c1', retired: false },
        { id: 'o1', label: 'O One', type: 'other', retired: true },
      ],
    });
  });

  it('vocabularyFromStyleConfig of the codebook mirror equals vocabularyFromCodebook', () => {
    const cb: Codebook = {
      groupId: 1,
      categories: [
        { id: 'c1', label: 'One', type: 'question', status: 'active', position: 0 },
        { id: 'c2', label: 'Two', type: 'other', status: 'retired', position: 1 },
      ],
      kinds: [
        { id: 'k1', label: 'K1', category: 'One', categoryId: 'c1', type: 'question', status: 'retired', mergedInto: 'k2', position: 0 },
        { id: 'k2', label: 'K2', category: 'One', categoryId: 'c1', type: 'question', status: 'active', position: 1 },
        { id: 'o1', label: 'O1', category: 'Two', categoryId: 'c2', type: 'other', status: 'active', position: 2 },
      ],
    };
    const empty = { argumentTypes: {}, supportTypes: {}, subtypes: { action: [], question: [], other: [] } } as unknown as StyleConfig;
    const fromMirror = vocabularyFromStyleConfig(mirrorIntoStyleConfig(empty, cb));
    const fromCodebook = vocabularyFromCodebook(cb);
    expect(fromMirror.categories).toEqual(fromCodebook.categories);
    const byId = (v: typeof fromMirror) => [...v.kinds].sort((a, b) => a.id.localeCompare(b.id));
    expect(byId(fromMirror)).toEqual(byId(fromCodebook));
  });

  it('vocabularyFromCodebook orders by position and treats merged kinds as retired', () => {
    const cb: Codebook = {
      groupId: 1,
      categories: [
        { id: 'c2', label: 'Two', type: 'other', status: 'retired', position: 1 },
        { id: 'c1', label: 'One', type: 'question', status: 'active', position: 0 },
      ],
      kinds: [
        { id: 'k2', label: 'K2', category: 'One', categoryId: 'c1', type: 'question', status: 'active', position: 1 },
        { id: 'k1', label: 'K1', category: 'One', categoryId: 'c1', type: 'question', status: 'retired', mergedInto: 'k2', position: 0 },
      ],
    };
    expect(vocabularyFromCodebook(cb)).toEqual({
      categories: [
        { id: 'c1', label: 'One', type: 'question' },
        { id: 'c2', label: 'Two', type: 'other', retired: true },
      ],
      kinds: [
        { id: 'k1', label: 'K2', type: 'question', categoryId: 'c1', retired: true },
        { id: 'k2', label: 'K2', type: 'question', categoryId: 'c1', retired: false },
      ],
    });
  });
});

describe('groupOptions', () => {
  it('groups consecutive kinds by category and keeps ungrouped options flat', () => {
    const out = groupOptions(kindChoices(v, 'question', undefined, 'gone'));
    expect(out).toEqual([
      { value: '', label: '—' },
      { group: 'Cat One', options: [
        { value: 'k1', label: 'Kind One', group: 'Cat One' },
        { value: 'k3', label: 'Kind Three', group: 'Cat One' },
      ] },
      { group: 'Cat Two', options: [{ value: 'k2', label: 'Kind Two', group: 'Cat Two' }] },
      { group: '(no category)', options: [{ value: 'kNone', label: 'Loose', group: '' }] },
      { value: 'gone', label: 'gone (not in codebook)' },
    ]);
  });

  it('stays flat when no kind has a category', () => {
    const flat: Vocabulary = {
      categories: [],
      kinds: [{ id: 'a', label: 'A', type: 'other', retired: false }],
    };
    expect(groupOptions(kindChoices(flat, 'other', undefined))).toEqual([
      { value: '', label: '—' },
      { value: 'a', label: 'A', group: '' },
    ]);
  });
});
