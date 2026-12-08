// The review as a table (spec §3.6): the Data view in review mode. One row per
// move under its component, each coder's code with their flag and private
// note, a Consensus picker and a Discussion note. Laid out to fit a laptop or
// a shared screen: compact component columns, cells that wrap, no sideways scroll.
import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { ChevronDown, ChevronUp, Flag } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import type { ConsensusCode } from '../../api/rounds';
import { buildDataset } from '../../data/buildRows';
import { useStoreDataSource } from '../../data/sources';
import {
  categoryChoices, effectiveCategory, hasCategories, kindChoices, nextCode, vocabularyFromCodebook,
  type MoveCode, type Vocabulary,
} from '../../data/vocabulary';
import { reviewMoves, reviewSummary, SPLIT_LABEL, type ReviewMove } from '../../rounds/agreement';
import { discussionNoteFor, upsertDiscussionNote } from '../../rounds/discussionNotes';
import { useReviewStore } from '../../rounds/reviewStore';
import { useDiagramStore } from '../../store';
import { useCloudStore } from '../../store/cloudStore';
import { useOpenRoundContext, usePermissions, useRoundStore } from '../../store/roundStore';
import { useToastStore } from '../../store/toastStore';
import type { SupportType } from '../../types/elements';
import { PickerOptions } from '../Properties/CodePicker';
import { RowMenu } from '../DataView/RowMenu';
import { codeText, needsDiscussion, reviewRoundId, reviewRowIndexForElement, reviewRows, type ReviewRow } from './reviewRows';

const EMPTY_VOCAB: Vocabulary = { categories: [], kinds: [] };

// Row tint and the stripe at its left edge, by agreement.
const TINT = { agreed: '#EAF3E3', disagreed: '#FDEBDD', none: '#F3F3F3' } as const;
const STRIPE = { agreed: '#5A8A3A', disagreed: '#D9822B', none: '#BFBFBF' } as const;
const REPEAT_GRAY = '#9A9A9A'; // a component's cells repeated on its later rows
const RULE_GROUP = '#A6A6A6';
const RULE_ROW = '#E3E3E3';
const CURRENT_OUTLINE = '#2563EB'; // the row Prev / Next or a jump landed on

const TYPE_OPTIONS: { value: SupportType | ''; label: string }[] = [
  { value: '', label: '—' },
  { value: 'action', label: 'Action' },
  { value: 'question', label: 'Question' },
  { value: 'other', label: 'Other' },
];

const selectClass =
  'block w-full min-w-0 rounded-md border border-[var(--border)] bg-white! px-1! py-0.5! text-[12px] text-[var(--text)] disabled:cursor-not-allowed disabled:opacity-60';
const buttonClass =
  'inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-white! px-2.5! py-1! text-[13px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--hover)] disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-white';

/** What the Consensus picker shows: the explicit pick, else the agreed code; null = blank. */
function shownConsensus(m: ReviewMove): MoveCode | null {
  if (m.consensus?.supportType === null) return null;
  const e = m.effective;
  if (!e) return null;
  return {
    supportType: e.supportType,
    ...(e.categoryId ? { category: e.categoryId } : {}),
    ...(e.kindId ? { subtype: e.kindId } : {}),
  };
}

const toConsensus = (c: MoveCode): ConsensusCode => ({
  supportType: c.supportType, category: c.category ?? null, subtype: c.subtype ?? null,
});
const BLANK: ConsensusCode = { supportType: null, category: null, subtype: null };

/** The compact Type → Category → Kind picker, with a blank (—) type for "no consensus". */
function ConsensusPicker({ move, vocab, disabled }: { move: ReviewMove; vocab: Vocabulary; disabled: boolean }) {
  const code = shownConsensus(move);
  const pick = (next: ConsensusCode) => void useReviewStore.getState().setConsensus(move.moveId, next);
  const type = code?.supportType ?? '';
  // Edit from what is shown: a kind's own category.
  const shown: MoveCode | null = code ? { ...code, category: effectiveCategory(code, vocab) } : null;
  const kindType = shown && shown.supportType !== 'action' ? shown.supportType : null;

  return (
    <div className="flex flex-col gap-0.5">
      <select
        aria-label="Consensus type"
        className={selectClass}
        value={type}
        disabled={disabled}
        onChange={(e) => {
          const v = e.target.value as SupportType | '';
          pick(v === '' ? BLANK : toConsensus(nextCode(shown ?? { supportType: 'action' }, { type: v }, vocab)));
        }}
      >
        {TYPE_OPTIONS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
      </select>
      {shown && kindType && hasCategories(vocab, kindType) && (
        <select
          aria-label="Consensus category"
          className={selectClass}
          value={shown.category ?? ''}
          disabled={disabled}
          onChange={(e) => pick(toConsensus(nextCode(shown, { category: e.target.value || null }, vocab)))}
        >
          <PickerOptions options={categoryChoices(vocab, kindType, shown.category)} />
        </select>
      )}
      {shown && kindType && (
        <select
          aria-label="Consensus kind"
          className={selectClass}
          value={shown.subtype ?? ''}
          disabled={disabled}
          onChange={(e) => pick(toConsensus(nextCode(shown, { kind: e.target.value || null }, vocab)))}
        >
          <PickerOptions options={kindChoices(vocab, kindType, shown.category, shown.subtype)} />
        </select>
      )}
    </div>
  );
}

/** The move's discussion note: saved on blur; follows teammates' edits while not being typed in. */
function DiscussionNote({ moveId, text, readOnly }: { moveId: string; text: string; readOnly: boolean }) {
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

const ReviewTableRow = memo(function ReviewTableRow({ row, first, vocab, note, current, consensusDisabled, notesReadOnly, onMenu }: {
  row: ReviewRow;
  /** The first shown row of its group (the filter can hide the group's first row). */
  first: boolean;
  vocab: Vocabulary;
  note: string;
  current: boolean;
  consensusDisabled: boolean;
  notesReadOnly: boolean;
  onMenu: (e: ReactMouseEvent, elementId: string) => void;
}) {
  const { move, cell, group } = row;
  const status = move.agreement.status;
  const c = group.component;
  const repeat = !first;
  const td: CSSProperties = {
    borderTop: `1px solid ${first ? RULE_GROUP : RULE_ROW}`,
    verticalAlign: 'top',
    overflowWrap: 'anywhere',
  };
  const comp: CSSProperties = { ...td, color: repeat ? REPEAT_GRAY : undefined };
  // A component cell stands for the component; the rest of the row for the move.
  const onComponent = (e: ReactMouseEvent) => onMenu(e, c?.id ?? move.moveId);
  const onMove = (e: ReactMouseEvent) => onMenu(e, move.moveId);
  const by = [cell.by, cell.time].filter(Boolean).join(' · ');

  return (
    <tr
      data-move={move.moveId}
      style={{
        background: TINT[status],
        outline: current ? `2px solid ${CURRENT_OUTLINE}` : undefined,
        outlineOffset: -2,
      }}
    >
      <td className="px-1! py-1!" style={{ ...comp, borderLeft: `4px solid ${STRIPE[status]}` }} onContextMenu={onComponent}>
        {c ? c.part : '—'}
      </td>
      <td className="px-1! py-1!" style={comp} onContextMenu={onComponent} title={c?.content || undefined}>
        {c ? <div className="line-clamp-2">{c.content}</div> : <span className="italic">Not linked to a component</span>}
      </td>
      <td className="px-1! py-1!" style={comp} onContextMenu={onComponent}>{c?.who}</td>
      <td className="px-1! py-1!" style={comp} onContextMenu={onComponent}>{c?.time}</td>
      <td className="px-1! py-1!" style={td} onContextMenu={onMove}>
        <div className="whitespace-pre-wrap">{cell.content}</div>
        {by && <div className="text-[11px] text-[var(--text-secondary)]">{by}</div>}
      </td>
      {move.coders.map((coder) => (
        <td key={coder.userId} className="px-1! py-1!" style={td} onContextMenu={onMove}>
          <div className="flex items-start gap-1">
            <span className="min-w-0 flex-1">{codeText(coder.code, vocab)}</span>
            {coder.flagged && (
              <span title="Flagged for the meeting" aria-label="Flagged for the meeting" className="shrink-0 pt-0.5!" style={{ color: STRIPE.disagreed }}>
                <Flag size={12} fill="currentColor" aria-hidden />
              </span>
            )}
          </div>
          {coder.note && <div className="mt-0.5! whitespace-pre-wrap text-[11px] italic text-[var(--text-secondary)]">{coder.note}</div>}
        </td>
      ))}
      <td className="px-1! py-1!" style={td} onContextMenu={onMove}>
        <div className="mb-0.5! text-[11px] font-medium" style={{ color: status === 'none' ? '#6B6B6B' : STRIPE[status] }}>
          {status === 'agreed' ? 'Agreed' : status === 'none' ? 'Nobody coded' : SPLIT_LABEL[move.agreement.split ?? 'type']}
        </div>
        <ConsensusPicker move={move} vocab={vocab} disabled={consensusDisabled} />
      </td>
      <td className="px-1! py-1!" style={td} onContextMenu={onMove}>
        <DiscussionNote moveId={move.moveId} text={note} readOnly={notesReadOnly} />
      </td>
    </tr>
  );
});

/** The Data view of a diagram in review mode. */
export function ReviewTable() {
  const source = useStoreDataSource();
  const { inputs, codebook, openElement } = source;
  const permissions = usePermissions();
  const context = useOpenRoundContext();
  const viewReviewRoundId = useRoundStore((s) => s.viewReviewRoundId);
  const diagramId = useCloudStore((s) => s.diagramId);
  const roundId = reviewRoundId(context, viewReviewRoundId);
  const roundState = context?.current?.state ?? null;
  const store = useReviewStore(useShallow((s) => ({
    review: s.review, loading: s.loading, error: s.error, roundId: s.roundId, diagramId: s.diagramId,
  })));
  const notes = useDiagramStore((s) => s.notes);

  // Load this diagram's review; refresh one already loaded (the canvas may
  // have loaded it) and again when the round's state changes.
  useEffect(() => {
    if (roundId === null || diagramId === null) return;
    const s = useReviewStore.getState();
    if (s.roundId === roundId && s.diagramId === diagramId && s.review) void s.refetch();
    else void s.load(roundId, diagramId);
  }, [roundId, diagramId, roundState]);

  const ours = store.roundId === roundId && store.diagramId === diagramId;
  const review = ours ? store.review : null;
  const finalized = review?.state === 'finalized';

  const vocab = useMemo(() => (codebook ? vocabularyFromCodebook(codebook) : EMPTY_VOCAB), [codebook]);
  const groups = useMemo(() => buildDataset(inputs, codebook), [inputs, codebook]);
  const doc = inputs[0]?.doc;
  const moves = useMemo(() => (review && doc ? reviewMoves(review, doc, codebook) : []), [review, doc, codebook]);
  const allRows = useMemo(() => reviewRows(groups, moves), [groups, moves]);
  const [onlyDiscuss, setOnlyDiscuss] = useState(false);
  const rows = useMemo(() => (onlyDiscuss ? allRows.filter((r) => needsDiscussion(r.move)) : allRows), [allRows, onlyDiscuss]);
  const summary = useMemo(() => reviewSummary(moves), [moves]);
  const coders = review?.coders.filter((c) => !c.removed) ?? [];

  const noteByMove = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of allRows) {
      const n = discussionNoteFor(notes, r.move.moveId);
      if (n) m.set(r.move.moveId, n.text);
    }
    return m;
  }, [allRows, notes]);

  // The row Prev / Next or a jump landed on; scrolled to the middle on each new nonce.
  const [current, setCurrent] = useState<{ moveId: string; nonce: number } | null>(null);
  const nonce = useRef(0);
  const scroller = useRef<HTMLDivElement>(null);
  const goTo = useCallback((moveId: string) => setCurrent({ moveId, nonce: ++nonce.current }), []);
  useEffect(() => {
    if (!current) return;
    const tr = scroller.current?.querySelector<HTMLElement>(`tr[data-move="${CSS.escape(current.moveId)}"]`);
    tr?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [current]);

  const disagreements = useMemo(
    () => rows.flatMap((r, i) => (r.move.agreement.status === 'disagreed' ? [i] : [])),
    [rows],
  );
  const step = (dir: 1 | -1) => {
    if (disagreements.length === 0) return;
    const at = current ? rows.findIndex((r) => r.move.moveId === current.moveId) : -1;
    let next: number | undefined;
    if (dir === 1) next = disagreements.find((i) => i > at) ?? disagreements[0];
    else next = [...disagreements].reverse().find((i) => at < 0 || i < at) ?? disagreements[disagreements.length - 1];
    goTo(rows[next].move.moveId);
  };

  // "Show in Data view" from the diagram lands on the move's row (a component's
  // first row), clearing the filter when it hides the row.
  const dataFocus = useCloudStore((s) => s.dataFocus);
  useEffect(() => {
    if (!dataFocus) return;
    const { clearDataFocus } = useCloudStore.getState();
    if (!review) {
      // Wait for the review; give up if it can't load.
      if (ours && !store.loading) clearDataFocus();
      return;
    }
    const index = reviewRowIndexForElement(rows, dataFocus.elementId);
    if (index >= 0) {
      goTo(rows[index].move.moveId);
      clearDataFocus();
      return;
    }
    // The filter hides it: show every row (with a notice), then this runs
    // again with them. Responds to the external jump request, like the Data view's.
    if (onlyDiscuss && reviewRowIndexForElement(allRows, dataFocus.elementId) >= 0) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setOnlyDiscuss(false);
      useToastStore.getState().addToast('info', 'Filters cleared to show this row.');
      return;
    }
    clearDataFocus();
  }, [dataFocus, review, ours, store.loading, rows, allRows, onlyDiscuss, goTo]);

  const [menu, setMenu] = useState<{ x: number; y: number; elementId: string } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const onMenu = useCallback((e: ReactMouseEvent, elementId: string) => {
    e.preventDefault();
    setMenu({ x: e.clientX, y: e.clientY, elementId });
  }, []);

  let body;
  if (roundId === null || diagramId === null) {
    body = <Message>This diagram has no review.</Message>;
  } else if (!review) {
    body = ours && store.error ? (
      <div className="flex flex-col items-center gap-3 py-16!">
        <p className="text-sm text-[var(--text-secondary)]">{store.error}</p>
        <button type="button" className={buttonClass} onClick={() => void useReviewStore.getState().load(roundId, diagramId)}>
          Try again
        </button>
      </div>
    ) : <Message>Loading the review…</Message>;
  } else if (allRows.length === 0) {
    body = <Message>No responsive moves in this diagram.</Message>;
  } else if (rows.length === 0) {
    body = <Message>No disagreements or flagged moves.</Message>;
  } else {
    body = (
      <table className="w-full border-separate text-[12px] leading-[16px] text-[var(--text)]" style={{ tableLayout: 'fixed', borderSpacing: 0 }}>
        <colgroup>
          <col style={{ width: 40 }} />
          <col style={{ width: '15%' }} />
          <col style={{ width: '6%' }} />
          <col style={{ width: '6%' }} />
          <col style={{ width: '17%' }} />
          {coders.map((c) => <col key={c.userId} />)}
          <col style={{ width: '14%' }} />
          <col style={{ width: '14%' }} />
        </colgroup>
        <thead>
          <tr>
            {['Part', 'Component', 'Who', 'Time', 'Move'].map((h) => <Th key={h}>{h}</Th>)}
            {coders.map((c) => (
              <Th key={c.userId}>
                {c.displayName}
                {!c.submitted && <span className="block text-[11px] font-normal text-[var(--text-secondary)]">not submitted</span>}
              </Th>
            ))}
            <Th>Consensus</Th>
            <Th>Discussion note</Th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <ReviewTableRow
              key={r.move.moveId}
              row={r}
              first={i === 0 || rows[i - 1].group !== r.group}
              vocab={vocab}
              note={noteByMove.get(r.move.moveId) ?? ''}
              current={current?.moveId === r.move.moveId}
              consensusDisabled={finalized}
              notesReadOnly={finalized || !permissions.notes}
              onMenu={onMenu}
            />
          ))}
        </tbody>
      </table>
    );
  }

  return (
    <div className="flex h-full min-h-0 w-full flex-col bg-[var(--app-bg)]">
      <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border)] bg-[var(--chrome-bg)] px-4! py-2!">
        <h2 className="mr-2! text-[15px] font-semibold text-[var(--text)]">
          Review{review ? ` · ${review.roundName}` : ''}
        </h2>
        {review && (
          <span className="text-[12px] text-[var(--text-secondary)]">
            {summary.agree} agree · {summary.disagree} disagree · {summary.settled} of {summary.disagree} settled
            {finalized && ' · finalized (read-only)'}
          </span>
        )}
        <div className="ml-auto! flex flex-wrap items-center gap-2">
          <label className="inline-flex cursor-pointer items-center gap-1 text-[13px]! font-normal! tracking-normal! normal-case! text-[var(--text-secondary)]! select-none">
            <input type="checkbox" className="accent-[var(--accent)]" checked={onlyDiscuss} onChange={(e) => setOnlyDiscuss(e.target.checked)} />
            Disagreements and flagged only
          </label>
          <button type="button" className={buttonClass} disabled={disagreements.length === 0} onClick={() => step(-1)} title="Previous disagreement">
            <ChevronUp size={14} aria-hidden /> Prev
          </button>
          <button type="button" className={buttonClass} disabled={disagreements.length === 0} onClick={() => step(1)} title="Next disagreement">
            <ChevronDown size={14} aria-hidden /> Next
          </button>
        </div>
      </div>
      <div
        ref={scroller}
        className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden bg-white!"
        // The menu is fixed at the cursor, so scrolling closes it.
        onWheel={menu ? closeMenu : undefined}
      >
        {body}
      </div>
      {menu && (
        <RowMenu
          x={menu.x}
          y={menu.y}
          onClose={closeMenu}
          onShow={() => openElement(diagramId, menu.elementId, { readable: true })}
        />
      )}
    </div>
  );
}

function Th({ children }: { children: ReactNode }) {
  return (
    <th
      className="sticky top-0 z-[2] bg-[#F2F2F2] px-1! py-1! text-left align-bottom text-[12px] font-bold"
      style={{ borderBottom: `1px solid ${RULE_GROUP}`, overflowWrap: 'anywhere' }}
    >
      {children}
    </th>
  );
}

function Message({ children }: { children: ReactNode }) {
  return <p className="py-16! text-center text-sm text-[var(--text-secondary)]">{children}</p>;
}
