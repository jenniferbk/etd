// The round export for analysis (spec §3.9): one row per responsive move in
// the review-table layout, with every coder's code, flag, private note and
// submitted state, then the consensus code, agreement and discussion notes.
// Read-only: there is no `_etd` sheet, so it can't be imported.
import type { Workbook } from 'exceljs';
import { friendlyError } from '../api/friendlyError';
import { getRoundExport, type LayerCode, type RoundExport } from '../api/rounds';
import { buildDataset } from '../data/buildRows';
import type { Codebook } from '../data/types';
import { vocabularyFromCodebook, type Vocabulary } from '../data/vocabulary';
import { loadExcelJS, UNLINKED_CONTENT, UNLINKED_PART } from '../data/xlsx/exportWorkbook';
import { codeText, reviewRows } from '../components/Rounds/reviewRows';
import { useCodebookStore } from '../store/codebookStore';
import { useToastStore } from '../store/toastStore';
import type { AnalyticNote } from '../types/notes';
import { saveFile } from '../utils/saveFile';
import { resolveCode, reviewMoves, SPLIT_LABEL, type Resolved, type ReviewMove } from './agreement';

export const ROUND_SHEET = 'Round';
export const MOVE_DELETED = '(move deleted)';
const REMOVED_SUFFIX = ' (removed from round)';
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export function roundExportFileName(roundName: string, date: Date, practice = false): string {
  const p = (n: number) => String(n).padStart(2, '0');
  const ymd = `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
  return `ETD round – ${roundName}${practice ? ' (practice)' : ''} – ${ymd}.xlsx`;
}

type CoderCode = LayerCode & { userId: number };
type ExportDiagram = RoundExport['diagrams'][number];

/** `Type · Category · Kind`; Action reads "Action". */
const codeLabel = (code: Resolved, vocab: Vocabulary) =>
  code.supportType === 'action' ? 'Action' : codeText(code, vocab);

/** What the Consensus picker shows: an explicit pick (a blank pick stays
 *  blank), else the agreed code; '' when nothing is settled. */
function consensusLabel(m: ReviewMove, vocab: Vocabulary): string {
  if (m.consensus?.supportType === null || !m.effective) return '';
  return codeLabel(m.effective, vocab);
}

function agreementLabel(m: ReviewMove): string {
  const a = m.agreement;
  if (a.status === 'agreed') return 'agreed';
  if (a.status === 'none') return 'nobody coded';
  return SPLIT_LABEL[a.split ?? 'type'];
}

interface ExportCoder { userId: number; displayName: string; removed: boolean }

/** Every coder of the exported diagrams, by name. One is marked removed only
 *  when removed from every exported diagram they appear in. */
function codersOf(diagrams: ExportDiagram[]): ExportCoder[] {
  const byId = new Map<number, ExportCoder>();
  for (const d of diagrams) {
    for (const c of d.review.coders) {
      const seen = byId.get(c.userId);
      if (seen) seen.removed &&= c.removed;
      else byId.set(c.userId, { userId: c.userId, displayName: c.displayName, removed: c.removed });
    }
  }
  return [...byId.values()].sort(
    (a, b) => a.displayName.localeCompare(b.displayName, undefined, { sensitivity: 'base' }) || a.userId - b.userId,
  );
}

/** The consensus-tagged notes on each move, in note order. */
function discussionNotesByMove(notes: AnalyticNote[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const n of notes) {
    if (n.tag !== 'consensus' || n.anchor?.kind !== 'element') continue;
    const list = out.get(n.anchor.id) ?? [];
    list.push(n.text);
    out.set(n.anchor.id, list);
  }
  return out;
}

type Cell = string;

/** The four cells of each coder for one move: code, flag, note, submitted.
 *  Blank for a coder who isn't part of this diagram's review. A coder removed
 *  from this diagram's review but not marked removed in the header (they still
 *  code other exported diagrams) has their Submitted cell marked (spec §3.9). */
function coderCells(
  coders: ExportCoder[],
  d: ExportDiagram,
  codes: Map<string, CoderCode>,
  moveId: string,
  cb: Codebook | null,
  vocab: Vocabulary,
): Cell[] {
  const inDiagram = new Map(d.review.coders.map((c) => [c.userId, c]));
  return coders.flatMap((c) => {
    const here = inDiagram.get(c.userId);
    if (!here) return ['', '', '', ''];
    const row = codes.get(`${c.userId}\u0000${moveId}`);
    return [
      row ? codeLabel(resolveCode(cb, row), vocab) : '',
      row?.flagged ? 'yes' : '',
      row?.note ?? '',
      (here.submitted ? 'yes' : 'no') + (here.removed && !c.removed ? REMOVED_SUFFIX : ''),
    ];
  });
}

const keyed = (codes: CoderCode[]) => new Map(codes.map((c) => [`${c.userId}\u0000${c.moveId}`, c]));

/** One diagram's rows: its moves in review-table order, then codes on moves
 *  deleted since (one row per deleted move). */
function diagramRows(d: ExportDiagram, coders: ExportCoder[], cb: Codebook | null, vocab: Vocabulary): Cell[][] {
  const groups = buildDataset([{ diagramId: d.diagramId, title: d.title, versionId: null, folderId: null, doc: d.snapshot }], cb);
  const moves = reviewMoves(d.review, d.snapshot, cb);
  const notes = discussionNotesByMove(d.snapshot.notes as unknown as AnalyticNote[]);
  const notesFor = (moveId: string) => (notes.get(moveId) ?? []).join(' | ');
  const codes = keyed(d.review.codes);

  const rows = reviewRows(groups, moves).map(({ move, cell, group }) => {
    const c = group.component;
    return [
      d.title,
      c ? c.part : UNLINKED_PART,
      c ? c.content : UNLINKED_CONTENT,
      cell.content,
      cell.by,
      cell.time,
      ...coderCells(coders, d, codes, move.moveId, cb, vocab),
      consensusLabel(move, vocab),
      agreementLabel(move),
      notesFor(move.moveId),
    ];
  });

  const orphans = keyed(d.orphanCodes);
  const deletedIds = [...new Set(d.orphanCodes.map((c) => c.moveId))].sort();
  for (const moveId of deletedIds) {
    // A deleted move has left review: no consensus or agreement.
    rows.push([
      d.title, '', '', MOVE_DELETED, '', '',
      ...coderCells(coders, d, orphans, moveId, cb, vocab),
      '', '', notesFor(moveId),
    ]);
  }
  return rows;
}

/** The round's workbook: one `Round` sheet, one row per move. `only` limits it
 *  to one diagram (a review's export). Writes only the diagrams it is given;
 *  the server leaves out diagrams still being coded. */
export async function buildRoundWorkbook(data: RoundExport, cb: Codebook | null, only?: number): Promise<Workbook> {
  const diagrams = only === undefined ? data.diagrams : data.diagrams.filter((d) => d.diagramId === only);
  const vocab = cb ? vocabularyFromCodebook(cb) : { categories: [], kinds: [] };
  const coders = codersOf(diagrams);

  const header = ['Episode', 'Component part', 'Component content', 'Move content', 'Who', 'Time'];
  const widths = [18, 8, 36, 40, 10, 12];
  for (const c of coders) {
    const suffix = c.removed ? REMOVED_SUFFIX : '';
    for (const [field, width] of [['Code', 32], ['Flag', 6], ['Note', 28], ['Submitted', 10]] as const) {
      header.push(`${c.displayName}: ${field}${suffix}`);
      widths.push(width);
    }
  }
  header.push('Consensus', 'Agreement', 'Discussion notes');
  widths.push(32, 22, 40);
  // A practice round's codes weren't independent: every row says so.
  const practice = data.round.practice;
  if (practice) {
    header.push('Round type');
    widths.push(12);
  }

  const ExcelJS = await loadExcelJS();
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(ROUND_SHEET);
  const font = { name: 'Calibri', family: 2, size: 11 } as const;
  const headerRow = ws.getRow(1);
  header.forEach((h, j) => {
    const cell = headerRow.getCell(j + 1);
    cell.value = h;
    cell.font = { ...font, bold: true };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F2F2' } };
    cell.alignment = { wrapText: true, vertical: 'bottom' };
    ws.getColumn(j + 1).width = widths[j];
  });

  const rows = diagrams.flatMap((d) => diagramRows(d, coders, cb, vocab))
    .map((values) => (practice ? [...values, 'Practice'] : values));
  rows.forEach((values, i) => {
    const row = ws.getRow(i + 2);
    values.forEach((v, j) => {
      const cell = row.getCell(j + 1);
      if (v !== '') cell.value = v;
      cell.alignment = { wrapText: true, vertical: 'top' };
    });
  });
  // Times stay text: Excel would turn 1:10 into a time of day.
  ws.getColumn(6).numFmt = '@';

  ws.views = [{ state: 'frozen', ySplit: 1, topLeftCell: 'A2' }];
  const last = ws.getColumn(header.length).letter;
  ws.autoFilter = `A1:${last}${Math.max(rows.length + 1, 1)}`;
  return wb;
}

/** Fetches the round's export data and the codebook, then saves the workbook;
 *  `only` exports one diagram's review. A failure becomes a toast. */
export async function downloadRoundExport(roundId: number, groupId: number, only?: number): Promise<void> {
  try {
    const data = await getRoundExport(roundId);
    let cb: Codebook | null;
    try {
      cb = await useCodebookStore.getState().refresh(groupId);
    } catch (err) {
      cb = useCodebookStore.getState().byGroup[groupId] ?? null;
      if (!cb) throw err;
    }
    if (only !== undefined && !data.diagrams.some((d) => d.diagramId === only)) {
      throw new Error("This diagram's review isn't in the round's export.");
    }
    const wb = await buildRoundWorkbook(data, cb, only);
    const buf = await wb.xlsx.writeBuffer();
    await saveFile({
      data: new Blob([buf], { type: XLSX_MIME }),
      suggestedName: roundExportFileName(data.round.name, new Date(), data.round.practice),
      mimeType: XLSX_MIME,
      extension: '.xlsx',
      description: 'Excel workbook',
    });
  } catch (err) {
    useToastStore.getState().addToast('error', `Export failed: ${friendlyError(err)}`);
  }
}
