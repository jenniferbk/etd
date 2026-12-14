import { ApiError } from './client';

// Server messages → plain language for non-technical researchers.
// Unmapped ApiError messages pass through verbatim; they are already
// human-readable JSON error strings from our own server.
const MESSAGE_MAP: Record<string, string> = {
  'invalid or expired invite':
    'That invite link has already been used or expired — ask your group admin for a new one.',
  'invalid or expired reset token':
    'That reset link has already been used or expired — ask your group admin for a new one.',
  'invalid email or password':
    "That email and password don't match — try again, or ask your group admin to reset your password.",
  'only the creator or a group admin can delete a diagram':
    'Only the person who created this diagram or a group admin can delete it.',
  'this diagram is in the trash':
    'This diagram was moved to the trash. Restore it from the Trash tab to keep working on it.',
  'only a group admin can permanently delete a diagram':
    'Only a group admin can permanently delete a diagram.',
  'review has started': 'Review has started for this diagram, so codes can no longer change.',
  'not a coder in this round': "You aren't a coder for this diagram in this round.",
  'changed again': 'This changed again since you looked. Look at the new version, then click Checked.',
};

// Exact message from server/src/rounds/lock.ts; the body names the round.
const LOCK_ERROR = 'diagram is locked for coding';
// Exact message from server/src/routes/diagrams.ts (an archived diagram is read-only).
const ARCHIVED_ERROR = 'diagram is archived';
const ARCHIVED_MESSAGE = 'This diagram is archived and read-only. Unarchive it to edit.';

/** The server refused a write because the diagram is locked for coding or
 *  archived (400 on /live/ops, 423 on every other write path). Either way
 *  this tab's round context (which carries both) is stale. */
export function isLockError(err: unknown): boolean {
  return err instanceof ApiError && (err.message === LOCK_ERROR || err.message === ARCHIVED_ERROR);
}

function lockMessage(body: unknown): string {
  const roundName = (body as { roundName?: unknown } | undefined)?.roundName;
  return typeof roundName === 'string' && roundName
    ? `This diagram is locked for coding (${roundName}).`
    : 'This diagram is locked for coding.';
}

export function friendlyError(
  err: unknown,
  fallback = 'Something went wrong — please try again.',
): string {
  if (err instanceof ApiError) {
    if (err.message === ARCHIVED_ERROR) return ARCHIVED_MESSAGE;
    if (isLockError(err)) return lockMessage(err.body);
    return MESSAGE_MAP[err.message] ?? err.message;
  }
  if (err instanceof TypeError) {
    // fetch() rejects with TypeError on network failure
    return "Can't reach the server — check your connection (and the VPN, if you're off campus).";
  }
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}
