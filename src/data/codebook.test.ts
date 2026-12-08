import { describe, it, expect } from 'vitest';
import type { Codebook, CodebookCategory, CodebookKind } from './types';
import type { StyleConfig } from '../types/styleConfig';
import type { LiveDoc } from '../live/ops';
import {
  resolveKind, mirrorIntoStyleConfig, discoverKinds, findKindByLabel, activeKinds, unknownSubtypes, planCodebookAdditions,
  resolveCategory, activeCategories, findCategoryByLabel, resolveMoveCategory,
} from './codebook';

const kind = (o: Partial<CodebookKind> & { id: string }): CodebookKind => ({
  label: o.id, category: 'cat', categoryId: 'cat-id', type: 'question', status: 'active', position: 0, ...o,
});
const category = (o: Partial<CodebookCategory> & { id: string }): CodebookCategory => ({
  label: o.id, type: 'question', status: 'active', position: 0, ...o,
});
const cb = (kinds: CodebookKind[], categories: CodebookCategory[] = []): Codebook => ({ groupId: 1, kinds, categories });

const emptySc = (q: StyleConfig['subtypes']['question'] = [], o: StyleConfig['subtypes']['other'] = []): StyleConfig =>
  ({ argumentTypes: {}, supportTypes: {}, subtypes: { question: q, other: o, action: [{ id: 'a', label: 'A' }] } }) as unknown as StyleConfig;

const docWith = (question: { id: string; label: string }[], other: { id: string; label: string }[] = []): LiveDoc =>
  ({ name: 'd', elements: [], connections: [], notes: [], styleConfig: emptySc(question, other) });

describe('codebook', () => {
  it('resolveKind follows merge chain to final label and category', () => {
    const c = cb([
      kind({ id: 'a', label: 'A', category: 'c1', status: 'retired', mergedInto: 'b' }),
      kind({ id: 'b', label: 'B', category: 'c2', status: 'retired', mergedInto: 'c' }),
      kind({ id: 'c', label: 'C', category: 'c3' }),
    ]);
    expect(resolveKind(c, 'a')).toEqual({ id: 'c', label: 'C', category: 'c3', categoryId: 'cat-id', type: 'question', retired: false, missing: false });
  });

  it('resolveKind marks unknown id missing', () => {
    expect(resolveKind(cb([]), 'zzz')).toEqual({ id: 'zzz', label: 'zzz', category: '', categoryId: '', type: 'other', retired: false, missing: true });
  });

  it('activeKinds filters by type and status, ordered by position', () => {
    const c = cb([
      kind({ id: 'x', position: 2 }), kind({ id: 'y', position: 1 }),
      kind({ id: 'r', status: 'retired' }), kind({ id: 'o', type: 'other' }),
    ]);
    expect(activeKinds(c, 'question').map((k) => k.id)).toEqual(['y', 'x']);
  });

  it('mirrorIntoStyleConfig preserves style by id and marks retired', () => {
    const c = cb([
      kind({ id: 'displays', label: 'Displays', category: 'k', type: 'other' }),
      kind({ id: 'old', label: 'Old', category: 'k', type: 'other', status: 'retired' }),
      kind({ id: 'merged', label: 'Merged', category: 'k', type: 'other', status: 'retired', mergedInto: 'displays' }),
    ]);
    const sc = emptySc([], [{ id: 'displays', label: 'Displays', style: { borderShape: 'ellipse' } }]);
    const out = mirrorIntoStyleConfig(sc, c);
    expect(out.subtypes.other[0]).toEqual({ id: 'displays', label: 'Displays', category: 'k', style: { borderShape: 'ellipse' } });
    expect(out.subtypes.other[1].retired).toBe(true);
    expect(out.subtypes.other[2]).toMatchObject({ id: 'merged', label: 'Displays', retired: true });
    expect(out.subtypes.action).toBe(sc.subtypes.action);
  });

  it('mirrorIntoStyleConfig returns same reference when unchanged', () => {
    const c = cb([kind({ id: 'q1', label: 'Q1', category: 'k' })]);
    const once = mirrorIntoStyleConfig(emptySc(), c);
    expect(mirrorIntoStyleConfig(once, c)).toBe(once);
  });

  it('mirrorIntoStyleConfig keeps question/other entries the codebook does not know yet', () => {
    const c = cb([kind({ id: 'q1', label: 'Q1', category: 'k' })]);
    const custom = { id: 'custom', label: 'Custom', style: { borderShape: 'ellipse' } };
    const otherCustom = { id: 'oc', label: 'Other custom' };
    const sc = emptySc([{ id: 'q1', label: 'old' }, custom], [otherCustom]);
    const out = mirrorIntoStyleConfig(sc, c);
    expect(out.subtypes.question).toEqual([{ id: 'q1', label: 'Q1', category: 'k' }, custom]);
    expect(out.subtypes.other).toEqual([otherCustom]);
    expect(mirrorIntoStyleConfig(out, c)).toBe(out);
  });

  it('discoverKinds dedupes by id keeping most common label', () => {
    const docs = [
      docWith([{ id: 'a', label: 'Why' }]),
      docWith([{ id: 'a', label: 'Why?' }], [{ id: 'o', label: 'Other' }]),
      docWith([{ id: 'a', label: 'Why?' }]),
    ];
    expect(discoverKinds(docs)).toEqual([
      { id: 'a', label: 'Why?', type: 'question' },
      { id: 'o', label: 'Other', type: 'other' },
    ]);
  });

  it('unknownSubtypes returns discovered kinds not in the codebook', () => {
    const docs = [docWith([{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }])];
    expect(unknownSubtypes(docs, cb([kind({ id: 'a' })])).map((k) => k.id)).toEqual(['b']);
  });

  it('findKindByLabel ignores case and whitespace, skips merged', () => {
    const c = cb([
      kind({ id: 'a', label: 'Why' }),
      kind({ id: 'm', label: 'Gone', status: 'retired', mergedInto: 'a' }),
      kind({ id: 'r', label: 'Retired', status: 'retired', type: 'other' }),
    ]);
    expect(findKindByLabel(c, '  wHy ')?.id).toBe('a');
    expect(findKindByLabel(c, 'gone')).toBeUndefined();
    expect(findKindByLabel(c, 'retired')?.id).toBe('r');
    expect(findKindByLabel(c, 'retired', 'question')).toBeUndefined();
  });

  describe('categories', () => {
    // Two question categories and one other; a kind in each question category.
    const cats = [
      category({ id: 'elicit', label: 'Elicit', position: 1 }),
      category({ id: 'probe', label: 'Probe', position: 0 }),
      category({ id: 'old', label: 'Old', status: 'retired', position: 2 }),
      category({ id: 'disp', label: 'Displays', type: 'other', position: 3 }),
    ];
    const kinds = [
      kind({ id: 'why', label: 'Why', category: 'Probe', categoryId: 'probe' }),
      kind({ id: 'what', label: 'What', category: 'Elicit', categoryId: 'elicit' }),
    ];

    it('resolveCategory returns the category, flagging retired; unknown ids come back missing', () => {
      const c = cb(kinds, cats);
      expect(resolveCategory(c, 'probe')).toEqual({ id: 'probe', label: 'Probe', type: 'question', retired: false, missing: false });
      expect(resolveCategory(c, 'old')).toMatchObject({ id: 'old', retired: true, missing: false });
      expect(resolveCategory(c, 'nope')).toEqual({ id: 'nope', label: 'nope', type: 'other', retired: false, missing: true });
    });

    it('resolveMoveCategory: kind\'s category wins over a stored category', () => {
      expect(resolveMoveCategory(cb(kinds, cats), { subtype: 'why', category: 'elicit' })?.id).toBe('probe');
    });

    it('resolveMoveCategory: category-only move returns its stored category', () => {
      expect(resolveMoveCategory(cb(kinds, cats), { category: 'elicit' })).toEqual(
        { id: 'elicit', label: 'Elicit', type: 'question', retired: false, missing: false },
      );
      expect(resolveMoveCategory(cb(kinds, cats), {})).toBeUndefined();
    });

    it('resolveMoveCategory: old move with kind and no category resolves from the kind', () => {
      expect(resolveMoveCategory(cb(kinds, cats), { subtype: 'what' })).toEqual(
        { id: 'elicit', label: 'Elicit', type: 'question', retired: false, missing: false },
      );
    });

    it('resolveMoveCategory: after a kind is moved to another category, its moves follow', () => {
      const move = { subtype: 'why', category: 'probe' };
      expect(resolveMoveCategory(cb(kinds, cats), move)?.id).toBe('probe');
      const moved = kinds.map((k) => (k.id === 'why' ? { ...k, category: 'Elicit', categoryId: 'elicit' } : k));
      expect(resolveMoveCategory(cb(moved, cats), move)?.label).toBe('Elicit');
    });

    it('resolveMoveCategory: merged kind resolves to the survivor\'s category', () => {
      const c = cb([...kinds, kind({ id: 'how', label: 'How', category: 'Old', categoryId: 'old', status: 'retired', mergedInto: 'what' })], cats);
      expect(resolveMoveCategory(c, { subtype: 'how', category: 'old' })?.id).toBe('elicit');
    });

    it('activeCategories excludes retired and sorts by position', () => {
      const c = cb(kinds, cats);
      expect(activeCategories(c, 'question').map((x) => x.id)).toEqual(['probe', 'elicit']);
      expect(activeCategories(c, 'other').map((x) => x.id)).toEqual(['disp']);
    });

    it('findCategoryByLabel ignores case and whitespace and filters by type', () => {
      const c = cb(kinds, cats);
      expect(findCategoryByLabel(c, '  pRoBe ')?.id).toBe('probe');
      expect(findCategoryByLabel(c, 'old')?.id).toBe('old');
      expect(findCategoryByLabel(c, 'displays', 'question')).toBeUndefined();
      expect(findCategoryByLabel(c, 'displays', 'other')?.id).toBe('disp');
    });

    it('mirrorIntoStyleConfig writes categories with their kind ids (not on subtypes), and returns the same object when unchanged', () => {
      const c = cb(kinds, cats);
      const out = mirrorIntoStyleConfig(emptySc(), c);
      expect(out.categories).toEqual([
        { id: 'probe', label: 'Probe', type: 'question', kindIds: ['why'] },
        { id: 'elicit', label: 'Elicit', type: 'question', kindIds: ['what'] },
        { id: 'old', label: 'Old', type: 'question', retired: true },
        { id: 'disp', label: 'Displays', type: 'other' },
      ]);
      // Subtypes keep the pre-1.11 shape, so an old tab's mirror agrees with ours.
      expect(out.subtypes.question).toEqual([
        { id: 'why', label: 'Why', category: 'Probe' },
        { id: 'what', label: 'What', category: 'Elicit' },
      ]);
      expect(mirrorIntoStyleConfig(out, c)).toBe(out);
      // A category rename alone is a change.
      const renamed = cb(kinds, cats.map((x) => (x.id === 'disp' ? { ...x, label: 'Shows' } : x)));
      const next = mirrorIntoStyleConfig(out, renamed);
      expect(next).not.toBe(out);
      expect(next.categories?.find((x) => x.id === 'disp')?.label).toBe('Shows');
    });

    it('mirrorIntoStyleConfig lists a merged kind under its final kind\'s category', () => {
      const c = cb([...kinds, kind({ id: 'how', label: 'How', category: 'Old', categoryId: 'old', status: 'retired', mergedInto: 'what' })], cats);
      const out = mirrorIntoStyleConfig(emptySc(), c);
      expect(out.categories?.find((x) => x.id === 'elicit')?.kindIds).toEqual(['what', 'how']);
      expect(out.categories?.find((x) => x.id === 'old')?.kindIds).toBeUndefined();
    });

    it('moving a kind to another category is a change to the category list', () => {
      const out = mirrorIntoStyleConfig(emptySc(), cb(kinds, cats));
      const moved = kinds.map((k) => (k.id === 'why' ? { ...k, category: 'Elicit', categoryId: 'elicit' } : k));
      const next = mirrorIntoStyleConfig(out, cb(moved, cats));
      expect(next).not.toBe(out);
      expect(next.categories?.find((x) => x.id === 'elicit')?.kindIds).toEqual(['why', 'what']);
      expect(next.categories?.find((x) => x.id === 'probe')?.kindIds).toBeUndefined();
    });
  });

  describe('planCodebookAdditions', () => {
    const q = (id: string, label: string) => ({ id, label, type: 'question' as const });

    it('init sends one kind per label and merges the other ids into it', () => {
      const plan = planCodebookAdditions(null, [q('aaaaaaaa-1', 'Why'), q('bbbbbbbb-2', 'Why'), q('c', 'Other')]);
      expect(plan.init.map((k) => k.id)).toEqual(['aaaaaaaa-1', 'c']);
      expect(plan.add).toEqual([q('bbbbbbbb-2', 'Why (bbbbbbbb)')]);
      expect(plan.mergeInto).toEqual([{ id: 'bbbbbbbb-2', into: 'aaaaaaaa-1' }]);
    });

    it('unknown whose label matches an existing kind is added disambiguated and merged', () => {
      const plan = planCodebookAdditions(cb([kind({ id: 'a', label: 'Why' })]), [q('a', 'Why'), q('newid-123456', 'Why')]);
      expect(plan.init).toEqual([]);
      expect(plan.add).toEqual([q('newid-123456', 'Why (newid-12)')]);
      expect(plan.mergeInto).toEqual([{ id: 'newid-123456', into: 'a' }]);
    });

    it('matches labels case-insensitively and ignoring whitespace', () => {
      const plan = planCodebookAdditions(cb([kind({ id: 'a', label: 'Why' })]), [q('b', '  wHY ')]);
      expect(plan.mergeInto).toEqual([{ id: 'b', into: 'a' }]);
    });

    it('a distinct unknown label is a plain add', () => {
      const plan = planCodebookAdditions(cb([kind({ id: 'a', label: 'Why' })]), [q('b', 'How')]);
      expect(plan).toEqual({ init: [], add: [q('b', 'How')], mergeInto: [] });
    });

    it('plans no merge when the same-label kind is retired', () => {
      const plan = planCodebookAdditions(cb([kind({ id: 'a', label: 'Why', status: 'retired' })]), [q('newid-123456', 'why')]);
      expect(plan.add).toEqual([q('newid-123456', 'why (newid-12)')]);
      expect(plan.mergeInto).toEqual([]);
    });

    it('empty label uses the id', () => {
      const plan = planCodebookAdditions(null, [q('xyz', '  ')]);
      expect(plan.init).toEqual([q('xyz', 'xyz')]);
    });
  });
});
