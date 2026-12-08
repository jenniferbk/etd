import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../api/client';
import { friendlyError } from '../../api/friendlyError';
import type { LiveDoc } from '../../live/ops';
import type { CodebookCategory, CodebookKind, KindType } from '../../data/types';
import { activeCategories, findCategoryByLabel } from '../../data/codebook';
import { useCodebookStore } from '../../store/codebookStore';
import { CategoryRow, CategorySelect } from './CategoryRow';
import { CodebookLog } from './CodebookLog';
import { KindRow } from './KindRow';
import { MergeDialog } from './MergeDialog';

interface GroupDataDiagram { snapshot: LiveDoc }

const SECTIONS: { type: KindType; title: string }[] = [
  { type: 'question', title: 'Questions' },
  { type: 'other', title: 'Other' },
];
const field = 'rounded-md border border-[var(--border)] bg-white! px-2! py-1! text-[13px] text-[var(--text)]';
const btn = 'rounded-md px-2! py-1! text-xs text-[var(--text-secondary)] hover:bg-[var(--hover-bg)] hover:text-[var(--text)]';

/** The group's codebook: kinds by type then category (by category id), with a change log. */
export function CodebookPage({ groupId }: { groupId: number }) {
  const codebook = useCodebookStore((s) => s.byGroup[groupId]);
  const { addKind, updateKind, mergeKind, addCategory, updateCategory } = useCodebookStore.getState();
  const [loadError, setLoadError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [mergeFrom, setMergeFrom] = useState<CodebookKind | null>(null);
  const diagramsRef = useRef<Promise<GroupDataDiagram[] | null> | null>(null);

  // Library data is fetched once per group; used to seed the codebook on first
  // use and to count coded moves for the change-type warning.
  const loadDiagrams = useCallback((): Promise<GroupDataDiagram[] | null> => {
    diagramsRef.current ??= api<{ diagrams: GroupDataDiagram[] }>(`/api/groups/${groupId}/data`)
      .then((r) => r.diagrams)
      .catch(() => null);
    return diagramsRef.current;
  }, [groupId]);

  useEffect(() => {
    let cancelled = false;
    diagramsRef.current = null;
    setLoadError(null);
    void (async () => {
      const diagrams = await loadDiagrams();
      try {
        await useCodebookStore.getState().ensure(groupId, (diagrams ?? []).map((d) => d.snapshot));
        if (!cancelled) setVersion((v) => v + 1);
      } catch (err) {
        if (!cancelled) setLoadError(friendlyError(err));
      }
    })();
    return () => { cancelled = true; };
  }, [groupId, loadDiagrams]);

  const kinds = useMemo(() => [...(codebook?.kinds ?? [])].sort((a, b) => a.position - b.position), [codebook]);
  const categories = useMemo(
    () => [...(codebook?.categories ?? [])].sort((a, b) => a.position - b.position),
    [codebook],
  );
  const categoryOf = (id: string) => categories.find((c) => c.id === id);
  const activeOf = (type: KindType) => (codebook ? activeCategories(codebook, type) : []);
  const labelOf = (id: string | undefined) => kinds.find((k) => k.id === id)?.label;

  const countMoves = (kindId: string) => async (): Promise<number | null> => {
    const diagrams = await loadDiagrams();
    if (diagrams === null) return null;
    let n = 0;
    for (const d of diagrams) {
      for (const el of d.snapshot.elements ?? []) {
        if (el.type === 'support' && el.subtype === kindId) n++;
      }
    }
    return n;
  };

  const changed = () => setVersion((v) => v + 1);
  const patch = (k: CodebookKind) => async (p: Parameters<typeof updateKind>[2]) => {
    try { await updateKind(groupId, k.id, p); } catch (e) { throw new Error(friendlyError(e)); }
    changed();
  };
  /** Adds a category and resolves to its new id. */
  const newCategory = (type: KindType) => async (label: string): Promise<string> => {
    let cb;
    try { cb = await addCategory(groupId, { label, type }); } catch (e) { throw new Error(friendlyError(e)); }
    changed();
    const added = findCategoryByLabel(cb, label, type);
    if (!added) throw new Error('The new category did not load. Reload the page and try again.');
    return added.id;
  };
  const patchCategory = (c: CodebookCategory) => async (p: Parameters<typeof updateCategory>[2]) => {
    try { await updateCategory(groupId, c.id, p); } catch (e) { throw new Error(friendlyError(e)); }
    changed();
  };

  const active = kinds.filter((k) => k.status === 'active' && k.mergedInto === undefined);
  const retired = kinds.filter((k) => k.status !== 'active' || k.mergedInto !== undefined);

  const renderRow = (k: CodebookKind) => (
    <KindRow
      key={k.id}
      kind={k}
      mergedIntoLabel={labelOf(k.mergedInto)}
      categories={activeOf(k.type)}
      category={categoryOf(k.categoryId)}
      onNewCategory={newCategory(k.type)}
      onPatch={patch(k)}
      onMerge={() => setMergeFrom(k)}
      countMoves={countMoves(k.id)}
    />
  );

  return (
    <div className="max-w-5xl w-full mx-auto px-6! py-8! flex-1 overflow-y-auto" data-group-id={groupId}>
      <h2 className="text-lg font-semibold text-[var(--text)]">Codebook</h2>
      {loadError && <p role="alert" className="mt-2! text-sm text-red-700">{loadError}</p>}
      {!codebook && !loadError && <p className="mt-2! text-sm text-[var(--text-secondary)]">Loading…</p>}

      {codebook && (
        <>
          <AddKind categoriesOf={activeOf} onNewCategory={newCategory} onAdd={async (b) => {
            try { await addKind(groupId, b); } catch (e) { throw new Error(friendlyError(e)); }
            changed();
          }} />

          {SECTIONS.map(({ type, title }) => {
            const ofType = active.filter((k) => k.type === type);
            const cats = categories.filter((c) => c.type === type);
            // A kind whose category id is not in the list (should not happen) still shows.
            const orphans = ofType.filter((k) => !cats.some((c) => c.id === k.categoryId));
            return (
              <section key={type} aria-label={title} className="mt-6!">
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-semibold text-[var(--text)]">{title}</h3>
                  <AddCategory type={type} title={title} onAdd={newCategory(type)} />
                </div>
                {ofType.length === 0 && cats.length === 0 && <p className="mt-1! text-sm text-[var(--text-secondary)]">None yet.</p>}
                {cats.map((cat) => {
                  const inCat = ofType.filter((k) => k.categoryId === cat.id);
                  return (
                    <div key={cat.id} className="mt-3!">
                      <CategoryRow
                        category={cat}
                        onRename={(label) => patchCategory(cat)({ label })}
                        onRetire={() => patchCategory(cat)({ status: 'retired' })}
                        onRestore={() => patchCategory(cat)({ status: 'active' })}
                      />
                      {inCat.length === 0 ? (
                        <p className="mt-1! text-sm text-[var(--text-secondary)]">No active kinds.</p>
                      ) : (
                        <ul className="mt-1! divide-y divide-[var(--border)] rounded-lg border border-[var(--border)] bg-white">
                          {inCat.map(renderRow)}
                        </ul>
                      )}
                    </div>
                  );
                })}
                {orphans.length > 0 && (
                  <div className="mt-3!">
                    <h4 className="text-xs uppercase tracking-wide text-[var(--text-secondary)]">Category not found</h4>
                    <ul className="mt-1! divide-y divide-[var(--border)] rounded-lg border border-[var(--border)] bg-white">
                      {orphans.map(renderRow)}
                    </ul>
                  </div>
                )}
              </section>
            );
          })}

          {retired.length > 0 && (
            <details className="mt-6!">
              <summary className="cursor-pointer text-sm font-semibold text-[var(--text)]">Retired ({retired.length})</summary>
              <ul className="mt-2! divide-y divide-[var(--border)] rounded-lg border border-[var(--border)] bg-white">
                {retired.map(renderRow)}
              </ul>
            </details>
          )}
        </>
      )}

      <CodebookLog groupId={groupId} codebook={codebook} version={version} />

      <MergeDialog
        kind={mergeFrom}
        targets={mergeFrom ? active.filter((k) => k.type === mergeFrom.type && k.id !== mergeFrom.id) : []}
        onClose={() => setMergeFrom(null)}
        onMerge={async (into) => {
          if (!mergeFrom) return;
          try { await mergeKind(groupId, mergeFrom.id, into); } catch (e) { throw new Error(friendlyError(e)); }
          changed();
        }}
      />
    </div>
  );
}

function AddCategory({ type, title, onAdd }: {
  type: KindType;
  title: string;
  onAdd: (label: string) => Promise<string>;
}) {
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const l = label.trim();
    if (!l || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onAdd(l);
      setLabel('');
      setOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not add the category.');
    } finally {
      setBusy(false);
    }
  };

  if (!open) {
    return <button className={btn} data-add-category={type} onClick={() => { setError(null); setOpen(true); }}>Add category</button>;
  }
  return (
    <form className="flex flex-wrap items-center gap-1" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <input
        autoFocus
        aria-label={`New ${title} category`}
        placeholder="Category label"
        value={label}
        onChange={(e) => setLabel(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); }}
        className={field}
      />
      <button type="submit" className={btn} disabled={busy || !label.trim()}>Add</button>
      <button type="button" className={btn} onClick={() => setOpen(false)}>Cancel</button>
      {error && <span role="alert" className="text-xs text-red-700">{error}</span>}
    </form>
  );
}

function AddKind({ categoriesOf, onNewCategory, onAdd }: {
  /** Active categories of a type. */
  categoriesOf: (type: KindType) => CodebookCategory[];
  onNewCategory: (type: KindType) => (label: string) => Promise<string>;
  onAdd: (b: { label: string; categoryId: string; type: KindType }) => Promise<void>;
}) {
  const [label, setLabel] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [type, setType] = useState<KindType>('question');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const categories = categoriesOf(type);
  // A category retired (or of the other type) since it was picked no longer counts.
  const chosen = categories.some((c) => c.id === categoryId) ? categoryId : '';
  const ready = label.trim() !== '' && chosen !== '';

  const submit = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onAdd({ label: label.trim(), categoryId: chosen, type });
      setLabel('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not add the kind.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="mt-4! flex flex-wrap items-end gap-2"
      onSubmit={(e) => { e.preventDefault(); void submit(); }}
    >
      <label className="flex flex-col gap-1 text-xs normal-case! tracking-normal! font-normal! text-[var(--text-secondary)]!">
        Type
        <select value={type} onChange={(e) => { setType(e.target.value as KindType); setCategoryId(''); }} className={field}>
          <option value="question">Question</option>
          <option value="other">Other</option>
        </select>
      </label>
      <label className="flex flex-col gap-1 text-xs normal-case! tracking-normal! font-normal! text-[var(--text-secondary)]!">
        Category
        <CategorySelect
          categories={categories}
          value={chosen}
          onChange={setCategoryId}
          onNew={onNewCategory(type)}
          className={field}
        />
      </label>
      <label className="flex flex-col gap-1 text-xs normal-case! tracking-normal! font-normal! text-[var(--text-secondary)]!">
        Label
        <input value={label} onChange={(e) => setLabel(e.target.value)} className={`${field} min-w-48`} />
      </label>
      <button
        type="submit"
        disabled={!ready || busy}
        className="rounded-md border border-[var(--border-strong)] px-3! py-1! text-[13px] font-medium text-[var(--text)] hover:bg-[var(--hover-bg)] disabled:opacity-40"
      >
        Add kind
      </button>
      {error && <p role="alert" className="basis-full text-sm text-red-700">{error}</p>}
    </form>
  );
}
