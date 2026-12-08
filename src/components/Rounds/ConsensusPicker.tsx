// The Consensus picker (spec §3.6): the same Type → Category → Kind choices as
// everywhere else, compact enough for a table cell, plus a blank type for "no
// consensus". Picks go to the review store, so the table and the canvas agree.
import type { ConsensusCode } from '../../api/rounds';
import {
  categoryChoices, effectiveCategory, hasCategories, kindChoices, nextCode,
  type MoveCode, type Vocabulary,
} from '../../data/vocabulary';
import type { ReviewMove } from '../../rounds/agreement';
import { useReviewStore } from '../../rounds/reviewStore';
import type { SupportType } from '../../types/elements';
import { PickerOptions } from '../Properties/CodePicker';

const TYPE_OPTIONS: { value: SupportType | ''; label: string }[] = [
  { value: '', label: '—' },
  { value: 'action', label: 'Action' },
  { value: 'question', label: 'Question' },
  { value: 'other', label: 'Other' },
];

const selectClass =
  'block w-full min-w-0 rounded-md border border-[var(--border)] bg-white! px-1! py-0.5! text-[12px] text-[var(--text)] disabled:cursor-not-allowed disabled:opacity-60';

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

/** The compact Type → Category → Kind picker, with a blank (—) type for "no consensus".
 *  Used by the review table and the canvas review panel. */
export function ConsensusPicker({ move, vocab, disabled }: { move: ReviewMove; vocab: Vocabulary; disabled: boolean }) {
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
