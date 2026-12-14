import { useEffect, useState } from 'react';
import { Modal } from '../ui/Modal';
import { api } from '../../api/client';
import { friendlyError } from '../../api/friendlyError';
import { createRound, roundCandidates, type RoundCandidate, type RoundSummary } from '../../api/rounds';
import type { GroupMember } from '../../api/types';
import { useAuthStore } from '../../api/authStore';
import { useToastStore } from '../../store/toastStore';
import { theme } from '../../utils/theme';

interface StartRoundDialogProps {
  groupId: number;
  onClose: () => void;
  /** Called with the new round once the server has created it. */
  onCreated: (round: RoundSummary) => void;
  /** Start a practice round (coders see each other's codes while coding). */
  practice?: boolean;
}

/** "Start a round": a name, the vetted diagrams to code, and the coders.
 *  Rendered only while open, so every open starts fresh. Visual conventions
 *  mirror NewGroupDialog. */
export function StartRoundDialog({ groupId, onClose, onCreated, practice = false }: StartRoundDialogProps) {
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const [name, setName] = useState('');
  const [candidates, setCandidates] = useState<RoundCandidate[] | null>(null);
  const [members, setMembers] = useState<GroupMember[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [diagramIds, setDiagramIds] = useState<Set<number>>(new Set());
  // The starter is pre-checked; they may be the only coder.
  const [coderIds, setCoderIds] = useState<Set<number>>(() => new Set(userId !== null ? [userId] : []));
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [c, m] = await Promise.all([
          roundCandidates(groupId),
          api<GroupMember[]>(`/api/groups/${groupId}/members`),
        ]);
        if (!cancelled) {
          setCandidates(c);
          setMembers(m);
        }
      } catch (err) {
        if (!cancelled) {
          useToastStore.getState().addToast('error', friendlyError(err));
          setLoadError(true);
        }
      }
    })();
    return () => { cancelled = true; };
  }, [groupId]);

  const toggle = (set: Set<number>, id: number): Set<number> => {
    const next = new Set(set);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  };

  const startDisabled = busy || !name.trim() || diagramIds.size === 0 || coderIds.size === 0;

  const handleStart = async () => {
    if (startDisabled) return;
    setBusy(true);
    try {
      const round = await createRound(groupId, {
        name: name.trim(),
        diagramIds: [...diagramIds],
        coderIds: [...coderIds],
        ...(practice ? { practice: true } : {}),
      });
      onCreated(round);
      onClose();
      useToastStore.getState().addToast('info', `Started "${round.name}".`);
    } catch (err) {
      useToastStore.getState().addToast('error', friendlyError(err));
      setBusy(false);
    }
  };

  const inputStyle = {
    backgroundColor: theme.input.bg,
    borderColor: theme.input.border,
    color: theme.input.text,
    outlineColor: theme.focus.ring,
  };
  const listStyle = { borderColor: theme.sidebar.border, backgroundColor: theme.sidebar.surface };
  const secondaryText = { color: theme.sidebar.textSecondary };

  return (
    <Modal
      open
      onClose={onClose}
      title={practice ? 'Start a practice round' : 'Start a round'}
      size="md"
      initialFocus="primary"
      footer={
        <>
          <button
            onClick={onClose}
            className="px-4! py-2! text-sm rounded-lg"
            style={{
              backgroundColor: theme.button.secondary.bg,
              color: theme.button.secondary.text,
              border: `1px solid ${theme.button.secondary.border}`,
            }}
          >
            Cancel
          </button>
          <button
            onClick={() => void handleStart()}
            disabled={startDisabled}
            className="px-4! py-2! rounded-lg text-sm font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            style={{ backgroundColor: theme.button.primary.bg, color: theme.button.primary.text }}
          >
            {busy ? 'Starting…' : practice ? 'Start practice round' : 'Start round'}
          </button>
        </>
      }
    >
      <div className="px-5! py-4! flex flex-col gap-5">
        <label className="text-sm font-medium" style={{ color: theme.sidebar.text }}>
          Name
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !startDisabled) {
                e.preventDefault();
                void handleStart();
              }
            }}
            data-modal-focus="primary"
            className="mt-1.5! px-3! py-2! text-sm font-normal border rounded-lg w-full transition-all duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
            style={inputStyle}
            placeholder="Week of Dec 7: episodes 4–7"
          />
        </label>

        {loadError ? (
          <p className="text-sm" style={secondaryText}>
            Couldn't load the diagrams and group members. Close this and try again.
          </p>
        ) : candidates === null || members === null ? (
          <p className="text-sm" style={secondaryText}>Loading…</p>
        ) : (
          <>
            <fieldset>
              <legend className="text-sm font-medium" style={{ color: theme.sidebar.text }}>Diagrams</legend>
              {candidates.length === 0 ? (
                <p className="text-sm mt-1.5!" style={secondaryText}>
                  No vetted diagrams are free. Set a diagram's Status to vetted in the Data view.
                </p>
              ) : (
                <div className="mt-1.5! border rounded-lg max-h-48 overflow-y-auto" style={listStyle}>
                  {candidates.map((c) => (
                    <label
                      key={c.diagramId}
                      className="flex items-center gap-2 px-3! py-1.5! text-sm! font-normal! tracking-normal! normal-case! cursor-pointer"
                      style={{ color: theme.sidebar.text }}
                    >
                      <input
                        type="checkbox"
                        checked={diagramIds.has(c.diagramId)}
                        onChange={() => setDiagramIds((s) => toggle(s, c.diagramId))}
                      />
                      <span className="truncate">{c.title}</span>
                    </label>
                  ))}
                </div>
              )}
            </fieldset>

            <fieldset>
              <legend className="text-sm font-medium" style={{ color: theme.sidebar.text }}>Coders</legend>
              <div className="mt-1.5! border rounded-lg max-h-48 overflow-y-auto" style={listStyle}>
                {members.map((m) => (
                  <label
                    key={m.id}
                    className="flex items-center gap-2 px-3! py-1.5! text-sm! font-normal! tracking-normal! normal-case! cursor-pointer"
                    style={{ color: theme.sidebar.text }}
                  >
                    <input
                      type="checkbox"
                      checked={coderIds.has(m.id)}
                      onChange={() => setCoderIds((s) => toggle(s, m.id))}
                    />
                    <span className="truncate">{m.displayName}</span>
                    {m.id === userId && <span className="text-xs" style={secondaryText}>(you)</span>}
                  </label>
                ))}
              </div>
            </fieldset>
          </>
        )}
      </div>
    </Modal>
  );
}
