// The one Type → Category → Kind picker (spec §4.2). Renders three labelled
// field blocks as siblings, so the parent decides the layout (a row in the
// Properties panel, a column in the canvas popover).
import { useId } from 'react';
import type { SupportType } from '../../types';
import { theme } from '../../utils/theme';
import {
  categoryChoices, effectiveCategory, groupOptions, hasCategories, kindChoices, nextCode,
} from '../../data/vocabulary';
import type { MoveCode, PickerOption, Vocabulary } from '../../data/vocabulary';

const TYPES: { value: SupportType; label: string }[] = [
  { value: 'action', label: 'Action' },
  { value: 'question', label: 'Question' },
  { value: 'other', label: 'Other' },
];

const labelStyle = {
  color: theme.sidebar.textSecondary,
  fontSize: '0.6875rem',
  fontWeight: 600,
  letterSpacing: '0.05em',
  textTransform: 'uppercase' as const,
};

const selectStyle = {
  backgroundColor: theme.input.bg,
  borderColor: theme.input.border,
  color: theme.input.text,
  outlineColor: theme.focus.ring,
};

const selectClass =
  'px-3 py-2 text-sm border rounded-lg transition-all duration-150 cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2';

/** Options for a native select; grouped options render as `<optgroup>`. */
export function PickerOptions({ options }: { options: PickerOption[] }) {
  return (
    <>
      {groupOptions(options).map((o) =>
        'options' in o ? (
          <optgroup key={`group:${o.group}`} label={o.group}>
            {o.options.map((k) => (
              <option key={k.value} value={k.value} disabled={k.disabled}>{k.label}</option>
            ))}
          </optgroup>
        ) : (
          <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>
        ),
      )}
    </>
  );
}

export function CodePicker({ vocabulary, code, onChange }: {
  vocabulary: Vocabulary;
  code: MoveCode;
  onChange: (next: MoveCode) => void;
}) {
  const id = useId();
  const type = code.supportType;
  // Show the kind's own category when the move has a kind (older files store
  // only the kind), and edit from what is shown.
  const shown: MoveCode = { ...code, category: effectiveCategory(code, vocabulary) };
  // A kind id the vocabulary doesn't know at all: its kind was deleted.
  const deletedKind = type !== 'action' && !!code.subtype && !vocabulary.kinds.some((k) => k.id === code.subtype);

  const kindOptions = type === 'action' ? [] : kindChoices(vocabulary, type, shown.category, code.subtype).map((o) =>
    deletedKind && o.value === code.subtype ? { value: o.value, label: '[Deleted kind — pick a new one]', disabled: true } : o,
  );

  return (
    <>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-type`} style={labelStyle}>Type</label>
        <select
          id={`${id}-type`}
          value={type}
          onChange={(e) => onChange(nextCode(shown, { type: e.target.value as SupportType }, vocabulary))}
          className={selectClass}
          style={selectStyle}
        >
          {TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
        </select>
      </div>
      {type !== 'action' && hasCategories(vocabulary, type) && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-category`} style={labelStyle}>Category</label>
          <select
            id={`${id}-category`}
            value={shown.category ?? ''}
            onChange={(e) => onChange(nextCode(shown, { category: e.target.value || null }, vocabulary))}
            className={selectClass}
            style={selectStyle}
          >
            <PickerOptions options={categoryChoices(vocabulary, type, shown.category)} />
          </select>
        </div>
      )}
      {type !== 'action' && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-kind`} style={labelStyle}>Kind</label>
          <select
            id={`${id}-kind`}
            value={code.subtype ?? ''}
            onChange={(e) => onChange(nextCode(shown, { kind: e.target.value || null }, vocabulary))}
            className={selectClass}
            style={{ ...selectStyle, color: deletedKind ? theme.danger.fg : selectStyle.color }}
          >
            <PickerOptions options={kindOptions} />
          </select>
        </div>
      )}
    </>
  );
}
