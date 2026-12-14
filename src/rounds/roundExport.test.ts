// The round export for analysis (spec §3.9): one row per move, each coder's
// code, flag, note and submitted; then consensus, agreement and discussion
// notes. Read-only: no `_etd` sheet. Synthetic fixtures only.
import { describe, expect, it } from 'vitest';
import type { Workbook, Worksheet } from 'exceljs';
import type { ConsensusRow, LayerCode, RoundExport } from '../api/rounds';
import type { Codebook } from '../data/types';
import type { LiveDoc } from '../live/ops';
import { loadExcelJS } from '../data/xlsx/exportWorkbook';
import { buildRoundWorkbook, roundExportFileName, ROUND_SHEET } from './roundExport';

const CB: Codebook = {
  groupId: 1,
  categories: [
    { id: 'catQ', label: 'Requesting a method', type: 'question', status: 'active', position: 0 },
    { id: 'catO', label: 'Revoicing', type: 'other', status: 'active', position: 1 },
  ],
  kinds: [
    { id: 'kCalc', label: 'Calculation', category: 'Requesting a method', categoryId: 'catQ', type: 'question', status: 'active', position: 0 },
    { id: 'kOld', label: 'Old calc', category: 'Requesting a method', categoryId: 'catQ', type: 'question', status: 'active', position: 1, mergedInto: 'kCalc' },
  ],
};

type E = Record<string, unknown> & { id: string };
const claim = (id: string, content: string): E => ({
  id, type: 'argument', argumentType: 'claim', contributor: 'student', content,
  position: { x: 0, y: 0 }, size: { width: 10, height: 10 },
});
const move = (id: string, content: string, assoc: string | undefined, speaker: string, timestamp: string): E => ({
  id, type: 'support', supportType: 'action', contributor: 'teacher', content,
  attribution: { speaker, timestamp },
  position: { x: 0, y: 0 }, size: { width: 10, height: 10 }, ...(assoc ? { associatedWith: assoc } : {}),
});
const note = (id: string, text: string, anchorId: string, tag?: 'consensus') => ({
  id, text, createdAt: '2026-12-07T12:00:00.000Z', anchor: { kind: 'element', id: anchorId }, ...(tag ? { tag } : {}),
});

const doc = (name: string, elements: E[], notes: ReturnType<typeof note>[] = []): LiveDoc =>
  ({ name, elements, connections: [], notes });

const code = (userId: number, moveId: string, o: Partial<LayerCode> = {}): LayerCode & { userId: number } => ({
  userId, moveId, supportType: 'question', category: null, subtype: null, note: '', flagged: false, ...o,
});
const consensus = (moveId: string, o: Partial<ConsensusRow> = {}): ConsensusRow => ({
  moveId, supportType: 'question', category: null, subtype: null, updatedBy: 'Ana', updatedAt: '2026-12-07 12:00:00', ...o,
});

const coders = [
  { userId: 1, displayName: 'Ana', removed: false, submitted: true },
  { userId: 2, displayName: 'Ben', removed: false, submitted: false },
  { userId: 3, displayName: 'Cy', removed: true, submitted: true },
];

/** Episode 1: m1 agreed, m2 split by type (consensus picked), m3 nobody coded
 *  and unlinked; codes on the deleted move `gone`. Episode 2: one agreed move. */
function exportData(): RoundExport {
  const ep1 = doc('Episode 1', [
    claim('c1', 'The sum is even'),
    move('m2', 'Why even?', 'c1', 'T1', '1:20'),
    move('m1', 'How did you add?', 'c1', 'T1', '1:10'),
    move('m3', 'Okay.', undefined, 'T2', '2:00'),
  ], [
    note('n1', 'We settled on Calculation', 'm2', 'consensus'),
    note('n2', 'Second look', 'm2', 'consensus'),
    note('n3', 'Not a discussion note', 'm2'),
    note('n4', 'Kept from before the fix', 'gone', 'consensus'),
  ]);
  const ep2 = doc('Episode 2', [claim('c9', 'Odd times odd'), move('p1', 'Say more', 'c9', 'T1', '0:30')]);
  return {
    round: { id: 5, name: 'Week of Dec 7', practice: false },
    diagrams: [
      {
        diagramId: 11, title: 'Episode 1', snapshot: ep1,
        review: {
          roundId: 5, roundName: 'Week of Dec 7', diagramId: 11, state: 'review', coders,
          codes: [
            code(1, 'm1', { category: 'catQ', subtype: 'kCalc', flagged: true, note: 'torn' }),
            code(2, 'm1', { category: 'catQ', subtype: 'kOld' }),
            code(3, 'm1', { supportType: 'other', category: 'catO' }),
            code(1, 'm2', { category: 'catQ' }),
            code(2, 'm2', { supportType: 'other' }),
          ],
          consensus: [consensus('m2', { category: 'catQ', subtype: 'kCalc' })],
        },
        orphanCodes: [
          code(1, 'gone', { category: 'catQ', subtype: 'kCalc', note: 'old' }),
          code(3, 'gone', { supportType: 'other' }),
        ],
      },
      {
        diagramId: 12, title: 'Episode 2', snapshot: ep2,
        review: {
          roundId: 5, roundName: 'Week of Dec 7', diagramId: 12, state: 'finalized', coders,
          codes: [code(1, 'p1', { supportType: 'other' }), code(2, 'p1', { supportType: 'other' })],
          consensus: [],
        },
        orphanCodes: [],
      },
    ],
  };
}

const text = (v: unknown) => (v === null || v === undefined ? '' : String(v));

function sheetRows(ws: Worksheet): Record<string, string>[] {
  const header = (ws.getRow(1).values as unknown[]).slice(1).map(text);
  const out: Record<string, string>[] = [];
  for (let r = 2; r <= ws.rowCount; r++) {
    const row: Record<string, string> = {};
    header.forEach((h, j) => { row[h] = text(ws.getCell(r, j + 1).value); });
    out.push(row);
  }
  return out;
}

const sheetOf = (wb: Workbook) => wb.getWorksheet(ROUND_SHEET)!;

describe('buildRoundWorkbook', () => {
  it('a practice round gets a last "Round type" column reading Practice on every row', async () => {
    const data = exportData();
    data.round.practice = true;
    const ws = sheetOf(await buildRoundWorkbook(data, CB));
    const header = (ws.getRow(1).values as unknown[]).slice(1);
    expect(header[header.length - 1]).toBe('Round type');
    expect(ws.autoFilter).toBe('A1:V6');
    for (let r = 2; r <= ws.rowCount; r++) expect(ws.getCell(r, header.length).value).toBe('Practice');
  });

  it('a normal round has no "Round type" column', async () => {
    const ws = sheetOf(await buildRoundWorkbook(exportData(), CB));
    expect((ws.getRow(1).values as unknown[]).slice(1)).not.toContain('Round type');
  });

  it('has one Round sheet and nothing to import (no _etd sheet)', async () => {
    const wb = await buildRoundWorkbook(exportData(), CB);
    expect(wb.worksheets.map((w) => w.name)).toEqual([ROUND_SHEET]);
    // Survives a write and read back.
    const ExcelJS = await loadExcelJS();
    const back = new ExcelJS.Workbook();
    const buf = (await wb.xlsx.writeBuffer()) as unknown as Uint8Array;
    await back.xlsx.load(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
    expect(back.worksheets.map((w) => w.name)).toEqual([ROUND_SHEET]);
  });

  it('columns: move fields, then four per coder (removed ones marked), then consensus, agreement, discussion notes', async () => {
    const ws = sheetOf(await buildRoundWorkbook(exportData(), CB));
    expect((ws.getRow(1).values as unknown[]).slice(1)).toEqual([
      'Episode', 'Component part', 'Component content', 'Move content', 'Who', 'Time',
      'Ana: Code', 'Ana: Flag', 'Ana: Note', 'Ana: Submitted',
      'Ben: Code', 'Ben: Flag', 'Ben: Note', 'Ben: Submitted',
      'Cy: Code (removed from round)', 'Cy: Flag (removed from round)',
      'Cy: Note (removed from round)', 'Cy: Submitted (removed from round)',
      'Consensus', 'Agreement', 'Discussion notes',
    ]);
    expect(ws.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 });
    expect(ws.autoFilter).toBe('A1:U6');
  });

  it('one row per move in review-table order, deleted moves last per diagram', async () => {
    const rows = sheetRows(sheetOf(await buildRoundWorkbook(exportData(), CB)));
    expect(rows.map((r) => [r.Episode, r['Component part'], r['Component content'], r['Move content'], r.Who, r.Time])).toEqual([
      ['Episode 1', 'C', 'The sum is even', 'How did you add?', 'T1', '1:10'],
      ['Episode 1', 'C', 'The sum is even', 'Why even?', 'T1', '1:20'],
      ['Episode 1', '—', '(not linked to a component)', 'Okay.', 'T2', '2:00'],
      ['Episode 1', '', '', '(move deleted)', '', ''],
      ['Episode 2', 'C', 'Odd times odd', 'Say more', 'T1', '0:30'],
    ]);
  });

  it("each coder's code as Type · Category · Kind (resolved), flag, note, submitted; removed coders included", async () => {
    const [m1, m2, m3, gone] = sheetRows(sheetOf(await buildRoundWorkbook(exportData(), CB)));
    expect(m1).toMatchObject({
      'Ana: Code': 'Question · Requesting a method · Calculation', 'Ana: Flag': 'yes', 'Ana: Note': 'torn', 'Ana: Submitted': 'yes',
      // A merged kind shows as the kind it was merged into.
      'Ben: Code': 'Question · Requesting a method · Calculation', 'Ben: Flag': '', 'Ben: Note': '', 'Ben: Submitted': 'no',
      'Cy: Code (removed from round)': 'Other · Revoicing', 'Cy: Submitted (removed from round)': 'yes',
    });
    expect(m2).toMatchObject({ 'Ana: Code': 'Question · Requesting a method', 'Ben: Code': 'Other' });
    // No row for a coder: blank code, but submitted still says where they stand.
    expect(m3).toMatchObject({ 'Ana: Code': '', 'Ana: Flag': '', 'Ben: Code': '', 'Ben: Submitted': 'no' });
    expect(gone).toMatchObject({
      'Ana: Code': 'Question · Requesting a method · Calculation', 'Ana: Note': 'old',
      'Ben: Code': '', 'Cy: Code (removed from round)': 'Other',
    });
  });

  it('agreement over active coders: agreed, the split label, nobody coded; blank for a deleted move', async () => {
    const rows = sheetRows(sheetOf(await buildRoundWorkbook(exportData(), CB)));
    // m1: Ana and Ben agree; Cy is removed, so her Other doesn't count.
    expect(rows.map((r) => r.Agreement)).toEqual(['agreed', 'Different type', 'nobody coded', '', 'agreed']);
  });

  it('consensus: the explicit pick, else the agreed code, else blank; an explicit blank stays blank', async () => {
    const data = exportData();
    data.diagrams[0].review.consensus.push(consensus('m3', { supportType: null }));
    const rows = sheetRows(sheetOf(await buildRoundWorkbook(data, CB)));
    expect(rows.map((r) => r.Consensus)).toEqual([
      'Question · Requesting a method · Calculation', // agreed, no pick
      'Question · Requesting a method · Calculation', // picked
      '', // explicit blank
      '', // deleted move
      'Other', // agreed in a finalized review
    ]);
  });

  it("an explicit Action consensus reads Action", async () => {
    const data = exportData();
    data.diagrams[0].review.consensus = [consensus('m2', { supportType: 'action' })];
    const rows = sheetRows(sheetOf(await buildRoundWorkbook(data, CB)));
    expect(rows[1].Consensus).toBe('Action');
  });

  it('discussion notes: only consensus-tagged notes on the move, joined with |', async () => {
    const rows = sheetRows(sheetOf(await buildRoundWorkbook(exportData(), CB)));
    expect(rows.map((r) => r['Discussion notes'])).toEqual([
      '', 'We settled on Calculation | Second look', '', 'Kept from before the fix', '',
    ]);
  });

  it('writes only the diagrams it is given (the server leaves out diagrams still being coded)', async () => {
    const data = exportData();
    data.diagrams = data.diagrams.filter((d) => d.diagramId === 12);
    const rows = sheetRows(sheetOf(await buildRoundWorkbook(data, CB)));
    expect(rows.map((r) => r.Episode)).toEqual(['Episode 2']);
  });

  it('one diagram only (a review export)', async () => {
    const rows = sheetRows(sheetOf(await buildRoundWorkbook(exportData(), CB, 12)));
    expect(rows.map((r) => r['Move content'])).toEqual(['Say more']);
  });

  it('a coder removed for only some diagrams is not marked removed in the header; their rows there are', async () => {
    const data = exportData();
    data.diagrams[1].review.coders = coders.map((c) => (c.userId === 3 ? { ...c, removed: false } : c));
    const ws = sheetOf(await buildRoundWorkbook(data, CB));
    expect((ws.getRow(1).values as unknown[]).slice(1)).toContain('Cy: Code');
    const rows = sheetRows(ws);
    const removedThere = rows.filter((r) => r.Episode === data.diagrams[0].title).map((r) => r['Cy: Submitted']);
    const activeThere = rows.filter((r) => r.Episode === data.diagrams[1].title).map((r) => r['Cy: Submitted']);
    expect(removedThere.length).toBeGreaterThan(0);
    expect(removedThere.every((v) => v === 'yes (removed from round)')).toBe(true);
    expect(activeThere.length).toBeGreaterThan(0);
    expect(activeThere.every((v) => v === 'yes')).toBe(true);
  });

  it('a coder not in one diagram has blank cells there', async () => {
    const data = exportData();
    data.diagrams[1].review.coders = coders.filter((c) => c.userId !== 2);
    const rows = sheetRows(sheetOf(await buildRoundWorkbook(data, CB)));
    expect(rows[4]).toMatchObject({ 'Ben: Code': '', 'Ben: Submitted': '' });
    expect(rows[0]['Ben: Submitted']).toBe('no');
  });

  it('without a codebook, ids stand in for labels', async () => {
    const rows = sheetRows(sheetOf(await buildRoundWorkbook(exportData(), null)));
    expect(rows[0]['Ana: Code']).toBe('Question · catQ · kCalc');
  });
});

describe('roundExportFileName', () => {
  it('marks a practice round', () => {
    expect(roundExportFileName('Week 1', new Date(2026, 11, 14), true)).toBe('ETD round – Week 1 (practice) – 2026-12-14.xlsx');
  });

  it('names the round and the local date', () => {
    expect(roundExportFileName('Week of Dec 7', new Date(2026, 11, 8, 23, 30))).toBe('ETD round – Week of Dec 7 – 2026-12-08.xlsx');
  });
});
