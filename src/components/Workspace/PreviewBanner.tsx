import { useState } from 'react';
import { History } from 'lucide-react';
import { api } from '../../api/client';
import { friendlyError } from '../../api/friendlyError';
import { useCloudStore } from '../../store/cloudStore';
import { useDiagramStore } from '../../store';
import { useToastStore } from '../../store/toastStore';
import { confirmAsync } from '../../store/confirmStore';
import { useOpenRoundContext, usePermissions } from '../../store/roundStore';
import { saveToLibrary } from '../../hooks/librarySave';
import { getLiveSession } from '../../live/liveSession';
import { theme } from '../../utils/theme';
import type { CloudDiagram } from '../../api/types';
import type { AnalyticNote, Connection, DiagramElement, EpisodeFields, StyleConfig, Transcript } from '../../types';

function formatPreviewDate(iso: string): string {
  return new Date(iso + 'Z').toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/** Rendered under CanvasHeader whenever cloudStore.preview is set — the
 *  canvas is showing a read-only past version instead of the live diagram.
 *  Byte-exact copy per the Task 5 brief; keep it that way. */
export function PreviewBanner() {
  const preview = useCloudStore((s) => s.preview);
  const [busy, setBusy] = useState(false);
  const { content } = usePermissions();
  const roundContext = useOpenRoundContext();

  if (!preview) return null;

  // Restoring replaces the content, so a diagram locked for coding refuses it.
  const lockedIn = !content ? roundContext?.current?.roundName : undefined;
  const restoreTitle = lockedIn !== undefined ? `Locked for coding (${lockedIn}). Unlock to fix first.` : undefined;

  const handleRestore = async () => {
    const finalized = roundContext?.lastFinalized;
    if (finalized) {
      const ok = await confirmAsync({
        title: 'Restore this version?',
        message: finalized.practice
          ? `This diagram was finalized in the practice round "${finalized.roundName}". Restoring an older version may undo its practice consensus codes.`
          : `This diagram was finalized in "${finalized.roundName}". Restoring an older version may undo its consensus codes.`,
        confirmLabel: 'Restore',
      });
      if (!ok) return;
    }
    const session = getLiveSession();
    if (session && !session.isConnected) {
      // Restore needs the server; a plain save would only queue a reconnect.
      session.reconnectNow();
      useToastStore.getState().addToast('info', 'You’re offline — Restore will work once you’re reconnected.');
      return;
    }
    setBusy(true);
    if (session) {
      // Live: the previewed content becomes everyone's document, and a new
      // version marks the restore in history.
      try {
        if (await session.restorePreview()) {
          useToastStore.getState().addToast('info', 'Restored — the previous version is still in history.');
        }
      } catch (err) {
        useToastStore.getState().addToast('error', friendlyError(err));
      } finally {
        setBusy(false);
      }
      return;
    }
    try {
      // The canvas already holds the previewed snapshot — saveToLibrary PUTs
      // exactly that. baseVersionId still points at the real head, so a
      // concurrent teammate save is still caught by the normal 409/Conflict
      // flow (intentional — see Task 5 brief).
      await saveToLibrary();
      if (useCloudStore.getState().status === 'saved') {
        useCloudStore.getState().setPreview(null);
        useToastStore.getState().addToast('info', 'Restored — the previous version is still in history.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleBackToCurrent = async () => {
    const session = getLiveSession();
    if (session) {
      // Live: this tab's document kept receiving teammates' edits during the
      // preview, so it is already current.
      session.endPreview();
      return;
    }
    setBusy(true);
    try {
      const cloud = useCloudStore.getState();
      if (cloud.diagramId === null) {
        cloud.setPreview(null);
        return;
      }
      const d = await api<CloudDiagram>(`/api/diagrams/${cloud.diagramId}`);
      const snap = d.snapshot;
      useDiagramStore.getState().loadDiagram(
        snap.elements as DiagramElement[],
        snap.connections as Connection[],
        snap.name,
        (snap.transcript ?? null) as Transcript | null,
        snap.styleConfig as StyleConfig | undefined,
        (snap.notes ?? []) as AnalyticNote[],
        snap.episode as EpisodeFields | undefined,
      );
      // setCloudTarget sets status back to 'saved' in one step — cleanest
      // way to land back on the editable head. preview is cleared last so
      // the dirty-tracking guard (gated on cloudStore.preview) is still
      // active while loadDiagram's mutation fires above.
      useCloudStore.getState().setCloudTarget(d.id, d.groupId, d.currentVersionId);
      useCloudStore.getState().setPreview(null);
    } catch (err) {
      useToastStore.getState().addToast('error', friendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="status"
      className="flex items-center gap-3 px-5 py-2"
      style={{
        backgroundColor: theme.toolbar.bg,
        borderBottom: `1px solid ${theme.sidebar.border}`,
        borderLeft: `3px solid ${theme.sidebar.accent}`,
        boxShadow: theme.toolbar.shadow,
      }}
    >
      <History size={16} style={{ color: theme.sidebar.accent, flexShrink: 0 }} aria-hidden />
      <p className="text-sm flex-1" style={{ color: theme.sidebar.text }}>
        {`Viewing the version from ${formatPreviewDate(preview.createdAt)} — `}
      </p>
      <button
        onClick={() => void handleRestore()}
        disabled={busy || !content}
        title={restoreTitle}
        className="px-3 py-1.5 text-sm font-medium rounded-lg transition-colors flex-shrink-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50 disabled:cursor-not-allowed"
        style={{ backgroundColor: theme.button.primary.bg, color: theme.button.primary.text, outlineColor: theme.focus.ring }}
      >
        Restore
      </button>
      <button
        onClick={() => void handleBackToCurrent()}
        disabled={busy}
        className="px-3 py-1.5 text-sm font-medium rounded-lg transition-colors flex-shrink-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50 disabled:cursor-not-allowed"
        style={{
          backgroundColor: theme.button.secondary.bg,
          color: theme.button.secondary.text,
          border: `1px solid ${theme.button.secondary.border}`,
          outlineColor: theme.focus.ring,
        }}
        onMouseEnter={(e) => { if (!busy) e.currentTarget.style.backgroundColor = theme.button.secondary.bgHover; }}
        onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = theme.button.secondary.bg; }}
      >
        Back to current
      </button>
    </div>
  );
}
