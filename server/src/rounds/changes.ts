// Master change marks (spec 2026-12-14-master-change-marks-design.md): what
// counts as a change to a master element, and each coder's marks. Layout
// (position, size, waypoints, where on an arrow) never counts, nor do a
// move's coded fields, which in a coding copy are the coder's own codes.

export interface Fingerprint {
  text: string;
  label: string;
  image: boolean;
  speaker: string;
  contributor: string;
  time: string;
  kind: string;
  attached: string;
}

/** What a coder last checked for an element: its fingerprint, or its removal. */
export type Reference = Fingerprint | { removed: true };

export type ChangeAspect = 'text' | 'speaker' | 'time' | 'kind' | 'attached';

export interface Change {
  elementId: string;
  status: 'new' | 'changed' | 'removed';
  aspects: ChangeAspect[];
  before: Fingerprint | null;
  after: Fingerprint | null;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const obj = (v: unknown): Record<string, unknown> =>
  v !== null && typeof v === 'object' ? (v as Record<string, unknown>) : {};

/** Fingerprints of every element (with a string id) in a snapshot. */
export function fingerprintsOf(snapshot: unknown): Record<string, Fingerprint> {
  const s = obj(snapshot);
  const elements = Array.isArray(s.elements) ? s.elements : [];
  const connections = Array.isArray(s.connections) ? s.connections : [];
  const links = new Map<string, string[]>();
  const link = (id: string, entry: string) => {
    const list = links.get(id);
    if (list) list.push(entry);
    else links.set(id, [entry]);
  };
  for (const raw of connections) {
    const c = obj(raw);
    const from = str(c.from);
    const to = typeof c.to === 'string' ? c.to : `arrow:${str(obj(c.to).connectionId)}`;
    const type = str(c.type);
    if (from) link(from, `out:${type}:${to}`);
    if (typeof c.to === 'string' && c.to) link(c.to, `in:${type}:${from}`);
  }
  const out: Record<string, Fingerprint> = {};
  for (const raw of elements) {
    const el = obj(raw);
    if (typeof el.id !== 'string') continue;
    const attribution = obj(el.attribution);
    const attachedTo = obj(el.attachedTo);
    out[el.id] = {
      text: str(el.content),
      label: str(el.label),
      image: typeof el.image === 'string' && el.image !== '',
      speaker: str(attribution.speaker),
      contributor: str(el.contributor),
      time: str(attribution.timestamp),
      kind: el.type === 'argument' ? `argument:${str(el.argumentType)}` : str(el.type),
      attached: [
        `with:${str(el.associatedWith)}`,
        `on:${str(attachedTo.connectionId)}`,
        `in:${str(el.containerId)}`,
        ...(links.get(el.id) ?? []).sort(),
      ].join('|'),
    };
  }
  return out;
}

/** Which aspects differ between two fingerprints, in a fixed order. */
export function aspectsChanged(a: Fingerprint, b: Fingerprint): ChangeAspect[] {
  const aspects: ChangeAspect[] = [];
  if (a.text !== b.text || a.label !== b.label || a.image !== b.image) aspects.push('text');
  if (a.speaker !== b.speaker || a.contributor !== b.contributor) aspects.push('speaker');
  if (a.time !== b.time) aspects.push('time');
  if (a.kind !== b.kind) aspects.push('kind');
  if (a.attached !== b.attached) aspects.push('attached');
  return aspects;
}

const isRemoved = (r: Reference | undefined): r is { removed: true } =>
  r !== undefined && (r as { removed?: unknown }).removed === true;

/** A coder's marks: the settled master against what they last checked, or
 *  else their starting point. Sorted by element id. */
export function compareChanges(
  baseline: Record<string, Fingerprint>,
  checks: Record<string, Reference>,
  settled: Record<string, Fingerprint>,
): Change[] {
  const ids = new Set([...Object.keys(baseline), ...Object.keys(checks), ...Object.keys(settled)]);
  const changes: Change[] = [];
  for (const elementId of [...ids].sort()) {
    const reference: Reference | undefined = checks[elementId] ?? baseline[elementId];
    const now = settled[elementId];
    if (now) {
      if (reference === undefined || isRemoved(reference)) {
        changes.push({ elementId, status: 'new', aspects: [], before: null, after: now });
        continue;
      }
      const aspects = aspectsChanged(reference, now);
      if (aspects.length > 0) changes.push({ elementId, status: 'changed', aspects, before: reference, after: now });
    } else if (reference !== undefined && !isRemoved(reference)) {
      changes.push({ elementId, status: 'removed', aspects: [], before: reference, after: null });
    }
  }
  return changes;
}
