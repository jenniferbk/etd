import { describe, expect, it } from 'vitest';
import { ApiError } from './client';
import { friendlyError, isLockError } from './friendlyError';

describe('friendlyError', () => {
  it('maps the used/expired invite message', () => {
    expect(friendlyError(new ApiError(400, 'invalid or expired invite'))).toBe(
      'That invite link has already been used or expired — ask your group admin for a new one.',
    );
  });

  it('maps the used/expired reset-token message', () => {
    expect(friendlyError(new ApiError(400, 'invalid or expired reset token'))).toBe(
      'That reset link has already been used or expired — ask your group admin for a new one.',
    );
  });

  it('maps the wrong-password message', () => {
    expect(friendlyError(new ApiError(401, 'invalid email or password'))).toBe(
      "That email and password don't match — try again, or ask your group admin to reset your password.",
    );
  });

  it('maps the delete-permission message', () => {
    expect(friendlyError(new ApiError(403, 'only the creator or a group admin can delete a diagram'))).toBe(
      'Only the person who created this diagram or a group admin can delete it.',
    );
  });

  it('maps the coding lock, naming the round from the error body', () => {
    expect(friendlyError(new ApiError(423, 'diagram is locked for coding', {
      error: 'diagram is locked for coding', roundName: 'Week of Dec 7', diagramId: 2, title: 'Ep 1',
    }))).toBe('This diagram is locked for coding (Week of Dec 7).');
  });

  it('maps the coding lock without a round name', () => {
    expect(friendlyError(new ApiError(400, 'diagram is locked for coding'))).toBe(
      'This diagram is locked for coding.',
    );
  });

  it('recognizes a lock refusal by its message, whatever the status', () => {
    expect(isLockError(new ApiError(400, 'diagram is locked for coding'))).toBe(true);
    expect(isLockError(new ApiError(423, 'diagram is locked for coding'))).toBe(true);
    expect(isLockError(new ApiError(400, 'invalid ops'))).toBe(false);
    expect(isLockError(new TypeError('Failed to fetch'))).toBe(false);
  });

  it('maps an archived diagram refusal, and treats it like a lock so open tabs reload', () => {
    expect(friendlyError(new ApiError(423, 'diagram is archived'))).toBe(
      'This diagram is archived and read-only. Unarchive it to edit.',
    );
    expect(isLockError(new ApiError(400, 'diagram is archived'))).toBe(true);
  });

  it('maps the review-started and not-a-coder messages', () => {
    expect(friendlyError(new ApiError(409, 'review has started'))).toBe(
      'Review has started for this diagram, so codes can no longer change.',
    );
    expect(friendlyError(new ApiError(403, 'not a coder in this round'))).toBe(
      "You aren't a coder for this diagram in this round.",
    );
  });

  it('maps fetch network failures (TypeError) to a connection hint', () => {
    expect(friendlyError(new TypeError('Failed to fetch'))).toBe(
      "Can't reach the server — check your connection (and the VPN, if you're off campus).",
    );
  });

  it('passes through unmapped ApiError messages verbatim', () => {
    expect(friendlyError(new ApiError(404, 'diagram not found'))).toBe('diagram not found');
  });

  it('uses the fallback for unknown errors', () => {
    expect(friendlyError(42)).toBe('Something went wrong — please try again.');
    expect(friendlyError(new Error('boom'), 'custom fallback')).toBe('boom');
  });
});
