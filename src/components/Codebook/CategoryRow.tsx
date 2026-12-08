import { useState } from 'react';
import type { CodebookCategory } from '../../data/types';
import { friendlyError } from '../../api/friendlyError';

const btn = 'rounded-md px-2! py-1! text-xs text-[var(--text-secondary)] hover:bg-[var(--hover-bg)] hover:text-[var(--text)]';
const field = 'rounded-md border border-[var(--border)] bg-white! px-1.5! py-1! text-[13px] text-[var(--text)]';

interface CategoryRowProps {
  category: CodebookCategory;
  /** Each rejects with a message to show inline. */
  onRename: (label: string) => Promise<void>;
  onRetire: () => Promise<void>;
  onRestore: () => Promise<void>;
}

/** A category's header on the Codebook page: its label, Rename, and Retire/Restore. */
export function CategoryRow({ category, onRename, onRetire, onRestore }: CategoryRowProps) {
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const retired = category.status === 'retired';

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      setRenaming(false);
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusy(false);
    }
  };
  const save = () => {
    const label = draft.trim();
    if (label) void run(() => onRename(label));
  };

  return (
    <div data-category-id={category.id}>
      <div className="flex flex-wrap items-center gap-2">
        {renaming ? (
          <input
            autoFocus
            aria-label={`Rename category ${category.label}`}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') save();
              if (e.key === 'Escape') setRenaming(false);
            }}
            className={`${field} min-w-48`}
          />
        ) : (
          <h4 className={`text-xs uppercase tracking-wide ${retired ? 'text-[var(--text-secondary)] opacity-70' : 'text-[var(--text-secondary)]'}`}>
            {category.label}
            {retired && <span className="ml-1! normal-case tracking-normal italic">(retired)</span>}
          </h4>
        )}
        <span className="ml-auto flex flex-wrap items-center gap-1">
          {renaming ? (
            <>
              <button className={btn} disabled={busy || !draft.trim()} onClick={save}>Save</button>
              <button className={btn} onClick={() => setRenaming(false)}>Cancel</button>
            </>
          ) : (
            <>
              <button className={btn} onClick={() => { setError(null); setDraft(category.label); setRenaming(true); }}>Rename</button>
              <button className={btn} disabled={busy} onClick={() => void run(retired ? onRestore : onRetire)}>
                {retired ? 'Restore' : 'Retire'}
              </button>
            </>
          )}
        </span>
      </div>
      {error && <p role="alert" className="mt-1! text-xs text-red-700">{error}</p>}
    </div>
  );
}

const NEW = '__new_category__';

interface CategorySelectProps {
  /** Active categories of the kind's type, in order. */
  categories: CodebookCategory[];
  /** A category id, or '' for none chosen yet. */
  value: string;
  onChange: (categoryId: string) => void;
  /** Adds a category with this label and resolves to its id. */
  onNew: (label: string) => Promise<string>;
  /** The current category when it is not active, so the select can still show it. */
  current?: CodebookCategory;
  ariaLabel?: string;
  autoFocus?: boolean;
  className?: string;
}

/** A select of a type's active categories plus "New category…", which prompts for a label and adds it. */
export function CategorySelect({ categories, value, onChange, onNew, current, ariaLabel, autoFocus, className }: CategorySelectProps) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const showCurrent = current !== undefined && !categories.some((c) => c.id === current.id);

  const pickNew = async () => {
    const label = window.prompt('New category label')?.trim();
    if (!label) return;
    setBusy(true);
    setError(null);
    try {
      onChange(await onNew(label));
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <select
        autoFocus={autoFocus}
        aria-label={ariaLabel}
        value={value}
        disabled={busy}
        onChange={(e) => {
          if (e.target.value === NEW) void pickNew();
          else { setError(null); onChange(e.target.value); }
        }}
        className={className}
      >
        {value === '' && <option value="" disabled>Choose…</option>}
        {showCurrent && <option value={current.id} disabled>{current.label}{current.status === 'retired' ? ' (retired)' : ''}</option>}
        {categories.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
        <option value={NEW}>New category…</option>
      </select>
      {error && <span role="alert" className="text-xs text-red-700">{error}</span>}
    </>
  );
}
