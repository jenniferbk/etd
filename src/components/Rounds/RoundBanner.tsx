import { useMemo, useState, type ReactNode } from 'react';
import { Archive, ChevronLeft, ChevronRight, Lock, LockOpen, PencilLine, Users } from 'lucide-react';
import { unarchiveDiagram } from '../../api/archive';
import { friendlyError } from '../../api/friendlyError';
import {
  backToCoding, finalizeDiagram, getReview, listRounds, relockDiagram, startReview, submitDiagram, unlockDiagram, unsubmitDiagram,
  type FinalCode, type RoundContext,
} from '../../api/rounds';
import { focusElement } from '../../data/focusElement';
import type { LiveDoc } from '../../live/ops';
import { reviewMoves, reviewSummary } from '../../rounds/agreement';
import { uncodedList, uncodedMoves } from '../../rounds/coding';
import { flushCoding, hasUnsavedCodes, useCodingStore, type CodingSaveState } from '../../rounds/codingSync';
import { finalCodes } from '../../rounds/finalize';
import { downloadRoundExport } from '../../rounds/roundExport';
import { useCloudStore } from '../../store/cloudStore';
import { useCodebookStore } from '../../store/codebookStore';
import { confirmAsync } from '../../store/confirmStore';
import { useDiagramStore } from '../../store';
import { useDiagramMode, useOpenRoundContext, useRoundStore } from '../../store/roundStore';
import { useToastStore } from '../../store/toastStore';
import { theme } from '../../utils/theme';
import { openLibraryDiagram } from '../Workspace/openLibraryDiagram';
import { disagreementOrder, stepDisagreement } from './reviewRows';
import { backToCodingMessage, finalizeMessage, practiceCodingText, startReviewMessage, uncheckedNames, uncodedSubmitMessage, unsubmittedNames } from './roundLabels';
import { ChangesButton } from './ChangesList';
import { useCanvasReview } from './useCanvasReview';
import { PracticeTag } from './PracticeTag';

const buttonClass =
  'px-3 py-1.5 text-sm font-medium rounded-lg transition-colors flex-shrink-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50 disabled:cursor-not-allowed';
const secondaryStyle = {
  backgroundColor: theme.button.secondary.bg,
  color: theme.button.secondary.text,
  border: `1px solid ${theme.button.secondary.border}`,
  outlineColor: theme.focus.ring,
};

/** Rendered under CanvasHeader for a library diagram in a coding round: the
 *  coder's coding copy (spec §3.5), the master's lock (spec §3.4) with Unlock
 *  to fix / Relock, or the review. */
export function RoundBanner() {
  const context = useOpenRoundContext();
  const mode = useDiagramMode();
  const viewMaster = useRoundStore((s) => s.viewMaster);
  const viewReviewRoundId = useRoundStore((s) => s.viewReviewRoundId);
  const diagramId = useCloudStore((s) => s.diagramId);
  const title = useDiagramStore((s) => s.diagramName);
  const [busy, setBusy] = useState(false);

  const current = context?.current ?? null;
  if (diagramId === null) return null;
  // Archived: read-only until unarchived (never in an open round). An old
  // round's review of it keeps its own banner (summary, Prev / Next, export).
  if (context?.archived && mode !== 'review') return <ArchivedBar diagramId={diagramId} title={title} />;
  if (mode === 'coding') {
    return current ? <CodingBar current={current} diagramId={diagramId} title={title} /> : null;
  }

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
      // The server also pushes a 'round' event to open sessions; reloading
      // here updates this tab even when its live session is reconnecting.
      await useRoundStore.getState().loadContext(diagramId);
    } catch (err) {
      useToastStore.getState().addToast('error', friendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleUnlock = async (roundId: number) => {
    const ok = await confirmAsync({
      title: 'Unlock to fix',
      message: `Unlock ${title} so anyone can fix it? Coders keep their codes.`,
      confirmLabel: 'Unlock',
    });
    if (ok) await run(() => unlockDiagram(roundId, diagramId));
  };

  // Spec §3.4: the lock, and who unlocked it, show in the open review too.
  const lockControls = (open: NonNullable<RoundContext['current']>) => (open.locked ? (
    <button onClick={() => void handleUnlock(open.roundId)} disabled={busy} className={buttonClass} style={secondaryStyle}>
      Unlock to fix
    </button>
  ) : (
    <button
      onClick={() => void run(() => relockDiagram(open.roundId, diagramId))}
      disabled={busy}
      className={buttonClass}
      style={secondaryStyle}
    >
      Relock
    </button>
  ));

  if (mode === 'review') {
    // The open review, unless a finalized one was opened from the round page.
    const open = current?.state === 'review' && (viewReviewRoundId === null || viewReviewRoundId === current.roundId)
      ? current
      : null;
    const finalized = context?.lastFinalized;
    const viewedFinalized = finalized && finalized.roundId === viewReviewRoundId ? finalized : null;
    const roundName = open?.roundName ?? viewedFinalized?.roundName ?? null;
    const practice = open?.practice ?? viewedFinalized?.practice ?? false;
    return (
      <ReviewBar roundName={roundName} practice={practice} open={open} diagramId={diagramId} title={title}>
        {open && lockControls(open)}
      </ReviewBar>
    );
  }

  if (!current) return null;

  // Task 6's confirmation: names whoever hasn't submitted. Once started, the
  // reloaded context opens the diagram in review mode.
  const handleStartReview = async () => {
    const gid = useCloudStore.getState().groupId;
    let message: string;
    try {
      const round = gid === null ? undefined : (await listRounds(gid)).find((r) => r.id === current.roundId);
      const d = round?.diagrams.find((x) => x.diagramId === diagramId);
      if (!round || !d) throw new Error('This round could not be found. Reload and try again.');
      message = startReviewMessage(title, unsubmittedNames(d, round), uncheckedNames(d, round));
    } catch (err) {
      useToastStore.getState().addToast('error', friendlyError(err));
      return;
    }
    const ok = await confirmAsync({ title: 'Start review', message, confirmLabel: 'Start review' });
    if (ok) await run(() => startReview(current.roundId, diagramId));
  };

  const startReviewButton = current.state === 'coding' && (
    <button onClick={() => void handleStartReview()} disabled={busy} className={buttonClass} style={secondaryStyle}>
      Start review
    </button>
  );

  // Reopened, not just switched: the coding copy is a different document.
  const backToCoding = current.isCoder && current.state === 'coding' && viewMaster && (
    <button
      onClick={() => void openLibraryDiagram(diagramId)}
      disabled={busy}
      className={buttonClass}
      style={secondaryStyle}
    >
      Back to my coding
    </button>
  );

  if (current.locked) {
    return (
      <Bar
        icon={<Lock size={16} style={{ color: theme.colors.warning, flexShrink: 0 }} aria-hidden />}
        message={`Locked for coding in "${current.roundName}".`}
        practice={current.practice}
      >
        {lockControls(current)}
        {startReviewButton}
        {backToCoding}
      </Bar>
    );
  }

  return (
    <Bar
      icon={<LockOpen size={16} style={{ color: theme.colors.warning, flexShrink: 0 }} aria-hidden />}
      message={unlockedText(current)}
      practice={current.practice}
    >
      {lockControls(current)}
      {startReviewButton}
      {backToCoding}
    </Bar>
  );
}

/** The banner text while a diagram in an open round is unlocked to fix. */
function unlockedText(current: NonNullable<RoundContext['current']>): string {
  return current.unlockedBy
    ? `Unlocked to fix by ${current.unlockedBy}. Coders keep their codes.`
    : 'Unlocked to fix. Coders keep their codes.';
}

/** Each move's final code, from a freshly fetched review (another tab may
 *  have changed a pick since this one's last refresh). */
async function freshFinalCodes(roundId: number, diagramId: number): Promise<{ codes: FinalCode[]; uncoded: number }> {
  const review = await getReview(roundId, diagramId);
  const groupId = useCloudStore.getState().groupId;
  const codebook = groupId === null ? null : (useCodebookStore.getState().byGroup[groupId] ?? null);
  // reviewMoves reads only the elements: the master's, on the canvas in review.
  const doc = { name: '', elements: useDiagramStore.getState().elements, connections: [], notes: [] } as unknown as LiveDoc;
  return finalCodes(reviewMoves(review, doc, codebook));
}

/** The review's banner: the summary; on the diagram Prev / Next, which pan
 *  to each disagreement in reading order (the table has its own); and, in
 *  the open review only, Finalize. */
function ReviewBar({ roundName, practice, open, diagramId, title, children }: {
  roundName: string | null;
  practice: boolean;
  /** The diagram's open review; null for a finalized review (read-only). */
  open: NonNullable<RoundContext['current']> | null;
  diagramId: number;
  title: string;
  /** Unlock to fix / Relock for the open review. */
  children?: ReactNode;
}) {
  const review = useCanvasReview();
  const onDiagram = useCloudStore((s) => s.canvasMode) === 'diagram';
  const elements = useDiagramStore((s) => s.elements);
  const order = useMemo(() => (review ? disagreementOrder(review.moves, elements) : []), [review, elements]);
  const summary = review ? reviewSummary(review.moves) : null;
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const name = roundName ?? review?.review.roundName ?? null;
  const groupId = useCloudStore((s) => s.groupId);

  // This diagram's rows of the round export (spec §3.9).
  const handleExport = async () => {
    if (!review || groupId === null) return;
    setExporting(true);
    try {
      await downloadRoundExport(review.review.roundId, groupId, diagramId);
    } finally {
      setExporting(false);
    }
  };

  // Spec §3.7: never blocked by uncoded moves; the confirmation says how many.
  const handleFinalize = async () => {
    if (!open) return;
    setBusy(true);
    try {
      const { codes, uncoded } = await freshFinalCodes(open.roundId, diagramId);
      const ok = await confirmAsync({
        title: 'Finalize',
        message: finalizeMessage(title, open.roundName, uncoded, open.practice),
        confirmLabel: 'Finalize',
      });
      if (!ok) return;
      await finalizeDiagram(open.roundId, diagramId, codes);
      useToastStore.getState().addToast('info', `Finalized ${title}.`);
    } catch (err) {
      useToastStore.getState().addToast('error', friendlyError(err));
    } finally {
      setBusy(false);
    }
    // The server also pushes a 'round' event; reloading here switches this
    // tab to the unlocked master even while its live session reconnects.
    await useRoundStore.getState().loadContext(diagramId).catch(() => undefined);
    const groupId = useCloudStore.getState().groupId;
    if (groupId !== null) await useRoundStore.getState().refreshMyCoding(groupId).catch(() => undefined);
  };

  const handleBackToCoding = async () => {
    if (!open) return;
    const ok = await confirmAsync({
      title: 'Back to coding',
      message: backToCodingMessage(title),
      confirmLabel: 'Back to coding',
      variant: 'destructive',
    });
    if (!ok) return;
    setBusy(true);
    try {
      await backToCoding(open.roundId, diagramId);
    } catch (err) {
      useToastStore.getState().addToast('error', friendlyError(err));
    } finally {
      setBusy(false);
    }
    // As after Finalize: the server pushes a 'round' event, and reloading
    // here switches this tab out of the review even while it reconnects.
    await useRoundStore.getState().loadContext(diagramId).catch(() => undefined);
    const groupId = useCloudStore.getState().groupId;
    if (groupId !== null) await useRoundStore.getState().refreshMyCoding(groupId).catch(() => undefined);
  };

  const step = (dir: 1 | -1) => {
    const { selectedIds } = useDiagramStore.getState();
    const id = stepDisagreement(order, selectedIds.length === 1 ? selectedIds[0] : null, dir);
    if (id) focusElement(id);
  };

  const parts = [name ? `Review for "${name}".` : 'Review.'];
  if (summary) {
    parts.push(`${summary.agree} agree · ${summary.disagree} disagree · ${summary.settled} of ${summary.disagree} settled`);
    if (review?.finalized) parts.push('Finalized (read-only).');
  }
  if (open && !open.locked) parts.push(unlockedText(open));

  return (
    <Bar
      icon={<Users size={16} style={{ color: theme.sidebar.accent, flexShrink: 0 }} aria-hidden />}
      message={parts.join(' ')}
      practice={practice}
    >
      {onDiagram && review && (
        <>
          <button
            onClick={() => step(-1)}
            disabled={order.length === 0}
            className={`${buttonClass} inline-flex items-center gap-1`}
            style={secondaryStyle}
            title="Previous disagreement"
          >
            <ChevronLeft size={14} aria-hidden /> Prev
          </button>
          <button
            onClick={() => step(1)}
            disabled={order.length === 0}
            className={`${buttonClass} inline-flex items-center gap-1`}
            style={secondaryStyle}
            title="Next disagreement"
          >
            Next <ChevronRight size={14} aria-hidden />
          </button>
        </>
      )}
      {review && groupId !== null && (
        <button onClick={() => void handleExport()} disabled={exporting} className={buttonClass} style={secondaryStyle}>
          {exporting ? 'Exporting…' : 'Export review (.xlsx)'}
        </button>
      )}
      {children}
      {open && (
        <button onClick={() => void handleBackToCoding()} disabled={busy} className={buttonClass} style={secondaryStyle}>
          Back to coding
        </button>
      )}
      {open && (
        <button onClick={() => void handleFinalize()} disabled={busy} className={buttonClass} style={secondaryStyle}>
          Finalize
        </button>
      )}
    </Bar>
  );
}

const SAVE_TEXT: Record<CodingSaveState, string> = {
  saved: 'Saved',
  saving: 'Saving…',
  error: 'Couldn’t save — retrying',
  signedOut: 'Not saved — sign in again',
  stopped: 'Not saved',
};

/** The coding copy's banner: whose codes these are, the save indicator,
 *  Submit / Take back, and View master. */
function CodingBar({ current, diagramId, title }: {
  current: NonNullable<RoundContext['current']>;
  diagramId: number;
  title: string;
}) {
  const saveState = useCodingStore((s) => s.saveState);
  // The coding copy is loaded only once the coding store follows this
  // diagram. Until then (the master was open when this diagram became the
  // user's to code, and it is being reopened) there is nothing to save or submit.
  const codingDiagramId = useCodingStore((s) => s.diagramId);
  const codingRoundId = useCodingStore((s) => s.roundId);
  const loaded = codingDiagramId === diagramId && codingRoundId === current.roundId;
  const groupId = useCloudStore((s) => s.groupId);
  const [busy, setBusy] = useState(false);

  const act = async (action: () => Promise<void>, done: string) => {
    setBusy(true);
    try {
      await action();
      useToastStore.getState().addToast('info', done);
    } catch (err) {
      useToastStore.getState().addToast('error', friendlyError(err));
    } finally {
      setBusy(false);
    }
    // Submitted state for this banner; a review that started meanwhile
    // switches the diagram out of coding.
    await useRoundStore.getState().loadContext(diagramId).catch(() => undefined);
    if (groupId !== null) await useRoundStore.getState().refreshMyCoding(groupId).catch(() => undefined);
  };

  const handleSubmit = async () => {
    setBusy(true);
    try {
      await flushCoding();
    } finally {
      setBusy(false);
    }
    if (hasUnsavedCodes()) {
      useToastStore.getState().addToast('error', 'Some codes couldn’t be saved yet, so this wasn’t submitted. Try again in a moment.');
      return;
    }
    const uncoded = uncodedMoves(useDiagramStore.getState().elements);
    if (uncoded.length > 0) {
      const ok = await confirmAsync({
        title: 'Submit',
        message: `${uncodedSubmitMessage(uncoded.length)}\n\n${uncodedList(uncoded)}`,
        confirmLabel: 'Submit',
      });
      if (!ok) return;
    }
    await act(() => submitDiagram(current.roundId, diagramId), `Submitted "${title}".`);
  };

  const handleTakeBack = async () => {
    await flushCoding();
    await act(() => unsubmitDiagram(current.roundId, diagramId), `Took back "${title}". You can keep coding.`);
  };

  // openLibraryDiagram sends pending codes before it loads the master.
  const handleViewMaster = async () => {
    setBusy(true);
    try {
      await openLibraryDiagram(diagramId, { viewMaster: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Bar
      icon={<PencilLine size={16} style={{ color: theme.sidebar.accent, flexShrink: 0 }} aria-hidden />}
      message={current.practice
        ? practiceCodingText(current.roundName)
        : `You're coding this for "${current.roundName}". Only your own codes are shown.`}
      practice={current.practice}
    >
      <span
        className="text-xs flex-shrink-0"
        style={{ color: loaded && saveState !== 'saved' && saveState !== 'saving' ? theme.colors.error : theme.sidebar.textSecondary }}
      >
        {loaded ? SAVE_TEXT[saveState] : 'Loading your coding copy…'}
      </span>
      <ChangesButton className={buttonClass} style={secondaryStyle} />
      {current.submitted ? (
        <button onClick={() => void handleTakeBack()} disabled={busy || !loaded} className={buttonClass} style={secondaryStyle}>
          Take back
        </button>
      ) : (
        <button onClick={() => void handleSubmit()} disabled={busy || !loaded} className={buttonClass} style={secondaryStyle}>
          Submit
        </button>
      )}
      <button
        onClick={() => void handleViewMaster()}
        disabled={busy}
        className="text-sm underline flex-shrink-0 disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
        style={{ color: theme.sidebar.textSecondary, outlineColor: theme.focus.ring }}
      >
        View master
      </button>
    </Bar>
  );
}

/** The banner row: icon, message, then the buttons. */
function ArchivedBar({ diagramId, title }: { diagramId: number; title: string }) {
  const [busy, setBusy] = useState(false);
  const unarchive = async () => {
    setBusy(true);
    try {
      await unarchiveDiagram(diagramId);
      useToastStore.getState().addToast('info', `Unarchived ${title}.`);
      await useRoundStore.getState().loadContext(diagramId);
    } catch (err) {
      useToastStore.getState().addToast('error', friendlyError(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Bar
      icon={<Archive size={16} style={{ color: theme.colors.warning, flexShrink: 0 }} aria-hidden />}
      message="Archived · read-only. Unarchive it to edit."
    >
      <button onClick={() => void unarchive()} disabled={busy} className={buttonClass} style={secondaryStyle}>
        Unarchive
      </button>
    </Bar>
  );
}

function Bar({ icon, message, practice = false, children }: {
  icon: ReactNode; message: string; practice?: boolean; children?: ReactNode;
}) {
  return (
    <div
      role="status"
      className="flex items-center gap-3 px-5 py-2"
      style={{
        backgroundColor: theme.toolbar.bg,
        borderBottom: `1px solid ${theme.sidebar.border}`,
        borderLeft: `3px solid ${theme.colors.warning}`,
        boxShadow: theme.toolbar.shadow,
      }}
    >
      {icon}
      {practice && <PracticeTag />}
      <p className="text-sm flex-1" style={{ color: theme.sidebar.text }}>{message}</p>
      {children}
    </div>
  );
}
