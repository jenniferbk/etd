import { describe, expect, it } from 'vitest';
import { appliedMessage, applyAllMessage } from './applyAllLabels';

describe('Apply to every diagram labels', () => {
  it('the confirmation names the count and the group', () => {
    expect(applyAllMessage(12, 'COMS')).toBe(
      "Apply these element styles to all 12 diagrams in COMS? Each diagram gets a History version labeled 'Element styles applied'. Kind styles and the codebook are not changed.",
    );
    expect(applyAllMessage(1, 'COMS')).toContain('all 1 diagram in COMS?');
  });

  it('the result toast', () => {
    expect(appliedMessage({ updated: 11, skipped: 1 })).toBe('Updated 11 diagrams (1 already matched).');
    expect(appliedMessage({ updated: 1, skipped: 0 })).toBe('Updated 1 diagram.');
    expect(appliedMessage({ updated: 9, skipped: 0, failed: [{ diagramId: 4, title: 'Ep 4', error: 'x' }] })).toBe(
      "Updated 9 diagrams. Couldn't update Ep 4. Apply again to retry; diagrams already updated are skipped.",
    );
  });
});
