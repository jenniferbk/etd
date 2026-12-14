// Text for archiving a diagram (docs/superpowers/specs/2026-12-14-archive-design.md).

export function archiveMessage(title: string): string {
  return `Archive ${title}? It leaves the Diagrams list, the Data view and exports, and becomes read-only. `
    + 'Anyone in the group can unarchive it from the Archive tab.';
}
