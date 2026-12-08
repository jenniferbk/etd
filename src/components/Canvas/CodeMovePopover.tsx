// "Code move…" from the right-click menu: the shared picker in a small
// popover at the cursor (spec §4.2). Closes on Escape or an outside click.
import { useEffect, useMemo, useRef } from 'react';
import { useDiagramStore } from '../../store';
import { isSupportElement, isTeacherSupportElement } from '../../types';
import { theme } from '../../utils/theme';
import { vocabularyFromStyleConfig } from '../../data/vocabulary';
import { CodePicker } from '../Properties/CodePicker';
import { CodingNoteFields } from '../Rounds/CodingNoteFields';
import { useDiagramMode } from '../../store/roundStore';

export function CodeMovePopover({ elementId, x, y, onClose }: {
  elementId: string;
  x: number;
  y: number;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const element = useDiagramStore((s) => s.elements.find((el) => el.id === elementId));
  const styleConfig = useDiagramStore((s) => s.styleConfig);
  const setMoveCode = useDiagramStore((s) => s.setMoveCode);
  const vocabulary = useMemo(() => vocabularyFromStyleConfig(styleConfig), [styleConfig]);
  // A coding copy: a note and flag can be set from the right-click too.
  const coding = useDiagramMode() === 'coding';

  useEffect(() => {
    const handleMouseDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose]);

  if (!element || (!isSupportElement(element) && !isTeacherSupportElement(element))) return null;

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label="Code move"
      className="fixed z-50 p-3 rounded-lg shadow-xl border flex flex-col gap-3"
      style={{
        left: x,
        top: y,
        backgroundColor: theme.properties.bg,
        borderColor: theme.properties.border,
        color: theme.sidebar.text,
      }}
    >
      <CodePicker
        vocabulary={vocabulary}
        code={{
          supportType: element.supportType,
          category: isSupportElement(element) ? element.category : undefined,
          subtype: element.subtype,
        }}
        onChange={(code) => setMoveCode(element.id, code)}
      />
      {coding && isSupportElement(element) && <CodingNoteFields moveId={element.id} />}
    </div>
  );
}
