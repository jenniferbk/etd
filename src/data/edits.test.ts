import { describe, it, expect } from 'vitest';
import { editsToOps, type CellEdit } from './edits';
import type { LiveDoc } from '../live/ops';

const doc = (elements: Array<Record<string, unknown> & { id: string }>, extra: Record<string, unknown> = {}): LiveDoc =>
  ({ name: 'Doc', elements, connections: [], notes: [], ...extra }) as LiveDoc;

const mv = (id: string, supportType: string, o: Record<string, unknown> = {}) =>
  ({ id, type: 'support', supportType, contributor: 'teacher', content: 'm', ...o });
const comp = (id: string, o: Record<string, unknown> = {}) =>
  ({ id, type: 'argument', argumentType: 'claim', contributor: 'student', content: 'c', ...o });

describe('editsToOps', () => {
  it('moveType then moveKind in one batch yields patch supportType then patch subtype', () => {
    const d = doc([mv('m1', 'action')]);
    const edits: CellEdit[] = [
      { kind: 'moveType', moveId: 'm1', supportType: 'question' },
      { kind: 'moveKind', moveId: 'm1', kindId: 'k1' },
    ];
    expect(editsToOps(edits, d)).toEqual([
      { t: 'patch', c: 'elements', id: 'm1', fields: { supportType: 'question', subtype: null, category: null } },
      { t: 'patch', c: 'elements', id: 'm1', fields: { subtype: 'k1' } },
    ]);
  });

  it('moveType clears category', () => {
    const d = doc([mv('m1', 'question', { category: 'c1', subtype: 'k1' })]);
    expect(editsToOps([{ kind: 'moveType', moveId: 'm1', supportType: 'other' }], d)).toEqual([
      { t: 'patch', c: 'elements', id: 'm1', fields: { supportType: 'other', subtype: null, category: null } },
    ]);
  });

  it('moveCategory with clearKind patches both', () => {
    const d = doc([mv('m1', 'question', { category: 'c1', subtype: 'k1' })]);
    expect(editsToOps([{ kind: 'moveCategory', moveId: 'm1', categoryId: 'c2', clearKind: true }], d)).toEqual([
      { t: 'patch', c: 'elements', id: 'm1', fields: { category: 'c2', subtype: null } },
    ]);
    expect(editsToOps([{ kind: 'moveCategory', moveId: 'm1', categoryId: null, clearKind: false }], d)).toEqual([
      { t: 'patch', c: 'elements', id: 'm1', fields: { category: null } },
    ]);
  });

  it('moveCategory on an action move gives no op', () => {
    const d = doc([mv('m1', 'action')]);
    expect(editsToOps([{ kind: 'moveCategory', moveId: 'm1', categoryId: 'c1', clearKind: false }], d)).toEqual([]);
    expect(editsToOps([{ kind: 'moveCategory', moveId: 'gone', categoryId: 'c1', clearKind: false }], d)).toEqual([]);
  });

  it('moveKind with categoryId patches category', () => {
    const d = doc([mv('m1', 'other')]);
    expect(editsToOps([{ kind: 'moveKind', moveId: 'm1', kindId: 'k2', categoryId: 'c2' }], d)).toEqual([
      { t: 'patch', c: 'elements', id: 'm1', fields: { subtype: 'k2', category: 'c2' } },
    ]);
    expect(editsToOps([{ kind: 'moveKind', moveId: 'm1', kindId: 'k2', categoryId: null }], d)).toEqual([
      { t: 'patch', c: 'elements', id: 'm1', fields: { subtype: 'k2', category: null } },
    ]);
  });

  it('untyped Type then Category in one batch lands category-only', () => {
    const d = doc([mv('m1', 'action')]);
    const edits: CellEdit[] = [
      { kind: 'moveType', moveId: 'm1', supportType: 'question' },
      { kind: 'moveCategory', moveId: 'm1', categoryId: 'c1', clearKind: false },
    ];
    expect(editsToOps(edits, d)).toEqual([
      { t: 'patch', c: 'elements', id: 'm1', fields: { supportType: 'question', subtype: null, category: null } },
      { t: 'patch', c: 'elements', id: 'm1', fields: { category: 'c1' } },
    ]);
  });

  it('moveKind on an action move yields no op', () => {
    const d = doc([mv('m1', 'action')]);
    expect(editsToOps([{ kind: 'moveKind', moveId: 'm1', kindId: 'k1' }], d)).toEqual([]);
  });

  it('moveKind null clears the subtype', () => {
    const d = doc([mv('m1', 'other', { subtype: 'k1' })]);
    expect(editsToOps([{ kind: 'moveKind', moveId: 'm1', kindId: null }], d)).toEqual([
      { t: 'patch', c: 'elements', id: 'm1', fields: { subtype: null } },
    ]);
  });

  it('episode null sends only that field as null', () => {
    const d = doc([], { episode: { status: 'vetted', sgwc: 'SG' } });
    expect(editsToOps([{ kind: 'episode', field: 'status', value: null }], d)).toEqual([
      { t: 'set', k: 'episode', value: { status: null } },
    ]);
  });

  it('episode edits send only the edited field, never the whole object', () => {
    const d = doc([], { episode: { status: 'vetted' } });
    const ops = editsToOps(
      [
        { kind: 'episode', field: 'discipline', value: 'math' },
        { kind: 'episode', field: 'clip', value: 'x' },
      ],
      d,
    );
    expect(ops).toEqual([
      { t: 'set', k: 'episode', value: { discipline: 'math' } },
      { t: 'set', k: 'episode', value: { clip: 'x' } },
    ]);
  });

  it('contributor implicit forces argumentType warrant, like the Properties panel', () => {
    const d = doc([comp('c1')]);
    expect(editsToOps([{ kind: 'contributor', elementId: 'c1', value: 'implicit' }], d)).toEqual([
      { t: 'patch', c: 'elements', id: 'c1', fields: { contributor: 'implicit', argumentType: 'warrant' } },
    ]);
  });

  it('part cannot change on an implicit element', () => {
    const d = doc([comp('c1', { contributor: 'implicit', argumentType: 'warrant' })]);
    expect(editsToOps([{ kind: 'part', elementId: 'c1', argumentType: 'claim' }], d)).toEqual([]);
  });

  it('part applies when the same batch also changes contributor away from implicit', () => {
    const d = doc([comp('c1', { contributor: 'implicit', argumentType: 'warrant' })]);
    const ops = editsToOps(
      [
        { kind: 'part', elementId: 'c1', argumentType: 'claim' },
        { kind: 'contributor', elementId: 'c1', value: 'student' },
      ],
      d,
    );
    expect(ops).toEqual([
      { t: 'patch', c: 'elements', id: 'c1', fields: { argumentType: 'claim' } },
      { t: 'patch', c: 'elements', id: 'c1', fields: { contributor: 'student' } },
    ]);
  });

  it('title sets name', () => {
    expect(editsToOps([{ kind: 'title', value: 'New' }], doc([]))).toEqual([{ t: 'set', k: 'name', value: 'New' }]);
  });

  it('attribution merges', () => {
    const d = doc([comp('a', { attribution: { speaker: 'Ana', timestamp: '1:00' } })]);
    expect(editsToOps([{ kind: 'attribution', elementId: 'a', field: 'timestamp', value: '2:00' }], d)).toEqual([
      { t: 'patch', c: 'elements', id: 'a', fields: { attribution: { speaker: 'Ana', timestamp: '2:00' } } },
    ]);
  });

  it('attribution on an element with none fills the other field with empty text', () => {
    const d = doc([comp('a')]);
    expect(editsToOps([{ kind: 'attribution', elementId: 'a', field: 'speaker', value: 'Bo' }], d)).toEqual([
      { t: 'patch', c: 'elements', id: 'a', fields: { attribution: { speaker: 'Bo', timestamp: '' } } },
    ]);
  });

  it('content, part and contributor patch the element', () => {
    const d = doc([comp('a')]);
    expect(
      editsToOps(
        [
          { kind: 'elementContent', elementId: 'a', value: 'hi' },
          { kind: 'part', elementId: 'a', argumentType: 'warrant' },
          { kind: 'contributor', elementId: 'a', value: 'teacher' },
        ],
        d,
      ),
    ).toEqual([
      { t: 'patch', c: 'elements', id: 'a', fields: { content: 'hi' } },
      { t: 'patch', c: 'elements', id: 'a', fields: { argumentType: 'warrant' } },
      { t: 'patch', c: 'elements', id: 'a', fields: { contributor: 'teacher' } },
    ]);
  });

  it('edits naming a missing element yield no op', () => {
    const d = doc([]);
    expect(
      editsToOps(
        [
          { kind: 'elementContent', elementId: 'zz', value: 'x' },
          { kind: 'attribution', elementId: 'zz', field: 'speaker', value: 'x' },
          { kind: 'moveType', moveId: 'zz', supportType: 'other' },
          { kind: 'moveKind', moveId: 'zz', kindId: 'k' },
        ],
        d,
      ),
    ).toEqual([]);
  });
});
