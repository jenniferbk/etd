import { beforeAll, describe, it, expect } from 'vitest';
import type { Workbook, Worksheet } from 'exceljs';
import { buildDataset } from '../buildRows';
import { DATA_COLUMNS } from '../columns';
import { editsToOps } from '../edits';
import { applyOps, type LiveDoc } from '../../live/ops';
import type { Codebook, CodebookKind, DataColumnKey, DiagramDocInput } from '../types';
import { buildExportWorkbook, exportFileName, loadExcelJS } from './exportWorkbook';
import { NotAnExportError, planImport, planToEdits, plansDiffer, readExportWorkbook, summarizeEdits } from './importWorkbook';

// ---- synthetic fixtures (no real diagram content)

type E = Record<string, unknown> & { id: string };
const arg = (id: string, argumentType: string, o: Record<string, unknown> = {}): E => ({
  id, type: 'argument', argumentType, contributor: 'student', label: id, content: `content ${id}`,
  position: { x: 0, y: 0 }, size: { width: 10, height: 10 }, ...o,
});
const move = (id: string, supportType: string, assoc: string | undefined, o: Record<string, unknown> = {}): E => ({
  id, type: 'support', supportType, contributor: 'teacher', content: `move ${id}`,
  position: { x: 0, y: 0 }, size: { width: 10, height: 10 }, ...(assoc ? { associatedWith: assoc } : {}), ...o,
});
const at = (timestamp: string) => ({ attribution: { speaker: '', timestamp } });

const kind = (o: Partial<CodebookKind> & { id: string }): CodebookKind => {
  const k = { label: o.id, category: `cat ${o.id}`, type: 'question' as const, status: 'active' as const, position: 0, ...o };
  return { categoryId: `${k.type}:${k.category}`, ...k };
};
const makeCb = (): Codebook => {
  const kinds = [
    kind({ id: 'kq1', label: 'Clarify', category: 'Requesting clarification', position: 0 }),
    kind({ id: 'kq2', label: 'Justify', category: 'Requesting justification', position: 1 }),
    kind({ id: 'kq3', label: 'Old question', status: 'retired', position: 2 }),
    kind({ id: 'ko1', label: 'Revoice', category: 'Revoicing', type: 'other', position: 0 }),
    kind({ id: 'ko2', label: 'Praise', category: 'Evaluating', type: 'other', position: 1 }),
  ];
  // One category per kind's (type, category label), in kind order.
  const categories = kinds.map((k, position) => ({ id: k.categoryId, label: k.category, type: k.type, status: 'active' as const, position }));
  return { groupId: 7, kinds, categories };
};

const docA = (): LiveDoc => ({
  name: 'Episode A',
  elements: [
    { id: 'info', type: 'infoBox', content: 'Clip [1:00-2:00]', position: { x: 0, y: 0 }, size: { width: 1, height: 1 } },
    arg('c1', 'claim', at('1:10')),
    arg('d1', 'data', { contributor: 'given' }),
    move('u1', 'action', 'c1', at('1:20')),
    move('u2', 'action', 'c1', at('1:30')),
    move('qm1', 'question', 'c1', { ...at('1:15'), subtype: 'kq1' }),
    move('om1', 'other', 'd1', { subtype: 'ko1' }),
    move('loose', 'action', undefined),
  ],
  connections: [],
  notes: [],
  episode: { status: 'not vetted' },
});
const docB = (): LiveDoc => ({
  name: 'Episode B',
  elements: [
    arg('c2', 'claim'),
    move('qa', 'question', 'c2', { subtype: 'kq2' }),
    move('qb', 'question', 'c2'),
  ],
  connections: [],
  notes: [],
  episode: { clip: '3:00-4:00', sgwc: 'SG' },
});

const input = (id: number, doc: LiveDoc): DiagramDocInput =>
  ({ diagramId: id, title: doc.name, versionId: 100 + id, folderId: null, doc });

// ---- helpers

async function toArrayBuffer(wb: Workbook): Promise<ArrayBuffer> {
  // exceljs in Node hands back a Buffer; the reader takes an ArrayBuffer as in the browser.
  const buf = (await wb.xlsx.writeBuffer()) as unknown as Uint8Array;
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
}

async function exportOf(docs: [number, LiveDoc][], cb = makeCb()): Promise<ArrayBuffer> {
  const groups = buildDataset(docs.map(([id, d]) => input(id, d)), cb);
  const wb = await buildExportWorkbook(groups, cb, {
    groupId: 7, groupName: 'Lab', exportedAt: '2026-11-16T12:00:00.000Z', versions: { 1: 101, 2: 102 },
  });
  return toArrayBuffer(wb);
}

async function loadWb(buf: ArrayBuffer): Promise<Workbook> {
  const ExcelJS = await loadExcelJS();
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  return wb;
}

const col = (key: DataColumnKey) => DATA_COLUMNS.findIndex((c) => c.key === key) + 1;

/** Row number whose `key` column holds `value`. */
function rowWhere(ws: Worksheet, key: DataColumnKey, value: string | number): number {
  for (let r = 3; r <= ws.rowCount; r++) if (ws.getCell(r, col(key)).value === value) return r;
  throw new Error(`no row with ${key} = ${value}`);
}

async function editSheet(buf: ArrayBuffer, fn: (ws: Worksheet) => void): Promise<ArrayBuffer> {
  const wb = await loadWb(buf);
  fn(wb.getWorksheet('Data')!);
  return toArrayBuffer(wb);
}

const currentOf = (docs: [number, LiveDoc | null][]) => new Map(docs);

const fresh = () => [[1, docA()], [2, docB()]] as [number, LiveDoc][];

// ---- tests

// The first exceljs load is slow in Node; keep it out of any one test's timeout.
beforeAll(async () => { await loadExcelJS(); }, 30_000);

describe('xlsx export', () => {
  it('names the file with group and date', () => {
    expect(exportFileName('Lab', new Date(2026, 10, 6))).toBe('ETD data – Lab – 2026-11-06.xlsx');
  });

  it('export round-trips with no changes', async () => {
    const read = await readExportWorkbook(await exportOf(fresh()));
    expect(read.groupId).toBe(7);
    expect(read.exportedAt).toBe('2026-11-16T12:00:00.000Z');
    const plan = planImport(read, currentOf(fresh()), makeCb());
    expect(plan.changes).toEqual([]);
    expect(plan.conflicts).toEqual([]);
    expect(plan.skipped).toEqual([]);
  });

  it('export has headers in spec order with Content of component in column I and hidden ID columns', async () => {
    const wb = await loadWb(await exportOf(fresh()));
    const ws = wb.getWorksheet('Data')!;
    const headers = DATA_COLUMNS.map((_, j) => ws.getCell(2, j + 1).value);
    expect(headers).toEqual(DATA_COLUMNS.map((c) => c.header));
    expect(ws.getCell('I2').value).toBe('Content of component');
    for (const [j, c] of DATA_COLUMNS.entries()) expect(!!ws.getColumn(j + 1).hidden).toBe(!!c.hidden);
    expect(ws.getCell(1, col('untyped_move')).value).toBe('First pass (untyped)');
    expect(ws.views[0]).toMatchObject({ state: 'frozen', xSplit: 2, ySplit: 2, topLeftCell: 'C3' });
    // The unlinked group exports Part — and its placeholder content.
    const r = rowWhere(ws, 'component_id', 'unlinked:1');
    expect(ws.getCell(r, col('part')).value).toBe('—');
    expect(ws.getCell(r, col('content')).value).toBe('(not linked to a component)');
    const qr = rowWhere(ws, 'move_id_question', 'qm1');
    expect(ws.getCell(qr, col('question_kind')).value).toBe('Clarify');
    expect(wb.getWorksheet('_etd')!.state).toBe('veryHidden');
  });

  it('category cells hold the resolved label as a value (no formula), and category-only moves export their category', async () => {
    const b = docB();
    b.elements.find((e) => e.id === 'qb')!.category = 'question:Requesting justification';
    const wb = await loadWb(await exportOf([[1, docA()], [2, b]]));
    const ws = wb.getWorksheet('Data')!;
    expect(ws.getCell(rowWhere(ws, 'move_id_question', 'qm1'), col('question_category')).value).toBe('Requesting clarification');
    expect(ws.getCell(rowWhere(ws, 'move_id_other', 'om1'), col('other_category')).value).toBe('Revoicing');
    const qb = rowWhere(ws, 'move_id_question', 'qb');
    expect(ws.getCell(qb, col('question_category')).value).toBe('Requesting justification');
    expect(ws.getCell(qb, col('question_kind')).value).toBeNull();
    // An untyped move has no category: the cell is blank.
    expect(ws.getCell(rowWhere(ws, 'move_id_untyped', 'u1'), col('untyped_category')).value).toBeNull();
  });

  it('Codebook sheet has a Categories table and the named ranges QuestionCategories, OtherCategories, AllCategories, QuestionKinds, OtherKinds, AllKinds; no INDIRECT anywhere', async () => {
    const cb = makeCb();
    // A retired category goes below the active ones.
    cb.categories.push({ id: 'question:Old', label: 'Old', type: 'question', status: 'retired', position: 9 });
    const wb = await loadWb(await exportOf(fresh(), cb));
    const names = (n: string) => wb.definedNames.getRanges(n).ranges;
    expect(names('QuestionKinds')).toEqual(['Codebook!$A$2:$A$3']);
    expect(names('OtherKinds')).toEqual(['Codebook!$A$4:$A$5']);
    expect(names('AllKinds')).toEqual(['Codebook!$A$2:$A$5']);
    expect(names('QuestionCategories')).toEqual(['Codebook!$F$2:$F$4']);
    expect(names('OtherCategories')).toEqual(['Codebook!$F$5:$F$6']);
    expect(names('AllCategories')).toEqual(['Codebook!$F$2:$F$6']);
    expect(names('CodebookTable')).toEqual([]);
    const cbs = wb.getWorksheet('Codebook')!;
    expect(cbs.getRow(1).values).toEqual([undefined, 'Kind', 'Category', 'Type', 'Status', undefined, 'Category', 'Type', 'Status']);
    // Retired kinds sit below the active ones.
    expect(cbs.getRow(6).values).toEqual([undefined, 'Old question', 'cat kq3', 'Question', 'retired', undefined, 'Evaluating', 'Other', 'active']);
    const catCol = (r: number) => [2, 3, 4, 5, 6, 7].map((i) => cbs.getRow(i).getCell(r).value);
    expect(catCol(6)).toEqual(['Requesting clarification', 'Requesting justification', 'cat kq3', 'Revoicing', 'Evaluating', 'Old']);
    expect(cbs.getRow(7).getCell(8).value).toBe('retired');

    const ws = wb.getWorksheet('Data')!;
    const dv = (key: DataColumnKey) => ws.getCell(3, col(key)).dataValidation;
    expect(dv('untyped_category')).toMatchObject({ type: 'list', formulae: ['AllCategories'] });
    expect(dv('untyped_kind')).toMatchObject({ type: 'list', formulae: ['AllKinds'] });
    expect(dv('question_category')).toMatchObject({ type: 'list', formulae: ['QuestionCategories'] });
    expect(dv('question_kind')).toMatchObject({ type: 'list', formulae: ['QuestionKinds'] });
    expect(dv('other_category')).toMatchObject({ type: 'list', formulae: ['OtherCategories'] });
    expect(dv('other_kind')).toMatchObject({ type: 'list', formulae: ['OtherKinds'] });
    expect(dv('status')).toMatchObject({ type: 'list', formulae: ['"vetted,not vetted"'] });
    // No INDIRECT and no formulas in any cell or validation.
    const model = (ws as unknown as { dataValidations: { model: Record<string, { formulae?: string[] }> } }).dataValidations.model;
    for (const v of Object.values(model)) for (const f of v.formulae ?? []) expect(f).not.toMatch(/INDIRECT/i);
    wb.eachSheet((sheet) => sheet.eachRow((row) => row.eachCell((c) => {
      expect(typeof c.value === 'object' && c.value !== null && ('formula' in c.value || 'sharedFormula' in c.value)).toBe(false);
    })));
  });
});

describe('xlsx import', () => {
  it('sorted sheet imports the same changes', async () => {
    const base = await exportOf(fresh());
    const edit = (ws: Worksheet) => {
      ws.getCell(rowWhere(ws, 'move_id_question', 'qm1'), col('question_kind')).value = 'Justify';
      ws.getCell(rowWhere(ws, 'move_id_other', 'om1'), col('other_kind')).value = 'Praise';
    };
    const plain = await editSheet(base, edit);
    const sorted = await editSheet(base, (ws) => {
      edit(ws);
      const last = ws.rowCount;
      const rows: unknown[][] = [];
      for (let r = 3; r <= last; r++) rows.push(ws.getRow(r).values as unknown[]);
      rows.reverse().forEach((vals, i) => { ws.getRow(3 + i).values = vals as never; });
    });
    const cb = makeCb();
    const a = planImport(await readExportWorkbook(plain), currentOf(fresh()), cb);
    const b = planImport(await readExportWorkbook(sorted), currentOf(fresh()), cb);
    const edits = (p: typeof a) => p.changes.map((c) => [c.diagramId, c.edit]);
    expect(a.changes).toHaveLength(2);
    expect(edits(a)).toEqual(expect.arrayContaining([
      [1, { kind: 'moveKind', moveId: 'qm1', kindId: 'kq2', categoryId: 'question:Requesting justification' }],
      [1, { kind: 'moveKind', moveId: 'om1', kindId: 'ko2', categoryId: 'other:Evaluating' }],
    ]));
    expect(new Set(edits(b).map((e) => JSON.stringify(e)))).toEqual(new Set(edits(a).map((e) => JSON.stringify(e))));
    expect(b.conflicts).toEqual([]);
    expect(b.skipped).toEqual([]);
    expect(a.summary).toEqual({ movesRecoded: 2, diagrams: 1, episodeFields: 0 });
  });

  it('kind renamed after export is not a change or conflict', async () => {
    const read = await readExportWorkbook(await exportOf(fresh()));
    const cb = makeCb();
    cb.kinds.find((k) => k.id === 'kq1')!.label = 'Ask to clarify';
    const plan = planImport(read, currentOf(fresh()), cb);
    expect(plan.changes).toEqual([]);
    expect(plan.conflicts).toEqual([]);
  });

  it('episode edited on one row applies; two different edits skip', async () => {
    const base = await exportOf(fresh());
    const one = await editSheet(base, (ws) => {
      ws.getCell(rowWhere(ws, 'move_id_untyped', 'u2'), col('status')).value = 'vetted';
    });
    const p1 = planImport(await readExportWorkbook(one), currentOf(fresh()), makeCb());
    expect(p1.changes.map((c) => [c.diagramId, c.edit])).toEqual([[1, { kind: 'episode', field: 'status', value: 'vetted' }]]);
    expect(p1.summary.episodeFields).toBe(1);

    const two = await editSheet(base, (ws) => {
      ws.getCell(rowWhere(ws, 'move_id_untyped', 'u1'), col('discipline')).value = 'Algebra';
      ws.getCell(rowWhere(ws, 'move_id_untyped', 'u2'), col('discipline')).value = 'Geometry';
    });
    const p2 = planImport(await readExportWorkbook(two), currentOf(fresh()), makeCb());
    expect(p2.changes).toEqual([]);
    expect(p2.skipped.map((s) => s.reason)).toEqual(['conflictingEpisodeValues']);
  });

  it('Type and Kind set on an untyped row produce moveType then moveKind', async () => {
    const buf = await editSheet(await exportOf(fresh()), (ws) => {
      const r = rowWhere(ws, 'move_id_untyped', 'u1');
      ws.getCell(r, col('untyped_type')).value = 'Question';
      ws.getCell(r, col('untyped_kind')).value = 'clarify ';
    });
    const plan = planImport(await readExportWorkbook(buf), currentOf(fresh()), makeCb());
    const edits = planToEdits(plan, () => 'diagram').get(1)!;
    expect(edits).toEqual([
      { kind: 'moveType', moveId: 'u1', supportType: 'question' },
      { kind: 'moveKind', moveId: 'u1', kindId: 'kq1', categoryId: 'question:Requesting clarification' },
    ]);
    expect(plan.summary).toEqual({ movesRecoded: 1, diagrams: 1, episodeFields: 0 });
    // Applied in order, the move ends up a question with the kind.
    const after = applyOps(docA(), editsToOps(edits, docA()));
    expect(after.elements.find((e) => e.id === 'u1')).toMatchObject({ supportType: 'question', subtype: 'kq1' });
  });

  it('Kind on a still-untyped move is skipped kindOnUntypedMove', async () => {
    const buf = await editSheet(await exportOf(fresh()), (ws) => {
      ws.getCell(rowWhere(ws, 'move_id_untyped', 'u1'), col('untyped_kind')).value = 'Clarify';
    });
    const plan = planImport(await readExportWorkbook(buf), currentOf(fresh()), makeCb());
    expect(plan.changes).toEqual([]);
    expect(plan.skipped.map((s) => s.reason)).toEqual(['kindOnUntypedMove']);
  });

  it('unknown label skipped kindNotInCodebook', async () => {
    const buf = await editSheet(await exportOf(fresh()), (ws) => {
      ws.getCell(rowWhere(ws, 'move_id_question', 'qa'), col('question_kind')).value = 'Nope';
      // An Other kind in the Question group is the wrong type, not unknown.
      ws.getCell(rowWhere(ws, 'move_id_question', 'qb'), col('question_kind')).value = 'Praise';
    });
    const plan = planImport(await readExportWorkbook(buf), currentOf(fresh()), makeCb());
    expect(plan.changes).toEqual([]);
    expect(plan.skipped.map((s) => s.reason).sort()).toEqual(['kindNotInCodebook', 'kindWrongType']);
  });

  it('deleted move skipped moveDeleted', async () => {
    const buf = await editSheet(await exportOf(fresh()), (ws) => {
      ws.getCell(rowWhere(ws, 'move_id_question', 'qa'), col('question_kind')).value = 'Clarify';
    });
    const b = docB();
    b.elements = b.elements.filter((e) => e.id !== 'qa');
    const plan = planImport(await readExportWorkbook(buf), currentOf([[1, docA()], [2, b]]), makeCb());
    expect(plan.changes).toEqual([]);
    expect(plan.skipped.map((s) => s.reason)).toEqual(['moveDeleted']);
    // A diagram gone from the group skips its changed cells too.
    const gone = planImport(await readExportWorkbook(buf), currentOf([[1, docA()], [2, null]]), makeCb());
    expect(gone.skipped.map((s) => s.reason)).toEqual(['diagramMissing']);
  });

  it('diagram edited after export conflicts and defaults to diagram value', async () => {
    const buf = await editSheet(await exportOf(fresh()), (ws) => {
      ws.getCell(rowWhere(ws, 'move_id_question', 'qm1'), col('question_kind')).value = 'Justify';
      ws.getCell(rowWhere(ws, 'move_id_question', 'qb'), col('question_kind')).value = 'Clarify';
    });
    const a = docA();
    const qm1 = a.elements.find((e) => e.id === 'qm1')!;
    qm1.subtype = 'kq3'; // a teammate recoded it after the export
    const plan = planImport(await readExportWorkbook(buf), currentOf([[1, a], [2, docB()]]), makeCb());
    expect(plan.conflicts).toHaveLength(1);
    expect(plan.conflicts[0]).toMatchObject({
      diagramId: 1, diagramValue: 'Old question', sheet: { kind: 'moveKind', moveId: 'qm1', kindId: 'kq2', categoryId: 'question:Requesting justification' },
    });
    expect(plan.changes.map((c) => c.edit)).toEqual([{ kind: 'moveKind', moveId: 'qb', kindId: 'kq1', categoryId: 'question:Requesting clarification' }]);
    expect(planToEdits(plan, () => 'diagram').get(1)).toBeUndefined();
    expect(planToEdits(plan, () => 'sheet').get(1)).toEqual([{ kind: 'moveKind', moveId: 'qm1', kindId: 'kq2', categoryId: 'question:Requesting justification' }]);
  });

  it('a Kind that rides on a conflicting retype follows the retype choice', async () => {
    const buf = await editSheet(await exportOf(fresh()), (ws) => {
      const r = rowWhere(ws, 'move_id_untyped', 'u2');
      ws.getCell(r, col('untyped_type')).value = 'Question';
      ws.getCell(r, col('untyped_kind')).value = 'Justify';
    });
    const a = docA();
    a.elements.find((e) => e.id === 'u2')!.supportType = 'other'; // retyped in the app since export
    const plan = planImport(await readExportWorkbook(buf), currentOf([[1, a], [2, docB()]]), makeCb());
    expect(plan.conflicts.map((c) => c.sheet.kind)).toEqual(['moveType']);
    expect(planToEdits(plan, () => 'diagram').get(1)).toBeUndefined();
    expect(planToEdits(plan, () => 'sheet').get(1)).toEqual([
      { kind: 'moveType', moveId: 'u2', supportType: 'question' },
      { kind: 'moveKind', moveId: 'u2', kindId: 'kq2', categoryId: 'question:Requesting justification' },
    ]);
  });

  it('a Kind in the Question group on a move retyped since export is skipped', async () => {
    const buf = await editSheet(await exportOf(fresh()), (ws) => {
      ws.getCell(rowWhere(ws, 'move_id_question', 'qb'), col('question_kind')).value = 'Clarify';
    });
    const b = docB();
    b.elements.find((e) => e.id === 'qb')!.supportType = 'other';
    const plan = planImport(await readExportWorkbook(buf), currentOf([[1, docA()], [2, b]]), makeCb());
    expect(plan.changes).toEqual([]);
    expect(plan.conflicts).toEqual([]);
    expect(plan.skipped.map((s) => s.reason)).toEqual(['kindWrongType']);
  });

  it('rows added in Excel and invalid values are skipped, never guessed', async () => {
    const buf = await editSheet(await exportOf(fresh()), (ws) => {
      const extra = ws.rowCount + 1;
      ws.getCell(extra, col('question_move')).value = 'typed in Excel';
      ws.getCell(extra, col('question_kind')).value = 'Clarify';
      ws.getCell(rowWhere(ws, 'move_id_question', 'qa'), col('sgwc')).value = 'Small group';
    });
    const plan = planImport(await readExportWorkbook(buf), currentOf(fresh()), makeCb());
    expect(plan.changes).toEqual([]);
    expect(plan.skipped.map((s) => s.reason).sort()).toEqual(['invalidValue', 'rowWithoutIds']);
  });

  it('a cleared Clip that was only a suggestion writes nothing; a typed Clip is stored', async () => {
    const base = await exportOf(fresh());
    const r = (ws: Worksheet) => rowWhere(ws, 'move_id_question', 'qm1');
    const cleared = await editSheet(base, (ws) => { ws.getCell(r(ws), col('clip')).value = null; });
    expect(planImport(await readExportWorkbook(cleared), currentOf(fresh()), makeCb()).changes).toEqual([]);
    const typed = await editSheet(base, (ws) => { ws.getCell(r(ws), col('clip')).value = '1:05-2:00'; });
    expect(planImport(await readExportWorkbook(typed), currentOf(fresh()), makeCb()).changes.map((c) => c.edit))
      .toEqual([{ kind: 'episode', field: 'clip', value: '1:05-2:00' }]);
  });

  it('a kind merged after export is neither a change nor a conflict, and a recode still applies', async () => {
    const base = await exportOf(fresh());
    const cb = makeCb();
    // After the export, Clarify (kq1) is merged into Justify (kq2); qm1 still stores kq1.
    Object.assign(cb.kinds.find((k) => k.id === 'kq1')!, { status: 'retired', mergedInto: 'kq2' });
    const untouched = planImport(await readExportWorkbook(base), currentOf(fresh()), cb);
    expect(untouched.changes).toEqual([]);
    expect(untouched.conflicts).toEqual([]);
    const recoded = await editSheet(base, (ws) => {
      ws.getCell(rowWhere(ws, 'move_id_question', 'qm1'), col('question_kind')).value = '';
    });
    const plan = planImport(await readExportWorkbook(recoded), currentOf(fresh()), cb);
    expect(plan.conflicts).toEqual([]);
    // The Category cell was left alone, so the move keeps the category it shows
    // today: the surviving kind's.
    expect(plan.changes.map((c) => c.edit)).toEqual([
      { kind: 'moveKind', moveId: 'qm1', kindId: null, categoryId: 'question:Requesting justification' },
    ]);
  });

  it('episode fields conflict when the diagram changed them, including a Clip stored over the suggestion', async () => {
    const buf = await editSheet(await exportOf(fresh()), (ws) => {
      const r = rowWhere(ws, 'move_id_question', 'qm1');
      ws.getCell(r, col('status')).value = 'vetted';
      ws.getCell(r, col('clip')).value = '1:10-2:00';
    });
    const a = docA();
    a.episode = { clip: '0:55-2:05' }; // Status cleared and Clip confirmed in the app since export
    const plan = planImport(await readExportWorkbook(buf), currentOf([[1, a], [2, docB()]]), makeCb());
    expect(plan.changes).toEqual([]);
    expect(plan.conflicts.map((c) => [c.key, c.diagramValue, c.sheet]).sort()).toEqual([
      ['episode:1:clip', '0:55-2:05', { kind: 'episode', field: 'clip', value: '1:10-2:00' }],
      ['episode:1:status', '(blank)', { kind: 'episode', field: 'status', value: 'vetted' }],
    ]);
    expect(planToEdits(plan, () => 'diagram').size).toBe(0);
    expect(planToEdits(plan, (k) => (k === 'episode:1:clip' ? 'sheet' : 'diagram')).get(1))
      .toEqual([{ kind: 'episode', field: 'clip', value: '1:10-2:00' }]);
  });

  it('a Type-only change conflicts when the move was retyped since export', async () => {
    const buf = await editSheet(await exportOf(fresh()), (ws) => {
      ws.getCell(rowWhere(ws, 'move_id_untyped', 'u1'), col('untyped_type')).value = 'Other';
    });
    const a = docA();
    a.elements.find((e) => e.id === 'u1')!.supportType = 'question';
    const plan = planImport(await readExportWorkbook(buf), currentOf([[1, a], [2, docB()]]), makeCb());
    expect(plan.changes).toEqual([]);
    expect(plan.conflicts).toHaveLength(1);
    expect(plan.conflicts[0]).toMatchObject({ key: 'move:1:u1:type', diagramValue: 'Question', sheet: { kind: 'moveType', moveId: 'u1', supportType: 'other' } });
    expect(planToEdits(plan, () => 'diagram').size).toBe(0);
    expect(planToEdits(plan, () => 'sheet').get(1)).toEqual([{ kind: 'moveType', moveId: 'u1', supportType: 'other' }]);
  });

  it('plansDiffer flags a re-plan that would write or ask something new', async () => {
    const buf = await editSheet(await exportOf(fresh()), (ws) => {
      ws.getCell(rowWhere(ws, 'move_id_question', 'qm1'), col('question_kind')).value = 'Justify';
    });
    const read = await readExportWorkbook(buf);
    const cb = makeCb();
    const before = planImport(read, currentOf(fresh()), cb);
    // Unrelated edit (a rename) while reviewing: same plan.
    const renamed = docA();
    renamed.name = 'Episode A (renamed)';
    expect(plansDiffer(before, planImport(read, currentOf([[1, renamed], [2, docB()]]), cb))).toBe(false);
    // A teammate recodes the same move: the change becomes a conflict.
    const recoded = docA();
    recoded.elements.find((e) => e.id === 'qm1')!.subtype = 'kq3';
    const after = planImport(read, currentOf([[1, recoded], [2, docB()]]), cb);
    expect(after.conflicts).toHaveLength(1);
    expect(plansDiffer(before, after)).toBe(true);
    // The conflict's diagram value changes again: still material.
    const again = docA();
    again.elements.find((e) => e.id === 'qm1')!.subtype = 'kq2x';
    expect(plansDiffer(after, planImport(read, currentOf([[1, again], [2, docB()]]), cb))).toBe(true);
    // The move is deleted: the change becomes a skip.
    const gone = docA();
    gone.elements = gone.elements.filter((e) => e.id !== 'qm1');
    expect(plansDiffer(before, planImport(read, currentOf([[1, gone], [2, docB()]]), cb))).toBe(true);
  });

  it('summary counts follow conflict choices and drop Kinds whose retype is kept', async () => {
    const buf = await editSheet(await exportOf(fresh()), (ws) => {
      const r = rowWhere(ws, 'move_id_untyped', 'u2');
      ws.getCell(r, col('untyped_type')).value = 'Question';
      ws.getCell(r, col('untyped_kind')).value = 'Justify';
    });
    const a = docA();
    a.elements.find((e) => e.id === 'u2')!.supportType = 'other';
    const plan = planImport(await readExportWorkbook(buf), currentOf([[1, a], [2, docB()]]), makeCb());
    expect(summarizeEdits(planToEdits(plan, () => 'diagram'))).toEqual({ movesRecoded: 0, diagrams: 0, episodeFields: 0 });
    expect(summarizeEdits(planToEdits(plan, () => 'sheet'))).toEqual({ movesRecoded: 1, diagrams: 1, episodeFields: 0 });
    expect(plan.summary).toEqual({ movesRecoded: 0, diagrams: 0, episodeFields: 0 });
  });

  it('kind change alone carries its category', async () => {
    const buf = await editSheet(await exportOf(fresh()), (ws) => {
      ws.getCell(rowWhere(ws, 'move_id_question', 'qm1'), col('question_kind')).value = 'Justify';
    });
    const plan = planImport(await readExportWorkbook(buf), currentOf(fresh()), makeCb());
    expect(plan.skipped).toEqual([]);
    expect(plan.conflicts).toEqual([]);
    expect(plan.changes.map((c) => c.edit)).toEqual([
      { kind: 'moveKind', moveId: 'qm1', kindId: 'kq2', categoryId: 'question:Requesting justification' },
    ]);
  });

  it('kind blanked alone keeps the category the row shows', async () => {
    // qm1 was coded before categories were stored: a kind, no category on the move.
    // qa carries a stale stored category; the kind's category is the one shown.
    const b = docB();
    b.elements.find((e) => e.id === 'qa')!.category = 'question:Requesting clarification';
    const docs = (): [number, LiveDoc][] => [[1, docA()], [2, structuredClone(b)]];
    const buf = await editSheet(await exportOf(docs()), (ws) => {
      const qm1 = rowWhere(ws, 'move_id_question', 'qm1');
      expect(ws.getCell(qm1, col('question_category')).value).toBe('Requesting clarification');
      ws.getCell(qm1, col('question_kind')).value = '';
      ws.getCell(rowWhere(ws, 'move_id_question', 'qa'), col('question_kind')).value = '';
    });
    const plan = planImport(await readExportWorkbook(buf), currentOf(docs()), makeCb());
    expect(plan.skipped).toEqual([]);
    expect(plan.conflicts).toEqual([]);
    expect(plan.changes.map((c) => [c.diagramId, c.edit])).toEqual(expect.arrayContaining([
      [1, { kind: 'moveKind', moveId: 'qm1', kindId: null, categoryId: 'question:Requesting clarification' }],
      [2, { kind: 'moveKind', moveId: 'qa', kindId: null, categoryId: 'question:Requesting justification' }],
    ]));
    expect(plan.changes).toHaveLength(2);
    const a = applyOps(docA(), editsToOps(planToEdits(plan, () => 'diagram').get(1)!, docA()));
    const qm1 = a.elements.find((e) => e.id === 'qm1')!;
    expect(qm1.category).toBe('question:Requesting clarification');
    expect(qm1.subtype ?? null).toBeNull();
    const bAfter = applyOps(structuredClone(b), editsToOps(planToEdits(plan, () => 'diagram').get(2)!, structuredClone(b)));
    const qa = bAfter.elements.find((e) => e.id === 'qa')!;
    expect(qa.category).toBe('question:Requesting justification');
    expect(qa.subtype ?? null).toBeNull();
  });

  it('kind blanked with the Category typed to what the row already shows keeps that category', async () => {
    // Exported with qm1's kind (kq1) in "Requesting clarification"; since then kq1
    // moved to "Requesting justification". The coder types that category and blanks
    // the Kind: no moveCategory is needed, but the blank Kind must keep the category.
    const buf = await editSheet(await exportOf(fresh()), (ws) => {
      const qm1 = rowWhere(ws, 'move_id_question', 'qm1');
      ws.getCell(qm1, col('question_category')).value = 'Requesting justification';
      ws.getCell(qm1, col('question_kind')).value = '';
    });
    const cb = makeCb();
    cb.kinds[0] = { ...cb.kinds[0], category: cb.kinds[1].category, categoryId: cb.kinds[1].categoryId };
    const plan = planImport(await readExportWorkbook(buf), currentOf(fresh()), cb);
    expect(plan.skipped).toEqual([]);
    expect(plan.conflicts).toEqual([]);
    expect(plan.changes.map((c) => [c.diagramId, c.edit])).toEqual([
      [1, { kind: 'moveKind', moveId: 'qm1', kindId: null, categoryId: cb.kinds[1].categoryId }],
    ]);
    const after = applyOps(docA(), editsToOps(planToEdits(plan, () => 'diagram').get(1)!, docA()));
    const qm1 = after.elements.find((e) => e.id === 'qm1')!;
    expect(qm1.category).toBe(cb.kinds[1].categoryId);
    expect(qm1.subtype ?? null).toBeNull();
  });

  it('kind and category both blanked → no category and no kind', async () => {
    const buf = await editSheet(await exportOf(fresh()), (ws) => {
      const qm1 = rowWhere(ws, 'move_id_question', 'qm1');
      ws.getCell(qm1, col('question_category')).value = '';
      ws.getCell(qm1, col('question_kind')).value = '';
    });
    const plan = planImport(await readExportWorkbook(buf), currentOf(fresh()), makeCb());
    expect(plan.skipped).toEqual([]);
    const after = applyOps(docA(), editsToOps(planToEdits(plan, () => 'diagram').get(1)!, docA()));
    const qm1 = after.elements.find((e) => e.id === 'qm1')!;
    expect(qm1.category ?? null).toBeNull();
    expect(qm1.subtype ?? null).toBeNull();
  });

  it('category change alone → moveCategory, clearing a kind outside it', async () => {
    const b = docB();
    b.elements.find((e) => e.id === 'qb')!.category = 'question:Requesting justification';
    const docs = (): [number, LiveDoc][] => [[1, docA()], [2, structuredClone(b)]];
    const buf = await editSheet(await exportOf(docs()), (ws) => {
      ws.getCell(rowWhere(ws, 'move_id_question', 'qm1'), col('question_category')).value = 'requesting justification ';
      ws.getCell(rowWhere(ws, 'move_id_question', 'qb'), col('question_category')).value = 'Requesting clarification';
    });
    const plan = planImport(await readExportWorkbook(buf), currentOf(docs()), makeCb());
    expect(plan.skipped).toEqual([]);
    expect(plan.conflicts).toEqual([]);
    expect(plan.changes.map((c) => [c.diagramId, c.edit])).toEqual(expect.arrayContaining([
      [1, { kind: 'moveCategory', moveId: 'qm1', categoryId: 'question:Requesting justification', clearKind: true }],
      [2, { kind: 'moveCategory', moveId: 'qb', categoryId: 'question:Requesting clarification', clearKind: false }],
    ]));
    expect(plan.changes).toHaveLength(2);
    expect(plan.summary).toEqual({ movesRecoded: 2, diagrams: 2, episodeFields: 0 });
    const after = applyOps(docA(), editsToOps(planToEdits(plan, () => 'diagram').get(1)!, docA()));
    const qm1 = after.elements.find((e) => e.id === 'qm1')!;
    expect(qm1.category).toBe('question:Requesting justification');
    expect(qm1.subtype ?? null).toBeNull();
  });

  it('category and kind both changed and disagree → category applied, kind skipped as kindCategoryMismatch', async () => {
    const buf = await editSheet(await exportOf(fresh()), (ws) => {
      const qb = rowWhere(ws, 'move_id_question', 'qb');
      ws.getCell(qb, col('question_category')).value = 'Requesting clarification';
      ws.getCell(qb, col('question_kind')).value = 'Justify';
      // Agreeing changes both apply, category first.
      const qa = rowWhere(ws, 'move_id_question', 'qa');
      ws.getCell(qa, col('question_category')).value = 'Requesting clarification';
      ws.getCell(qa, col('question_kind')).value = 'Clarify';
    });
    const plan = planImport(await readExportWorkbook(buf), currentOf(fresh()), makeCb());
    expect(plan.skipped.map((s) => s.reason)).toEqual(['kindCategoryMismatch']);
    expect(plan.conflicts).toEqual([]);
    expect(planToEdits(plan, () => 'diagram').get(2)).toEqual([
      { kind: 'moveCategory', moveId: 'qa', categoryId: 'question:Requesting clarification', clearKind: true },
      { kind: 'moveCategory', moveId: 'qb', categoryId: 'question:Requesting clarification', clearKind: false },
      { kind: 'moveKind', moveId: 'qa', kindId: 'kq1', categoryId: 'question:Requesting clarification' },
    ]);
  });

  it('category and kind both changed, category skipped → kind skipped too (kindCategoryMismatch)', async () => {
    const buf = await editSheet(await exportOf(fresh()), (ws) => {
      // An Other category on a Question row: the Category is skipped, so the Kind must not ride in.
      const qm1 = rowWhere(ws, 'move_id_question', 'qm1');
      ws.getCell(qm1, col('question_category')).value = 'Revoicing';
      ws.getCell(qm1, col('question_kind')).value = 'Justify';
    });
    const plan = planImport(await readExportWorkbook(buf), currentOf(fresh()), makeCb());
    expect(plan.changes).toEqual([]);
    expect(plan.conflicts).toEqual([]);
    expect(plan.skipped.map((s) => s.reason)).toEqual(['categoryWrongType', 'kindCategoryMismatch']);
    expect(plan.skipped[1].describe).toMatch(/wasn’t applied because the row’s Category wasn’t/);
  });

  it('category unknown, retired, or not text (an error cell) with a changed kind → kind skipped too', async () => {
    const buf = await editSheet(await exportOf(fresh()), (ws) => {
      const qm1 = rowWhere(ws, 'move_id_question', 'qm1');
      ws.getCell(qm1, col('question_category')).value = 'Nope';
      ws.getCell(qm1, col('question_kind')).value = 'Justify';
      const qa = rowWhere(ws, 'move_id_question', 'qa');
      ws.getCell(qa, col('question_category')).value = 'cat kq3';
      ws.getCell(qa, col('question_kind')).value = 'Clarify';
      const qb = rowWhere(ws, 'move_id_question', 'qb');
      ws.getCell(qb, col('question_category')).value = { error: '#N/A' }; // not text → invalidValue
      ws.getCell(qb, col('question_kind')).value = 'Clarify';
    });
    const cb = makeCb();
    cb.categories.find((c) => c.label === 'cat kq3')!.status = 'retired';
    const plan = planImport(await readExportWorkbook(buf), currentOf(fresh()), cb);
    expect(plan.changes).toEqual([]);
    expect(plan.conflicts).toEqual([]);
    const reasons = plan.skipped.map((s) => s.reason);
    expect(reasons.filter((r) => r === 'kindCategoryMismatch')).toHaveLength(3);
    expect(reasons.filter((r) => r !== 'kindCategoryMismatch').sort())
      .toEqual(['categoryNotInCodebook', 'categoryNotInCodebook', 'invalidValue']);
  });

  it('category label of the other type → categoryWrongType', async () => {
    const buf = await editSheet(await exportOf(fresh()), (ws) => {
      ws.getCell(rowWhere(ws, 'move_id_question', 'qa'), col('question_category')).value = 'Revoicing';
    });
    const plan = planImport(await readExportWorkbook(buf), currentOf(fresh()), makeCb());
    expect(plan.changes).toEqual([]);
    expect(plan.skipped.map((s) => s.reason)).toEqual(['categoryWrongType']);
  });

  it('unknown or retired category → categoryNotInCodebook', async () => {
    const buf = await editSheet(await exportOf(fresh()), (ws) => {
      ws.getCell(rowWhere(ws, 'move_id_question', 'qa'), col('question_category')).value = 'Nope';
      ws.getCell(rowWhere(ws, 'move_id_question', 'qb'), col('question_category')).value = 'cat kq3';
    });
    const cb = makeCb();
    cb.categories.find((c) => c.label === 'cat kq3')!.status = 'retired';
    const plan = planImport(await readExportWorkbook(buf), currentOf(fresh()), cb);
    expect(plan.changes).toEqual([]);
    expect(plan.skipped.map((s) => s.reason)).toEqual(['categoryNotInCodebook', 'categoryNotInCodebook']);
  });

  it('untyped row: Type + Category → moveType then moveCategory', async () => {
    const buf = await editSheet(await exportOf(fresh()), (ws) => {
      const r = rowWhere(ws, 'move_id_untyped', 'u1');
      ws.getCell(r, col('untyped_type')).value = 'Other';
      ws.getCell(r, col('untyped_category')).value = 'Revoicing';
    });
    const plan = planImport(await readExportWorkbook(buf), currentOf(fresh()), makeCb());
    expect(plan.skipped).toEqual([]);
    const edits = planToEdits(plan, () => 'diagram').get(1)!;
    expect(edits).toEqual([
      { kind: 'moveType', moveId: 'u1', supportType: 'other' },
      { kind: 'moveCategory', moveId: 'u1', categoryId: 'other:Revoicing', clearKind: false },
    ]);
    expect(plan.summary).toEqual({ movesRecoded: 1, diagrams: 1, episodeFields: 0 });
    const after = applyOps(docA(), editsToOps(edits, docA()));
    expect(after.elements.find((e) => e.id === 'u1')).toMatchObject({ supportType: 'other', category: 'other:Revoicing' });
    // A Category alone on a still-untyped move needs a Type first.
    const alone = await editSheet(await exportOf(fresh()), (ws) => {
      ws.getCell(rowWhere(ws, 'move_id_untyped', 'u2'), col('untyped_category')).value = 'Revoicing';
    });
    const p2 = planImport(await readExportWorkbook(alone), currentOf(fresh()), makeCb());
    expect(p2.changes).toEqual([]);
    expect(p2.skipped).toHaveLength(1);
  });

  it('a Category the diagram also changed since export conflicts, and a Kind riding on it follows the choice', async () => {
    const buf = await editSheet(await exportOf(fresh()), (ws) => {
      const qa = rowWhere(ws, 'move_id_question', 'qa');
      ws.getCell(qa, col('question_category')).value = 'Requesting clarification';
      ws.getCell(qa, col('question_kind')).value = 'Clarify';
    });
    const b = docB();
    // A teammate recoded qa to a category-only code after the export.
    const qa = b.elements.find((e) => e.id === 'qa')!;
    delete qa.subtype;
    qa.category = 'question:cat kq3';
    const plan = planImport(await readExportWorkbook(buf), currentOf([[1, docA()], [2, b]]), makeCb());
    expect(plan.skipped).toEqual([]);
    expect(plan.conflicts.map((c) => [c.key, c.diagramValue])).toEqual([
      ['move:2:qa:category', 'cat kq3'],
      ['move:2:qa:kind', '(blank)'],
    ]);
    expect(planToEdits(plan, () => 'diagram').size).toBe(0);
    // The kind only applies when the category it rides on does.
    expect(planToEdits(plan, (k) => (k.endsWith(':kind') ? 'sheet' : 'diagram')).size).toBe(0);
    expect(planToEdits(plan, () => 'sheet').get(2)).toEqual([
      { kind: 'moveCategory', moveId: 'qa', categoryId: 'question:Requesting clarification', clearKind: false },
      { kind: 'moveKind', moveId: 'qa', kindId: 'kq1', categoryId: 'question:Requesting clarification' },
    ]);
  });

  it('format 1 workbook is rejected with the different-version message', async () => {
    const wb = await loadWb(await exportOf(fresh()));
    wb.getWorksheet('_etd')!.getCell('B1').value = 1;
    const read = readExportWorkbook(await toArrayBuffer(wb));
    await expect(read).rejects.toBeInstanceOf(NotAnExportError);
    await expect(read).rejects.toThrow(/different version of ETD.*Export all again/);
  });

  it('a non-export workbook throws NotAnExportError', async () => {
    const ExcelJS = await loadExcelJS();
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet('Sheet1').getCell('A1').value = 'hello';
    await expect(readExportWorkbook(await toArrayBuffer(wb))).rejects.toBeInstanceOf(NotAnExportError);
    await expect(readExportWorkbook(new TextEncoder().encode('a,b\n1,2').buffer as ArrayBuffer))
      .rejects.toBeInstanceOf(NotAnExportError);
  });
});
