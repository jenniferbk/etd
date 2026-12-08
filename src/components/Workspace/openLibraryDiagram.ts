import { api } from '../../api/client';
import { friendlyError } from '../../api/friendlyError';
import { getMyCodes, type LayerCode, type RoundContext } from '../../api/rounds';
import type { CloudDiagram } from '../../api/types';
import { stopLiveSession } from '../../live/liveSession';
import type { LiveDoc } from '../../live/ops';
import { overlayCodes } from '../../rounds/coding';
import { settleCoding, useCodingStore } from '../../rounds/codingSync';
import { modeFor } from '../../rounds/modes';
import { useCloudStore } from '../../store/cloudStore';
import { useDiagramStore } from '../../store';
import { takeViewReview, useRoundStore } from '../../store/roundStore';
import { useToastStore } from '../../store/toastStore';
import type { AnalyticNote, Connection, DiagramElement, EpisodeFields, StyleConfig, Transcript } from '../../types';

let opening = 0;

/** An open is under way: the round context may already belong to the diagram
 *  being opened while the canvas still shows the previous one. */
export const isOpeningDiagram = (): boolean => opening > 0;

/** Load a library diagram onto the canvas and switch to it. Every way of
 *  opening a library diagram comes through here, so an assigned coder always
 *  lands in their coding copy (spec §3.5). `viewMaster` opens a coder's
 *  diagram on the master instead ("View master"). A finalized review chosen
 *  with setViewReview just before ("View review") opens read-only; any other
 *  open shows the master. Resolves false (after a toast, or when the user
 *  chose to stay) when it wasn't opened. */
export async function openLibraryDiagram(id: number, opts: { viewMaster?: boolean } = {}): Promise<boolean> {
  opening += 1;
  const viewReview = takeViewReview();
  const viewReviewRoundId = viewReview.keep ? useRoundStore.getState().viewReviewRoundId : null;
  let landed = false;
  try {
    // A coding copy on the canvas sends its pending codes first.
    if (!(await settleCoding())) return false;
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
    // Until the new document reaches the canvas, any failure (the context, the
    // coder's codes, stopping the live session) puts the round store back as it
    // was, so the diagram still on the canvas keeps its own context and mode:
    // a coder left on the master under a coding banner would have every code
    // they pick silently dropped.
    const rounds = useRoundStore.getState();
    const prev = { context: rounds.context, diagramId: rounds.diagramId, viewMaster: rounds.viewMaster };
    let context: RoundContext | null | undefined;
    let codes: LayerCode[] | null = null;
    let doc = snap as unknown as LiveDoc;
    let coding: RoundContext['current'] = null;
    try {
      rounds.setViewMaster(opts.viewMaster ?? false);
      useRoundStore.setState({ viewReviewRoundId });
      context = await rounds.loadContext(id);
      const after = useRoundStore.getState();
      coding = modeFor(context, after.viewMaster, after.viewReviewRoundId) === 'coding' ? context!.current! : null;
      // The coding copy: the master with only this coder's codes, and no notes.
      if (coding) {
        codes = await getMyCodes(coding.roundId, id);
        doc = overlayCodes(doc, codes);
      }
      // A live session on the canvas stops, and finishes sending its own
      // edits, before a different document is loaded (switching between the
      // master and a coding copy of one diagram included).
      await stopLiveSession();
    } catch (err) {
      // Only undo what this open wrote: a later loadContext (another open, a
      // poll) has the newer word. A failed loadContext wrote only viewMaster.
      const now = useRoundStore.getState();
      if (context === undefined) now.setViewMaster(prev.viewMaster);
      else if (now.diagramId === id && now.context === context) useRoundStore.setState(prev);
      throw err;
    }
    landed = true;
    // From here to setCloudTarget nothing awaits, so the canvas never shows
    // one diagram under another's mode.
    useCodingStore.getState().stop();
    // Coming from another group's diagram: drop that target first, so its
    // codebook mirror doesn't write the old group's kinds into this diagram.
    const current = useCloudStore.getState().groupId;
    if (current !== null && current !== d.groupId) useCloudStore.getState().clearCloudTarget();
    // Prefer the diagrams-table title over the snapshot's embedded name:
    // PATCH-renaming a diagram (DiagramCard) updates only the title column,
    // not the snapshot, so snap.name goes stale on rename until the next
    // content save. d.title is always current.
    useDiagramStore.getState().loadDiagram(
      doc.elements as unknown as DiagramElement[],
      doc.connections as unknown as Connection[],
      d.title,
      (doc.transcript ?? null) as Transcript | null,
      doc.styleConfig as StyleConfig | undefined,
      (doc.notes ?? []) as unknown as AnalyticNote[],
      doc.episode as EpisodeFields | undefined,
    );
    useCloudStore.getState().setCloudTarget(d.id, d.groupId, d.currentVersionId);
    if (coding && codes) {
      // Undo can't step back past the copy into the master's codes.
      useDiagramStore.temporal.getState().clear();
      useCloudStore.getState().setHistoryOpen(false);
      useDiagramStore.getState().setNotesPanelOpen(false);
      useCodingStore.getState().start(coding.roundId, id, codes);
    }
    useCloudStore.getState().setView('canvas');
    return true;
  } catch (err) {
    useToastStore.getState().addToast('error', friendlyError(err));
    return false;
  } finally {
    // A diagram that never reached the canvas leaves the review choice as it
    // was, unless a later open has changed it since.
    if (!landed && useRoundStore.getState().viewReviewRoundId === viewReviewRoundId) {
      useRoundStore.setState({ viewReviewRoundId: viewReview.previous });
    }
    opening -= 1;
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
  // A finalized review on the canvas: opening the diagram shows the master.
  if (useRoundStore.getState().viewReviewRoundId !== null) return false;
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
