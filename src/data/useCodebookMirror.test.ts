import { beforeEach, describe, expect, it } from 'vitest';
import { mirrorAllowed } from './useCodebookMirror';
import { useCloudStore } from '../store/cloudStore';
import { useRoundStore } from '../store/roundStore';

describe('mirrorAllowed', () => {
  beforeEach(() => useCloudStore.getState().setCloudTarget(5, 1, 1));

  it('mirrors the codebook into an open library diagram of the group', () => {
    useRoundStore.setState({ context: { current: null, lastFinalized: null, currentVersionId: 1 }, diagramId: 5 });
    expect(mirrorAllowed(1)).toBe(true);
    expect(mirrorAllowed(2)).toBe(false);
  });

  it('never writes into an archived diagram (read-only; the write would be refused)', () => {
    useRoundStore.setState({ context: { current: null, lastFinalized: null, currentVersionId: 1, archived: true }, diagramId: 5 });
    expect(mirrorAllowed(1)).toBe(false);
  });
});
