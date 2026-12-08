import { useState, type ReactNode } from 'react';
import { Lock, LockOpen, Users } from 'lucide-react';
import { friendlyError } from '../../api/friendlyError';
import { relockDiagram, unlockDiagram } from '../../api/rounds';
import { useCloudStore } from '../../store/cloudStore';
import { confirmAsync } from '../../store/confirmStore';
import { useDiagramStore } from '../../store';
import { useDiagramMode, useOpenRoundContext, useRoundStore } from '../../store/roundStore';
import { useToastStore } from '../../store/toastStore';
import { theme } from '../../utils/theme';

const buttonClass =
  'px-3 py-1.5 text-sm font-medium rounded-lg transition-colors flex-shrink-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50 disabled:cursor-not-allowed';
const secondaryStyle = {
  backgroundColor: theme.button.secondary.bg,
  color: theme.button.secondary.text,
  border: `1px solid ${theme.button.secondary.border}`,
  outlineColor: theme.focus.ring,
};

/** Rendered under CanvasHeader for a library diagram in a coding round: the
 *  master's lock (spec §3.4) with Unlock to fix / Relock, or the review.
 *  Coding mode's banner is the coding copy's own. */
export function RoundBanner() {
  const context = useOpenRoundContext();
  const mode = useDiagramMode();
  const viewMaster = useRoundStore((s) => s.viewMaster);
  const viewReviewRoundId = useRoundStore((s) => s.viewReviewRoundId);
  const diagramId = useCloudStore((s) => s.diagramId);
  const title = useDiagramStore((s) => s.diagramName);
  const [busy, setBusy] = useState(false);

  const current = context?.current ?? null;
  if (diagramId === null || mode === 'coding') return null;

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

  const backToCoding = current.isCoder && current.state === 'coding' && viewMaster && (
    <button
      onClick={() => useRoundStore.getState().setViewMaster(false)}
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
