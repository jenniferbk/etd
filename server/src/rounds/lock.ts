// The coding lock (spec §3.4). While a diagram is in an open round its
// content is locked: only layout, notes, and episode fields other than Status
// may change. "Unlock to fix" lifts the content rule, never the Status rule:
// a diagram in an open round stays vetted. Every diagram write path checks
// here before it applies anything.
import type { Db } from '../db.js';
import type { LiveRooms } from '../live.js';
import { toLiveDoc, type Op } from '../liveOps.js';
import { currentSnapshot, isVetted, openRoundFor } from './db.js';

export const LOCK_ERROR = 'diagram is locked for coding';

/** The refusal body every write path sends (400 on /live/ops, 423 elsewhere). */
export function lockBody(roundName: string, diagramId: number, title: string) {
  return { error: LOCK_ERROR, roundName, diagramId, title };
}

/** Fields that only place things on the canvas; they may change while locked. */
const LAYOUT_FIELDS: Record<'elements' | 'connections', ReadonlySet<string>> = {
  elements: new Set(['position', 'size', 'imageSettings']),
  connections: new Set(['waypoints', 'fromAnchor', 'toAnchor']),
};

/** The diagram's open round when its content is locked (open, not unlocked to fix). */
export function lockFor(db: Db, diagramId: number): { roundName: string } | null {
  const open = openRoundFor(db, diagramId);
  return open && open.unlockedAt === null ? { roundName: open.roundName } : null;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function isOp(v: unknown): v is Op {
  return isPlainObject(v) && typeof v.t === 'string' && ('c' in v || 'k' in v);
}

/**
 * Whether a change would take the diagram's episode Status away from
 * 'vetted'. For an op: a `set episode` whose value isn't a plain object (null
 * or an array clears the whole episode) or carries any status but 'vetted'
 * (a null status deletes it). For a whole document: its status isn't 'vetted'.
 */
export function statusViolation(change: Op | unknown): boolean {
  if (!isOp(change)) return !isVetted(change);
  if (change.t !== 'set' || change.k !== 'episode') return false;
  const value = change.value;
  if (!isPlainObject(value)) return true;
  return Object.prototype.hasOwnProperty.call(value, 'status') && value.status !== 'vetted';
}

/** Why an op may not be applied to a locked diagram, or null when it may. */
export function opViolation(op: Op): string | null {
  if (op.t === 'set') {
    return statusViolation(op) ? 'episode status must stay vetted' : null;
  }
  if (op.c === 'notes' || op.t === 'order') return null;
  if (op.t === 'patch') {
    const layout = LAYOUT_FIELDS[op.c];
    const content = Object.keys(op.fields).filter((k) => !layout.has(k));
    return content.length === 0 ? null : `changes ${op.c} content (${content.join(', ')})`;
  }
  return op.t === 'put' ? `adds or replaces ${op.c}` : `deletes ${op.c}`;
}

/** Deep JSON equality where a null or missing field counts as absent. */
function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((x, i) => sameJson(x, b[i]));
  }
  if (!isPlainObject(a) || !isPlainObject(b)) return false;
  const keys = (o: Record<string, unknown>) => Object.keys(o).filter((k) => o[k] != null);
  const ak = keys(a);
  if (ak.length !== keys(b).length) return false;
  return ak.every((k) => sameJson(a[k], b[k]));
}

function withoutLayout(entity: Record<string, unknown>, layout: ReadonlySet<string>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(entity).filter(([k]) => !layout.has(k)));
}

/**
 * Why replacing the document `before` with `after` is not allowed while
 * locked, or null when it is. Elements and connections are compared by id
 * with layout fields removed (order may change); Status may not leave
 * 'vetted'. Notes, name, transcript, and other episode fields may change.
 */
export function docViolation(before: unknown, after: unknown): string | null {
  const b = toLiveDoc(before);
  const a = toLiveDoc(after);
  for (const c of ['elements', 'connections'] as const) {
    const layout = LAYOUT_FIELDS[c];
    if (a[c].length !== b[c].length) return `changes the ${c}`;
    const prev = new Map(b[c].map((x) => [x.id, x]));
    for (const x of a[c]) {
      const old = prev.get(x.id);
      if (!old) return `changes the ${c}`;
      prev.delete(x.id); // a repeated id is a change too
      if (!sameJson(withoutLayout(old, layout), withoutLayout(x, layout))) return `changes ${c} content (${x.id})`;
    }
  }
  if (isVetted(before) && statusViolation(after)) return 'episode status must stay vetted';
  return null;
}

/** The open round's name when these ops may not be applied to the diagram
 *  now, else null. Locked: content and Status rules; unlocked to fix: Status. */
export function opsRefusedBy(db: Db, diagramId: number, ops: readonly Op[]): string | null {
  const open = openRoundFor(db, diagramId);
  if (!open) return null;
  const locked = open.unlockedAt === null;
  const refused = ops.some((op) => (locked ? opViolation(op) !== null : statusViolation(op)));
  return refused ? open.roundName : null;
}

/** The open round's name when the diagram's current document may not be
 *  replaced by `after` now, else null (same rules as opsRefusedBy). */
export function docRefusedBy(db: Db, live: LiveRooms, diagramId: number, after: unknown): string | null {
  const open = openRoundFor(db, diagramId);
  if (!open) return null;
  const before = currentSnapshot(db, live, diagramId);
  const refused = open.unlockedAt === null
    ? docViolation(before, after) !== null
    : isVetted(before) && statusViolation(after);
  return refused ? open.roundName : null;
}
