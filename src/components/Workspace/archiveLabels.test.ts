import { describe, expect, it } from 'vitest';
import { archiveMessage } from './archiveLabels';

describe('archiveMessage', () => {
  it('names the diagram and says what archiving does', () => {
    expect(archiveMessage('Y1_4M_Ava_Day2_Triangle_v1')).toBe(
      'Archive Y1_4M_Ava_Day2_Triangle_v1? It leaves the Diagrams list, the Data view and exports, and becomes read-only. '
      + 'Anyone in the group can unarchive it from the Archive tab.',
    );
  });
});
