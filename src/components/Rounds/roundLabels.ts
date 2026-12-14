import type { DiagramRoundState, RoundDiagram, RoundDiagramCoder, RoundSummary } from '../../api/rounds';
import type { GroupMember } from '../../api/types';

// Pure text and selection logic for the Rounds, round progress and My coding
// pages (kept out of the .tsx files so it can be tested without a DOM).

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** A coder's progress on one diagram; never shows their codes. */
export function coderStatusLabel(c: RoundDiagramCoder, total: number): string {
  if (c.submitted) return 'submitted';
  if (c.coded === 0) return 'not started';
  return `in progress · ${c.coded} of ${total}`;
}

export const STATE_LABELS: Record<DiagramRoundState, string> = {
  coding: 'Coding',
  review: 'In review',
  finalized: 'Finalized',
  removed: 'Removed',
};

/** "N diagrams · M coders": diagrams still in the round, coders not removed. */
export function roundCountsLabel(round: RoundSummary): string {
  const diagrams = round.diagrams.filter((d) => d.state !== 'removed').length;
  const coders = round.coders.filter((c) => !c.removed).length;
  return `${plural(diagrams, 'diagram', 'diagrams')} · ${plural(coders, 'coder', 'coders')}`;
}

/** Every coder of the diagram has submitted (Start review is highlighted). */
export function everyoneSubmitted(d: RoundDiagram): boolean {
  return d.coders.length > 0 && d.coders.every((c) => c.submitted);
}

/** Display names of the diagram's coders who haven't submitted. */
export function unsubmittedNames(d: RoundDiagram, round: RoundSummary): string[] {
  const names = new Map(round.coders.map((c) => [c.userId, c.displayName]));
  return d.coders.filter((c) => !c.submitted).map((c) => names.get(c.userId) ?? `User ${c.userId}`);
}

export function startReviewMessage(title: string, notSubmitted: string[]): string {
  if (notSubmitted.length === 0) return `Start review for ${title}? Everyone's codes freeze.`;
  return `Not everyone has submitted (${notSubmitted.join(', ')}). Start review anyway? Their current codes will count and freeze.`;
}

/** The coding banner in a practice round. */
export function practiceCodingText(roundName: string): string {
  return `Practice round "${roundName}": everyone's codes are visible to the group.`;
}

/** Back to coding's confirmation (undoes Start review). */
export function backToCodingMessage(title: string): string {
  return `Send ${title} back to coding? Everyone's codes stay and can be changed again. `
    + 'Submissions and consensus picks are cleared; discussion notes stay on the diagram.';
}

/** Finalize's confirmation; `uncoded` counts coded moves that end as Action. */
export function finalizeMessage(title: string, round: string, uncoded: number, practice = false): string {
  const message = `Finalize ${title}? Consensus codes are written into the diagram as one version `
    + `("${practice ? 'Practice consensus' : 'Consensus'}: ${round}") and the diagram unlocks.`;
  if (uncoded === 0) return message;
  const moves = uncoded === 1
    ? '1 responsive move has no consensus code'
    : `${uncoded} responsive moves have no consensus code`;
  return `${message}\n\n${moves} and will be left uncoded (Action).`;
}

export function reopenMessage(title: string): string {
  return `Reopen review for ${title}? The diagram locks again until you finalize.`;
}

export function uncodedSubmitMessage(uncoded: number): string {
  return uncoded === 1
    ? '1 responsive move is still uncoded. Submit anyway?'
    : `${uncoded} responsive moves are still uncoded. Submit anyway?`;
}

/** The header badge's text: the count, or "9+" above 9. */
export const badgeText = (n: number): string => (n > 9 ? '9+' : String(n));

/** Group members who can be added as coders: not active in the round
 *  (a removed coder can be added back). */
export function membersNotInRound(members: GroupMember[], round: RoundSummary): GroupMember[] {
  const active = new Set(round.coders.filter((c) => !c.removed).map((c) => c.userId));
  return members.filter((m) => !active.has(m.id));
}

/** A round can be deleted once no diagram is left in it (all removed, or none added). */
export function canDeleteRound(round: RoundSummary): boolean {
  return round.diagrams.every((d) => d.state === 'removed');
}

export function deleteRoundMessage(name: string): string {
  return `Delete ${name}? It has no diagrams left, so it disappears from the Rounds list. `
    + 'Its record (including any codes from removed diagrams) stays on the server.';
}
