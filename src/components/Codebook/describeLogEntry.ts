import type { CodebookLogEntry } from '../../api/codebook';
import type { Codebook, CodebookCategory, CodebookKind } from '../../data/types';

const FIELDS: (keyof CodebookKind)[] = ['label', 'category', 'type', 'status'];

function asKind(v: unknown): Partial<CodebookKind> | null {
  return v !== null && typeof v === 'object' ? (v as Partial<CodebookKind>) : null;
}
const asCategory = (v: unknown) => asKind(v) as Partial<CodebookCategory> | null;
const typeName = (t: unknown) => (t === 'question' ? 'Question' : t === 'other' ? 'Other' : undefined);

/** One log entry in words. Category entries carry the category id in kindId. */
export function describeEntry(e: CodebookLogEntry, cb: Codebook | undefined): string {
  const before = asKind(e.before);
  const after = asKind(e.after);
  const labelOf = (id: string | undefined) =>
    cb?.kinds.find((k) => k.id === id)?.label ?? id ?? 'unknown';
  const name = after?.label ?? before?.label ?? labelOf(e.kindId ?? undefined);
  switch (e.action) {
    case 'addCategory': {
      const cat = asCategory(e.after);
      const type = typeName(cat?.type);
      return `Added category “${cat?.label ?? categoryLabelOf(e, cb)}”${type ? ` (${type})` : ''}`;
    }
    case 'updateCategory': {
      const was = asCategory(e.before);
      const now = asCategory(e.after);
      const oldLabel = was?.label ?? categoryLabelOf(e, cb);
      const newLabel = now?.label ?? oldLabel;
      const parts: string[] = [];
      if (oldLabel !== newLabel) parts.push(`Renamed category “${oldLabel}” → “${newLabel}”`);
      if (was?.status !== now?.status) {
        if (now?.status === 'retired') parts.push(`Retired category “${newLabel}”`);
        if (now?.status === 'active') parts.push(`Restored category “${newLabel}”`);
      }
      return parts.join('; ') || `Changed category “${newLabel}” (no change)`;
    }
    case 'add':
      return `Added “${name}”${after?.category ? ` in ${after.category}` : ''}`;
    case 'merge':
      return `Merged “${name}” into “${labelOf(after?.mergedInto)}”`;
    case 'update': {
      const changes = FIELDS.filter((f) => before?.[f] !== after?.[f])
        .map((f) => `${f}: ${String(before?.[f])} → ${String(after?.[f])}`);
      return `Changed “${before?.label ?? name}” (${changes.join('; ') || 'no change'})`;
    }
    default: {
      const n = (e.after as { kinds?: unknown[] } | null)?.kinds?.length;
      return `Set up the codebook${n === undefined ? '' : ` with ${n} kind${n === 1 ? '' : 's'}`}`;
    }
  }
}

function categoryLabelOf(e: CodebookLogEntry, cb: Codebook | undefined): string {
  return cb?.categories.find((c) => c.id === e.kindId)?.label ?? e.kindId ?? 'unknown';
}
