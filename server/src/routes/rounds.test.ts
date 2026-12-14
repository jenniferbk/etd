/* eslint-disable @typescript-eslint/no-explicit-any -- response bodies are free-form JSON */
import { afterEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Server } from 'node:http';
import { auth, makeTestServer } from '../../test/helpers.js';

// One listening server per test (rather than supertest binding and closing a
// fresh ephemeral port per request) keeps these tests clear of the suite's
// random ECONNRESET / socket-hang-up flakes.
type Target = Parameters<typeof request>[0];
let servers: Server[] = [];
afterEach(() => {
  servers.forEach((s) => s.closeAllConnections());
  servers.forEach((s) => s.close());
  servers = [];
});

const move = (id: string) => ({ id, type: 'support', supportType: 'action', content: `Move ${id}` });

function snap(status: 'vetted' | 'not vetted' | null, moveIds: string[] = ['m1', 'm2', 'm3']) {
  return {
    version: '1.9', name: 'D', styleConfig: {}, transcript: null, notes: [], connections: [],
    ...(status ? { episode: { status } } : {}),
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

async function setup() {
  const t = await makeTestServer();
  const { adminToken, db } = t;
  const app = await new Promise<Server>((resolve) => {
    const s = t.app.listen(0, '127.0.0.1', () => resolve(s));
  });
  servers.push(app);
  const adminId = (db.prepare('SELECT id FROM users WHERE email = ?').get('admin@test.edu') as { id: number }).id;
  const m1 = await register(app, adminToken, 1, 'm1@uga.edu');
  const m2 = await register(app, adminToken, 1, 'm2@uga.edu');
  const g2 = await request(app).post('/api/groups').set(auth(adminToken)).send({ name: 'Other' });
  const outsider = await register(app, adminToken, g2.body.id, 'out@uga.edu');
  const mk = async (title: string, status: 'vetted' | 'not vetted' | null = 'vetted', moves?: string[]) =>
    (await request(app).post('/api/diagrams').set(auth(adminToken))
      .send({ groupId: 1, title, snapshot: snap(status, moves) })).body.id as number;
  const createRound = (body: object, token = adminToken) =>
    request(app).post('/api/groups/1/rounds').set(auth(token)).send(body);
  return { ...t, app, adminId, m1, m2, outsider, g2: g2.body.id as number, mk, createRound };
}

describe('coding rounds', () => {
  it('creates a round and lists it with coders, diagrams, totals', async () => {
    const { app, adminToken, adminId, m1, mk, createRound } = await setup();
    const d1 = await mk('One');
    const r = await createRound({ name: 'Week 1', diagramIds: [d1], coderIds: [adminId, m1.id] });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ name: 'Week 1', createdBy: 'Admin' });
    expect(r.body.id).toBeTypeOf('number');

    const list = await request(app).get('/api/groups/1/rounds').set(auth(adminToken));
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(1);
    const round = list.body[0];
    expect(round).toMatchObject({ id: r.body.id, name: 'Week 1', createdBy: 'Admin' });
    expect(round.createdAt).toBeTypeOf('string');
    expect(round.coders).toHaveLength(2);
    expect(round.coders).toEqual(expect.arrayContaining([
      { userId: adminId, displayName: 'Admin', removed: false },
      { userId: m1.id, displayName: 'm1@uga.edu', removed: false },
    ]));
    expect(round.diagrams).toHaveLength(1);
    expect(round.diagrams[0]).toMatchObject({
      diagramId: d1, title: 'One', state: 'coding', unlockedBy: null, totalMoves: 3,
    });
    expect(round.diagrams[0].coders).toHaveLength(2);
    expect(round.diagrams[0].coders).toEqual(expect.arrayContaining([
      { userId: adminId, coded: 0, submitted: false, uncheckedChanges: 0 },
      { userId: m1.id, coded: 0, submitted: false, uncheckedChanges: 0 },
    ]));
  });

  it('creates a practice round; practice shows on summary, context, my-coding, and the log; defaults to false', async () => {
    const { app, db, adminToken, adminId, m1, mk, createRound } = await setup();
    const d1 = await mk('One');
    const d2 = await mk('Two');
    expect((await createRound({ name: 'Bad', diagramIds: [d1], coderIds: [m1.id], practice: 'yes' })).status).toBe(400);
    const r = await createRound({ name: 'P', diagramIds: [d1], coderIds: [m1.id], practice: true });
    expect(r.status).toBe(200);
    expect(r.body.practice).toBe(true);
    const normal = await createRound({ name: 'N', diagramIds: [d2], coderIds: [adminId] });
    expect(normal.body.practice).toBe(false);

    const list = (await request(app).get('/api/groups/1/rounds').set(auth(adminToken))).body;
    expect(Object.fromEntries(list.map((x: any) => [x.name, x.practice]))).toEqual({ P: true, N: false });
    const ctx = (await request(app).get(`/api/diagrams/${d1}/round`).set(auth(m1.token))).body;
    expect(ctx.current.practice).toBe(true);
    const mine = (await request(app).get('/api/groups/1/my-coding').set(auth(m1.token))).body;
    expect(mine[0]).toMatchObject({ diagramId: d1, practice: true });
    const log = db.prepare("SELECT detail_json AS d FROM round_log WHERE round_id = ? AND action = 'create'").get(r.body.id) as { d: string };
    expect(JSON.parse(log.d).practice).toBe(true);
  });

  it('deletes a round with no diagrams left; it leaves the list and 404s; logged', async () => {
    const { app, db, adminToken, adminId, m1, mk, createRound } = await setup();
    const d1 = await mk('One');
    const rid = (await createRound({ name: 'test round hi guys', diagramIds: [d1], coderIds: [m1.id] })).body.id;
    const keep = (await createRound({ name: 'Keep', diagramIds: [await mk('Two')], coderIds: [adminId] })).body.id;
    expect((await request(app).delete(`/api/rounds/${rid}/diagrams/${d1}`).set(auth(adminToken))).status).toBe(204);
    expect((await request(app).delete(`/api/rounds/${rid}/coders/${m1.id}`).set(auth(adminToken))).status).toBe(204);

    const del = await request(app).delete(`/api/rounds/${rid}`).set(auth(m1.token));
    expect(del.status).toBe(204);
    const list = (await request(app).get('/api/groups/1/rounds').set(auth(adminToken))).body;
    expect(list.map((r: any) => r.id)).toEqual([keep]);
    for (const r of [
      await request(app).patch(`/api/rounds/${rid}`).set(auth(adminToken)).send({ name: 'x' }),
      await request(app).get(`/api/rounds/${rid}/export`).set(auth(adminToken)),
      await request(app).post(`/api/rounds/${rid}/diagrams`).set(auth(adminToken)).send({ diagramId: d1 }),
      await request(app).delete(`/api/rounds/${rid}`).set(auth(adminToken)),
    ]) {
      expect(r.status).toBe(404);
      expect(r.body).toEqual({ error: 'round not found' });
    }
    const log = db.prepare("SELECT user_id AS u FROM round_log WHERE round_id = ? AND action = 'delete'").all(rid);
    expect(log).toEqual([{ u: m1.id }]);
    // Its diagram can join a new round.
    expect((await createRound({ name: 'Again', diagramIds: [d1], coderIds: [adminId] })).status).toBe(200);
  });

  it('refuses to delete a round that still has a diagram in coding, review, or finalized (409)', async () => {
    const { app, db, adminToken, adminId, mk, createRound } = await setup();
    const d1 = await mk('One');
    const rid = (await createRound({ name: 'R', diagramIds: [d1], coderIds: [adminId] })).body.id;
    const refused = async () => {
      const r = await request(app).delete(`/api/rounds/${rid}`).set(auth(adminToken));
      expect(r.status).toBe(409);
      expect(r.body).toEqual({ error: 'round still has diagrams' });
    };
    await refused();
    db.prepare(`UPDATE round_diagrams SET review_started_at = datetime('now') WHERE round_id = ?`).run(rid);
    await refused();
    db.prepare(`UPDATE round_diagrams SET finalized_at = datetime('now') WHERE round_id = ?`).run(rid);
    await refused();
    expect((await request(app).get('/api/groups/1/rounds').set(auth(adminToken))).body).toHaveLength(1);
  });

  it('deletes a round whose only diagram was finalized and then erased from the trash', async () => {
    const { app, db, adminToken, adminId, mk, createRound } = await setup();
    const d1 = await mk('One');
    const rid = (await createRound({ name: 'R', diagramIds: [d1], coderIds: [adminId] })).body.id;
    db.prepare(`UPDATE round_diagrams SET finalized_at = datetime('now') WHERE round_id = ?`).run(rid);
    expect((await request(app).delete(`/api/diagrams/${d1}`).set(auth(adminToken))).status).toBe(204);
    expect((await request(app).delete(`/api/diagrams/${d1}/permanent`).set(auth(adminToken))).status).toBe(204);
    // The page shows no diagrams, so the server must agree the round is empty.
    const round = (await request(app).get('/api/groups/1/rounds').set(auth(adminToken))).body.find((r: any) => r.id === rid);
    expect(round.diagrams).toEqual([]);
    expect((await request(app).delete(`/api/rounds/${rid}`).set(auth(adminToken))).status).toBe(204);
  });

  it('an erased diagram\'s round records never attach to a new diagram that reuses its id', async () => {
    const { app, db, adminToken, adminId, mk, createRound, g2 } = await setup();
    const d1 = await mk('Erased');
    const rid = (await createRound({ name: 'Group A round', diagramIds: [d1], coderIds: [adminId] })).body.id;
    db.prepare(`UPDATE round_diagrams SET finalized_at = datetime('now') WHERE round_id = ?`).run(rid);
    expect((await request(app).delete(`/api/diagrams/${d1}`).set(auth(adminToken))).status).toBe(204);
    expect((await request(app).delete(`/api/diagrams/${d1}/permanent`).set(auth(adminToken))).status).toBe(204);
    // SQLite reuses the highest id once that row is gone, even in another group.
    const reused = (await request(app).post('/api/diagrams').set(auth(adminToken))
      .send({ groupId: g2, title: 'New in group B', snapshot: snap('vetted') })).body.id as number;
    expect(reused).toBe(d1);
    const ctx = (await request(app).get(`/api/diagrams/${reused}/round`).set(auth(adminToken))).body;
    expect(ctx.lastFinalized).toBeNull();
    expect(ctx.current).toBeNull();
  });

  it('lists rounds newest first and counts only coded current moves', async () => {
    const { app, adminToken, adminId, db, mk, createRound } = await setup();
    const d1 = await mk('One');
    const d2 = await mk('Two');
    const first = await createRound({ name: 'First', diagramIds: [d1], coderIds: [adminId] });
    await createRound({ name: 'Second', diagramIds: [d2], coderIds: [adminId] });
    const ins = db.prepare(
      `INSERT INTO coder_codes (round_id, diagram_id, move_id, user_id, support_type) VALUES (?, ?, ?, ?, ?)`,
    );
    ins.run(first.body.id, d1, 'm1', adminId, 'question');
    ins.run(first.body.id, d1, 'm2', adminId, 'action');
    ins.run(first.body.id, d1, 'gone', adminId, 'other');
    db.prepare('INSERT INTO coder_submissions (round_id, diagram_id, user_id) VALUES (?, ?, ?)')
      .run(first.body.id, d1, adminId);
    const list = await request(app).get('/api/groups/1/rounds').set(auth(adminToken));
    expect(list.body.map((r: any) => r.name)).toEqual(['Second', 'First']);
    expect(list.body[1].diagrams[0].coders).toEqual([{ userId: adminId, coded: 1, submitted: true, uncheckedChanges: 0 }]);
  });

  it('candidates are vetted, not trashed, not in an open round', async () => {
    const { app, adminToken, adminId, mk, createRound } = await setup();
    const d1 = await mk('One');
    const d2 = await mk('Two');
    await mk('Not vetted', 'not vetted');
    await mk('Blank status', null);
    const trashed = await mk('Trashed');
    await request(app).delete(`/api/diagrams/${trashed}`).set(auth(adminToken));
    const before = await request(app).get('/api/groups/1/round-candidates').set(auth(adminToken));
    expect(before.status).toBe(200);
    expect(before.body).toEqual([{ diagramId: d1, title: 'One' }, { diagramId: d2, title: 'Two' }]);
    await createRound({ name: 'Week 1', diagramIds: [d1], coderIds: [adminId] });
    const after = await request(app).get('/api/groups/1/round-candidates').set(auth(adminToken));
    expect(after.body).toEqual([{ diagramId: d2, title: 'Two' }]);
  });

  it('refuses a diagram that is not vetted (400) or already in an open round (409 with diagramId)', async () => {
    const { adminId, mk, createRound } = await setup();
    const d1 = await mk('One');
    const nv = await mk('Not vetted', 'not vetted');
    const bad = await createRound({ name: 'W', diagramIds: [d1, nv], coderIds: [adminId] });
    expect(bad.status).toBe(400);
    expect(bad.body.diagramId).toBe(nv);
    expect(bad.body.error).toBeTypeOf('string');
    const ok = await createRound({ name: 'W', diagramIds: [d1], coderIds: [adminId] });
    expect(ok.status).toBe(200);
    const dup = await createRound({ name: 'W2', diagramIds: [d1], coderIds: [adminId] });
    expect(dup.status).toBe(409);
    expect(dup.body.diagramId).toBe(d1);
  });

  it('refuses a diagram from another group or in the trash (400)', async () => {
    const { app, adminToken, adminId, g2, mk, createRound } = await setup();
    const other = (await request(app).post('/api/diagrams').set(auth(adminToken))
      .send({ groupId: g2, title: 'Elsewhere', snapshot: snap('vetted') })).body.id as number;
    const trashed = await mk('Trashed');
    await request(app).delete(`/api/diagrams/${trashed}`).set(auth(adminToken));
    for (const id of [other, trashed, 9999]) {
      const r = await createRound({ name: 'W', diagramIds: [id], coderIds: [adminId] });
      expect(r.status).toBe(400);
      expect(r.body.diagramId).toBe(id);
    }
  });

  it('refuses coders who are not group members (400) and empty name/lists (400)', async () => {
    const { db, adminId, outsider, mk, createRound } = await setup();
    const d1 = await mk('One');
    const notMember = await createRound({ name: 'W', diagramIds: [d1], coderIds: [adminId, outsider.id] });
    expect(notMember.status).toBe(400);
    expect(notMember.body.userId).toBe(outsider.id);
    for (const body of [
      { name: '  ', diagramIds: [d1], coderIds: [adminId] },
      { name: 'W', diagramIds: [], coderIds: [adminId] },
      { name: 'W', diagramIds: [d1], coderIds: [] },
      { name: 'W', diagramIds: [d1] },
      {},
    ]) {
      expect((await createRound(body)).status).toBe(400);
    }
    expect(db.prepare('SELECT COUNT(*) AS n FROM coding_rounds').get()).toEqual({ n: 0 });
  });

  it('non-members get 403 on every round route', async () => {
    const { app, adminToken, adminId, outsider, mk, createRound } = await setup();
    const d1 = await mk('One');
    const d2 = await mk('Two');
    const rid = (await createRound({ name: 'W', diagramIds: [d1], coderIds: [adminId] })).body.id;
    const o = auth(outsider.token);
    const calls = [
      request(app).get('/api/groups/1/rounds').set(o),
      request(app).get('/api/groups/1/round-candidates').set(o),
      request(app).post('/api/groups/1/rounds').set(o).send({ name: 'X', diagramIds: [d2], coderIds: [adminId] }),
      request(app).patch(`/api/rounds/${rid}`).set(o).send({ name: 'X' }),
      request(app).post(`/api/rounds/${rid}/diagrams`).set(o).send({ diagramId: d2 }),
      request(app).delete(`/api/rounds/${rid}/diagrams/${d1}`).set(o),
      request(app).post(`/api/rounds/${rid}/coders`).set(o).send({ userId: adminId }),
      request(app).delete(`/api/rounds/${rid}/coders/${adminId}`).set(o),
      request(app).get(`/api/diagrams/${d1}/round`).set(o),
      request(app).get('/api/groups/1/my-coding').set(o),
    ];
    for (const r of await Promise.all(calls)) expect(r.status).toBe(403);
    // Unauthenticated callers get 401, unknown rounds 404.
    expect((await request(app).get('/api/groups/1/rounds')).status).toBe(401);
    expect((await request(app).patch('/api/rounds/999').set(auth(adminToken)).send({ name: 'X' })).status).toBe(404);
  });

  it('renames a round', async () => {
    const { app, adminToken, adminId, mk, createRound } = await setup();
    const d1 = await mk('One');
    const rid = (await createRound({ name: 'W', diagramIds: [d1], coderIds: [adminId] })).body.id;
    expect((await request(app).patch(`/api/rounds/${rid}`).set(auth(adminToken)).send({ name: ' ' })).status).toBe(400);
    const r = await request(app).patch(`/api/rounds/${rid}`).set(auth(adminToken)).send({ name: 'Week of Dec 7' });
    expect(r.status).toBe(204);
    const list = await request(app).get('/api/groups/1/rounds').set(auth(adminToken));
    expect(list.body[0].name).toBe('Week of Dec 7');
  });

  it('add/remove diagram and coder; a removed diagram leaves the open set and can join a new round', async () => {
    const { app, db, adminToken, adminId, m1, mk, createRound } = await setup();
    const d1 = await mk('One');
    const d2 = await mk('Two');
    const rid = (await createRound({ name: 'W', diagramIds: [d1], coderIds: [adminId] })).body.id;
    const a = auth(adminToken);

    expect((await request(app).post(`/api/rounds/${rid}/diagrams`).set(a).send({ diagramId: d2 })).status).toBe(204);
    expect((await request(app).post(`/api/rounds/${rid}/diagrams`).set(a).send({ diagramId: d2 })).status).toBe(409);
    expect((await request(app).post(`/api/rounds/${rid}/coders`).set(a).send({ userId: m1.id })).status).toBe(204);
    expect((await request(app).post(`/api/rounds/${rid}/coders`).set(a).send({ userId: m1.id })).status).toBe(409);
    let round = (await request(app).get('/api/groups/1/rounds').set(a)).body[0];
    expect(round.diagrams.map((d: any) => d.diagramId).sort()).toEqual([d1, d2].sort());
    expect(round.diagrams.every((d: any) => d.coders.length === 2)).toBe(true);

    // Removing a diagram clears its unlock and leaves the open set.
    db.prepare(`UPDATE round_diagrams SET unlocked_by = ?, unlocked_at = datetime('now') WHERE round_id = ? AND diagram_id = ?`)
      .run(adminId, rid, d2);
    expect((await request(app).delete(`/api/rounds/${rid}/diagrams/${d2}`).set(a)).status).toBe(204);
    expect(db.prepare('SELECT unlocked_by, unlocked_at, removed_at IS NOT NULL AS removed FROM round_diagrams WHERE round_id = ? AND diagram_id = ?')
      .get(rid, d2)).toEqual({ unlocked_by: null, unlocked_at: null, removed: 1 });
    expect((await request(app).delete(`/api/rounds/${rid}/diagrams/${d2}`).set(a)).status).toBe(409);
    expect((await request(app).delete(`/api/rounds/${rid}/diagrams/99999`).set(a)).status).toBe(404);
    round = (await request(app).get('/api/groups/1/rounds').set(a)).body[0];
    expect(round.diagrams.find((d: any) => d.diagramId === d2).state).toBe('removed');
    const cands = await request(app).get('/api/groups/1/round-candidates').set(a);
    expect(cands.body).toEqual([{ diagramId: d2, title: 'Two' }]);
    const next = await createRound({ name: 'Next', diagramIds: [d2], coderIds: [adminId] });
    expect(next.status).toBe(200);

    // Removing a coder keeps the row, marked removed.
    expect((await request(app).delete(`/api/rounds/${rid}/coders/${m1.id}`).set(a)).status).toBe(204);
    expect((await request(app).delete(`/api/rounds/${rid}/coders/${m1.id}`).set(a)).status).toBe(409);
    round = (await request(app).get('/api/groups/1/rounds').set(a)).body.find((r: any) => r.id === rid);
    expect(round.coders.find((c: any) => c.userId === m1.id).removed).toBe(true);
    expect(round.diagrams.find((d: any) => d.diagramId === d1).coders.map((c: any) => c.userId)).toEqual([adminId]);
  });

  it('re-adding a removed diagram clears removed_at; re-adding re-checks the open-round rule (409, never a 500)', async () => {
    const { app, db, adminToken, adminId, mk, createRound } = await setup();
    const d1 = await mk('One');
    const d2 = await mk('Two');
    const a = auth(adminToken);
    const rid = (await createRound({ name: 'W', diagramIds: [d1, d2], coderIds: [adminId] })).body.id;
    await request(app).delete(`/api/rounds/${rid}/diagrams/${d1}`).set(a);
    expect((await request(app).post(`/api/rounds/${rid}/diagrams`).set(a).send({ diagramId: d1 })).status).toBe(204);
    expect(db.prepare('SELECT removed_at FROM round_diagrams WHERE round_id = ? AND diagram_id = ?').get(rid, d1))
      .toEqual({ removed_at: null });

    // d2 removed, then put in another round: re-adding it here is a 409.
    await request(app).delete(`/api/rounds/${rid}/diagrams/${d2}`).set(a);
    const other = await createRound({ name: 'Other', diagramIds: [d2], coderIds: [adminId] });
    expect(other.status).toBe(200);
    const readd = await request(app).post(`/api/rounds/${rid}/diagrams`).set(a).send({ diagramId: d2 });
    expect(readd.status).toBe(409);
    expect(readd.body.diagramId).toBe(d2);

    // A not-vetted diagram cannot be added.
    const nv = await mk('NV', 'not vetted');
    const r = await request(app).post(`/api/rounds/${rid}/diagrams`).set(a).send({ diagramId: nv });
    expect(r.status).toBe(400);
    expect(r.body.diagramId).toBe(nv);
  });

  it('re-adding a removed coder clears removed_at; a non-member coder is refused (400)', async () => {
    const { app, db, adminToken, adminId, m1, outsider, mk, createRound } = await setup();
    const d1 = await mk('One');
    const a = auth(adminToken);
    const rid = (await createRound({ name: 'W', diagramIds: [d1], coderIds: [adminId, m1.id] })).body.id;
    await request(app).delete(`/api/rounds/${rid}/coders/${m1.id}`).set(a);
    expect((await request(app).post(`/api/rounds/${rid}/coders`).set(a).send({ userId: m1.id })).status).toBe(204);
    expect(db.prepare('SELECT removed_at FROM round_coders WHERE round_id = ? AND user_id = ?').get(rid, m1.id))
      .toEqual({ removed_at: null });
    const bad = await request(app).post(`/api/rounds/${rid}/coders`).set(a).send({ userId: outsider.id });
    expect(bad.status).toBe(400);
    expect((await request(app).delete(`/api/rounds/${rid}/coders/${outsider.id}`).set(a)).status).toBe(404);
  });

  it('removing a finalized diagram → 409; a finalized diagram can join a later round', async () => {
    const { app, db, adminToken, adminId, mk, createRound } = await setup();
    const d1 = await mk('One');
    const a = auth(adminToken);
    const rid = (await createRound({ name: 'W', diagramIds: [d1], coderIds: [adminId] })).body.id;
    db.prepare(`UPDATE round_diagrams SET review_started_at = datetime('now'), finalized_at = datetime('now') WHERE round_id = ?`).run(rid);
    expect((await request(app).delete(`/api/rounds/${rid}/diagrams/${d1}`).set(a)).status).toBe(409);
    const list = await request(app).get('/api/groups/1/rounds').set(a);
    expect(list.body[0].diagrams[0].state).toBe('finalized');
    // Already in this round (finalized): adding again to the same round is a 409.
    expect((await request(app).post(`/api/rounds/${rid}/diagrams`).set(a).send({ diagramId: d1 })).status).toBe(409);
    expect((await createRound({ name: 'Later', diagramIds: [d1], coderIds: [adminId] })).status).toBe(200);
  });

  it('round context', async () => {
    const { app, db, adminToken, adminId, m1, m2, mk, createRound } = await setup();
    const d1 = await mk('One');
    const free = await mk('Free');
    const rid = (await createRound({ name: 'Week 1', diagramIds: [d1], coderIds: [adminId, m1.id] })).body.id;

    const asCoder = await request(app).get(`/api/diagrams/${d1}/round`).set(auth(m1.token));
    expect(asCoder.status).toBe(200);
    expect(asCoder.body.current).toEqual({
      roundId: rid, roundName: 'Week 1', state: 'coding', locked: true, unlockedBy: null, isCoder: true, submitted: false,
      practice: false,
    });
    expect(asCoder.body.lastFinalized).toBeNull();
    const cv = (db.prepare('SELECT current_version_id AS v FROM diagrams WHERE id = ?').get(d1) as { v: number }).v;
    expect(asCoder.body.currentVersionId).toBe(cv);

    const asOther = await request(app).get(`/api/diagrams/${d1}/round`).set(auth(m2.token));
    expect(asOther.body.current.isCoder).toBe(false);

    const none = await request(app).get(`/api/diagrams/${free}/round`).set(auth(adminToken));
    expect(none.status).toBe(200);
    expect(none.body).toMatchObject({ current: null, lastFinalized: null });
    expect(none.body.currentVersionId).toBeTypeOf('number');

    // Unlocked, submitted, review started.
    db.prepare(`UPDATE round_diagrams SET unlocked_by = ?, unlocked_at = datetime('now') WHERE round_id = ?`).run(m2.id, rid);
    db.prepare('INSERT INTO coder_submissions (round_id, diagram_id, user_id) VALUES (?, ?, ?)').run(rid, d1, m1.id);
    let ctx = (await request(app).get(`/api/diagrams/${d1}/round`).set(auth(m1.token))).body;
    expect(ctx.current).toMatchObject({ locked: false, unlockedBy: 'm2@uga.edu', submitted: true });
    db.prepare(`UPDATE round_coders SET added_at = datetime('now', '-2 minutes') WHERE round_id = ?`).run(rid);
    db.prepare(`UPDATE round_diagrams SET review_started_at = datetime('now', '-1 minute'), unlocked_by = NULL, unlocked_at = NULL WHERE round_id = ?`).run(rid);
    ctx = (await request(app).get(`/api/diagrams/${d1}/round`).set(auth(m1.token))).body;
    expect(ctx.current).toMatchObject({ state: 'review', locked: true, isCoder: true });

    // A coder added after review started is not a coder for this diagram.
    await request(app).post(`/api/rounds/${rid}/coders`).set(auth(adminToken)).send({ userId: m2.id });
    ctx = (await request(app).get(`/api/diagrams/${d1}/round`).set(auth(m2.token))).body;
    expect(ctx.current.isCoder).toBe(false);
    const round = (await request(app).get('/api/groups/1/rounds').set(auth(adminToken))).body[0];
    expect(round.diagrams[0].coders.map((c: any) => c.userId)).not.toContain(m2.id);

    // Finalized: no current round, lastFinalized names it.
    db.prepare(`UPDATE round_diagrams SET finalized_at = datetime('now') WHERE round_id = ?`).run(rid);
    ctx = (await request(app).get(`/api/diagrams/${d1}/round`).set(auth(m1.token))).body;
    expect(ctx.current).toBeNull();
    expect(ctx.lastFinalized).toMatchObject({ roundId: rid, roundName: 'Week 1', practice: false });
    expect(ctx.lastFinalized.finalizedAt).toBeTypeOf('string');

    expect((await request(app).get('/api/diagrams/99999/round').set(auth(adminToken))).status).toBe(404);
  });

  it('my-coding lists only my open diagrams with coded/total', async () => {
    const { app, db, adminToken, adminId, m1, m2, mk, createRound } = await setup();
    const d1 = await mk('One');
    const d2 = await mk('Two', 'vetted', ['a', 'b']);
    const d3 = await mk('Three');
    const d4 = await mk('Four');
    const r1 = (await createRound({ name: 'R1', diagramIds: [d1, d2, d4], coderIds: [m1.id] })).body.id;
    await createRound({ name: 'R2', diagramIds: [d3], coderIds: [adminId] });
    db.prepare(`INSERT INTO coder_codes (round_id, diagram_id, move_id, user_id, support_type) VALUES (?, ?, 'a', ?, 'other')`)
      .run(r1, d2, m1.id);
    // d4 finalized: not listed.
    db.prepare(`UPDATE round_diagrams SET review_started_at = datetime('now'), finalized_at = datetime('now') WHERE diagram_id = ?`).run(d4);
    // d1 in review: still listed, as review.
    db.prepare(`UPDATE round_diagrams SET review_started_at = datetime('now', '+1 minute') WHERE diagram_id = ?`).run(d1);

    const mine = await request(app).get('/api/groups/1/my-coding').set(auth(m1.token));
    expect(mine.status).toBe(200);
    const byId = Object.fromEntries(mine.body.map((i: any) => [i.diagramId, i]));
    expect(Object.keys(byId).map(Number).sort()).toEqual([d1, d2].sort());
    expect(byId[d1]).toEqual({
      roundId: r1, roundName: 'R1', diagramId: d1, title: 'One', state: 'review', coded: 0, total: 3, submitted: false,
      practice: false,
    });
    expect(byId[d2]).toMatchObject({ state: 'coding', coded: 1, total: 2 });

    const none = await request(app).get('/api/groups/1/my-coding').set(auth(m2.token));
    expect(none.body).toEqual([]);

    // A removed coder no longer sees the round's diagrams.
    await request(app).delete(`/api/rounds/${r1}/coders/${m1.id}`).set(auth(adminToken));
    expect((await request(app).get('/api/groups/1/my-coding').set(auth(m1.token))).body).toEqual([]);
  });

  it('every action writes round_log', async () => {
    const { app, db, adminToken, adminId, m1, mk, createRound } = await setup();
    const d1 = await mk('One');
    const d2 = await mk('Two');
    const a = auth(adminToken);
    const rid = (await createRound({ name: 'W', diagramIds: [d1], coderIds: [adminId] })).body.id;
    await request(app).patch(`/api/rounds/${rid}`).set(a).send({ name: 'W2' });
    await request(app).post(`/api/rounds/${rid}/diagrams`).set(a).send({ diagramId: d2 });
    await request(app).post(`/api/rounds/${rid}/coders`).set(a).send({ userId: m1.id });
    await request(app).delete(`/api/rounds/${rid}/diagrams/${d2}`).set(a);
    await request(app).delete(`/api/rounds/${rid}/coders/${m1.id}`).set(a);
    const rows = db.prepare('SELECT round_id, diagram_id, user_id, action, detail_json FROM round_log ORDER BY id').all() as any[];
    expect(rows.map((r) => r.action)).toEqual(['create', 'rename', 'addDiagram', 'addCoder', 'removeDiagram', 'removeCoder']);
    expect(rows.every((r) => r.round_id === rid && r.user_id === adminId)).toBe(true);
    expect(rows[2].diagram_id).toBe(d2);
    expect(rows[4].diagram_id).toBe(d2);
    expect(JSON.parse(rows[1].detail_json)).toEqual({ from: 'W', to: 'W2' });
    expect(JSON.parse(rows[3].detail_json)).toMatchObject({ userId: m1.id });
  });
});

