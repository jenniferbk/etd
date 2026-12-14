/* eslint-disable @typescript-eslint/no-explicit-any -- response bodies are free-form JSON */
import { afterEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Server } from 'node:http';
import { auth, makeTestServer } from '../../test/helpers.js';

// One listening server per test keeps these tests clear of the suite's
// random ECONNRESET / socket-hang-up flakes (see rounds.test.ts).
type Target = Parameters<typeof request>[0];
let servers: Server[] = [];
afterEach(() => {
  servers.forEach((s) => s.closeAllConnections());
  servers.forEach((s) => s.close());
  servers = [];
});

// m2 starts with a code in the master, so finalizing it as Action must clear it.
const move = (id: string) => (id === 'm2'
  ? { id, type: 'support', supportType: 'question', category: 'old-cat', subtype: 'old-kind', content: `Move ${id}` }
  : { id, type: 'support', supportType: 'action', content: `Move ${id}` });

function snap(moveIds: string[] = ['m1', 'm2', 'm3']) {
  return {
    version: '1.9', name: 'D', styleConfig: {}, transcript: null, notes: [], connections: [],
    episode: { status: 'vetted' },
    elements: [{ id: 'claim', type: 'claim', content: 'C' }, ...moveIds.map(move)],
  };
}

async function register(app: Target, adminToken: string, groupId: number, email: string, displayName = email) {
  const inv = await request(app).post('/api/invites').set(auth(adminToken)).send({ groupId });
  const reg = await request(app).post('/api/auth/register').send({
    inviteToken: inv.body.token, email, password: 'longenough', displayName, acceptedPolicy: true,
  });
  return { token: reg.body.token as string, id: reg.body.user.id as number };
}

const code = (over: object = {}) => ({
  supportType: 'question', category: 'cat-a', subtype: 'kind-a', note: '', flagged: false, ...over,
});

/** Round "Week 1" on two vetted diagrams (moves m1–m3) with coders A and B.
 *  The site admin and `other` are group members but not coders. */
async function setup() {
  const t = await makeTestServer();
  const { adminToken, db } = t;
  const app = await new Promise<Server>((resolve) => {
    const s = t.app.listen(0, '127.0.0.1', () => resolve(s));
  });
  servers.push(app);
  const A = await register(app, adminToken, 1, 'a@uga.edu', 'Coder A');
  const B = await register(app, adminToken, 1, 'b@uga.edu', 'Coder B');
  const other = await register(app, adminToken, 1, 'other@uga.edu', 'Other Member');
  const g2 = await request(app).post('/api/groups').set(auth(adminToken)).send({ name: 'Other' });
  const outsider = await register(app, adminToken, g2.body.id, 'out@uga.edu');
  const mk = async (title: string) =>
    (await request(app).post('/api/diagrams').set(auth(adminToken))
      .send({ groupId: 1, title, snapshot: snap() })).body.id as number;
  const d1 = await mk('One');
  const d2 = await mk('Two');
  const round = await request(app).post('/api/groups/1/rounds').set(auth(adminToken))
    .send({ name: 'Week 1', diagramIds: [d1, d2], coderIds: [A.id, B.id] });
  expect(round.status).toBe(200);
  const rid = round.body.id as number;
  const base = (did = d1) => `/api/rounds/${rid}/diagrams/${did}`;
  const a = auth(adminToken);
  const putCode = (token: string, moveId: string, body: object, did = d1) =>
    request(app).put(`${base(did)}/my-codes/${moveId}`).set(auth(token)).send(body);
  const submit = (token: string, did = d1) => request(app).post(`${base(did)}/submit`).set(auth(token));
  const startReview = (token = adminToken, did = d1) => request(app).post(`${base(did)}/review`).set(auth(token));
  const review = (token = adminToken, did = d1) => request(app).get(`${base(did)}/review`).set(auth(token));
  const consensus = (moveId: string, body: object, token = adminToken, did = d1) =>
    request(app).put(`${base(did)}/consensus/${moveId}`).set(auth(token)).send(body);
  const finalize = (codes: object[], token = adminToken, did = d1) =>
    request(app).post(`${base(did)}/finalize`).set(auth(token)).send({ codes });
  const reopen = (token = adminToken, did = d1) => request(app).post(`${base(did)}/reopen`).set(auth(token));
  const backToCoding = (token = adminToken, did = d1) =>
    request(app).delete(`${base(did)}/review`).set(auth(token));
  const exportRound = (token = adminToken) => request(app).get(`/api/rounds/${rid}/export`).set(auth(token));
  const doc = async (did = d1) => (await request(app).get(`/api/diagrams/${did}`).set(a)).body.snapshot;
  const unlock = (did = d1) => request(app).post(`${base(did)}/unlock`).set(a);
  const relock = (did = d1) => request(app).post(`${base(did)}/relock`).set(a);
  let batch = 0;
  const ops = (did: number, body: unknown[]) =>
    request(app).post(`/api/diagrams/${did}/live/ops`).set(a)
      .send({ clientId: 'client-review-0001', batchId: `b${++batch}`, ops: body });
  const logRows = (action: string) =>
    (db.prepare('SELECT user_id AS userId, diagram_id AS diagramId, detail_json AS detail FROM round_log WHERE round_id = ? AND action = ? ORDER BY id')
      .all(rid, action) as { userId: number; diagramId: number | null; detail: string | null }[])
      .map((r) => ({ ...r, detail: r.detail === null ? null : JSON.parse(r.detail) }));
  const coderRows = (did = d1) =>
    db.prepare(
      `SELECT move_id AS moveId, user_id AS userId, support_type AS supportType, category, subtype, note, flagged
       FROM coder_codes WHERE round_id = ? AND diagram_id = ? ORDER BY user_id, move_id`,
    ).all(rid, did);
  const consensusRows = (did = d1) =>
    db.prepare(
      `SELECT move_id AS moveId, support_type AS supportType, category, subtype, updated_by AS updatedBy
       FROM consensus_codes WHERE round_id = ? AND diagram_id = ? ORDER BY move_id`,
    ).all(rid, did) as { moveId: string; supportType: string | null; category: string | null; subtype: string | null; updatedBy: number }[];
  const adminId = (db.prepare("SELECT id FROM users WHERE email = 'admin@test.edu'").get() as { id: number }).id;
  /** A practice round "Practice 1" on a new diagram, coders A and B. */
  const practiceRound = async () => {
    const did = await mk('Practice diagram');
    const r = await request(app).post('/api/groups/1/rounds').set(a)
      .send({ name: 'Practice 1', diagramIds: [did], coderIds: [A.id, B.id], practice: true });
    expect(r.status).toBe(200);
    const prid = r.body.id as number;
    const pbase = `/api/rounds/${prid}/diagrams/${did}`;
    return {
      prid, did,
      putCode: (token: string, moveId: string, body: object) =>
        request(app).put(`${pbase}/my-codes/${moveId}`).set(auth(token)).send(body),
      codes: (token = adminToken) => request(app).get(`${pbase}/codes`).set(auth(token)),
      startReview: () => request(app).post(`${pbase}/review`).set(a),
      finalize: (codes: object[]) => request(app).post(`${pbase}/finalize`).set(a).send({ codes }),
      unlock: () => request(app).post(`${pbase}/unlock`).set(a),
      relock: () => request(app).post(`${pbase}/relock`).set(a),
    };
  };
  return {
    practiceRound, mk,
    ...t, app, a, A, B, other, outsider, d1, d2, rid, adminId, putCode, submit, startReview, review, consensus,
    finalize, reopen, backToCoding, exportRound, doc, unlock, relock, ops, logRows, coderRows, consensusRows,
  };
}

const moveOf = (snapshot: any, id: string) => snapshot.elements.find((e: any) => e.id === id);

describe('review', () => {
  it('review is invisible until started; then every coder\'s codes and notes are visible to any member', async () => {
    const { A, B, other, outsider, putCode, submit, startReview, review, logRows, adminId, d1 } = await setup();
    expect((await putCode(A.token, 'm1', code({ note: 'torn', flagged: true }))).status).toBe(204);
    expect((await putCode(B.token, 'm1', code({ supportType: 'other', category: 'cat-b', subtype: null }))).status)
      .toBe(204);
    expect((await submit(A.token)).status).toBe(204);

    for (const token of [A.token, B.token, other.token]) {
      const r = await review(token);
      expect(r.status).toBe(403);
      expect(r.body).toEqual({ error: 'review has not started' });
    }
    expect((await startReview(outsider.token)).status).toBe(403);
    expect((await review(outsider.token)).status).toBe(403);

    expect((await startReview(other.token)).status).toBe(204);
    expect((await startReview(other.token)).status).toBe(409);
    expect(logRows('startReview')).toEqual([{ userId: other.id, diagramId: d1, detail: null }]);

    for (const token of [A.token, B.token, other.token]) {
      const r = await review(token);
      expect(r.status).toBe(200);
      expect(r.body.state).toBe('review');
      expect(r.body.roundName).toBe('Week 1');
      expect(r.body.diagramId).toBe(d1);
      expect(r.body.coders).toEqual([
        { userId: A.id, displayName: 'Coder A', removed: false, submitted: true },
        { userId: B.id, displayName: 'Coder B', removed: false, submitted: false },
      ]);
      expect(r.body.codes).toEqual([
        { userId: A.id, moveId: 'm1', supportType: 'question', category: 'cat-a', subtype: 'kind-a', note: 'torn', flagged: true },
        { userId: B.id, moveId: 'm1', supportType: 'other', category: 'cat-b', subtype: null, note: '', flagged: false },
      ]);
      expect(r.body.consensus).toEqual([]);
    }
    expect((await review(undefined)).body.coders.some((c: any) => c.userId === adminId)).toBe(false);
  });

  it('start review freezes layers', async () => {
    const { A, putCode, startReview } = await setup();
    expect((await putCode(A.token, 'm1', code())).status).toBe(204);
    expect((await startReview()).status).toBe(204);
    const r = await putCode(A.token, 'm1', code({ supportType: 'other' }));
    expect(r.status).toBe(409);
  });

  it('consensus upsert, explicit blank, logged with before/after', async () => {
    const { other, adminId, startReview, consensus, review, logRows, d1 } = await setup();
    expect((await consensus('m1', { supportType: 'question', category: 'cat-a', subtype: null })).status).toBe(409);
    expect((await startReview()).status).toBe(204);

    expect((await consensus('m1', { supportType: 'question', category: 'cat-a', subtype: null })).status).toBe(204);
    expect((await consensus('m1', { supportType: 'other', category: 'cat-b', subtype: 'kind-b' }, other.token)).status)
      .toBe(204);
    expect((await consensus('m2', { supportType: null, category: null, subtype: null })).status).toBe(204);

    const r = await review();
    expect(r.body.consensus.map(({ updatedAt, ...rest }: any) => {
      expect(typeof updatedAt).toBe('string');
      return rest;
    })).toEqual([
      { moveId: 'm1', supportType: 'other', category: 'cat-b', subtype: 'kind-b', updatedBy: 'Other Member' },
      { moveId: 'm2', supportType: null, category: null, subtype: null, updatedBy: 'Admin' },
    ]);

    expect(logRows('consensus')).toEqual([
      { userId: adminId, diagramId: d1, detail: {
        moveId: 'm1', before: null, after: { supportType: 'question', category: 'cat-a', subtype: null } } },
      { userId: other.id, diagramId: d1, detail: {
        moveId: 'm1',
        before: { supportType: 'question', category: 'cat-a', subtype: null },
        after: { supportType: 'other', category: 'cat-b', subtype: 'kind-b' } } },
      { userId: adminId, diagramId: d1, detail: {
        moveId: 'm2', before: null, after: { supportType: null, category: null, subtype: null } } },
    ]);

    // Bad input: Action or blank with a category, an unknown type, an unknown move.
    expect((await consensus('m1', { supportType: 'action', category: 'cat-a', subtype: null })).status).toBe(400);
    expect((await consensus('m1', { supportType: null, category: 'cat-a', subtype: null })).status).toBe(400);
    expect((await consensus('m1', { supportType: 'bogus', category: null, subtype: null })).status).toBe(400);
    expect((await consensus('nope', { supportType: 'other', category: null, subtype: null })).status).toBe(404);
  });

  it('finalize writes codes into the master as one labeled version "Consensus: Week 1"', async () => {
    const { app, a, A, B, rid, d1, putCode, startReview, finalize, doc, coderRows, ops, logRows, adminId } = await setup();
    expect(moveOf(await doc(), 'm2')).toMatchObject({ category: 'old-cat', subtype: 'old-kind' });
    expect((await putCode(A.token, 'm1', code())).status).toBe(204);
    expect((await putCode(B.token, 'm1', code())).status).toBe(204);
    expect((await putCode(A.token, 'm2', code({ note: 'hmm' }))).status).toBe(204);
    expect((await startReview()).status).toBe(204);
    const before = coderRows();

    const versionsBefore = (await request(app).get(`/api/diagrams/${d1}/versions`).set(a)).body.length;
    const r = await finalize([
      { moveId: 'm1', supportType: 'question', category: 'cat-a', subtype: 'kind-a' },
      { moveId: 'm2', supportType: 'action', category: null, subtype: null },
      { moveId: 'm3', supportType: 'other', category: 'cat-b', subtype: null },
      { moveId: 'unknown-move', supportType: 'question', category: 'cat-a', subtype: null },
    ]);
    expect(r.status).toBe(200);
    expect(typeof r.body.versionId).toBe('number');

    const versions = (await request(app).get(`/api/diagrams/${d1}/versions`).set(a)).body;
    expect(versions.length).toBe(versionsBefore + 1);
    expect(versions[0]).toMatchObject({ id: r.body.versionId, label: 'Consensus: Week 1', isCurrent: true, auto: false });

    const s = await doc();
    expect(moveOf(s, 'm1')).toMatchObject({ supportType: 'question', category: 'cat-a', subtype: 'kind-a' });
    expect(moveOf(s, 'm2').supportType).toBe('action');
    expect('category' in moveOf(s, 'm2')).toBe(false);
    expect('subtype' in moveOf(s, 'm2')).toBe(false);
    expect(moveOf(s, 'm3').supportType).toBe('other');
    expect(moveOf(s, 'm3').category).toBe('cat-b');
    expect('subtype' in moveOf(s, 'm3')).toBe(false);
    expect(s.elements.some((e: any) => e.id === 'unknown-move')).toBe(false);

    // Unlocked afterwards: a content op is accepted.
    const edit = await ops(d1, [{ t: 'patch', c: 'elements', id: 'm1', fields: { content: 'Fixed after' } }]);
    expect(edit.status).toBe(200);

    expect(coderRows()).toEqual(before);
    expect(logRows('finalize')).toHaveLength(1);
    expect(logRows('finalize')[0]).toMatchObject({ userId: adminId, diagramId: d1, detail: { versionId: r.body.versionId } });

    // The round context's lastFinalized reflects it; nothing is current.
    const ctx = (await request(app).get(`/api/diagrams/${d1}/round`).set(a)).body;
    expect(ctx.current).toBeNull();
    expect(ctx.lastFinalized).toMatchObject({ roundName: 'Week 1' });
    expect(typeof ctx.lastFinalized.finalizedAt).toBe('string');

    // A finalized review stays readable.
    const rv = await request(app).get(`/api/rounds/${rid}/diagrams/${d1}/review`).set(a);
    expect(rv.status).toBe(200);
    expect(rv.body.state).toBe('finalized');
  });

  it('finalize upserts consensus_codes for agreed-by-default moves', async () => {
    const { other, adminId, startReview, consensus, finalize, consensusRows } = await setup();
    expect((await startReview()).status).toBe(204);
    expect((await consensus('m1', { supportType: 'other', category: 'cat-b', subtype: null }, other.token)).status)
      .toBe(204);
    expect((await finalize([
      { moveId: 'm1', supportType: 'other', category: 'cat-b', subtype: null },
      { moveId: 'm2', supportType: 'question', category: 'cat-a', subtype: 'kind-a' },
      { moveId: 'm3', supportType: 'action', category: null, subtype: null },
    ])).status).toBe(200);
    expect(consensusRows()).toEqual([
      { moveId: 'm1', supportType: 'other', category: 'cat-b', subtype: null, updatedBy: adminId },
      { moveId: 'm2', supportType: 'question', category: 'cat-a', subtype: 'kind-a', updatedBy: adminId },
      { moveId: 'm3', supportType: 'action', category: null, subtype: null, updatedBy: adminId },
    ]);
  });

  it('reopen relocks and keeps coder rows; refuses while the diagram is in another open round', async () => {
    const { app, a, A, d1, d2, putCode, startReview, finalize, reopen, review, coderRows, ops, logRows } = await setup();
    expect((await putCode(A.token, 'm1', code())).status).toBe(204);
    expect((await reopen()).status).toBe(409); // coding
    expect((await startReview()).status).toBe(204);
    expect((await reopen()).status).toBe(409); // review
    expect((await finalize([{ moveId: 'm1', supportType: 'question', category: 'cat-a', subtype: 'kind-a' }])).status)
      .toBe(200);
    const rows = coderRows();

    expect((await reopen()).status).toBe(204);
    expect(logRows('reopen')).toHaveLength(1);
    expect((await review()).body.state).toBe('review');
    expect(coderRows()).toEqual(rows);
    // Relocked: a content op is refused (400 with the lock body on /live/ops).
    const edit = await ops(d1, [{ t: 'patch', c: 'elements', id: 'm1', fields: { content: 'Edited' } }]);
    expect(edit.status).toBe(400);
    expect(edit.body.error).toBe('diagram is locked for coding');
    // Layers stay frozen.
    expect((await putCode(A.token, 'm1', code({ supportType: 'other' }))).status).toBe(409);
    const ctx = (await request(app).get(`/api/diagrams/${d1}/round`).set(a)).body;
    expect(ctx.current).toMatchObject({ state: 'review', locked: true });
    expect(ctx.lastFinalized).toBeNull();

    // Finalize again → a second labeled version; then put the diagram in another round.
    expect((await finalize([{ moveId: 'm1', supportType: 'other', category: 'cat-b', subtype: null }])).status).toBe(200);
    const labels = (await request(app).get(`/api/diagrams/${d1}/versions`).set(a)).body
      .filter((v: any) => v.label === 'Consensus: Week 1');
    expect(labels).toHaveLength(2);
    const r2 = await request(app).post('/api/groups/1/rounds').set(a)
      .send({ name: 'Week 2', diagramIds: [d1], coderIds: [A.id] });
    expect(r2.status).toBe(200);
    const refused = await reopen();
    expect(refused.status).toBe(409);
    expect(refused.body.roundName).toBe('Week 2');
    expect((await review()).body.state).toBe('finalized');
    // d2 was never finalized in this round.
    expect((await reopen(undefined, d2)).status).toBe(409);
  });

  it('reopen refuses a diagram trashed after finalize (400) and leaves it finalized', async () => {
    const { app, a, d1, startReview, finalize, reopen, review } = await setup();
    expect((await startReview()).status).toBe(204);
    expect((await finalize([])).status).toBe(200);
    expect((await request(app).delete(`/api/diagrams/${d1}`).set(a)).status).toBe(204);
    const r = await reopen();
    expect(r.status).toBe(400);
    expect(r.body).toEqual({ error: 'diagram is in the trash', diagramId: d1 });
    expect((await review()).body.state).toBe('finalized');
  });

  it('reopen refuses a diagram whose Status left vetted after finalize (400) and leaves it finalized', async () => {
    const { d1, startReview, finalize, reopen, review, ops } = await setup();
    expect((await startReview()).status).toBe(204);
    expect((await finalize([])).status).toBe(200);
    expect((await ops(d1, [{ t: 'set', k: 'episode', value: { status: 'not vetted' } }])).status).toBe(200);
    const r = await reopen();
    expect(r.status).toBe(400);
    expect(r.body).toEqual({ error: 'diagram is not vetted', diagramId: d1 });
    expect((await review()).body.state).toBe('finalized');
    // Setting Status back to vetted makes it reopenable.
    expect((await ops(d1, [{ t: 'set', k: 'episode', value: { status: 'vetted' } }])).status).toBe(200);
    expect((await reopen()).status).toBe(204);
  });

  it('export includes only review/finalized diagrams; a coding-state or removed diagram\'s codes are never exported; a move deleted during unlock-to-fix appears in orphanCodes', async () => {
    const { app, a, A, B, other, outsider, rid, d1, d2, putCode, startReview, exportRound, unlock, relock, ops } =
      await setup();
    const d3 = (await request(app).post('/api/diagrams').set(a).send({ groupId: 1, title: 'Three', snapshot: snap() }))
      .body.id as number;
    expect((await request(app).post(`/api/rounds/${rid}/diagrams`).set(a).send({ diagramId: d3 })).status).toBe(204);
    expect((await putCode(A.token, 'm1', code())).status).toBe(204);
    expect((await putCode(A.token, 'm2', code({ note: 'gone soon' }))).status).toBe(204);
    expect((await putCode(B.token, 'm2', code({ supportType: 'other', category: 'cat-b', subtype: null }))).status)
      .toBe(204);
    expect((await putCode(A.token, 'm1', code(), d2)).status).toBe(204);
    expect((await putCode(A.token, 'm1', code(), d3)).status).toBe(204);
    // d3 is removed from the round after being coded.
    expect((await request(app).delete(`/api/rounds/${rid}/diagrams/${d3}`).set(a)).status).toBe(204);

    expect((await startReview()).status).toBe(204);
    // Unlock to fix during review: delete m2.
    expect((await unlock()).status).toBe(204);
    expect((await ops(d1, [{ t: 'del', c: 'elements', id: 'm2' }])).status).toBe(200);
    expect((await relock()).status).toBe(204);

    expect((await exportRound(outsider.token)).status).toBe(403);
    const r = await exportRound(other.token);
    expect(r.status).toBe(200);
    expect(r.body.round).toEqual({ id: rid, name: 'Week 1', practice: false });
    expect(r.body.diagrams.map((d: any) => d.diagramId)).toEqual([d1]);
    const [x] = r.body.diagrams;
    expect(x.title).toBe('One');
    expect(x.snapshot.elements.map((e: any) => e.id)).toEqual(['claim', 'm1', 'm3']);
    expect(x.review.state).toBe('review');
    expect(x.review.codes.map((c: any) => [c.userId, c.moveId])).toEqual([[A.id, 'm1']]);
    expect(x.orphanCodes).toEqual([
      { userId: A.id, moveId: 'm2', supportType: 'question', category: 'cat-a', subtype: 'kind-a', note: 'gone soon', flagged: false },
      { userId: B.id, moveId: 'm2', supportType: 'other', category: 'cat-b', subtype: null, note: '', flagged: false },
    ]);
    // The review itself no longer lists the deleted move.
    expect(JSON.stringify(r.body)).not.toContain(`"diagramId":${d2}`);
    expect(JSON.stringify(r.body)).not.toContain(`"diagramId":${d3}`);
  });

  it('export skips a permanently deleted finalized diagram', async () => {
    const { app, a, rid, d1, startReview, finalize, exportRound } = await setup();
    expect((await startReview()).status).toBe(204);
    expect((await finalize([])).status).toBe(200);
    expect((await exportRound()).body.diagrams.map((d: any) => d.diagramId)).toEqual([d1]);
    expect((await request(app).delete(`/api/diagrams/${d1}`).set(a)).status).toBeLessThan(300);
    expect((await request(app).delete(`/api/diagrams/${d1}/permanent`).set(a)).status).toBe(204);
    const r = await exportRound();
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ round: { id: rid, name: 'Week 1', practice: false }, diagrams: [] });
  });

  it('a removed diagram\'s review, consensus, and finalize are refused', async () => {
    const { app, a, rid, d1, startReview, review, consensus, finalize, reopen } = await setup();
    expect((await startReview()).status).toBe(204);
    expect((await request(app).delete(`/api/rounds/${rid}/diagrams/${d1}`).set(a)).status).toBe(204);
    const rv = await review();
    expect(rv.status).toBe(403);
    expect(rv.body).toEqual({ error: 'review has not started' });
    expect((await consensus('m1', { supportType: 'other', category: null, subtype: null })).status).toBe(409);
    expect((await finalize([{ moveId: 'm1', supportType: 'other', category: null, subtype: null }])).status).toBe(409);
    expect((await reopen()).status).toBe(409);
    expect((await startReview()).status).toBe(409);
  });

  it('a coder added after review started is not in that diagram\'s review coders', async () => {
    const { app, a, db, rid, d1, d2, other, startReview, review } = await setup();
    expect((await startReview()).status).toBe(204);
    // added_at and review_started_at have one-second resolution: move the
    // start back so "added after" is unambiguous.
    db.prepare(`UPDATE round_diagrams SET review_started_at = datetime('now', '-1 minute') WHERE round_id = ? AND diagram_id = ?`)
      .run(rid, d1);
    expect((await request(app).post(`/api/rounds/${rid}/coders`).set(a).send({ userId: other.id })).status).toBe(204);
    const r = await review();
    expect(r.body.coders.map((c: any) => c.userId)).not.toContain(other.id);
    // ...but is a coder of a diagram still being coded.
    expect((await startReview(undefined, d2)).status).toBe(204);
    expect((await review(undefined, d2)).body.coders.map((c: any) => c.userId)).toContain(other.id);
  });

  it('a removed coder stays in review, flagged removed, with their codes', async () => {
    const { app, a, rid, A, B, putCode, startReview, review } = await setup();
    expect((await putCode(B.token, 'm1', code())).status).toBe(204);
    expect((await request(app).delete(`/api/rounds/${rid}/coders/${B.id}`).set(a)).status).toBe(204);
    expect((await startReview()).status).toBe(204);
    const r = await review();
    expect(r.body.coders).toEqual([
      { userId: A.id, displayName: 'Coder A', removed: false, submitted: false },
      { userId: B.id, displayName: 'Coder B', removed: true, submitted: false },
    ]);
    expect(r.body.codes.map((c: any) => [c.userId, c.moveId])).toEqual([[B.id, 'm1']]);
  });

  it('back to coding keeps codes, clears submissions and consensus, logs what it cleared', async () => {
    const {
      A, B, other, adminId, putCode, submit, startReview, review, consensus, backToCoding, coderRows,
      consensusRows, logRows, d1, d2,
    } = await setup();
    expect((await putCode(A.token, 'm1', code({ note: 'torn', flagged: true }))).status).toBe(204);
    expect((await putCode(B.token, 'm1', code({ supportType: 'other', category: 'cat-b', subtype: null }))).status)
      .toBe(204);
    expect((await submit(A.token)).status).toBe(204);
    expect((await submit(A.token, d2)).status).toBe(204);
    expect((await startReview()).status).toBe(204);
    expect((await consensus('m1', { supportType: 'question', category: 'cat-a', subtype: null })).status).toBe(204);
    const codesBefore = coderRows();

    expect((await backToCoding(other.token)).status).toBe(204);

    expect(coderRows()).toEqual(codesBefore);
    expect(consensusRows()).toEqual([]);
    const r = await review();
    expect(r.status).toBe(403);
    expect(r.body).toEqual({ error: 'review has not started' });
    // Layers are unfrozen; the other diagram's submission is untouched.
    expect((await putCode(A.token, 'm1', code({ supportType: 'other', category: 'cat-c', subtype: null }))).status)
      .toBe(204);
    expect((await putCode(A.token, 'm1', code({ note: 'torn', flagged: true }))).status).toBe(204);

    const log = logRows('backToCoding');
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ userId: other.id, diagramId: d1 });
    expect(log[0].detail.reviewStartedBy).toBe(adminId);
    expect(log[0].detail.reviewStartedAt).toBeTypeOf('string');
    expect(log[0].detail.submissions.map((s: any) => s.userId)).toEqual([A.id]);
    expect(log[0].detail.consensus).toEqual([
      expect.objectContaining({ moveId: 'm1', supportType: 'question', category: 'cat-a', subtype: null, updatedBy: adminId }),
    ]);

    // Starting review again begins clean.
    expect((await startReview()).status).toBe(204);
    const again = await review();
    expect(again.body.consensus).toEqual([]);
    expect(again.body.coders.every((c: any) => c.submitted === false)).toBe(true);
    expect(again.body.codes).toEqual([
      { userId: A.id, moveId: 'm1', supportType: 'question', category: 'cat-a', subtype: 'kind-a', note: 'torn', flagged: true },
      { userId: B.id, moveId: 'm1', supportType: 'other', category: 'cat-b', subtype: null, note: '', flagged: false },
    ]);
  });

  it('back to coding keeps the lock state', async () => {
    const { startReview, backToCoding, unlock, db, rid, d1 } = await setup();
    expect((await startReview()).status).toBe(204);
    expect((await unlock()).status).toBe(204);
    expect((await backToCoding()).status).toBe(204);
    const row = db.prepare('SELECT unlocked_at AS u, review_started_at AS r FROM round_diagrams WHERE round_id = ? AND diagram_id = ?')
      .get(rid, d1) as { u: string | null; r: string | null };
    expect(row.u).not.toBeNull();
    expect(row.r).toBeNull();
  });

  it('back to coding is refused outside review (409) and for non-members (403)', async () => {
    const { outsider, startReview, finalize, backToCoding, logRows, d1 } = await setup();
    expect((await backToCoding()).status).toBe(409);
    expect((await startReview()).status).toBe(204);
    expect((await backToCoding(outsider.token)).status).toBe(403);
    expect((await backToCoding()).status).toBe(204);
    const second = await backToCoding();
    expect(second.status).toBe(409);
    expect(second.body).toEqual({ error: 'diagram is not in review', diagramId: d1 });
    expect(logRows('backToCoding')).toHaveLength(1);
    expect((await startReview()).status).toBe(204);
    expect((await finalize([{ moveId: 'm1', supportType: 'other', category: null, subtype: null }])).status).toBe(200);
    expect((await backToCoding()).status).toBe(409);
  });

  it('practice round: /codes shows every coder\'s codes to any member while coding', async () => {
    const { A, B, other, outsider, practiceRound } = await setup();
    const p = await practiceRound();
    expect((await p.putCode(A.token, 'm1', code({ note: 'torn', flagged: true }))).status).toBe(204);
    expect((await p.putCode(B.token, 'm1', code({ supportType: 'other', category: 'cat-b', subtype: null }))).status)
      .toBe(204);
    for (const token of [A.token, B.token, other.token]) {
      const r = await p.codes(token);
      expect(r.status).toBe(200);
      expect(r.body.coders).toEqual([
        { userId: A.id, displayName: 'Coder A', removed: false, submitted: false },
        { userId: B.id, displayName: 'Coder B', removed: false, submitted: false },
      ]);
      expect(r.body.codes).toEqual([
        { userId: A.id, moveId: 'm1', supportType: 'question', category: 'cat-a', subtype: 'kind-a', note: 'torn', flagged: true },
        { userId: B.id, moveId: 'm1', supportType: 'other', category: 'cat-b', subtype: null, note: '', flagged: false },
      ]);
    }
    expect((await p.codes(outsider.token)).status).toBe(403);
  });

  it('/codes is refused for a normal round (403 not a practice round)', async () => {
    const { app, a, rid, d1 } = await setup();
    const r = await request(app).get(`/api/rounds/${rid}/diagrams/${d1}/codes`).set(a);
    expect(r.status).toBe(403);
    expect(r.body).toEqual({ error: 'not a practice round' });
  });

  it('/codes lists a removed coder as removed, with codes; leaves out codes on a deleted move', async () => {
    const { app, a, A, B, practiceRound, ops } = await setup();
    const p = await practiceRound();
    expect((await p.putCode(A.token, 'm1', code())).status).toBe(204);
    expect((await p.putCode(A.token, 'm2', code())).status).toBe(204);
    expect((await p.putCode(B.token, 'm1', code())).status).toBe(204);
    expect((await request(app).delete(`/api/rounds/${p.prid}/coders/${B.id}`).set(a)).status).toBe(204);
    expect((await p.unlock()).status).toBe(204);
    expect((await ops(p.did, [{ t: 'del', c: 'elements', id: 'm2' }])).status).toBe(200);
    expect((await p.relock()).status).toBe(204);
    const r = await p.codes();
    expect(r.body.coders).toEqual([
      { userId: A.id, displayName: 'Coder A', removed: false, submitted: false },
      { userId: B.id, displayName: 'Coder B', removed: true, submitted: false },
    ]);
    expect(r.body.codes.map((c: any) => [c.userId, c.moveId])).toEqual([[A.id, 'm1'], [B.id, 'm1']]);
  });

  it('finalize labels a practice round\'s version "Practice consensus: <name>"', async () => {
    const { app, a, practiceRound } = await setup();
    const p = await practiceRound();
    expect((await p.startReview()).status).toBe(204);
    const r = await p.finalize([{ moveId: 'm1', supportType: 'other', category: null, subtype: null }]);
    expect(r.status).toBe(200);
    const versions = (await request(app).get(`/api/diagrams/${p.did}/versions`).set(a)).body;
    expect(versions[0]).toMatchObject({ id: r.body.versionId, label: 'Practice consensus: Practice 1' });
    const ctx = (await request(app).get(`/api/diagrams/${p.did}/round`).set(a)).body;
    expect(ctx.lastFinalized).toMatchObject({ roundName: 'Practice 1', practice: true });
  });

  it('finalize/consensus refused outside review (409)', async () => {
    const { startReview, consensus, finalize } = await setup();
    const c = { moveId: 'm1', supportType: 'other', category: null, subtype: null };
    expect((await finalize([c])).status).toBe(409);
    expect((await consensus('m1', { supportType: 'other', category: null, subtype: null })).status).toBe(409);
    expect((await startReview()).status).toBe(204);
    expect((await finalize([c])).status).toBe(200);
    expect((await finalize([c])).status).toBe(409);
    expect((await consensus('m1', { supportType: 'other', category: null, subtype: null })).status).toBe(409);
  });

  it('finalize validates its body (400)', async () => {
    const { startReview, finalize, app, a, rid, d1 } = await setup();
    expect((await startReview()).status).toBe(204);
    expect((await finalize([{ moveId: 'm1', supportType: 'action', category: 'cat-a', subtype: null }])).status)
      .toBe(400);
    expect((await finalize([{ moveId: 'm1', supportType: null, category: null, subtype: null }])).status).toBe(400);
    expect((await request(app).post(`/api/rounds/${rid}/diagrams/${d1}/finalize`).set(a).send({})).status).toBe(400);
  });

  it('non-members get 403; unknown diagram in the round → 404', async () => {
    const { outsider, rid, app, a, startReview, review, consensus, finalize, reopen } = await setup();
    for (const r of [
      await startReview(outsider.token), await review(outsider.token),
      await consensus('m1', { supportType: 'other', category: null, subtype: null }, outsider.token),
      await finalize([], outsider.token), await reopen(outsider.token),
    ]) expect(r.status).toBe(403);
    expect((await request(app).post(`/api/rounds/${rid}/diagrams/99999/review`).set(a)).status).toBe(404);
    expect((await request(app).get(`/api/rounds/${rid}/diagrams/99999/review`).set(a)).status).toBe(404);
  });
});
