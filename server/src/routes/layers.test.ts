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

const move = (id: string) => ({ id, type: 'support', supportType: 'action', content: `Move ${id}` });

function snap(moveIds: string[] = ['m1', 'm2', 'm3']) {
  return {
    version: '1.9', name: 'D', styleConfig: {}, transcript: null, notes: [], connections: [],
    episode: { status: 'vetted' },
    elements: [{ id: 'claim', type: 'claim', content: 'C' }, ...moveIds.map(move)],
  };
}

async function register(app: Target, adminToken: string, groupId: number, email: string) {
  const inv = await request(app).post('/api/invites').set(auth(adminToken)).send({ groupId });
  const reg = await request(app).post('/api/auth/register').send({
    inviteToken: inv.body.token, email, password: 'longenough', displayName: email, acceptedPolicy: true,
  });
  return { token: reg.body.token as string, id: reg.body.user.id as number };
}

const code = (over: object = {}) => ({
  supportType: 'question', category: 'cat-a', subtype: 'kind-a', note: '', flagged: false, ...over,
});

/** Round "Week 1" on one vetted diagram (moves m1–m3) with coders A and B.
 *  The site admin is a group member but not a coder; so is `other`. */
async function setup() {
  const t = await makeTestServer();
  const { adminToken, db } = t;
  const app = await new Promise<Server>((resolve) => {
    const s = t.app.listen(0, '127.0.0.1', () => resolve(s));
  });
  servers.push(app);
  const A = await register(app, adminToken, 1, 'a@uga.edu');
  const B = await register(app, adminToken, 1, 'b@uga.edu');
  const other = await register(app, adminToken, 1, 'other@uga.edu');
  const g2 = await request(app).post('/api/groups').set(auth(adminToken)).send({ name: 'Other' });
  const outsider = await register(app, adminToken, g2.body.id, 'out@uga.edu');
  const d1 = (await request(app).post('/api/diagrams').set(auth(adminToken))
    .send({ groupId: 1, title: 'One', snapshot: snap() })).body.id as number;
  const round = await request(app).post('/api/groups/1/rounds').set(auth(adminToken))
    .send({ name: 'Week 1', diagramIds: [d1], coderIds: [A.id, B.id] });
  expect(round.status).toBe(200);
  const rid = round.body.id as number;
  const base = `/api/rounds/${rid}/diagrams/${d1}`;
  const get = (token: string) => request(app).get(`${base}/my-codes`).set(auth(token));
  const put = (token: string, moveId: string, body: object) =>
    request(app).put(`${base}/my-codes/${moveId}`).set(auth(token)).send(body);
  const submit = (token: string) => request(app).post(`${base}/submit`).set(auth(token));
  const unsubmit = (token: string) => request(app).delete(`${base}/submit`).set(auth(token));
  const myCoding = async (token: string) =>
    (await request(app).get('/api/groups/1/my-coding').set(auth(token))).body as any[];
  const logActions = () =>
    (db.prepare('SELECT action, user_id AS userId, diagram_id AS diagramId FROM round_log WHERE round_id = ? ORDER BY id')
      .all(rid) as { action: string; userId: number; diagramId: number | null }[]);
  const codeRows = (userId: number) =>
    db.prepare('SELECT move_id AS moveId FROM coder_codes WHERE round_id = ? AND diagram_id = ? AND user_id = ? ORDER BY move_id')
      .all(rid, d1, userId) as { moveId: string }[];
  return {
    ...t, app, A, B, other, outsider, d1, rid, get, put, submit, unsubmit, myCoding, logActions, codeRows,
  };
}

describe('coder layers', () => {
  it('a coder writes and reads back their own codes (upsert)', async () => {
    const { A, get, put } = await setup();
    expect((await get(A.token)).body).toEqual([]);
    expect((await put(A.token, 'm1', code())).status).toBe(204);
    expect((await put(A.token, 'm2', code({ supportType: 'other', category: null, subtype: null }))).status).toBe(204);
    // Upsert: a second write to m1 replaces the first.
    expect((await put(A.token, 'm1', code({ category: 'cat-b', subtype: null, note: 'torn', flagged: true })))
      .status).toBe(204);
    const r = await get(A.token);
    expect(r.status).toBe(200);
    expect(r.body).toHaveLength(2);
    expect(r.body).toEqual(expect.arrayContaining([
      { moveId: 'm1', supportType: 'question', category: 'cat-b', subtype: null, note: 'torn', flagged: true },
      { moveId: 'm2', supportType: 'other', category: null, subtype: null, note: '', flagged: false },
    ]));
    // Setting a move back to Action keeps the row (as Action).
    expect((await put(A.token, 'm2', code({ supportType: 'action', category: null, subtype: null }))).status)
      .toBe(204);
    expect((await get(A.token)).body).toContainEqual(
      { moveId: 'm2', supportType: 'action', category: null, subtype: null, note: '', flagged: false },
    );
  });

  it('PRIVACY: coder B, a non-coder, and the site admin who is not a coder never receive coder A\'s codes', async () => {
    const { adminToken, A, B, other, outsider, get, put } = await setup();
    expect((await put(A.token, 'm1', code({ note: 'A private' }))).status).toBe(204);
    expect((await put(A.token, 'm2', code())).status).toBe(204);
    expect((await put(B.token, 'm3', code({ supportType: 'other', category: null, subtype: null }))).status)
      .toBe(204);

    const asB = await get(B.token);
    expect(asB.status).toBe(200);
    expect(asB.body).toEqual([
      { moveId: 'm3', supportType: 'other', category: null, subtype: null, note: '', flagged: false },
    ]);
    for (const token of [other.token, adminToken]) {
      const r = await get(token);
      expect(r.status).toBe(403);
      expect(r.body).toEqual({ error: 'not a coder in this round' });
      expect(JSON.stringify(r.body)).not.toContain('A private');
    }
    const out = await get(outsider.token);
    expect(out.status).toBe(403);
    expect(JSON.stringify(out.body)).not.toContain('A private');
    // Non-coders cannot write a layer either.
    expect((await put(other.token, 'm1', code())).status).toBe(403);
    expect((await put(adminToken, 'm1', code())).status).toBe(403);
  });

  it('a save that names another coder (the session changed to someone else) is refused and writes nothing', async () => {
    const { A, B, put, codeRows } = await setup();
    const r = await put(B.token, 'm1', { ...code(), coderId: A.id });
    expect(r.status).toBe(401);
    expect(r.body).toEqual({ error: 'signed in as a different user' });
    expect(codeRows(A.id)).toEqual([]);
    expect(codeRows(B.id)).toEqual([]);
    expect((await put(A.token, 'm1', { ...code(), coderId: A.id })).status).toBe(204);
    expect(codeRows(A.id)).toEqual([{ moveId: 'm1' }]);
  });

  it('a save naming a coder from a non-coder\'s session is 401 too, not 403, so the tab keeps the codes', async () => {
    const { A, other, put } = await setup();
    expect((await put(other.token, 'm1', { ...code(), coderId: A.id })).status).toBe(401);
  });

  it('submit and take back; both logged; my-coding shows submitted', async () => {
    const { A, B, d1, submit, unsubmit, myCoding, logActions, other } = await setup();
    expect((await myCoding(A.token))[0]).toMatchObject({ diagramId: d1, submitted: false });
    expect((await submit(A.token)).status).toBe(204);
    expect((await myCoding(A.token))[0]).toMatchObject({ diagramId: d1, submitted: true });
    expect((await myCoding(B.token))[0]).toMatchObject({ diagramId: d1, submitted: false });
    // Submitting again changes nothing and isn't logged twice.
    expect((await submit(A.token)).status).toBe(204);
    expect((await unsubmit(A.token)).status).toBe(204);
    expect((await myCoding(A.token))[0]).toMatchObject({ diagramId: d1, submitted: false });
    expect((await unsubmit(A.token)).status).toBe(204);
    expect((await submit(other.token)).status).toBe(403);
    expect((await unsubmit(other.token)).status).toBe(403);
    const log = logActions().filter((l) => l.action === 'submit' || l.action === 'unsubmit');
    expect(log).toEqual([
      { action: 'submit', userId: A.id, diagramId: d1 },
      { action: 'unsubmit', userId: A.id, diagramId: d1 },
    ]);
  });

  it('after review starts (set review_started_at directly in the test DB), PUT/submit/unsubmit → 409', async () => {
    const { db, A, B, d1, rid, get, put, submit, unsubmit } = await setup();
    expect((await put(A.token, 'm1', code())).status).toBe(204);
    expect((await submit(B.token)).status).toBe(204);
    db.prepare(`UPDATE round_diagrams SET review_started_at = datetime('now') WHERE round_id = ? AND diagram_id = ?`)
      .run(rid, d1);
    const writes = [
      await put(A.token, 'm1', code({ supportType: 'other', category: null, subtype: null })),
      await put(A.token, 'm2', code()),
      await submit(A.token),
      await unsubmit(B.token),
    ];
    for (const r of writes) {
      expect(r.status).toBe(409);
      expect(r.body).toEqual({ error: 'review has started' });
    }
    // Frozen: the earlier code is unchanged.
    expect((await get(A.token)).body).toEqual([
      { moveId: 'm1', supportType: 'question', category: 'cat-a', subtype: 'kind-a', note: '', flagged: false },
    ]);
    // Finalized or removed diagrams refuse writes too.
    db.prepare(`UPDATE round_diagrams SET finalized_at = datetime('now') WHERE round_id = ? AND diagram_id = ?`)
      .run(rid, d1);
    for (const r of [await put(A.token, 'm1', code()), await submit(A.token), await unsubmit(B.token)]) {
      expect(r.status).toBe(409);
      expect(r.body).toEqual({ error: 'review has started' });
    }
    db.prepare(`UPDATE round_diagrams SET finalized_at = NULL, review_started_at = NULL, removed_at = datetime('now')
                WHERE round_id = ? AND diagram_id = ?`).run(rid, d1);
    for (const r of [await put(A.token, 'm1', code()), await submit(A.token), await unsubmit(B.token)]) {
      expect(r.status).toBe(409);
      expect(r.body).toEqual({ error: 'review has started' });
    }
  });

  it('a move deleted during an unlock-to-fix keeps its row in coder_codes but is not returned or counted; a move added is absent (uncoded)', async () => {
    const { app, adminToken, A, d1, rid, get, put, myCoding, codeRows } = await setup();
    expect((await put(A.token, 'm1', code())).status).toBe(204);
    expect((await put(A.token, 'm3', code({ supportType: 'other', category: null, subtype: null }))).status)
      .toBe(204);
    expect((await myCoding(A.token))[0]).toMatchObject({ coded: 2, total: 3 });

    expect((await request(app).post(`/api/rounds/${rid}/diagrams/${d1}/unlock`).set(auth(adminToken))).status)
      .toBe(204);
    const fixed = await request(app).put(`/api/diagrams/${d1}`).set(auth(adminToken))
      .send({ snapshot: snap(['m1', 'm2', 'm4']) });
    expect(fixed.status).toBe(200);

    expect(codeRows(A.id)).toEqual([{ moveId: 'm1' }, { moveId: 'm3' }]);
    const r = await get(A.token);
    expect(r.body).toEqual([
      { moveId: 'm1', supportType: 'question', category: 'cat-a', subtype: 'kind-a', note: '', flagged: false },
    ]);
    expect((await myCoding(A.token))[0]).toMatchObject({ coded: 1, total: 3 });
    // The deleted move can no longer be coded; the added one can.
    const gone = await put(A.token, 'm3', code());
    expect(gone.status).toBe(404);
    expect(gone.body).toEqual({ error: 'no such responsive move' });
    expect((await put(A.token, 'm4', code())).status).toBe(204);
    expect((await get(A.token)).body.map((c: any) => c.moveId).sort()).toEqual(['m1', 'm4']);
  });

  it('removed coder → 403; their rows stay', async () => {
    const { app, adminToken, A, rid, get, put, submit, codeRows } = await setup();
    expect((await put(A.token, 'm1', code())).status).toBe(204);
    expect((await request(app).delete(`/api/rounds/${rid}/coders/${A.id}`).set(auth(adminToken))).status)
      .toBe(204);
    for (const r of [await get(A.token), await put(A.token, 'm2', code()), await submit(A.token)]) {
      expect(r.status).toBe(403);
      expect(r.body).toEqual({ error: 'not a coder in this round' });
    }
    expect(codeRows(A.id)).toEqual([{ moveId: 'm1' }]);
  });

  it('rejects action with a category; rejects unknown moveId (404)', async () => {
    const { A, get, put } = await setup();
    for (const body of [
      code({ supportType: 'action' }),
      code({ supportType: 'action', category: 'cat-a', subtype: null }),
      code({ supportType: 'action', category: null, subtype: 'kind-a' }),
      code({ supportType: 'bogus' }),
      code({ note: 'x'.repeat(2001) }),
      code({ flagged: 'yes' }),
      { supportType: 'question' },
    ]) {
      const r = await put(A.token, 'm1', body);
      expect(r.status).toBe(400);
    }
    expect((await put(A.token, 'm1', code({ note: 'x'.repeat(2000) }))).status).toBe(204);
    const unknown = await put(A.token, 'nope', code());
    expect(unknown.status).toBe(404);
    expect(unknown.body).toEqual({ error: 'no such responsive move' });
    // The claim is an element but not a responsive move.
    expect((await put(A.token, 'claim', code())).status).toBe(404);
    expect((await get(A.token)).body.map((c: any) => c.moveId)).toEqual(['m1']);
  });

  it('a diagram not in the round → 404', async () => {
    const { app, adminToken, A, rid } = await setup();
    const d2 = (await request(app).post('/api/diagrams').set(auth(adminToken))
      .send({ groupId: 1, title: 'Two', snapshot: snap() })).body.id as number;
    const r = await request(app).get(`/api/rounds/${rid}/diagrams/${d2}/my-codes`).set(auth(A.token));
    expect(r.status).toBe(404);
    const s = await request(app).post(`/api/rounds/${rid}/diagrams/${d2}/submit`).set(auth(A.token));
    expect(s.status).toBe(404);
  });
});
