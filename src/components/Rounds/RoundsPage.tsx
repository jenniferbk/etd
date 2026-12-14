import { useCallback, useEffect, useRef, useState } from 'react';
import { friendlyError } from '../../api/friendlyError';
import { listRounds, type RoundSummary } from '../../api/rounds';
import { useToastStore } from '../../store/toastStore';
import { useRoundStore } from '../../store/roundStore';
import { theme } from '../../utils/theme';
import { relativeTime } from '../../utils/relativeTime';
import { RoundDetail } from './RoundDetail';
import { StartRoundDialog } from './StartRoundDialog';
import { PracticeTag } from './PracticeTag';
import { STATE_LABELS, roundCountsLabel } from './roundLabels';

interface RoundsPageProps {
  groupId: number;
}

/** Workspace Rounds tab: the group's coding rounds, newest first, and a
 *  round's progress page when one is chosen. Loading/error/empty states
 *  and the requestSeq stale-response guard mirror TrashPage. */
export function RoundsPage({ groupId }: RoundsPageProps) {
  const [rounds, setRounds] = useState<RoundSummary[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  /** Which Start dialog is open: a normal or a practice round. */
  const [startOpen, setStartOpen] = useState<'normal' | 'practice' | null>(null);
  const requestSeq = useRef(0);

  /** `quiet` reloads in place (after an action) instead of showing "Loading". */
  const refresh = useCallback(async (quiet = false) => {
    const seq = ++requestSeq.current;
    if (!quiet) {
      setRounds(null);
      setLoadError(false);
    }
    try {
      const result = await listRounds(groupId);
      if (seq === requestSeq.current) {
        setRounds(result);
        setLoadError(false);
      }
    } catch (err) {
      if (seq === requestSeq.current) {
        useToastStore.getState().addToast('error', friendlyError(err));
        if (!quiet) {
          setRounds([]);
          setLoadError(true);
        }
      }
    }
  }, [groupId]);

  useEffect(() => {
    void (async () => { await refresh(); })();
  }, [refresh]);

  /** After a round action: reload the rounds and the My coding badge, since
   *  adding coders or starting review changes what the user has to do. */
  const afterChange = useCallback(async () => {
    await refresh(true);
    await useRoundStore.getState().refreshMyCoding(groupId).catch(() => {});
  }, [refresh, groupId]);

  // Coders work elsewhere, so the list is reloaded in place on every move
  // between it and a round's progress page.
  const show = (id: number | null) => {
    setSelectedId(id);
    void refresh(true);
  };

  const selected = selectedId === null ? null : rounds?.find((r) => r.id === selectedId) ?? null;
  if (selected) {
    return (
      <RoundDetail
        groupId={groupId}
        round={selected}
        onBack={() => show(null)}
        onChanged={afterChange}
      />
    );
  }

  const secondaryButtonStyle = {
    backgroundColor: theme.button.secondary.bg,
    color: theme.button.secondary.text,
    border: `1px solid ${theme.button.secondary.border}`,
  };
  const muted = { color: theme.sidebar.textSecondary };

  return (
    <div className="max-w-5xl w-full mx-auto! px-6! py-8! flex-1">
      <div className="flex flex-wrap items-start gap-3 mb-6!">
        <div className="flex-1 min-w-0">
          <h2 className="text-base font-semibold" style={{ color: theme.sidebar.text }}>
            Rounds
          </h2>
          <p className="text-sm mt-1!" style={muted}>
            In a coding round, each coder codes the same vetted diagrams on their own; then the group reviews them together.
            {' '}In a practice round, coders see each other's codes while they code.
          </p>
        </div>
        <button
          onClick={() => setStartOpen('practice')}
          className="px-4! py-2! rounded-lg text-sm font-medium transition-colors"
          style={secondaryButtonStyle}
          onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = theme.button.secondary.bgHover; }}
          onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = theme.button.secondary.bg; }}
        >
          Start a practice round
        </button>
        <button
          onClick={() => setStartOpen('normal')}
          className="px-4! py-2! rounded-lg text-sm font-medium transition-colors"
          style={{ backgroundColor: theme.button.primary.bg, color: theme.button.primary.text }}
          onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = theme.button.primary.bgHover; }}
          onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = theme.button.primary.bg; }}
        >
          Start a round
        </button>
      </div>

      {rounds === null ? (
        <p className="text-sm py-16! text-center" style={muted}>
          Loading rounds…
        </p>
      ) : loadError ? (
        <div className="flex flex-col items-center gap-3 py-16!">
          <p className="text-sm" style={muted}>
            Something went wrong loading the rounds.
          </p>
          <button
            onClick={() => void refresh()}
            className="px-4! py-2! rounded-lg text-sm font-medium transition-colors"
            style={secondaryButtonStyle}
            onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = theme.button.secondary.bgHover; }}
            onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = theme.button.secondary.bg; }}
          >
            Try again
          </button>
        </div>
      ) : rounds.length === 0 ? (
        <p className="text-sm py-16! text-center" style={muted}>
          No rounds yet.
        </p>
      ) : (
        <div
          className="rounded-xl border overflow-hidden"
          style={{ backgroundColor: theme.sidebar.surface, borderColor: theme.sidebar.border, boxShadow: theme.shadow.sm }}
        >
          {rounds.map((r, i) => (
            <button
              key={r.id}
              onClick={() => show(r.id)}
              className="w-full text-left flex flex-col gap-1.5 px-4! py-3! transition-colors"
              style={i > 0 ? { borderTop: `1px solid ${theme.sidebar.border}` } : undefined}
              onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = theme.sidebar.hover; }}
              onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = 'transparent'; }}
            >
              <span className="flex items-center gap-2 min-w-0">
                <span className="text-sm font-semibold truncate" style={{ color: theme.sidebar.text }}>{r.name}</span>
                {r.practice && <PracticeTag />}
              </span>
              <span className="text-xs" style={muted}>
                started{r.createdBy ? ` by ${r.createdBy}` : ''} · {relativeTime(r.createdAt)} · {roundCountsLabel(r)}
              </span>
              <span className="flex flex-wrap gap-1.5">
                {r.diagrams.filter((d) => d.state !== 'removed').map((d) => (
                  <span
                    key={d.diagramId}
                    className="text-xs px-2! py-0.5! rounded-full border"
                    style={{ borderColor: theme.sidebar.border, color: theme.sidebar.text }}
                  >
                    {d.title} · {STATE_LABELS[d.state]}
                  </span>
                ))}
              </span>
            </button>
          ))}
        </div>
      )}

      {startOpen && (
        <StartRoundDialog
          groupId={groupId}
          practice={startOpen === 'practice'}
          onClose={() => setStartOpen(null)}
          onCreated={(round) => {
            // Show the new round's progress at once; the reload below catches up.
            setRounds((prev) => [round, ...(prev ?? []).filter((r) => r.id !== round.id)]);
            setLoadError(false);
            setSelectedId(round.id);
            void afterChange();
          }}
        />
      )}
    </div>
  );
}
