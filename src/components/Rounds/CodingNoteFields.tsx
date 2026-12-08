// A move's private note and "Flag for meeting" in a coding copy (spec §3.5).
// Both save to the coder's layer with the code; they appear beside that
// coder's code once review starts.
import { useId } from 'react';
import { useCodingStore } from '../../rounds/codingSync';
import { EMPTY_META } from '../../rounds/coding';
import { theme } from '../../utils/theme';

const labelStyle = {
  color: theme.sidebar.textSecondary,
  fontSize: '0.6875rem',
  fontWeight: 600,
  letterSpacing: '0.05em',
  textTransform: 'uppercase' as const,
};

/** The server keeps up to 2000 characters of a note. */
const NOTE_MAX = 2000;

export function CodingNoteFields({ moveId }: { moveId: string }) {
  const id = useId();
  const meta = useCodingStore((s) => s.meta.get(moveId) ?? EMPTY_META);
  const setMeta = useCodingStore((s) => s.setMeta);

  return (
    <div className="flex flex-col gap-1.5" style={{ minWidth: 220 }}>
      <label htmlFor={`${id}-note`} style={labelStyle}>Private note</label>
      <textarea
        id={`${id}-note`}
        value={meta.note}
        maxLength={NOTE_MAX}
        rows={2}
        placeholder="e.g. torn between Explanation and Justification"
        onChange={(e) => setMeta(moveId, { note: e.target.value })}
        className="px-3 py-2 text-sm border rounded-lg resize-y focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
        style={{
          backgroundColor: theme.input.bg,
          borderColor: theme.input.border,
          color: theme.input.text,
          outlineColor: theme.focus.ring,
        }}
      />
      <label
        className="inline-flex items-center gap-2 text-sm cursor-pointer"
        style={{ color: theme.sidebar.text, textTransform: 'none', letterSpacing: 'normal', fontWeight: 400 }}
      >
        <input
          type="checkbox"
          checked={meta.flagged}
          onChange={(e) => setMeta(moveId, { flagged: e.target.checked })}
        />
        Flag for meeting
      </label>
    </div>
  );
}
