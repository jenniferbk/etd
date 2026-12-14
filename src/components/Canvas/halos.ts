// Cluster halos for the canvas: the clusters around the selection and around
// a support being dragged. Pure, so the canvas can memoise it.
import { isArgumentElement, isSupportElement, type DiagramElement } from '../../types';
import { computeCluster, type Cluster } from '../../utils/clusters';
import { dropLinkCandidates } from '../../utils/containers';

export type Halos = Map<string, { cluster: Cluster; mode: 'drag' | 'select' }>;

export function computeHalos(
  elements: DiagramElement[],
  selectedIds: readonly string[],
  draggingSupportId: string | null,
  draggingSupportPos: { x: number; y: number } | null,
  layoutOnly: boolean,
): Halos {
  const map: Halos = new Map();
  // Each cluster is computed at most once, and which arguments' clusters hold
  // a support is worked out once: recomputing every argument's cluster for
  // each selected support took about a second on a 600-element select-all.
  const byId = new Map(elements.map((e) => [e.id, e]));
  const clusters = new Map<string, Cluster | null>();
  const clusterOf = (argId: string): Cluster | null => {
    if (!clusters.has(argId)) clusters.set(argId, computeCluster(elements, argId));
    return clusters.get(argId)!;
  };
  let holders: Map<string, string[]> | null = null;
  const holdersOf = (supportId: string): string[] => {
    if (!holders) {
      holders = new Map();
      for (const el of elements) {
        if (!isArgumentElement(el)) continue;
        for (const s of clusterOf(el.id)?.supports ?? []) {
          const list = holders.get(s.id) ?? [];
          list.push(el.id);
          holders.set(s.id, list);
        }
      }
    }
    return holders.get(supportId) ?? [];
  };

  // 1. Selection halos.
  for (const selId of selectedIds) {
    const sel = byId.get(selId);
    if (!sel) continue;
    if (isArgumentElement(sel)) {
      const c = clusterOf(sel.id);
      if (c) map.set(sel.id, { cluster: c, mode: 'select' });
    } else if (isSupportElement(sel)) {
      if (sel.associatedWith) {
        const c = clusterOf(sel.associatedWith);
        if (c && !map.has(sel.associatedWith)) {
          map.set(sel.associatedWith, { cluster: c, mode: 'select' });
        }
      }
      for (const argId of holdersOf(sel.id)) {
        if (map.has(argId)) continue;
        const c = clusterOf(argId);
        if (c) map.set(argId, { cluster: c, mode: 'select' });
      }
    }
  }

  // 2. Sticky-link halo: linked support being dragged.
  if (draggingSupportId) {
    const dragSup = elements.find((e) => e.id === draggingSupportId);
    if (dragSup && isSupportElement(dragSup) && dragSup.associatedWith) {
      const c = clusterOf(dragSup.associatedWith);
      if (c && !map.has(dragSup.associatedWith)) {
        map.set(dragSup.associatedWith, { cluster: c, mode: 'select' });
      }
    }
  }

  // 3. Drag halos: unlinked support being dragged → preview every argument
  //    whose cluster the support's current position would join (single BFS).
  if (draggingSupportId && draggingSupportPos && !layoutOnly) {
    const dragSup = elements.find((e) => e.id === draggingSupportId);
    if (dragSup && isSupportElement(dragSup) && !dragSup.associatedWith) {
      // Same candidates as handleSupportDragEnd, so the preview never
      // promises a link to a container the drop would not make.
      const dragArgIds = dropLinkCandidates(elements, draggingSupportId, draggingSupportPos);
      for (const argId of dragArgIds) {
        // Drag mode wins over select mode on tie.
        const c = clusterOf(argId);
        if (c) map.set(argId, { cluster: c, mode: 'drag' });
      }
    }
  }

  return map;
}
