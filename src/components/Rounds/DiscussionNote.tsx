// A move's discussion note (spec §3.6), stored as an analytic note on the master.
import { useRef, useState } from 'react';
import { upsertDiscussionNote } from '../../rounds/discussionNotes';

/** The move's discussion note: saved on blur; follows teammates' edits while not being typed in.
 *  Used by the review table and the canvas review panel. */
export function DiscussionNote({ moveId, text, readOnly }: { moveId: string; text: string; readOnly: boolean }) {
  const [draft, setDraft] = useState(text);
  const [focused, setFocused] = useState(false);
  // Only a note the user actually typed in is written back, so a blur can't
  // undo a teammate's edit that arrived while the box had focus.
  const typed = useRef(false);
  if (!focused && draft !== text) setDraft(text);

  if (readOnly) {
    return <div className="whitespace-pre-wrap">{text}</div>;
  }
  const rows = Math.min(8, Math.max(2, Math.ceil(draft.length / 28) + draft.split('\n').length - 1));
  return (
    <textarea
      aria-label="Discussion note"
      placeholder="Discussion note"
      className="block w-full resize-none rounded-md border border-[var(--border)] bg-white! px-1! py-0.5! text-[12px] leading-[16px] text-[var(--text)] placeholder:text-[var(--text-secondary)]"
      rows={rows}
      value={draft}
      onFocus={() => { typed.current = false; setFocused(true); }}
      onChange={(e) => { typed.current = true; setDraft(e.target.value); }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          typed.current = false;
          setDraft(text);
          e.currentTarget.blur();
        }
      }}
      onBlur={() => {
        setFocused(false);
        if (typed.current) upsertDiscussionNote(moveId, draft);
        typed.current = false;
      }}
    />
  );
}
