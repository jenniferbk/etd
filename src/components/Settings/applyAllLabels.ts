// Text for Element styles → "Apply to every diagram in the group…".

const diagrams = (n: number) => `${n} ${n === 1 ? 'diagram' : 'diagrams'}`;

export function applyAllMessage(count: number, group: string): string {
  return `Apply these element styles to all ${diagrams(count)} in ${group}? `
    + "Each diagram gets a History version labeled 'Element styles applied'. Kind styles and the codebook are not changed.";
}

export function appliedMessage({ updated, skipped }: { updated: number; skipped: number }): string {
  return `Updated ${diagrams(updated)}${skipped > 0 ? ` (${skipped} already matched)` : ''}.`;
}
