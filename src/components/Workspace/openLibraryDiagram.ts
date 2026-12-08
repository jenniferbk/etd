import { api } from '../../api/client';
import { friendlyError } from '../../api/friendlyError';
import type { CloudDiagram } from '../../api/types';
import { useCloudStore } from '../../store/cloudStore';
import { useDiagramStore } from '../../store';
import { useRoundStore } from '../../store/roundStore';
import { useToastStore } from '../../store/toastStore';
import type { AnalyticNote, Connection, DiagramElement, EpisodeFields, StyleConfig, Transcript } from '../../types';

/** Load a library diagram onto the canvas and switch to it. Resolves false
 *  (after a toast) when it couldn't be opened. */
export async function openLibraryDiagram(id: number): Promise<boolean> {
  try {
    const d = await api<CloudDiagram>(`/api/diagrams/${id}`);
    const snap = d.snapshot;
    if (!snap.elements || !snap.connections) {
      useToastStore.getState().addToast('error', 'That diagram looks corrupted — ask your group admin.');
      return false;
    }
    // Know the diagram's round (and so its mode) before any of it reaches the
    // canvas: an assigned coder lands in their coding copy, so no live session
    // and none of the master's codes may appear first. Opening a diagram always
    // starts in its own mode, even for a coder who chose View master before.
    // A context that can't be loaded refuses the open (the catch below toasts).
    const rounds = useRoundStore.getState();
    const prevViewMaster = rounds.viewMaster;
    rounds.setViewMaster(false);
    try {
      await rounds.loadContext(id);
    } catch (err) {
      useRoundStore.getState().setViewMaster(prevViewMaster);
      throw err;
    }
    // Coming from another group's diagram: drop that target first, so its
    // codebook mirror doesn't write the old group's kinds into this diagram.
    const current = useCloudStore.getState().groupId;
    if (current !== null && current !== d.groupId) useCloudStore.getState().clearCloudTarget();
    // Prefer the diagrams-table title over the snapshot's embedded name:
    // PATCH-renaming a diagram (DiagramCard) updates only the title column,
    // not the snapshot, so snap.name goes stale on rename until the next
    // content save. d.title is always current.
    useDiagramStore.getState().loadDiagram(
      snap.elements as DiagramElement[],
      snap.connections as Connection[],
      d.title,
      (snap.transcript ?? null) as Transcript | null,
      snap.styleConfig as StyleConfig | undefined,
      (snap.notes ?? []) as AnalyticNote[],
      snap.episode as EpisodeFields | undefined,
    );
    useCloudStore.getState().setCloudTarget(d.id, d.groupId, d.currentVersionId);
    useCloudStore.getState().setView('canvas');
    return true;
  } catch (err) {
    useToastStore.getState().addToast('error', friendlyError(err));
    return false;
  }
}

/** Whether a library diagram that is already on the canvas can simply be
 *  shown again (no refetch over local state): only when it is not being
 *  previewed and a freshly loaded round context shows no open round. The
 *  cached context can be stale (a round may have started while the user was
 *  elsewhere), so it is reloaded here; a context that can't be loaded means
 *  "no", and the caller goes through openLibraryDiagram, which re-checks. */
export async function canReuseOpenDiagram(id: number): Promise<boolean> {
  const cloud = useCloudStore.getState();
  if (cloud.diagramId !== id || cloud.preview !== null) return false;
  let context;
  try {
    context = await useRoundStore.getState().loadContext(id);
  } catch {
    return false;
  }
  if (context?.current != null) return false;
  const after = useCloudStore.getState();
  return after.diagramId === id && after.preview === null;
}
