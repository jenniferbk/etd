// The Data grid's right-click menu: one item, "Show on diagram".
import { useEffect, useRef } from 'react';
import { LocateFixed } from 'lucide-react';

/** A menu at the cursor. Closes on a click elsewhere, Escape, or leaving the window. */
export function RowMenu({ x, y, onShow, onClose }: { x: number; y: number; onShow: () => void; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    button.current?.focus({ preventScroll: true });
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('blur', onClose);
    window.addEventListener('resize', onClose);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('blur', onClose);
      window.removeEventListener('resize', onClose);
    };
  }, [onClose]);

  // Keep the menu on screen near the right and bottom edges.
  const left = Math.min(x, window.innerWidth - 190);
  const top = Math.min(y, window.innerHeight - 44);

  return (
    <div
      ref={ref}
      role="menu"
      className="fixed z-50 min-w-[180px] rounded-lg border border-[var(--border)] bg-white! py-1! shadow-xl"
      style={{ left, top }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <button
        ref={button}
        type="button"
        role="menuitem"
        className="flex w-full items-center gap-2 px-3! py-1.5! text-left text-[13px] text-[var(--text)] hover:bg-[var(--hover)] focus-visible:bg-[var(--hover)] focus-visible:outline-none"
        onClick={() => {
          onClose();
          onShow();
        }}
      >
        <LocateFixed size={14} />
        Show on diagram
      </button>
    </div>
  );
}
