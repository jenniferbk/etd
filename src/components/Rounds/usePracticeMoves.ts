// The practice-round comparison for the coding copy on the canvas: null
// unless this diagram is being coded in a practice round and the other
// coders' codes for it have been fetched.
import { useMemo } from 'react';
import { useAuthStore } from '../../api/authStore';
import type { ReviewMove } from '../../rounds/agreement';
import { useCodingStore } from '../../rounds/codingSync';
import { practiceMoves } from '../../rounds/practiceAgreement';
import { usePracticeCodes } from '../../rounds/practiceCodes';
import { useCloudStore } from '../../store/cloudStore';
import { useCodebookStore } from '../../store/codebookStore';
import { useDiagramStore } from '../../store';
import { useDiagramMode, useOpenRoundContext } from '../../store/roundStore';
import type { Codebook } from '../../data/types';

export interface PracticeView {
  moves: ReviewMove[];
  byId: Map<string, ReviewMove>;
  myId: number;
  codebook: Codebook | null;
}

export function usePracticeMoves(): PracticeView | null {
  const mode = useDiagramMode();
  const practice = useOpenRoundContext()?.current?.practice ?? false;
  const diagramId = useCloudStore((s) => s.diagramId);
  const groupId = useCloudStore((s) => s.groupId);
  const codebook = useCodebookStore((s) => (groupId === null ? null : (s.byGroup[groupId] ?? null)));
  const myId = useAuthStore((s) => s.user?.id ?? null);
  const elements = useDiagramStore((s) => s.elements);
  const meta = useCodingStore((s) => s.meta);
  const { diagramId: followed, coders, byMove, loaded } = usePracticeCodes();

  return useMemo(() => {
    if (mode !== 'coding' || !practice || myId === null || !loaded || followed === null || followed !== diagramId) return null;
    const moves = practiceMoves(elements, myId, meta, coders, byMove, codebook);
    return { moves, byId: new Map(moves.map((m) => [m.moveId, m])), myId, codebook };
  }, [mode, practice, myId, loaded, followed, diagramId, elements, meta, coders, byMove, codebook]);
}
