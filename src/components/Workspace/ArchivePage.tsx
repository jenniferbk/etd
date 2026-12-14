import { useCallback, useEffect, useRef, useState } from 'react';
import { listArchive, unarchiveDiagram, type ArchiveListItem } from '../../api/archive';
import { friendlyError } from '../../api/friendlyError';
import { useToastStore } from '../../store/toastStore';
import { theme } from '../../utils/theme';
import { relativeTime } from '../../utils/relativeTime';
import { openLibraryDiagram } from './openLibraryDiagram';

interface ArchivePageProps {
  groupId: number;
}

/** Workspace Archive tab: deprecated diagrams kept for the record. They are
 *  out of every list and read-only; anyone in the group can open one or
 *  unarchive it (back to its folder). Data logic mirrors TrashPage. */
export function ArchivePage({ groupId }: ArchivePageProps) {
  const [items, setItems] = useState<ArchiveListItem[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const requestSeq = useRef(0);

  const refresh = useCallback(async () => {
    const seq = ++requestSeq.current;
    setItems(null);
    setLoadError(false);
    try {
      const result = await listArchive(groupId);
      if (seq === requestSeq.current) setItems(result);
    } catch (err) {
      if (seq === requestSeq.current) {
        useToastStore.getState().addToast('error', friendlyError(err));
        setItems([]);
        setLoadError(true);
      }
    }
  }, [groupId]);

  useEffect(() => {
    void (async () => { await refresh(); })();
  }, [refresh]);

  const handleUnarchive = async (item: ArchiveListItem) => {
    setBusyId(item.id);
    try {
      await unarchiveDiagram(item.id);
      useToastStore.getState().addToast('info', `Unarchived ${item.title}.`);
      await refresh();
    } catch (err) {
      useToastStore.getState().addToast('error', friendlyError(err));
    } finally {
      setBusyId(null);
    }
  };

  const secondaryButtonStyle = {
    backgroundColor: theme.button.secondary.bg,
    color: theme.button.secondary.text,
    border: `1px solid ${theme.button.secondary.border}`,
  };
  const hover = {
    onMouseEnter: (e: React.MouseEvent<HTMLButtonElement>) => { e.currentTarget.style.backgroundColor = theme.button.secondary.bgHover; },
    onMouseLeave: (e: React.MouseEvent<HTMLButtonElement>) => { e.currentTarget.style.backgroundColor = theme.button.secondary.bg; },
  };

  return (
    <div className="max-w-5xl w-full mx-auto px-6 py-8 flex-1">
      <div className="mb-6">
        <h2 className="text-base font-semibold" style={{ color: theme.sidebar.text }}>
          Archive
        </h2>
        <p className="text-sm mt-1" style={{ color: theme.sidebar.textSecondary }}>
          Archived diagrams are kept for the record. They stay out of the Diagrams list, the Data view and exports, and
          open read-only. Anyone in the group can unarchive one.
        </p>
      </div>

      {items === null ? (
        <p className="text-sm py-16 text-center" style={{ color: theme.sidebar.textSecondary }}>
          Loading the archive…
        </p>
      ) : loadError ? (
        <div className="flex flex-col items-center gap-3 py-16">
          <p className="text-sm" style={{ color: theme.sidebar.textSecondary }}>
            Something went wrong loading the archive.
          </p>
          <button
            onClick={() => void refresh()}
            className="px-4 py-2 rounded-lg text-sm font-medium transition-colors"
            style={secondaryButtonStyle}
            {...hover}
          >
            Try again
          </button>
        </div>
      ) : items.length === 0 ? (
        <p className="text-sm py-16 text-center" style={{ color: theme.sidebar.textSecondary }}>
          Nothing is archived. To archive a diagram, use Archive on its ⋯ menu.
        </p>
      ) : (
        <div
          className="rounded-xl border overflow-hidden"
          style={{ backgroundColor: theme.sidebar.surface, borderColor: theme.sidebar.border, boxShadow: theme.shadow.sm }}
        >
          {items.map((item, i) => (
            <div
              key={item.id}
              className="flex items-center gap-4 px-4 py-3"
              style={i > 0 ? { borderTop: `1px solid ${theme.sidebar.border}` } : undefined}
            >
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold truncate" style={{ color: theme.sidebar.text }}>
                  {item.title}
                </p>
                <p className="text-xs mt-0.5" style={{ color: theme.sidebar.textSecondary }}>
                  {item.folderName ? `${item.folderName} · ` : ''}
                  archived{item.archivedBy ? ` by ${item.archivedBy}` : ''} · {relativeTime(item.archivedAt)}
                </p>
              </div>
              <button
                onClick={() => void openLibraryDiagram(item.id)}
                disabled={busyId === item.id}
                className="px-3 py-1.5 rounded-lg text-sm font-medium transition-colors disabled:opacity-50"
                style={secondaryButtonStyle}
                {...hover}
              >
                Open
              </button>
              <button
                onClick={() => void handleUnarchive(item)}
                disabled={busyId === item.id}
                className="px-3 py-1.5 rounded-lg text-sm font-medium transition-colors disabled:opacity-50"
                style={secondaryButtonStyle}
                {...hover}
              >
                Unarchive
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
