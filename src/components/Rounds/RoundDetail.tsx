import { useEffect, useState } from 'react';
import { ChevronLeft } from 'lucide-react';
import { api } from '../../api/client';
import { friendlyError } from '../../api/friendlyError';
import {
  addRoundCoder, addRoundDiagram, backToCoding, deleteRound, relockDiagram, removeRoundCoder, removeRoundDiagram, renameRound,
  reopenReview, roundCandidates, startReview, unlockDiagram,
  type RoundCandidate, type RoundCoder, type RoundDiagram, type RoundSummary,
} from '../../api/rounds';
import type { GroupMember } from '../../api/types';
import { useRoundStore } from '../../store/roundStore';
import { useToastStore } from '../../store/toastStore';
import { downloadRoundExport } from '../../rounds/roundExport';
import { confirmAsync } from '../../store/confirmStore';
import { theme } from '../../utils/theme';
import { relativeTime } from '../../utils/relativeTime';
import { openLibraryDiagram } from '../Workspace/openLibraryDiagram';
import { NameModal } from '../Workspace/NameModal';
import { PracticeTag } from './PracticeTag';
import {
  STATE_LABELS, backToCodingMessage, canDeleteRound, coderStatusLabel, deleteRoundMessage, everyoneSubmitted, membersNotInRound, reopenMessage, startReviewMessage,
  uncheckedLabel, uncheckedNames, unsubmittedNames,
} from './roundLabels';

interface RoundDetailProps {
  groupId: number;
  round: RoundSummary;
  onBack: () => void;
  /** Reloads the round after a change; resolves once it has. */
  onChanged: () => Promise<void>;
}

const isOpen = (d: RoundDiagram) => d.state === 'coding' || d.state === 'review';
/** The export covers diagrams whose review has started or that are finalized. */
const isExportable = (d: RoundDiagram) => d.state === 'review' || d.state === 'finalized';

/** A round's progress page: one row per diagram with its state and each
 *  coder's progress (never their codes), plus the round's actions. Any
 *  group member can do every action; the server logs each one. */
export function RoundDetail({ groupId, round, onBack, onChanged }: RoundDetailProps) {
  const [candidates, setCandidates] = useState<RoundCandidate[]>([]);
  const [members, setMembers] = useState<GroupMember[]>([]);
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [diagramToAdd, setDiagramToAdd] = useState('');
  const [coderToAdd, setCoderToAdd] = useState('');

  // Candidates change whenever any round changes; reload with every new round object.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const c = await roundCandidates(groupId);
        if (!cancelled) setCandidates(c);
      } catch {
        if (!cancelled) setCandidates([]);
      }
    })();
    return () => { cancelled = true; };
  }, [groupId, round]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const m = await api<GroupMember[]>(`/api/groups/${groupId}/members`);
        if (!cancelled) setMembers(m);
      } catch {
        if (!cancelled) setMembers([]);
      }
    })();
    return () => { cancelled = true; };
  }, [groupId]);

  const activeCoders = round.coders.filter((c) => !c.removed);
  const removedCoders = round.coders.filter((c) => c.removed);
  const addableMembers = membersNotInRound(members, round);

  /** Runs one round action, then reloads the round. Errors become a toast;
   *  resolves whether the action succeeded. */
  const run = async (action: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true);
    try {
      await action();
      await onChanged();
      return true;
    } catch (err) {
      useToastStore.getState().addToast('error', friendlyError(err));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const handleStartReview = async (d: RoundDiagram) => {
    const ok = await confirmAsync({
      title: 'Start review',
      message: startReviewMessage(d.title, unsubmittedNames(d, round), uncheckedNames(d, round)),
      confirmLabel: 'Start review',
    });
    if (ok) await run(() => startReview(round.id, d.diagramId));
  };

  // Undoes Start review: codes kept, submissions and consensus picks cleared.
  const handleBackToCoding = async (d: RoundDiagram) => {
    const ok = await confirmAsync({
      title: 'Back to coding',
      message: backToCodingMessage(d.title),
      confirmLabel: 'Back to coding',
      variant: 'destructive',
    });
    if (ok) await run(() => backToCoding(round.id, d.diagramId));
  };

  // A round with no diagrams left (e.g. a test round) can be deleted.
  const handleDelete = async () => {
    const ok = await confirmAsync({
      title: 'Delete round',
      message: deleteRoundMessage(round.name),
      confirmLabel: 'Delete round',
      variant: 'destructive',
    });
    if (!ok) return;
    setBusy(true);
    try {
      await deleteRound(round.id);
      useToastStore.getState().addToast('info', `Deleted ${round.name}.`);
      onBack();
    } catch (err) {
      useToastStore.getState().addToast('error', friendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  // Spec §3.7: to fix a consensus mistake; finalizing again writes a new version.
  const handleReopen = async (d: RoundDiagram) => {
    const ok = await confirmAsync({ title: 'Reopen review', message: reopenMessage(d.title), confirmLabel: 'Reopen' });
    if (ok) await run(() => reopenReview(round.id, d.diagramId));
  };

  // A finalized review stays viewable, read-only.
  const handleViewReview = (d: RoundDiagram) => {
    useRoundStore.getState().setViewReview(round.id);
    void openLibraryDiagram(d.diagramId);
  };

  const handleRemoveDiagram = async (d: RoundDiagram) => {
    if (d.coders.some((c) => c.coded > 0)) {
      const ok = await confirmAsync({
        title: 'Remove diagram',
        message: `Remove ${d.title} from ${round.name}? Coders' codes are kept in the record.`,
        confirmLabel: 'Remove',
        variant: 'destructive',
      });
      if (!ok) return;
    }
    await run(() => removeRoundDiagram(round.id, d.diagramId));
  };

  const handleRemoveCoder = async (c: RoundCoder) => {
    const coded = round.diagrams.some((d) => d.coders.some((dc) => dc.userId === c.userId && dc.coded > 0));
    if (coded) {
      const ok = await confirmAsync({
        title: 'Remove coder',
        message: `Remove ${c.displayName}? Their codes are kept in the record and left out of review.`,
        confirmLabel: 'Remove',
        variant: 'destructive',
      });
      if (!ok) return;
    }
    await run(() => removeRoundCoder(round.id, c.userId));
  };

  const handleAddDiagram = async () => {
    const id = Number(diagramToAdd);
    if (!id) return;
    if (await run(() => addRoundDiagram(round.id, id))) setDiagramToAdd('');
  };

  const handleAddCoder = async () => {
    const id = Number(coderToAdd);
    if (!id) return;
    if (await run(() => addRoundCoder(round.id, id))) setCoderToAdd('');
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      await downloadRoundExport(round.id, groupId);
    } finally {
      setExporting(false);
    }
  };
  const canExport = round.diagrams.some(isExportable);

  const rename = async (name: string) => {
    try {
      await renameRound(round.id, name);
      await onChanged();
    } catch (err) {
      useToastStore.getState().addToast('error', friendlyError(err));
      throw err;
    }
  };

  const secondaryButtonStyle = {
    backgroundColor: theme.button.secondary.bg,
    color: theme.button.secondary.text,
    border: `1px solid ${theme.button.secondary.border}`,
  };
  const smallButton = 'px-2.5! py-1! rounded-lg text-xs font-medium transition-colors disabled:opacity-50 whitespace-nowrap';
  const selectStyle = {
    backgroundColor: theme.input.bg,
    borderColor: theme.input.border,
    color: theme.input.text,
    outlineColor: theme.focus.ring,
  };
  const cellBorder = { borderTop: `1px solid ${theme.sidebar.border}` };
  const muted = { color: theme.sidebar.textSecondary };

  return (
    <div className="max-w-6xl w-full mx-auto! px-6! py-8! flex-1">
      <button
        onClick={onBack}
        className="flex items-center gap-1 text-sm mb-3! hover:underline"
        style={muted}
      >
        <ChevronLeft size={14} aria-hidden="true" /> All rounds
      </button>
      <div className="flex flex-wrap items-start gap-3 mb-6!">
        <div className="flex-1 min-w-0">
          <h2 className="text-base font-semibold flex items-center gap-2" style={{ color: theme.sidebar.text }}>
            {round.name}
            {round.practice && <PracticeTag />}
          </h2>
          <p className="text-sm mt-1!" style={muted}>
            started{round.createdBy ? ` by ${round.createdBy}` : ''} · {relativeTime(round.createdAt)}
          </p>
        </div>
        <button
          onClick={() => void handleExport()}
          disabled={exporting || !canExport}
          title={canExport ? undefined : "No diagram's review has started yet"}
          className="px-3! py-1.5! rounded-lg text-sm font-medium transition-colors disabled:opacity-50"
          style={secondaryButtonStyle}
        >
          {exporting ? 'Exporting…' : 'Export round (.xlsx)'}
        </button>
        <button
          onClick={() => setRenaming(true)}
          className="px-3! py-1.5! rounded-lg text-sm font-medium transition-colors"
          style={secondaryButtonStyle}
        >
          Rename
        </button>
        {canDeleteRound(round) && (
          <button
            onClick={() => void handleDelete()}
            disabled={busy}
            className="px-3! py-1.5! rounded-lg text-sm font-medium transition-colors disabled:opacity-50"
            style={secondaryButtonStyle}
          >
            Delete round
          </button>
        )}
      </div>

      <div
        className="rounded-xl border overflow-x-auto"
        style={{ backgroundColor: theme.sidebar.surface, borderColor: theme.sidebar.border, boxShadow: theme.shadow.sm }}
      >
        <table className="w-full text-sm">
          <thead>
            <tr style={muted}>
              <th scope="col" className="text-left font-medium px-4! py-2!">Diagram</th>
              <th scope="col" className="text-left font-medium px-4! py-2!">State</th>
              {activeCoders.map((c) => (
                <th key={c.userId} scope="col" className="text-left font-medium px-4! py-2!">{c.displayName}</th>
              ))}
              <th scope="col" className="text-left font-medium px-4! py-2!"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {round.diagrams.map((d) => {
              const highlight = d.state === 'coding' && everyoneSubmitted(d);
              return (
                <tr key={d.diagramId} style={cellBorder}>
                  <td className="px-4! py-2.5! align-top">
                    <button
                      onClick={() => void openLibraryDiagram(d.diagramId)}
                      className="text-left font-semibold hover:underline"
                      style={{ color: theme.sidebar.text }}
                    >
                      {d.title}
                    </button>
                    <div className="text-xs mt-0.5!" style={muted}>
                      {d.totalMoves} {d.totalMoves === 1 ? 'responsive move' : 'responsive moves'}
                    </div>
                  </td>
                  <td className="px-4! py-2.5! align-top" style={{ color: theme.sidebar.text }}>
                    {STATE_LABELS[d.state]}
                    {isOpen(d) && d.unlockedBy !== null && (
                      <div className="text-xs mt-0.5!" style={muted}>unlocked to fix by {d.unlockedBy}</div>
                    )}
                  </td>
                  {activeCoders.map((c) => {
                    const dc = d.coders.find((x) => x.userId === c.userId);
                    return (
                      <td key={c.userId} className="px-4! py-2.5! align-top" style={dc ? { color: theme.sidebar.text } : muted}>
                        {dc ? coderStatusLabel(dc, d.totalMoves) : '—'}
                        {dc && (dc.uncheckedChanges ?? 0) > 0 && (
                          <div className="text-xs mt-0.5!" style={{ color: theme.colors.warning }}>
                            {uncheckedLabel(dc.uncheckedChanges)}
                          </div>
                        )}
                      </td>
                    );
                  })}
                  <td className="px-4! py-2.5! align-top">
                    <div className="flex flex-wrap justify-end gap-1.5">
                      <button
                        onClick={() => void openLibraryDiagram(d.diagramId)}
                        className={smallButton}
                        style={secondaryButtonStyle}
                      >
                        Open
                      </button>
                      {d.state === 'coding' && (
                        <button
                          onClick={() => void handleStartReview(d)}
                          disabled={busy}
                          className={smallButton}
                          style={highlight
                            ? { backgroundColor: theme.button.primary.bg, color: theme.button.primary.text }
                            : secondaryButtonStyle}
                        >
                          Start review
                        </button>
                      )}
                      {d.state === 'review' && (
                        <button
                          onClick={() => void handleBackToCoding(d)}
                          disabled={busy}
                          className={smallButton}
                          style={secondaryButtonStyle}
                        >
                          Back to coding
                        </button>
                      )}
                      {isOpen(d) && (
                        <button
                          onClick={() => void run(() => (d.unlockedBy !== null
                            ? relockDiagram(round.id, d.diagramId)
                            : unlockDiagram(round.id, d.diagramId)))}
                          disabled={busy}
                          className={smallButton}
                          style={secondaryButtonStyle}
                        >
                          {d.unlockedBy !== null ? 'Relock' : 'Unlock to fix'}
                        </button>
                      )}
                      {d.state === 'finalized' && (
                        <button
                          onClick={() => handleViewReview(d)}
                          className={smallButton}
                          style={secondaryButtonStyle}
                        >
                          View review
                        </button>
                      )}
                      {d.state === 'finalized' && (
                        <button
                          onClick={() => void handleReopen(d)}
                          disabled={busy}
                          className={smallButton}
                          style={secondaryButtonStyle}
                        >
                          Reopen review
                        </button>
                      )}
                      {isOpen(d) && (
                        <button
                          onClick={() => void handleRemoveDiagram(d)}
                          disabled={busy}
                          className={smallButton}
                          style={{ color: theme.danger.fg }}
                        >
                          Remove from round
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center gap-2 mt-3!">
        <label className="text-sm! font-normal! tracking-normal! normal-case! flex items-center gap-2" style={muted}>
          Add diagram
          <select
            value={diagramToAdd}
            onChange={(e) => setDiagramToAdd(e.target.value)}
            disabled={candidates.length === 0}
            className="px-2! py-1.5! text-sm border rounded-lg max-w-xs focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
            style={selectStyle}
          >
            <option value="">{candidates.length === 0 ? 'No vetted diagrams are free' : 'Choose a diagram…'}</option>
            {candidates.map((c) => <option key={c.diagramId} value={c.diagramId}>{c.title}</option>)}
          </select>
        </label>
        <button
          onClick={() => void handleAddDiagram()}
          disabled={busy || !diagramToAdd}
          className="px-3! py-1.5! rounded-lg text-sm font-medium transition-colors disabled:opacity-40"
          style={secondaryButtonStyle}
        >
          Add
        </button>
      </div>

      <h3 className="text-sm font-semibold mt-8! mb-2!" style={{ color: theme.sidebar.text }}>Coders</h3>
      <div
        className="rounded-xl border overflow-hidden"
        style={{ backgroundColor: theme.sidebar.surface, borderColor: theme.sidebar.border, boxShadow: theme.shadow.sm }}
      >
        {activeCoders.length === 0 && (
          <p className="px-4! py-3! text-sm" style={muted}>No coders. Add one below.</p>
        )}
        {activeCoders.map((c, i) => (
          <div key={c.userId} className="flex items-center gap-4 px-4! py-2.5!" style={i > 0 ? cellBorder : undefined}>
            <span className="flex-1 text-sm" style={{ color: theme.sidebar.text }}>{c.displayName}</span>
            <button
              onClick={() => void handleRemoveCoder(c)}
              disabled={busy}
              className={smallButton}
              style={{ color: theme.danger.fg }}
            >
              Remove
            </button>
          </div>
        ))}
      </div>
      {removedCoders.length > 0 && (
        <p className="text-xs mt-2!" style={muted}>
          Removed from round (codes kept in the record): {removedCoders.map((c) => c.displayName).join(', ')}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2 mt-3!">
        <label className="text-sm! font-normal! tracking-normal! normal-case! flex items-center gap-2" style={muted}>
          Add coder
          <select
            value={coderToAdd}
            onChange={(e) => setCoderToAdd(e.target.value)}
            disabled={addableMembers.length === 0}
            className="px-2! py-1.5! text-sm border rounded-lg max-w-xs focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
            style={selectStyle}
          >
            <option value="">{addableMembers.length === 0 ? 'Everyone is already a coder' : 'Choose a member…'}</option>
            {addableMembers.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}
          </select>
        </label>
        <button
          onClick={() => void handleAddCoder()}
          disabled={busy || !coderToAdd}
          className="px-3! py-1.5! rounded-lg text-sm font-medium transition-colors disabled:opacity-40"
          style={secondaryButtonStyle}
        >
          Add
        </button>
      </div>

      <NameModal
        open={renaming}
        onClose={() => setRenaming(false)}
        title="Rename round"
        label="Round name"
        placeholder="Week of Dec 7: episodes 4–7"
        initialValue={round.name}
        submitLabel="Save"
        onSubmit={rename}
      />
    </div>
  );
}
