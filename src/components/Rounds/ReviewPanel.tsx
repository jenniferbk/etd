// The canvas's review panel (spec §3.6): clicking a move in review mode shows
// each coder's code, flag and private note, where they split, the Consensus
// picker and the Discussion note. The same picker and note as the review
// table, writing to the same review, so a change in either shows in the other.
import { useMemo, type ReactNode } from 'react';
import { Flag } from 'lucide-react';
import { vocabularyFromCodebook, vocabularyFromStyleConfig } from '../../data/vocabulary';
import { SPLIT_LABEL } from '../../rounds/agreement';
import { discussionNoteFor } from '../../rounds/discussionNotes';
import { useDiagramStore } from '../../store';
import { usePermissions } from '../../store/roundStore';
import { theme } from '../../utils/theme';
import { ConsensusPicker } from './ConsensusPicker';
import { DiscussionNote } from './DiscussionNote';
import { codeText, RING_COLOR } from './reviewRows';
import type { SelectedReviewMove } from './useCanvasReview';

const labelStyle = {
  color: theme.sidebar.textSecondary,
  fontSize: '0.6875rem',
  fontWeight: 600,
  letterSpacing: '0.05em',
  textTransform: 'uppercase' as const,
};

function Section({ label, className, children }: { label: string; className: string; children: ReactNode }) {
  return (
    <div className={`flex flex-col gap-1.5 min-w-0 ${className}`}>
      <span style={labelStyle}>{label}</span>
      {children}
    </div>
  );
}

/** Shown in place of Properties while a move is selected in review mode. */
export function ReviewPanel({ move, codebook, finalized }: SelectedReviewMove) {
  const element = useDiagramStore((s) => s.elements.find((e) => e.id === move.moveId));
  const styleConfig = useDiagramStore((s) => s.styleConfig);
  const notes = useDiagramStore((s) => s.notes);
  const permissions = usePermissions();
  const vocab = useMemo(
    () => (codebook ? vocabularyFromCodebook(codebook) : vocabularyFromStyleConfig(styleConfig)),
    [codebook, styleConfig],
  );

  const status = move.agreement.status;
  const statusText = status === 'agreed'
    ? 'Agreed'
    : status === 'none' ? 'Nobody coded' : SPLIT_LABEL[move.agreement.split ?? 'type'];
  const attribution = element && 'attribution' in element ? element.attribution : undefined;
  const by = [attribution?.speaker, attribution?.timestamp].filter(Boolean).join(' · ');
  const content = element && 'content' in element ? element.content : '';
  const note = discussionNoteFor(notes, move.moveId)?.text ?? '';

  return (
    <div
      role="region"
      aria-label="Review of this move"
      className="max-h-72 overflow-y-auto border-t px-5! py-4! panel-transition"
      style={{
        background: theme.properties.bgGradient,
        borderColor: theme.properties.border,
        boxShadow: theme.properties.shadow,
      }}
    >
      <div className="flex gap-6 items-start text-sm" style={{ color: theme.sidebar.text }}>
        <Section label="Responsive move" className="flex-1 basis-56">
          <p className="whitespace-pre-wrap">{content}</p>
          {by && <p className="text-xs" style={{ color: theme.sidebar.textSecondary }}>{by}</p>}
          <p className="text-xs font-semibold" style={{ color: RING_COLOR[status] }}>{statusText}</p>
        </Section>

        <Section label="Coders" className="flex-[2] basis-72">
          <div className="flex flex-wrap gap-2">
            {move.coders.map((c) => (
              <div
                key={c.userId}
                className="min-w-40 flex-1 rounded-md border px-2.5! py-1.5!"
                style={{ borderColor: theme.input.border, backgroundColor: theme.input.bg }}
              >
                <div className="flex items-baseline gap-1.5">
                  <span className="font-semibold">{c.displayName}</span>
                  {!c.submitted && <span className="text-xs" style={{ color: theme.sidebar.textSecondary }}>not submitted</span>}
                </div>
                <div className="flex items-start gap-1">
                  <span className="min-w-0 flex-1">{codeText(c.code, vocab)}</span>
                  {c.flagged && (
                    <span title="Flagged for the meeting" aria-label="Flagged for the meeting" className="shrink-0 pt-0.5!" style={{ color: RING_COLOR.disagreed }}>
                      <Flag size={12} fill="currentColor" aria-hidden />
                    </span>
                  )}
                </div>
                {c.note && <p className="mt-0.5! whitespace-pre-wrap text-xs italic" style={{ color: theme.sidebar.textSecondary }}>{c.note}</p>}
              </div>
            ))}
          </div>
        </Section>

        <Section label="Consensus" className="w-48 flex-shrink-0">
          <ConsensusPicker move={move} vocab={vocab} disabled={finalized} />
        </Section>

        <Section label="Discussion note" className="w-56 flex-shrink-0">
          <DiscussionNote key={move.moveId} moveId={move.moveId} text={note} readOnly={finalized || !permissions.notes} />
        </Section>
      </div>
    </div>
  );
}
