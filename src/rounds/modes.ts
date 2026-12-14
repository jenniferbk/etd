import type { RoundContext } from '../api/rounds';

/** Which view of a library diagram the user is in. */
export type DiagramMode = 'master' | 'coding' | 'review';

/** What the user may change in the diagram they have open. */
export type Permissions = { content: boolean; layout: boolean; codes: boolean; notes: boolean; status: boolean };

/** coding: an assigned coder before review starts (unless they chose View master).
 *  review: the diagram's review has started, or a finalized review opened from
 *  the round page (read-only). Otherwise the master. */
export function modeFor(ctx: RoundContext | null, viewMaster: boolean, viewReviewRoundId: number | null): DiagramMode {
  const current = ctx?.current ?? null;
  if (current?.state === 'coding' && current.isCoder && !viewMaster) return 'coding';
  // A viewed review whose round is now back in coding (Back to coding after a
  // reopen) is no longer a review: its codes are hidden again.
  const viewing = viewReviewRoundId !== null && !(current?.roundId === viewReviewRoundId && current.state === 'coding');
  if (current?.state === 'review' || viewing) return 'review';
  return 'master';
}

const ALL: Permissions = { content: true, layout: true, codes: true, notes: true, status: true };
const CODING: Permissions = { content: false, layout: false, codes: true, notes: false, status: false };
// The lock (spec §3.4): layout and analytic notes stay editable.
const LOCKED: Permissions = { content: false, layout: true, codes: false, notes: true, status: false };
// Unlocked to fix: everything but Status, which stays vetted while the round is open.
const UNLOCKED: Permissions = { content: true, layout: true, codes: true, notes: true, status: false };
// Archived: kept for the record, read-only until unarchived.
const NONE: Permissions = { content: false, layout: false, codes: false, notes: false, status: false };

/** coding → only the coder's own codes; an open round's locked diagram → layout
 *  and notes; unlocked to fix → everything except Status; no open round → everything. */
export function permissionsFor(mode: DiagramMode, ctx: RoundContext | null): Permissions {
  if (ctx?.archived) return NONE;
  if (mode === 'coding') return CODING;
  const current = ctx?.current ?? null;
  if (current === null) return ALL;
  return current.locked ? LOCKED : UNLOCKED;
}
