// The coder's master change marks for the diagram on the canvas: null unless
// it's their coding copy and the marks for it have loaded.
import { useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { MasterChange } from '../../api/rounds';
import type { DiagramMode } from '../../rounds/modes';
import { useMasterChanges } from '../../rounds/masterChanges';
import { useCloudStore } from '../../store/cloudStore';
import { useDiagramMode } from '../../store/roundStore';

export interface ChangeMarks {
  changes: MasterChange[];
  byId: Map<string, MasterChange>;
}

export function visibleMarks(
  mode: DiagramMode,
  state: { diagramId: number | null; changes: MasterChange[]; byId: Map<string, MasterChange>; loaded: boolean },
  diagramId: number | null,
): ChangeMarks | null {
  if (mode !== 'coding' || !state.loaded || state.diagramId === null || state.diagramId !== diagramId) return null;
  return { changes: state.changes, byId: state.byId };
}

export function useChangeMarks(): ChangeMarks | null {
  const mode = useDiagramMode();
  const diagramId = useCloudStore((s) => s.diagramId);
  const state = useMasterChanges(useShallow((s) => ({
    diagramId: s.diagramId, changes: s.changes, byId: s.byId, loaded: s.loaded,
  })));
  return useMemo(() => visibleMarks(mode, state, diagramId), [mode, state, diagramId]);
}
