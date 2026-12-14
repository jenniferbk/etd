// Text for Element styles → "Apply to every diagram in the group…".

const diagrams = (n: number) => `${n} ${n === 1 ? 'diagram' : 'diagrams'}`;

export function applyAllMessage(count: number, group: string): string {
  return `Apply these element styles to all ${diagrams(count)} in ${group}? `
    + "Each diagram gets a History version labeled 'Element styles applied'. Kind styles and the codebook are not changed.";
}

export interface ApplyAllResult {
  updated: number;
  skipped: number;
  failed?: { diagramId: number; title: string; error: string }[];
}

export function appliedMessage({ updated, skipped, failed = [] }: ApplyAllResult): string {
  const done = `Updated ${diagrams(updated)}${skipped > 0 ? ` (${skipped} already matched)` : ''}.`;
  if (failed.length === 0) return done;
  return `${done} Couldn't update ${failed.map((f) => f.title).join(', ')}. `
    + 'Apply again to retry; diagrams already updated are skipped.';
}
