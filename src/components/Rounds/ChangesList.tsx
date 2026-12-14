// Master change marks: the coding banner's button and its list of every
// change, with Go to (not for removed elements) and Checked.
import { useEffect, useRef, useState } from 'react';
import { focusElement } from '../../data/focusElement';
import { theme } from '../../utils/theme';
import { ChangeBody, CheckedButton } from './ChangeDetails';
import { changeTag, changesButtonText } from './roundLabels';
import { useChangeMarks } from './useChangeMarks';

export function ChangesButton({ className, style }: { className: string; style: React.CSSProperties }) {
  const marks = useChangeMarks();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const count = marks?.changes.length ?? 0;

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (count === 0) return null;
  return (
    <div ref={box} className="relative flex-shrink-0">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className={className}
        style={{ ...style, color: theme.colors.warning, borderColor: theme.colors.warning }}
      >
        {changesButtonText(count)}
      </button>
      {open && marks && (
        <div
          role="dialog"
          aria-label="Changes from the master"
          className="absolute right-0 mt-1! z-50 flex flex-col gap-3 p-3 rounded-lg shadow-lg overflow-y-auto"
          style={{ width: 340, maxHeight: 420, background: theme.sidebar.bg, border: `1px solid ${theme.sidebar.border}` }}
        >
          {marks.changes.map((c) => (
            <div key={c.elementId} className="flex flex-col gap-1.5 pb-3 last:pb-0" style={{ borderBottom: `1px solid ${theme.sidebar.border}` }}>
              <span className="text-xs font-semibold" style={{ color: theme.colors.warning }}>{changeTag(c.status)}</span>
              <ChangeBody change={c} />
              <div className="flex gap-2">
                <CheckedButton change={c} />
                {c.status !== 'removed' && (
                  <button
                    onClick={() => {
                      focusElement(c.elementId, { readable: true });
                      setOpen(false);
                    }}
                    className="px-2.5 py-1 text-sm rounded-md underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                    style={{ color: theme.sidebar.textSecondary, outlineColor: theme.focus.ring }}
                  >
                    Go to
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
