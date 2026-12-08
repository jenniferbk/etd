import { describe, expect, it } from 'vitest';
import type { Op } from '../liveOps.js';
import { docViolation, opViolation, statusViolation } from './lock.js';

const allowed = (op: Op) => expect(opViolation(op)).toBeNull();
const refused = (op: Op) => expect(opViolation(op)).toBeTypeOf('string');

describe('opViolation (while locked)', () => {
  it('allows any op on notes', () => {
    allowed({ t: 'put', c: 'notes', value: { id: 'n1', text: 'hi' } });
    allowed({ t: 'patch', c: 'notes', id: 'n1', fields: { text: 'changed' } });
    allowed({ t: 'del', c: 'notes', id: 'n1' });
    allowed({ t: 'order', c: 'notes', ids: ['n2', 'n1'] });
  });

  it('allows an element patch of position, size, and imageSettings only', () => {
    allowed({ t: 'patch', c: 'elements', id: 'e', fields: { position: { x: 1, y: 2 } } });
    allowed({ t: 'patch', c: 'elements', id: 'e', fields: { size: { width: 10, height: 20 } } });
    allowed({ t: 'patch', c: 'elements', id: 'e', fields: { imageSettings: { scale: 2 } } });
    allowed({ t: 'patch', c: 'elements', id: 'e', fields: { position: { x: 1, y: 2 }, size: { width: 1, height: 1 }, imageSettings: null } });
  });

  it('refuses an element patch that touches any other field', () => {
    refused({ t: 'patch', c: 'elements', id: 'e', fields: { content: 'typo fixed' } });
    refused({ t: 'patch', c: 'elements', id: 'e', fields: { supportType: 'question' } });
    refused({ t: 'patch', c: 'elements', id: 'e', fields: { position: { x: 1, y: 2 }, speaker: 'T' } });
  });

  it('allows a connection patch of waypoints, fromAnchor, and toAnchor only', () => {
    allowed({ t: 'patch', c: 'connections', id: 'k', fields: { waypoints: [{ x: 1, y: 1 }] } });
    allowed({ t: 'patch', c: 'connections', id: 'k', fields: { fromAnchor: 'top', toAnchor: null } });
  });

  it('refuses a connection patch that touches any other field', () => {
    refused({ t: 'patch', c: 'connections', id: 'k', fields: { to: 'other' } });
    refused({ t: 'patch', c: 'connections', id: 'k', fields: { waypoints: [], type: 'rebuttal' } });
    // Layout field names of the other collection don't count.
    refused({ t: 'patch', c: 'connections', id: 'k', fields: { position: { x: 1, y: 1 } } });
    refused({ t: 'patch', c: 'elements', id: 'e', fields: { waypoints: [] } });
  });

  it('refuses put and del on elements and connections', () => {
    refused({ t: 'put', c: 'elements', value: { id: 'e', type: 'support' } });
    refused({ t: 'del', c: 'elements', id: 'e' });
    refused({ t: 'put', c: 'connections', value: { id: 'k', from: 'a', to: 'b' } });
    refused({ t: 'del', c: 'connections', id: 'k' });
  });

  it('allows order on elements and connections', () => {
    allowed({ t: 'order', c: 'elements', ids: ['b', 'a'] });
    allowed({ t: 'order', c: 'connections', ids: ['k2', 'k1'] });
  });

  it('allows set of name, styleConfig, transcript, and version', () => {
    allowed({ t: 'set', k: 'name', value: 'Renamed' });
    allowed({ t: 'set', k: 'styleConfig', value: { fontSize: 12 } });
    allowed({ t: 'set', k: 'transcript', value: { lines: [] } });
    allowed({ t: 'set', k: 'version', value: '1.9' });
  });

  it('allows set episode without status or with status vetted', () => {
    allowed({ t: 'set', k: 'episode', value: { discipline: 'x' } });
    allowed({ t: 'set', k: 'episode', value: { status: 'vetted', discipline: 'x' } });
  });

  it('refuses set episode that would change or clear the status', () => {
    refused({ t: 'set', k: 'episode', value: null });
    refused({ t: 'set', k: 'episode', value: [] });
    refused({ t: 'set', k: 'episode', value: 'vetted' });
    refused({ t: 'set', k: 'episode', value: { status: null } });
    refused({ t: 'set', k: 'episode', value: { status: 'not vetted' } });
  });
});

describe('statusViolation (any open round, locked or not)', () => {
  it('flags only episode sets that would leave vetted', () => {
    expect(statusViolation({ t: 'set', k: 'episode', value: { discipline: 'x' } })).toBe(false);
    expect(statusViolation({ t: 'set', k: 'episode', value: { status: 'vetted' } })).toBe(false);
    expect(statusViolation({ t: 'set', k: 'episode', value: null })).toBe(true);
    expect(statusViolation({ t: 'set', k: 'episode', value: [] })).toBe(true);
    expect(statusViolation({ t: 'set', k: 'episode', value: { status: null } })).toBe(true);
    expect(statusViolation({ t: 'set', k: 'episode', value: { status: 'not vetted' } })).toBe(true);
  });

  it('ignores content ops (the content rule is separate)', () => {
    expect(statusViolation({ t: 'put', c: 'elements', value: { id: 'e' } })).toBe(false);
    expect(statusViolation({ t: 'del', c: 'connections', id: 'k' })).toBe(false);
    expect(statusViolation({ t: 'set', k: 'name', value: null })).toBe(false);
  });

  it('checks a whole document: its status must be vetted', () => {
    expect(statusViolation({ elements: [], episode: { status: 'vetted', discipline: 'x' } })).toBe(false);
    expect(statusViolation({ elements: [], episode: { status: 'not vetted' } })).toBe(true);
    expect(statusViolation({ elements: [], episode: { discipline: 'x' } })).toBe(true);
    expect(statusViolation({ elements: [] })).toBe(true);
  });
});

describe('docViolation (while locked)', () => {
  const before = {
    name: 'D', version: '1.9',
    episode: { status: 'vetted', discipline: 'math' },
    elements: [
      { id: 'a', type: 'claim', content: 'A', position: { x: 0, y: 0 }, size: { width: 10, height: 10 } },
      { id: 'm1', type: 'support', supportType: 'action', content: 'Move', position: { x: 5, y: 5 }, size: { width: 10, height: 10 } },
    ],
    connections: [{ id: 'k', from: 'm1', to: 'a', type: 'support', waypoints: [] }],
    notes: [{ id: 'n', text: 'note' }],
  };
  const clone = () => JSON.parse(JSON.stringify(before)) as typeof before & Record<string, unknown>;

  it('an identical document → null', () => {
    expect(docViolation(before, clone())).toBeNull();
  });

  it('a layout-only change → null', () => {
    const after = clone();
    after.elements[0].position = { x: 100, y: 200 };
    after.elements[1].size = { width: 30, height: 40 };
    (after.elements[1] as Record<string, unknown>).imageSettings = { scale: 2 };
    after.connections[0].waypoints = [{ x: 1, y: 1 }] as never;
    (after.connections[0] as Record<string, unknown>).fromAnchor = 'top';
    after.elements.reverse();
    expect(docViolation(before, after)).toBeNull();
  });

  it('notes, name, and episode fields other than Status may change → null', () => {
    const after = clone();
    after.notes = [];
    after.name = 'Renamed';
    after.episode = { status: 'vetted', discipline: 'science' };
    after.transcript = { lines: [] };
    expect(docViolation(before, after)).toBeNull();
  });

  it('a text change → violation', () => {
    const after = clone();
    after.elements[1].content = 'Move (typo fixed)';
    expect(docViolation(before, after)).toBeTypeOf('string');
  });

  it('a changed code on a move → violation', () => {
    const after = clone();
    after.elements[1].supportType = 'question';
    expect(docViolation(before, after)).toBeTypeOf('string');
  });

  it('an added element → violation', () => {
    const after = clone();
    after.elements.push({ id: 'm2', type: 'support', supportType: 'action', content: 'New', position: { x: 0, y: 0 }, size: { width: 1, height: 1 } });
    expect(docViolation(before, after)).toBeTypeOf('string');
  });

  it('a deleted element or connection → violation', () => {
    const noMove = clone();
    noMove.elements = noMove.elements.filter((e) => e.id !== 'm1');
    expect(docViolation(before, noMove)).toBeTypeOf('string');
    const noArrow = clone();
    noArrow.connections = [];
    expect(docViolation(before, noArrow)).toBeTypeOf('string');
  });

  it('a changed connection end → violation', () => {
    const after = clone();
    after.connections[0].to = 'm1';
    expect(docViolation(before, after)).toBeTypeOf('string');
  });

  it('status changed away from vetted → violation', () => {
    const notVetted = clone();
    notVetted.episode = { status: 'not vetted', discipline: 'math' };
    expect(docViolation(before, notVetted)).toBeTypeOf('string');
    const noEpisode = clone();
    delete (noEpisode as Record<string, unknown>).episode;
    expect(docViolation(before, noEpisode)).toBeTypeOf('string');
  });

  it('null and missing fields are the same', () => {
    const after = clone();
    (after.elements[0] as Record<string, unknown>).speaker = null;
    expect(docViolation(before, after)).toBeNull();
  });
});
