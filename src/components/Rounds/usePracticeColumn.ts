// The coding copy's Data view column for a practice round: each other
// coder's code for the moves on a row. undefined outside a practice round.
import { useMemo } from 'react';
import { vocabularyFromCodebook, vocabularyFromStyleConfig } from '../../data/vocabulary';
import { othersCellText } from '../../rounds/practiceAgreement';
import { useDiagramStore } from '../../store';
import type { ExtraColumn } from '../DataView/DataGrid';
import { usePracticeMoves } from './usePracticeMoves';

export function usePracticeColumn(): ExtraColumn | undefined {
  const practice = usePracticeMoves();
  const styleConfig = useDiagramStore((s) => s.styleConfig);
  return useMemo(() => {
    if (!practice) return undefined;
    const vocab = practice.codebook ? vocabularyFromCodebook(practice.codebook) : vocabularyFromStyleConfig(styleConfig);
    return {
      group: 'Practice',
      header: 'Others',
      width: 260,
      cell: (row) => othersCellText(row, practice.byId, practice.myId, vocab),
    };
  }, [practice, styleConfig]);
}
