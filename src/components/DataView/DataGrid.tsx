// The Data grid: Anna's layout (spec §3) as a plain table. Header colors,
// widths and gray repeats follow the approved sample workbook.
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { DATA_COLUMNS, type DataColumn, type DataColumnGroup } from '../../data/columns';
import { categoryChoices, hasCategories, kindChoices, nextCode, vocabularyFromCodebook, type MoveCode, type Vocabulary } from '../../data/vocabulary';
import { clipCommit, moveContentCommit, type CommitVia } from '../../data/cellCommit';
import type { CellEdit } from '../../data/edits';
import { elementForCell } from '../../data/jump';
import type { Codebook, DataColumnKey, DataRow, MoveCell, MoveSlot } from '../../data/types';
import type { ArgumentType } from '../../types/elements';
import { OpenButton, SelectEditor, TextEditor, type SelectOption } from './cells';
import type { Permissions } from '../../rounds/modes';
import { dataCellEditable, STATUS_LOCKED_TITLE } from '../../rounds/gating';
import { RowMenu } from './RowMenu';

// sample_generator.py GROUPFILL
const GROUPFILL: Record<DataColumnGroup, string> = {
  Episode: '#D9D9D9',
  Component: '#FCE4D6',
  'First pass (untyped)': '#EDEDED',
  Question: '#DDEBF7',
  Other: '#FFF2CC',
  IDs: '#F2F2F2',
  '': '#FFFFFF',
};
const REPEAT_GRAY = '#BFBFBF'; // sample's gray for repeated cells
const RULE_GROUP = '#A6A6A6'; // thin rule above each component group
const RULE_EPISODE = '#000000'; // dark rule above each episode
const RULE_ROW = '#EBEBEB'; // gridline between rows of one group
const GRIDLINE = '#E3E3E3';
const MISSING_RED = '#C00000';
const MISMATCH_AMBER = '#9C5700';
const FOCUS_FILL = '#FFF2A8'; // a row just jumped to from the diagram
const FOCUS_MS = 1500;

const HEADER_ROW1_H = 22;
const STICKY_KEYS: DataColumnKey[] = ['seq', 'episode']; // the sample freezes panes at C3
const WIDTHS_KEY = 'etd.dataGridWidths';
const MIN_WIDTH = 32;

const VISIBLE: DataColumn[] = DATA_COLUMNS.filter((c) => !c.hidden);
/** The extra column's header fill (a practice round's Others). */
const EXTRA_FILL = '#EDE7F6';
/** Excel character widths to pixels. */
const toPx = (chars: number) => Math.round(chars * 7 + 10);

const PART_TYPE: Record<string, Exclude<ArgumentType, 'qualifier'>> = {
  D: 'data', C: 'claim', W: 'warrant', B: 'backing', R: 'rebuttal',
};
const CONTRIBUTORS = ['given', 'student', 'teacher', 'joint', 'implicit'];

function loadWidths(): Record<string, number> {
  try {
    const raw = JSON.parse(localStorage.getItem(WIDTHS_KEY) ?? 'null') as Record<string, unknown> | null;
    const out: Record<string, number> = {};
    if (raw && typeof raw === 'object') {
      for (const [k, v] of Object.entries(raw)) if (typeof v === 'number' && v >= MIN_WIDTH) out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}
function saveWidths(w: Record<string, number>) {
  try {
    localStorage.setItem(WIDTHS_KEY, JSON.stringify(w));
  } catch { /* not remembered; widths reset next visit */ }
}

// ---- cell specs

type Spec =
  | { mode: 'readonly'; node: ReactNode; title?: string; open?: () => void }
  | {
      mode: 'text'; node: ReactNode; initial: string; multiline?: boolean; commit: (v: string, via: CommitVia) => void;
      /** Read-only text shown under the editor (a move's timestamp). */
      aside?: string; title?: string; open?: () => void;
    }
  | {
      mode: 'select'; node: ReactNode; value: string; options: SelectOption[];
      commit: (v: string) => void; dismiss?: (reason: 'blur' | 'escape') => void; title?: string; open?: () => void;
    };

interface Ctx {
  codebook: Codebook | null;
  /** The codebook as picker choices; empty while the codebook loads. */
  vocab: Vocabulary;
  pendingType: 'question' | 'other' | undefined;
  edit: (diagramKey: string, edits: CellEdit[]) => void;
  setPending: (moveId: string, type: 'question' | 'other' | null) => void;
  /** Opens the editor in another column of the same row (Type → Category or Kind). */
  editCell: (key: string, col: DataColumnKey) => void;
  open: (diagramId: number | null, id: string) => void;
  speaker: (diagramKey: string, elementId: string) => string;
}

const muted = (text: string, title?: string) => (
  <span className="italic" style={{ color: '#808080' }} title={title}>{text}</span>
);

function kindNode(m: MoveCell, slot: MoveSlot): { node: ReactNode; title?: string } {
  const k = m.kind;
  if (!k) return { node: '' };
  if (k.missing) return { node: <span style={{ color: MISSING_RED }}>{k.id}</span>, title: 'This kind is not in the codebook' };
  if (slot !== 'untyped' && k.type !== slot) {
    return {
      node: <span style={{ color: MISMATCH_AMBER }}>⚠ {k.label}</span>,
      title: `type mismatch: the codebook now lists this as a ${k.type === 'question' ? 'Question' : 'Other'} kind`,
    };
  }
  if (k.retired) return { node: <>{k.label} {muted('(retired)')}</>, title: 'Retired kind' };
  return { node: k.label };
}

function categoryNode(m: MoveCell, slot: MoveSlot): { node: ReactNode; title?: string } {
  const c = m.category;
  if (!c) return { node: '' };
  // Missing first: a missing category's type is a placeholder.
  if (c.missing) return { node: <span style={{ color: MISSING_RED }}>? not in codebook</span>, title: `Category ${c.id} is not in the codebook` };
  if (slot !== 'untyped' && c.type !== slot) {
    return {
      node: <span style={{ color: MISMATCH_AMBER }}>⚠ {c.label}</span>,
      title: `type mismatch: the codebook lists this as a ${c.type === 'question' ? 'Question' : 'Other'} category`,
    };
  }
  if (c.retired) return { node: <>{c.label} {muted('(retired)')}</>, title: 'Retired category' };
  return { node: c.label };
}

/** A typed move's current code, with the category it shows (the kind's when it has one). */
const moveCode = (m: MoveCell, slot: 'question' | 'other'): MoveCode => ({
  supportType: slot,
  ...(m.category ? { category: m.category.id } : {}),
  ...(m.kind ? { subtype: m.kind.id } : {}),
});

const EMPTY_VOCAB: Vocabulary = { categories: [], kinds: [] };

function moveSpecs(key: DataColumnKey, row: DataRow, ctx: Ctx): Spec | null {
  const slot: MoveSlot | null = key.startsWith('untyped_') ? 'untyped' : key.startsWith('question_') ? 'question' : key.startsWith('other_') ? 'other' : null;
  if (!slot) return null;
  const field = key.slice(slot.length + 1);
  const m = row[slot];
  const dk = row.group.diagramKey;
  if (!m) return { mode: 'readonly', node: '' };
  switch (field) {
    case 'move':
      return {
        mode: 'text', node: m.text, initial: m.content, multiline: true,
        aside: m.time ? `(${m.time}) · edit the time on the canvas` : undefined,
        open: () => ctx.open(row.group.diagramId, m.id),
        commit: (v) => {
          const edits = moveContentCommit(m, v);
          if (edits.length) ctx.edit(dk, edits);
        },
      };
    case 'by': {
      const raw = ctx.speaker(dk, m.id);
      return {
        mode: 'text', node: m.by, initial: raw,
        commit: (v) => { if (v.trim() !== raw) ctx.edit(dk, [{ kind: 'attribution', elementId: m.id, field: 'speaker', value: v.trim() }]); },
      };
    }
    case 'type': {
      const pending = ctx.pendingType;
      return {
        mode: 'select',
        node: pending ? (pending === 'question' ? 'Question' : 'Other') : '',
        value: pending ?? '',
        options: [{ value: '', label: '—' }, { value: 'question', label: 'Question' }, { value: 'other', label: 'Other' }],
        commit: (v) => {
          if (v === 'question' || v === 'other') {
            ctx.setPending(m.id, v);
            ctx.editCell(rowKey(row), hasCategories(ctx.vocab, v) ? 'untyped_category' : 'untyped_kind');
          } else {
            ctx.setPending(m.id, null);
          }
        },
      };
    }
    case 'category': {
      if (slot === 'untyped') {
        const pending = ctx.pendingType;
        if (!pending) return { mode: 'readonly', node: '', title: 'Choose a Type first' };
        // The move leaves the untyped group as soon as anything is committed.
        return {
          mode: 'select', node: muted('choose a category'), value: '',
          options: categoryChoices(ctx.vocab, pending),
          commit: (v) => {
            const edits: CellEdit[] = [{ kind: 'moveType', moveId: m.id, supportType: pending }];
            if (v) edits.push({ kind: 'moveCategory', moveId: m.id, categoryId: v, clearKind: false });
            ctx.setPending(m.id, null);
            ctx.edit(dk, edits);
          },
          dismiss: (reason) => {
            ctx.setPending(m.id, null);
            if (reason === 'blur') ctx.edit(dk, [{ kind: 'moveType', moveId: m.id, supportType: pending }]);
          },
        };
      }
      const { node, title } = categoryNode(m, slot);
      if (!ctx.codebook) return { mode: 'readonly', node, title: 'Loading the codebook…' };
      const cur = moveCode(m, slot);
      return {
        mode: 'select', node, title, value: cur.category ?? '',
        options: categoryChoices(ctx.vocab, slot, cur.category),
        commit: (v) => {
          if (v === (cur.category ?? '')) return;
          const next = nextCode(cur, { category: v || null }, ctx.vocab);
          ctx.edit(dk, [{
            kind: 'moveCategory', moveId: m.id, categoryId: next.category ?? null,
            clearKind: cur.subtype !== undefined && next.subtype === undefined,
          }]);
        },
      };
    }
    case 'kind': {
      if (slot === 'untyped') {
        const pending = ctx.pendingType;
        if (!pending) return { mode: 'readonly', node: '', title: 'Choose a Type first' };
        const sendType = (kindId: string | null) => {
          const edits: CellEdit[] = [{ kind: 'moveType', moveId: m.id, supportType: pending }];
          if (kindId) {
            const next = nextCode({ supportType: pending }, { kind: kindId }, ctx.vocab);
            edits.push({ kind: 'moveKind', moveId: m.id, kindId, categoryId: next.category ?? null });
          }
          ctx.setPending(m.id, null);
          ctx.edit(dk, edits);
        };
        return {
          mode: 'select', node: muted('choose a kind'), value: '',
          options: kindChoices(ctx.vocab, pending, undefined),
          commit: (v) => sendType(v || null),
          dismiss: (reason) => (reason === 'blur' ? sendType(null) : ctx.setPending(m.id, null)),
        };
      }
      const { node, title } = kindNode(m, slot);
      if (!ctx.codebook) return { mode: 'readonly', node, title: 'Loading the codebook…' };
      const cur = moveCode(m, slot);
      // Narrow to the move's category only when it is a live choice for this
      // slot; a missing or wrong-type category lists every kind, so picking
      // one also repairs the category.
      const c = m.category;
      const within = c && !c.missing && c.type === slot ? c.id : undefined;
      return {
        mode: 'select', node, title, value: cur.subtype ?? '',
        options: kindChoices(ctx.vocab, slot, within, cur.subtype),
        commit: (v) => {
          if (v === (cur.subtype ?? '')) return;
          const next = nextCode(cur, { kind: v || null }, ctx.vocab);
          ctx.edit(dk, [{ kind: 'moveKind', moveId: m.id, kindId: v || null, categoryId: next.category ?? null }]);
        },
      };
    }
  }
  return null;
}

/** A cell whose edits the open diagram's permissions don't allow shows read-only
 *  (keeping its jump to the diagram); Status says why it is closed. */
function gate(key: DataColumnKey, spec: Spec, permissions: Permissions | undefined): Spec {
  if (!permissions || spec.mode === 'readonly' || dataCellEditable(key, permissions)) return spec;
  const title = key === 'status' ? STATUS_LOCKED_TITLE : spec.title;
  return { mode: 'readonly', node: spec.node, title, open: spec.open };
}

function specFor(col: DataColumn, row: DataRow, seq: number, ctx: Ctx): Spec {
  const g = row.group;
  const c = g.component;
  const dk = g.diagramKey;
  const ep = g.episode;
  const episodeEdit = (field: 'clip' | 'discipline' | 'status' | 'sgwc', v: string) => {
    const next = v.trim();
    if (next === (ep[field] ?? '')) return;
    ctx.edit(dk, [{ kind: 'episode', field, value: next === '' ? null : next }]);
  };
  const choices = (vals: string[]): SelectOption[] => [{ value: '', label: '—' }, ...vals.map((v) => ({ value: v, label: v }))];

  switch (col.key) {
    case 'seq':
      return { mode: 'readonly', node: seq };
    case 'episode':
      return {
        mode: 'text', node: g.episodeTitle, initial: g.episodeTitle,
        commit: (v) => { const t = v.trim(); if (t && t !== g.episodeTitle) ctx.edit(dk, [{ kind: 'title', value: t }]); },
      };
    case 'clip':
      if (!ep.clip && g.clipSuggestion) {
        return {
          mode: 'text', node: muted(g.clipSuggestion), initial: g.clipSuggestion,
          title: 'Suggested from the info box. Edit it, or press Enter to keep it.',
          commit: (v, via) => {
            const edits = clipCommit(v, via, g.clipSuggestion!);
            if (edits.length) ctx.edit(dk, edits);
          },
        };
      }
      return { mode: 'text', node: ep.clip ?? '', initial: ep.clip ?? '', commit: (v) => episodeEdit('clip', v) };
    case 'status':
      return { mode: 'select', node: ep.status ?? '', value: ep.status ?? '', options: choices(['vetted', 'not vetted']), commit: (v) => episodeEdit('status', v) };
    case 'sgwc':
      return { mode: 'select', node: ep.sgwc ?? '', value: ep.sgwc ?? '', options: choices(['SG', 'WC']), commit: (v) => episodeEdit('sgwc', v) };
    case 'discipline':
      return { mode: 'text', node: ep.discipline ?? '', initial: ep.discipline ?? '', commit: (v) => episodeEdit('discipline', v) };
    case 'part': {
      if (!c) return { mode: 'readonly', node: '—' };
      // An implicit component is always a warrant (same rule as the Properties panel).
      const opts: SelectOption[] = Object.keys(PART_TYPE).map((p) => ({
        value: p, label: p, disabled: c.contributor === 'implicit' && PART_TYPE[p] !== 'warrant',
      }));
      if (c.part === 'Q') opts.unshift({ value: 'Q', label: 'Q', disabled: true });
      return {
        mode: 'select', node: c.part, value: c.part, options: opts,
        open: () => ctx.open(g.diagramId, c.id),
        commit: (v) => { if (v !== c.part && PART_TYPE[v]) ctx.edit(dk, [{ kind: 'part', elementId: c.id, argumentType: PART_TYPE[v] }]); },
      };
    }
    case 'contributor':
      if (!c) return { mode: 'readonly', node: '' };
      return {
        mode: 'select', node: c.contributor, value: c.contributor,
        options: CONTRIBUTORS.map((v) => ({ value: v, label: v })),
        commit: (v) => { if (v !== c.contributor) ctx.edit(dk, [{ kind: 'contributor', elementId: c.id, value: v }]); },
      };
    case 'content':
      if (!c) return { mode: 'readonly', node: muted('(not linked to a component)') };
      return {
        mode: 'text', node: c.content, initial: c.content, multiline: true,
        commit: (v) => { if (v.trim() !== c.content) ctx.edit(dk, [{ kind: 'elementContent', elementId: c.id, value: v.trim() }]); },
      };
    case 'who': {
      if (!c) return { mode: 'readonly', node: '' };
      const raw = ctx.speaker(dk, c.id);
      return {
        mode: 'text', node: c.who, initial: raw,
        commit: (v) => { if (v.trim() !== raw) ctx.edit(dk, [{ kind: 'attribution', elementId: c.id, field: 'speaker', value: v.trim() }]); },
      };
    }
    case 'time':
      if (!c) return { mode: 'readonly', node: '' };
      return {
        mode: 'text', node: c.time, initial: c.time,
        commit: (v) => { if (v.trim() !== c.time) ctx.edit(dk, [{ kind: 'attribution', elementId: c.id, field: 'timestamp', value: v.trim() }]); },
      };
    case 'qualifier':
      return { mode: 'readonly', node: c?.qualifier ?? '', title: c?.qualifier ? 'Edit qualifiers on the canvas' : undefined };
    case 'links':
      return { mode: 'readonly', node: c?.links ?? '' };
    case 'note':
      return { mode: 'readonly', node: c?.note ?? '', title: c?.note ? 'Edit notes in the Notes panel' : undefined };
    default:
      return moveSpecs(col.key, row, ctx) ?? { mode: 'readonly', node: '' };
  }
}

// ---- rows

interface RowProps {
  row: DataRow;
  seq: number;
  editingCol: DataColumnKey | null;
  pendingType: 'question' | 'other' | undefined;
  codebook: Codebook | null;
  vocab: Vocabulary;
  /** Briefly filled after a jump from the diagram. */
  highlighted: boolean;
  permissions: Permissions | undefined;
  /** The extra trailing column's cell for this row, when the grid has one. */
  extra?: { text: string; title?: string };
  actions: Omit<Ctx, 'codebook' | 'vocab' | 'pendingType'> & {
    startEdit: (key: string, col: DataColumnKey) => void;
    /** Closes the editor; `refocus` returns keyboard focus to the cell. */
    stopEdit: (key: string, col: DataColumnKey, refocus: boolean) => void;
    /** Right-click: the row menu for this cell's element. */
    menu: (e: ReactMouseEvent, row: DataRow, col: DataColumnKey) => void;
  };
}

const rowKey = (row: DataRow) =>
  `${row.group.diagramKey}:${row.group.key}:${row.untyped?.id ?? ''}:${row.question?.id ?? ''}:${row.other?.id ?? ''}`;

// Row windowing. A table with sticky columns re-lays out on every scroll in
// proportion to its row count, so only rows near the viewport are mounted.
// Unmeasured rows use an estimate; mounted rows are measured and remembered.
const EST_FIRST_ROW = 37; // two wrapped lines + padding + rule
const EST_CONT_ROW = 21; // continuation rows are one line
const OVERSCAN_PX = 800;
const estimate = (row: DataRow) => (row.firstOfGroup ? EST_FIRST_ROW : EST_CONT_ROW);

/** Index of the last row whose top is at or above `y`. */
function rowAt(offsets: number[], y: number): number {
  let lo = 0;
  let hi = offsets.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (offsets[mid] <= y) lo = mid;
    else hi = mid - 1;
  }
  return Math.max(0, lo);
}

const GridRow = memo(function GridRow({ row, seq, editingCol, pendingType, codebook, vocab, highlighted, permissions, actions, extra }: RowProps) {
  const ctx: Ctx = { ...actions, codebook, vocab, pendingType };
  const key = rowKey(row);
  const continuation = !row.firstOfGroup;
  const rule = row.firstOfEpisode ? RULE_EPISODE : row.firstOfGroup ? RULE_GROUP : RULE_ROW;

  return (
    <tr data-key={key}>
      {VISIBLE.map((col) => {
        const spec = gate(col.key, specFor(col, row, seq, ctx), permissions);
        const stop = (refocus: boolean) => actions.stopEdit(key, col.key, refocus);
        const gray = continuation && col.repeats;
        const sticky = STICKY_KEYS.includes(col.key);
        const editing = editingCol === col.key && spec.mode !== 'readonly';
        const editable = spec.mode !== 'readonly';
        const style: CSSProperties = {
          borderTop: `1px solid ${rule}`,
          borderRight: `1px solid ${col.key === 'episode' ? RULE_GROUP : GRIDLINE}`,
          color: gray ? REPEAT_GRAY : undefined,
          whiteSpace: gray ? 'nowrap' : 'pre-wrap',
          overflow: 'hidden',
          textOverflow: gray ? 'ellipsis' : undefined,
          overflowWrap: 'anywhere',
          background: highlighted ? FOCUS_FILL : '#FFFFFF',
          transition: 'background-color 300ms',
          ...(sticky ? { position: 'sticky', left: col.key === 'seq' ? 0 : 'var(--seq-w)', zIndex: 1 } : {}),
          ...(col.key === 'seq' ? { color: '#808080', textAlign: 'right' } : {}),
        };
        let body: ReactNode = spec.node;
        if (editing && spec.mode === 'text') {
          body = (
            <>
              <TextEditor
                initial={spec.initial}
                multiline={spec.multiline}
                onCommit={(v, via) => { stop(via === 'enter'); spec.commit(v, via); }}
                onCancel={() => stop(true)}
              />
              {spec.aside && <div className="text-[11px]" style={{ color: '#808080' }}>{spec.aside}</div>}
            </>
          );
        } else if (editing && spec.mode === 'select') {
          body = (
            <SelectEditor
              value={spec.value}
              options={spec.options}
              onCommit={(v) => { stop(true); spec.commit(v); }}
              onDismiss={(reason) => { stop(reason === 'escape'); spec.dismiss?.(reason); }}
            />
          );
        } else if (spec.open) {
          body = (
            <div className="flex items-start">
              <div className="min-w-0 flex-1" style={gray ? { overflow: 'hidden', textOverflow: 'ellipsis' } : undefined}>{spec.node}</div>
              <OpenButton onOpen={spec.open} label="Select on the canvas" />
            </div>
          );
        }
        return (
          <td
            key={col.key}
            data-cell={`${key}|${col.key}`}
            style={style}
            title={spec.title}
            tabIndex={editable && !editing ? 0 : undefined}
            className={`px-1! py-0.5! align-top text-[12px] leading-[16px] ${editable && !editing ? 'cursor-text hover:bg-[var(--hover)]! focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--accent)]' : ''}`}
            onClick={editable && !editing ? () => actions.startEdit(key, col.key) : undefined}
            onContextMenu={editing ? undefined : (e) => actions.menu(e, row, col.key)}
            onKeyDown={
              editable && !editing
                ? (e) => {
                    if (e.key === 'Enter' || e.key === 'F2') {
                      e.preventDefault();
                      actions.startEdit(key, col.key);
                    }
                  }
                : undefined
            }
          >
            {body}
          </td>
        );
      })}
      {extra && (
        <td
          title={extra.title}
          className="px-1! py-0.5! align-top text-[12px] leading-[16px]"
          style={{
            borderTop: `1px solid ${rule}`,
            borderRight: `1px solid ${GRIDLINE}`,
            whiteSpace: 'pre-wrap',
            overflowWrap: 'anywhere',
            background: highlighted ? FOCUS_FILL : '#FFFFFF',
          }}
        >
          {extra.text}
        </td>
      )}
    </tr>
  );
}, (a, b) => {
  // The extra cell is a fresh object each render: compare its text instead.
  const { extra: ea, ...ra } = a;
  const { extra: eb, ...rb } = b;
  if (ea?.text !== eb?.text || ea?.title !== eb?.title) return false;
  return (Object.keys(ra) as (keyof typeof ra)[]).every((k) => ra[k] === rb[k]);
});

// ---- grid

export interface DataGridProps {
  rows: DataRow[];
  /** Original row number (#) for each row, aligned with `rows`. */
  seqs: number[];
  codebook: Codebook | null;
  onEdit: (diagramKey: string, edits: CellEdit[]) => void;
  /** `readable` comes from the right-click "Show on diagram", which also zooms a far-out canvas in. */
  onOpen: (diagramId: number | null, elementId: string, opts?: { readable?: boolean }) => void;
  /** Raw attribution speaker (the grid shows it without a "Student-" prefix). */
  speaker: (diagramKey: string, elementId: string) => string;
  /** Scroll this row into view and highlight it briefly; a new nonce repeats the jump. */
  focusRow?: { index: number; nonce: number };
  /** The open diagram's edit permissions; absent = everything allowed (the library Data view). */
  permissions?: Permissions;
  /** A read-only column after the others (a practice round's other coders' codes). */
  extraColumn?: ExtraColumn;
}

export interface ExtraColumn {
  /** Header row 1 (group) and row 2 (column) labels. */
  group: string;
  header: string;
  width: number;
  cell: (row: DataRow) => { text: string; title?: string };
}

export function DataGrid({ rows, seqs, codebook, onEdit, onOpen, speaker, focusRow, permissions, extraColumn }: DataGridProps) {
  const [widths, setWidths] = useState<Record<string, number>>(loadWidths);
  // The open editor is tracked by row identity, never by index, so rows
  // shifting under it (live edits, reload, filters) can't retarget it.
  const [editing, setEditing] = useState<{ key: string; col: DataColumnKey } | null>(null);
  const [pending, setPendingState] = useState<Record<string, 'question' | 'other'>>({});
  const drag = useRef<{ key: string; startX: number; startW: number; w: number } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const thead = useRef<HTMLTableSectionElement>(null);
  const tbody = useRef<HTMLTableSectionElement>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; diagramId: number | null; elementId: string } | null>(null);
  // Tracked by row identity, like the editor, so it stays on its row as rows shift.
  const [flashKey, setFlashKey] = useState<string | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportH, setViewportH] = useState(800);
  const [heights, setHeights] = useState<ReadonlyMap<string, number>>(() => new Map());

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setViewportH(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const vocab = useMemo(() => (codebook ? vocabularyFromCodebook(codebook) : EMPTY_VOCAB), [codebook]);

  const indexByKey = useMemo(() => new Map(rows.map((r, i) => [rowKey(r), i])), [rows]);

  const offsets = useMemo(() => {
    const out = new Array<number>(rows.length + 1);
    out[0] = 0;
    for (let i = 0; i < rows.length; i++) out[i + 1] = out[i] + (heights.get(rowKey(rows[i])) ?? estimate(rows[i]));
    return out;
  }, [rows, heights]);

  // The overscan also covers the header's height above the first row.
  const start = rowAt(offsets, Math.max(0, scrollTop - OVERSCAN_PX));
  const end = Math.min(rows.length, rowAt(offsets, scrollTop + viewportH + OVERSCAN_PX) + 1);
  // Keep the row being edited mounted so its editor survives a scroll.
  const editRow = editing ? (indexByKey.get(editing.key) ?? null) : null;
  // The edited row is gone (deleted, filtered out): close the editor without
  // committing anything. Setting state during render is React's documented
  // way to adjust state to new props.
  if (editing && editRow === null) setEditing(null);

  // Measure what mounted; a changed height re-runs the window math once.
  // Runs after every render on purpose (any render can mount rows or change
  // widths); it settles because it only sets state when a height changed.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const body = tbody.current;
    if (!body) return;
    let next: Map<string, number> | null = null;
    for (const tr of body.querySelectorAll<HTMLTableRowElement>('tr[data-key]')) {
      const k = tr.dataset.key!;
      const h = tr.getBoundingClientRect().height;
      if (Math.abs((heights.get(k) ?? -1) - h) > 0.5) {
        next ??= new Map(heights);
        next.set(k, h);
      }
    }
    if (next) setHeights(next);
  });

  // The latest row offsets, for scrolls that run a frame after the render that computed them.
  const offsetsRef = useRef(offsets);
  useLayoutEffect(() => { offsetsRef.current = offsets; });

  // A jump from the diagram: scroll the row to the middle of the grid and fill it briefly.
  const focusNonce = focusRow?.nonce;
  useEffect(() => {
    const el = scroller.current;
    if (!el || !focusRow || focusRow.index < 0 || focusRow.index >= rows.length) return;
    const { index } = focusRow;
    const key = rowKey(rows[index]);
    const headH = () => thead.current?.getBoundingClientRect().height ?? 0;
    // Puts a row whose top is at `top` (in scroll content) in the middle of the space below the sticky header.
    const center = (top: number, rowH: number) => {
      el.scrollTop = Math.max(0, top - headH() - Math.max(0, (el.clientHeight - headH() - rowH) / 2));
    };
    // First by the (partly estimated) offsets, which mounts the row; then,
    // over a few frames while nearby rows get measured, by where it really is.
    const o = offsetsRef.current;
    center(headH() + o[index], o[index + 1] - o[index]);
    let frames = 4;
    let raf = 0;
    const settle = () => {
      const tr = tbody.current?.querySelector<HTMLElement>(`tr[data-key="${CSS.escape(key)}"]`);
      if (tr) {
        const r = tr.getBoundingClientRect();
        center(r.top - el.getBoundingClientRect().top + el.scrollTop, r.height);
      }
      if (--frames > 0) raf = requestAnimationFrame(settle);
    };
    raf = requestAnimationFrame(settle);
    setFlashKey(key);
    const t = setTimeout(() => setFlashKey(null), FOCUS_MS);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(t);
    };
    // Only a new jump (nonce) scrolls; rows changing afterward must not pull the grid back.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusNonce]);

  const widthOf = useCallback((c: DataColumn) => widths[c.key] ?? toPx(c.width), [widths]);
  const totalWidth = VISIBLE.reduce((n, c) => n + widthOf(c), 0) + (extraColumn?.width ?? 0);

  const setPending = useCallback((moveId: string, type: 'question' | 'other' | null) => {
    setPendingState((p) => {
      const next = { ...p };
      if (type) next[moveId] = type;
      else delete next[moveId];
      return next;
    });
  }, []);

  const actions = useMemo<RowProps['actions']>(
    () => ({
      edit: onEdit,
      open: onOpen,
      speaker,
      setPending,
      editCell: (key, col) => setEditing({ key, col }),
      menu: (e, row, col) => {
        const elementId = elementForCell(row, col);
        if (!elementId) return;
        e.preventDefault();
        setMenu({ x: e.clientX, y: e.clientY, diagramId: row.group.diagramId, elementId });
      },
      startEdit: (key, col) => setEditing({ key, col }),
      stopEdit: (key, col, refocus) => {
        // Only close the editor that asked; a Type pick may already have opened Category.
        setEditing((cur) => (cur && cur.key === key && cur.col === col ? null : cur));
        if (!refocus) return;
        requestAnimationFrame(() => {
          const active = document.activeElement;
          // Another editor took focus (Type → Category); leave it there.
          if (active && scroller.current?.contains(active) && active.matches('input, textarea, select')) return;
          scroller.current
            ?.querySelector<HTMLElement>(`td[data-cell="${CSS.escape(`${key}|${col}`)}"]`)
            ?.focus({ preventScroll: true });
        });
      },
    }),
    [onEdit, onOpen, speaker, setPending],
  );

  // Row 1: one cell per run of a column group; the frozen columns get their own cells.
  const groupCells = useMemo(() => {
    const cells: { group: DataColumnGroup; cols: DataColumn[]; label: string }[] = [];
    for (const col of VISIBLE) {
      const last = cells[cells.length - 1];
      const breakHere = !last || last.group !== col.group || STICKY_KEYS.includes(col.key) || STICKY_KEYS.includes(last.cols[0].key);
      if (breakHere) cells.push({ group: col.group, cols: [col], label: last && last.group === col.group ? '' : col.group });
      else last.cols.push(col);
    }
    return cells;
  }, []);

  const onResizeStart = (e: React.PointerEvent, col: DataColumn) => {
    e.preventDefault();
    e.stopPropagation();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { key: col.key, startX: e.clientX, startW: widthOf(col), w: widthOf(col) };
  };
  const onResizeMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const w = Math.max(MIN_WIDTH, Math.round(d.startW + e.clientX - d.startX));
    d.w = w;
    setWidths((prev) => (prev[d.key] === w ? prev : { ...prev, [d.key]: w }));
  };
  const onResizeEnd = () => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    saveWidths({ ...widths, [d.key]: d.w });
  };

  const closeMenu = useCallback(() => setMenu(null), []);

  const seqW = widthOf(VISIBLE[0]);
  const stickyLeft = (key: DataColumnKey) => (key === 'seq' ? 0 : seqW);

  const renderRow = (i: number) => (
    <GridRow
      key={rowKey(rows[i])}
      row={rows[i]}
      seq={seqs[i]}
      editingCol={editRow === i ? editing!.col : null}
      pendingType={rows[i].untyped ? pending[rows[i].untyped!.id] : undefined}
      codebook={codebook}
      vocab={vocab}
      highlighted={flashKey !== null && flashKey === rowKey(rows[i])}
      permissions={permissions}
      actions={actions}
      extra={extraColumn?.cell(rows[i])}
    />
  );
  const spacer = (h: number, key: string) =>
    h > 0 ? <tr key={key} aria-hidden="true" style={{ height: h }}><td colSpan={VISIBLE.length + (extraColumn ? 1 : 0)} /></tr> : null;
  const before = editRow !== null && editRow < start ? editRow : null;
  const after = editRow !== null && editRow >= end ? editRow : null;

  return (
    <div
      ref={scroller}
      className="h-full overflow-auto"
      onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      // The menu is fixed at the cursor, so a scroll by the user closes it. Not
      // onScroll: rows measured after mounting nudge scrollTop on their own.
      onWheel={menu ? closeMenu : undefined}
    >
    <table
      className="border-separate text-[var(--text)]"
      style={{ tableLayout: 'fixed', width: totalWidth, borderSpacing: 0, ['--seq-w' as string]: `${seqW}px` }}
    >
      <colgroup>
        {VISIBLE.map((c) => <col key={c.key} style={{ width: widthOf(c) }} />)}
        {extraColumn && <col style={{ width: extraColumn.width }} />}
      </colgroup>
      <thead ref={thead}>
        <tr style={{ height: HEADER_ROW1_H }}>
          {groupCells.map((cell) => {
            const sticky = STICKY_KEYS.includes(cell.cols[0].key);
            return (
              <th
                key={cell.cols[0].key}
                colSpan={cell.cols.length}
                className="px-1! text-left text-[12px] font-bold whitespace-nowrap"
                style={{
                  background: GROUPFILL[cell.group],
                  position: 'sticky',
                  top: 0,
                  zIndex: sticky ? 4 : 3,
                  ...(sticky ? { left: stickyLeft(cell.cols[0].key) } : {}),
                  height: HEADER_ROW1_H,
                }}
              >
                {cell.label}
              </th>
            );
          })}
          {extraColumn && (
            <th
              className="px-1! text-left text-[12px] font-bold whitespace-nowrap"
              style={{ background: EXTRA_FILL, position: 'sticky', top: 0, zIndex: 3, height: HEADER_ROW1_H }}
            >
              {extraColumn.group}
            </th>
          )}
        </tr>
        <tr>
          {VISIBLE.map((col) => {
            const sticky = STICKY_KEYS.includes(col.key);
            return (
              <th
                key={col.key}
                className="relative px-1! pb-0.5! text-left align-bottom text-[12px] font-bold leading-[15px]"
                style={{
                  background: GROUPFILL[col.group],
                  position: 'sticky',
                  top: HEADER_ROW1_H,
                  zIndex: sticky ? 4 : 3,
                  ...(sticky ? { left: stickyLeft(col.key) } : {}),
                  borderBottom: `1px solid ${RULE_GROUP}`,
                  borderRight: `1px solid ${col.key === 'episode' ? RULE_GROUP : 'rgba(0,0,0,0.06)'}`,
                }}
              >
                {col.header}
                <span
                  role="separator"
                  aria-orientation="vertical"
                  aria-label={`Resize ${col.header}`}
                  className="absolute top-0 right-0 h-full w-1.5 cursor-col-resize hover:bg-[var(--accent)]/40"
                  onPointerDown={(e) => onResizeStart(e, col)}
                  onPointerMove={onResizeMove}
                  onPointerUp={onResizeEnd}
                  onPointerCancel={onResizeEnd}
                  onDoubleClick={() => {
                    const next = { ...widths };
                    delete next[col.key];
                    setWidths(next);
                    saveWidths(next);
                  }}
                />
              </th>
            );
          })}
          {extraColumn && (
            <th
              className="px-1! pb-0.5! text-left align-bottom text-[12px] font-bold leading-[15px]"
              style={{
                background: EXTRA_FILL,
                position: 'sticky',
                top: HEADER_ROW1_H,
                zIndex: 3,
                borderBottom: `1px solid ${RULE_GROUP}`,
              }}
            >
              {extraColumn.header}
            </th>
          )}
        </tr>
      </thead>
      <tbody ref={tbody}>
        {before !== null && renderRow(before)}
        {spacer(offsets[start] - (before !== null ? offsets[before + 1] - offsets[before] : 0), 'top')}
        {Array.from({ length: end - start }, (_, j) => renderRow(start + j))}
        {spacer(offsets[rows.length] - offsets[end] - (after !== null ? offsets[after + 1] - offsets[after] : 0), 'bottom')}
        {after !== null && renderRow(after)}
      </tbody>
    </table>
    {menu && (
      <RowMenu
        x={menu.x}
        y={menu.y}
        onClose={closeMenu}
        onShow={() => onOpen(menu.diagramId, menu.elementId, { readable: true })}
      />
    )}
    </div>
  );
}
