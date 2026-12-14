import { useCallback, useEffect, useRef, useState } from 'react';
import { friendlyError } from '../../api/friendlyError';
import { getMyCoding, submitDiagram, unsubmitDiagram, type MyCodingItem } from '../../api/rounds';
import { useToastStore } from '../../store/toastStore';
import { useRoundStore } from '../../store/roundStore';
import { confirmAsync } from '../../store/confirmStore';
import { theme } from '../../utils/theme';
import { PracticeTag } from './PracticeTag';
import { openLibraryDiagram } from '../Workspace/openLibraryDiagram';
import { uncodedSubmitMessage } from './roundLabels';

interface MyCodingPageProps {
  groupId: number;
}

const itemKey = (i: MyCodingItem) => `${i.roundId}:${i.diagramId}`;

function stateLabel(i: MyCodingItem): string {
  if (i.state === 'review') return 'Review started';
  return i.submitted ? 'Submitted' : 'Coding';
}

/** Workspace My coding tab: every diagram the user is coding in an open
 *  round, with progress, Submit and Take back. Loading/error/empty states
 *  and the requestSeq stale-response guard mirror TrashPage. */
export function MyCodingPage({ groupId }: MyCodingPageProps) {
  const [items, setItems] = useState<MyCodingItem[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const requestSeq = useRef(0);

  const refresh = useCallback(async (quiet = false) => {
    const seq = ++requestSeq.current;
    if (!quiet) {
      setItems(null);
      setLoadError(false);
    }
    try {
      const result = await getMyCoding(groupId);
      if (seq === requestSeq.current) {
        setItems(result);
        setLoadError(false);
      }
    } catch (err) {
      if (seq === requestSeq.current) {
        useToastStore.getState().addToast('error', friendlyError(err));
        if (!quiet) {
          setItems([]);
          setLoadError(true);
        }
      }
    }
  }, [groupId]);

  useEffect(() => {
    void (async () => { await refresh(); })();
  }, [refresh]);

  const act = async (item: MyCodingItem, action: () => Promise<void>, done: string) => {
    setBusyKey(itemKey(item));
    try {
      await action();
      useToastStore.getState().addToast('info', done);
    } catch (err) {
      useToastStore.getState().addToast('error', friendlyError(err));
    } finally {
      setBusyKey(null);
    }
    await refresh(true);
    await useRoundStore.getState().refreshMyCoding(groupId).catch(() => {});
  };

  const handleSubmit = async (item: MyCodingItem) => {
    const uncoded = item.total - item.coded;
    if (uncoded > 0) {
      const ok = await confirmAsync({
        title: 'Submit',
        message: uncodedSubmitMessage(uncoded),
        confirmLabel: 'Submit',
      });
      if (!ok) return;
    }
    await act(item, () => submitDiagram(item.roundId, item.diagramId), `Submitted "${item.title}".`);
  };

  const handleTakeBack = (item: MyCodingItem) =>
    act(item, () => unsubmitDiagram(item.roundId, item.diagramId), `Took back "${item.title}". You can keep coding.`);

  const secondaryButtonStyle = {
    backgroundColor: theme.button.secondary.bg,
    color: theme.button.secondary.text,
    border: `1px solid ${theme.button.secondary.border}`,
  };
  const buttonClass = 'px-3! py-1.5! rounded-lg text-sm font-medium transition-colors disabled:opacity-50';
  const muted = { color: theme.sidebar.textSecondary };

  return (
    <div className="max-w-5xl w-full mx-auto! px-6! py-8! flex-1">
      <div className="mb-6!">
        <h2 className="text-base font-semibold" style={{ color: theme.sidebar.text }}>
          My coding
        </h2>
        <p className="text-sm mt-1!" style={muted}>
          Diagrams you're coding in open rounds. Only you see your codes until a diagram's review starts.
        </p>
      </div>

      {items === null ? (
        <p className="text-sm py-16! text-center" style={muted}>
          Loading your coding…
        </p>
      ) : loadError ? (
        <div className="flex flex-col items-center gap-3 py-16!">
          <p className="text-sm" style={muted}>
            Something went wrong loading your coding.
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
      ) : items.length === 0 ? (
        <p className="text-sm py-16! text-center" style={muted}>
          Nothing to code right now.
        </p>
      ) : (
        <div
          className="rounded-xl border overflow-hidden"
          style={{ backgroundColor: theme.sidebar.surface, borderColor: theme.sidebar.border, boxShadow: theme.shadow.sm }}
        >
          {items.map((item, i) => {
            const busy = busyKey === itemKey(item);
            return (
              <div
                key={itemKey(item)}
                className="flex items-center gap-4 px-4! py-3!"
                style={i > 0 ? { borderTop: `1px solid ${theme.sidebar.border}` } : undefined}
              >
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold truncate" style={{ color: theme.sidebar.text }}>
                    {item.title}
                  </p>
                  <p className="text-xs mt-0.5! flex items-center gap-1.5" style={muted}>
                    {item.roundName} · {item.coded} of {item.total} moves coded
                    {item.practice && <PracticeTag />}
                  </p>
                </div>
                <span className="text-sm whitespace-nowrap" style={muted}>{stateLabel(item)}</span>
                <button
                  onClick={() => void openLibraryDiagram(item.diagramId)}
                  className={buttonClass}
                  style={secondaryButtonStyle}
                >
                  Open
                </button>
                {item.state === 'coding' && !item.submitted && (
                  <button
                    onClick={() => void handleSubmit(item)}
                    disabled={busy}
                    className={buttonClass}
                    style={{ backgroundColor: theme.button.primary.bg, color: theme.button.primary.text }}
                  >
                    Submit
                  </button>
                )}
                {item.state === 'coding' && item.submitted && (
                  <button
                    onClick={() => void handleTakeBack(item)}
                    disabled={busy}
                    className={buttonClass}
                    style={secondaryButtonStyle}
                  >
                    Take back
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
