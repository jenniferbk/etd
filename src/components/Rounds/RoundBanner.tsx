import { useState, type ReactNode } from 'react';
import { Lock, LockOpen, PencilLine, Users } from 'lucide-react';
import { friendlyError } from '../../api/friendlyError';
import { relockDiagram, submitDiagram, unlockDiagram, unsubmitDiagram, type RoundContext } from '../../api/rounds';
import { uncodedList, uncodedMoves } from '../../rounds/coding';
import { flushCoding, hasUnsavedCodes, useCodingStore, type CodingSaveState } from '../../rounds/codingSync';
import { useCloudStore } from '../../store/cloudStore';
import { confirmAsync } from '../../store/confirmStore';
import { useDiagramStore } from '../../store';
import { useDiagramMode, useOpenRoundContext, useRoundStore } from '../../store/roundStore';
import { useToastStore } from '../../store/toastStore';
import { theme } from '../../utils/theme';
import { openLibraryDiagram } from '../Workspace/openLibraryDiagram';
import { uncodedSubmitMessage } from './roundLabels';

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
  if (mode === 'coding') {
    return current ? <CodingBar current={current} diagramId={diagramId} title={title} /> : null;
  }

  if (mode === 'review') {
    const finalized = context?.lastFinalized;
    const roundName = current?.roundName
      ?? (finalized && finalized.roundId === viewReviewRoundId ? finalized.roundName : null);
    return (
      <Bar
        icon={<Users size={16} style={{ color: theme.sidebar.accent, flexShrink: 0 }} aria-hidden />}
        message={roundName ? `Review for "${roundName}".` : 'Review.'}
      />
    );
  }

  if (!current) return null;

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

  const handleUnlock = async () => {
    const ok = await confirmAsync({
      title: 'Unlock to fix',
      message: `Unlock ${title} so anyone can fix it? Coders keep their codes.`,
      confirmLabel: 'Unlock',
    });
    if (ok) await run(() => unlockDiagram(current.roundId, diagramId));
  };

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
      >
        <button onClick={() => void handleUnlock()} disabled={busy} className={buttonClass} style={secondaryStyle}>
          Unlock to fix
        </button>
        {backToCoding}
      </Bar>
    );
  }

  return (
    <Bar
      icon={<LockOpen size={16} style={{ color: theme.colors.warning, flexShrink: 0 }} aria-hidden />}
      message={current.unlockedBy
        ? `Unlocked to fix by ${current.unlockedBy}. Coders keep their codes.`
        : 'Unlocked to fix. Coders keep their codes.'}
    >
      <button
        onClick={() => void run(() => relockDiagram(current.roundId, diagramId))}
        disabled={busy}
        className={buttonClass}
        style={secondaryStyle}
      >
        Relock
      </button>
      {backToCoding}
    </Bar>
  );
}

const SAVE_TEXT: Record<CodingSaveState, string> = {
  saved: 'Saved',
  saving: 'Saving…',
  error: 'Couldn’t save — retrying',
};

/** The coding copy's banner: whose codes these are, the save indicator,
 *  Submit / Take back, and View master. */
function CodingBar({ current, diagramId, title }: {
  current: NonNullable<RoundContext['current']>;
  diagramId: number;
  title: string;
}) {
  const saveState = useCodingStore((s) => s.saveState);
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
      message={`You're coding this for "${current.roundName}". Only your own codes are shown.`}
    >
      <span
        className="text-xs flex-shrink-0"
        style={{ color: saveState === 'error' ? theme.colors.error : theme.sidebar.textSecondary }}
      >
        {SAVE_TEXT[saveState]}
      </span>
      {current.submitted ? (
        <button onClick={() => void handleTakeBack()} disabled={busy} className={buttonClass} style={secondaryStyle}>
          Take back
        </button>
      ) : (
        <button onClick={() => void handleSubmit()} disabled={busy} className={buttonClass} style={secondaryStyle}>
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
function Bar({ icon, message, children }: { icon: ReactNode; message: string; children?: ReactNode }) {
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
      <p className="text-sm flex-1" style={{ color: theme.sidebar.text }}>{message}</p>
      {children}
    </div>
  );
}
