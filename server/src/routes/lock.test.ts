/* eslint-disable @typescript-eslint/no-explicit-any -- response bodies and SSE frames are free-form JSON */
import { afterEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { auth, makeTestServer } from '../../test/helpers.js';

// One listening server per test keeps these tests clear of the suite's
// random ECONNRESET / socket-hang-up flakes (see rounds.test.ts).
let servers: Server[] = [];
let streams: Stream[] = [];
afterEach(() => {
  streams.forEach((s) => s.close());
  servers.forEach((s) => s.closeAllConnections());
  servers.forEach((s) => s.close());
  servers = [];
  streams = [];
});

/** Minimal SSE consumer over fetch (as in live.test.ts). */
class Stream {
  events: { event: string; data: any }[] = [];
  private ctrl = new AbortController();

  constructor(base: string, id: number, token: string, clientId: string) {
    void (async () => {
      try {
        const res = await fetch(`${base}/api/diagrams/${id}/live?clientId=${clientId}`, {
          headers: { Authorization: `Bearer ${token}` }, signal: this.ctrl.signal,
        });
        const reader = res.body!.getReader();
        const dec = new TextDecoder();
        let buf = '';
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let i: number;
          while ((i = buf.indexOf('\n\n')) !== -1) {
            const raw = buf.slice(0, i);
            buf = buf.slice(i + 2);
            const ev = /^event: (.*)$/m.exec(raw)?.[1];
            const data = /^data: (.*)$/m.exec(raw)?.[1];
            if (ev && data) this.events.push({ event: ev, data: JSON.parse(data) });
          }
        }
      } catch { /* aborted */ }
    })();
  }

  async next(event: string): Promise<any> {
    for (let tries = 0; tries < 120; tries++) {
      const i = this.events.findIndex((x) => x.event === event);
      if (i !== -1) return this.events.splice(i, 1)[0].data;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error(`timed out waiting for ${event}`);
  }

  count(event: string): number {
    return this.events.filter((x) => x.event === event).length;
  }

  close() { this.ctrl.abort(); }
}

const move = (id: string) => ({
  id, type: 'support', supportType: 'action', content: `Move ${id}`,
  position: { x: 0, y: 0 }, size: { width: 100, height: 50 },
});

function snap() {
  return {
    version: '1.9', name: 'D', styleConfig: {}, transcript: null, notes: [],
    episode: { status: 'vetted', discipline: 'math' },
    elements: [{ id: 'claim', type: 'claim', content: 'C', position: { x: 0, y: 0 }, size: { width: 100, height: 50 } },
      move('m1'), move('m2')],
    connections: [{ id: 'k1', from: 'm1', to: 'claim', type: 'support' }],
  };
}

const LOCK_ERROR = 'diagram is locked for coding';

async function setup() {
  const t = await makeTestServer();
  const { adminToken, db } = t;
  const app = await new Promise<Server>((resolve) => {
    const s = t.app.listen(0, '127.0.0.1', () => resolve(s));
  });
  servers.push(app);
  const base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
  const adminId = (db.prepare('SELECT id FROM users WHERE email = ?').get('admin@test.edu') as { id: number }).id;
  const inv = await request(app).post('/api/invites').set(auth(adminToken)).send({ groupId: 1 });
  const reg = await request(app).post('/api/auth/register').send({
    inviteToken: inv.body.token, email: 'm1@uga.edu', password: 'longenough', displayName: 'Member One',
    acceptedPolicy: true,
  });
  const m1 = { token: reg.body.token as string, id: reg.body.user.id as number };
  const mk = async (title: string) =>
    (await request(app).post('/api/diagrams').set(auth(adminToken))
      .send({ groupId: 1, title, snapshot: snap() })).body.id as number;
  const d1 = await mk('Locked one');
  const free = await mk('Not in a round');
  const round = await request(app).post('/api/groups/1/rounds').set(auth(adminToken))
    .send({ name: 'Week 1', diagramIds: [d1], coderIds: [adminId, m1.id] });
  expect(round.status).toBe(200);
  const rid = round.body.id as number;
  const a = auth(adminToken);
  let batch = 0;
  const ops = (id: number, body: unknown[], token = adminToken) =>
    request(app).post(`/api/diagrams/${id}/live/ops`).set(auth(token))
      .send({ clientId: 'client-test-0001', batchId: `b${++batch}`, ops: body });
  const doc = async (id: number) => (await request(app).get(`/api/diagrams/${id}`).set(a)).body.snapshot;
  const put = (id: number, snapshot: unknown) => request(app).put(`/api/diagrams/${id}`).set(a).send({ snapshot });
  const unlock = (token = adminToken) =>
    request(app).post(`/api/rounds/${rid}/diagrams/${d1}/unlock`).set(auth(token));
  const relock = (token = adminToken) =>
    request(app).post(`/api/rounds/${rid}/diagrams/${d1}/relock`).set(auth(token));
  const open = (id: number, clientId: string) => {
    const s = new Stream(base, id, adminToken, clientId);
    streams.push(s);
    return s;
  };
  const lockBody = { error: LOCK_ERROR, roundName: 'Week 1', diagramId: d1, title: 'Locked one' };
  return { ...t, app, a, adminId, m1, d1, free, rid, ops, doc, put, unlock, relock, open, lockBody };
}

const contentPatch = { t: 'patch', c: 'elements', id: 'm1', fields: { content: 'Edited' } };
const layoutPatch = { t: 'patch', c: 'elements', id: 'm1', fields: { position: { x: 40, y: 50 } } };

describe('the coding lock', () => {
  it('live ops: layout patch and notes put accepted; content patch → 400 with the lock body', async () => {
    const { ops, doc, d1, lockBody } = await setup();
    expect((await ops(d1, [layoutPatch])).status).toBe(200);
    expect((await ops(d1, [{ t: 'put', c: 'notes', value: { id: 'n1', text: 'analytic note' } }])).status).toBe(200);
    expect((await ops(d1, [{ t: 'patch', c: 'connections', id: 'k1', fields: { waypoints: [{ x: 1, y: 1 }] } }])).status).toBe(200);

    const refused = await ops(d1, [{ t: 'patch', c: 'elements', id: 'm2', fields: { position: { x: 9, y: 9 } } }, contentPatch]);
    expect(refused.status).toBe(400);
    expect(refused.body).toEqual(lockBody);
    for (const op of [
      { t: 'put', c: 'elements', value: move('m3') },
      { t: 'del', c: 'elements', id: 'm2' },
      { t: 'del', c: 'connections', id: 'k1' },
    ]) {
      const r = await ops(d1, [op]);
      expect(r.status).toBe(400);
      expect(r.body).toEqual(lockBody);
    }

    // Nothing from a refused batch is applied, not even its layout op.
    const after = await doc(d1);
    const m1 = after.elements.find((e: any) => e.id === 'm1');
    const m2 = after.elements.find((e: any) => e.id === 'm2');
    expect(m1.content).toBe('Move m1');
    expect(m1.position).toEqual({ x: 40, y: 50 });
    expect(m2.position).toEqual({ x: 0, y: 0 });
    expect(after.elements).toHaveLength(3);
    expect(after.connections[0].waypoints).toEqual([{ x: 1, y: 1 }]);
    expect(after.notes).toEqual([{ id: 'n1', text: 'analytic note' }]);
  });

  it('set episode with null, [], or {status:null} is refused while in an open round; {discipline:\'x\'} is accepted', async () => {
    const { ops, doc, d1, lockBody, unlock } = await setup();
    for (const locked of [true, false]) {
      if (!locked) expect((await unlock()).status).toBe(204);
      for (const value of [null, [], { status: null }, { status: 'not vetted' }]) {
        const r = await ops(d1, [{ t: 'set', k: 'episode', value }]);
        expect(r.status).toBe(400);
        expect(r.body).toEqual(lockBody);
      }
      expect((await ops(d1, [{ t: 'set', k: 'episode', value: { discipline: `x${locked}` } }])).status).toBe(200);
      expect((await doc(d1)).episode).toEqual({ status: 'vetted', discipline: `x${locked}` });
    }
  });

  it('PUT /diagrams/:id with a content change → 423; with only a moved element → 200', async () => {
    const { put, doc, d1, lockBody } = await setup();
    const edited = snap();
    edited.elements[1].content = 'Edited';
    const r = await put(d1, edited);
    expect(r.status).toBe(423);
    expect(r.body).toEqual(lockBody);
    expect((await doc(d1)).elements[1].content).toBe('Move m1');

    const moved = snap();
    moved.elements[1].position = { x: 300, y: 400 };
    moved.notes = [{ id: 'n', text: 'note' }] as never;
    const ok = await put(d1, moved);
    expect(ok.status).toBe(200);
    expect((await doc(d1)).elements[1].position).toEqual({ x: 300, y: 400 });
  });

  it('PUT checks against the live document when the diagram is open', async () => {
    const { put, ops, open, d1 } = await setup();
    const s = open(d1, 'client-open-0001');
    await s.next('hello');
    expect((await ops(d1, [layoutPatch])).status).toBe(200);
    // The stored version is older than the live doc; a PUT of the live layout is layout-only.
    const live = snap();
    live.elements[1].position = { x: 40, y: 50 };
    expect((await put(d1, live)).status).toBe(200);
    const edited = snap();
    edited.elements[1].content = 'Edited';
    expect((await put(d1, edited)).status).toBe(423);
  });

  it('data/apply touching a locked diagram → 423 and no diagram in the request changes', async () => {
    const { app, a, doc, d1, free, lockBody, db } = await setup();
    const versions = () => (db.prepare('SELECT COUNT(*) AS n FROM diagram_versions').get() as { n: number }).n;
    const before = versions();
    const r = await request(app).post('/api/groups/1/data/apply').set(a).send({
      label: 'Import',
      edits: [
        { diagramId: free, ops: [contentPatch] },
        { diagramId: d1, ops: [contentPatch] },
      ],
    });
    expect(r.status).toBe(423);
    expect(r.body).toEqual(lockBody);
    expect((await doc(free)).elements[1].content).toBe('Move m1');
    expect((await doc(d1)).elements[1].content).toBe('Move m1');
    expect(versions()).toBe(before);

    // Allowed ops on a locked diagram still go through (episode fields other than Status).
    const ok = await request(app).post('/api/groups/1/data/apply').set(a).send({
      label: 'Import',
      edits: [
        { diagramId: free, ops: [contentPatch] },
        { diagramId: d1, ops: [{ t: 'set', k: 'episode', value: { discipline: 'science' } }] },
      ],
    });
    expect(ok.status).toBe(200);
    expect((await doc(free)).elements[1].content).toBe('Edited');
    expect((await doc(d1)).episode.discipline).toBe('science');
  });

  it('trash (DELETE /diagrams/:id) and permanent delete → 423, also while unlocked to fix', async () => {
    const { app, a, d1, lockBody, unlock, db } = await setup();
    for (const locked of [true, false]) {
      if (!locked) expect((await unlock()).status).toBe(204);
      const trash = await request(app).delete(`/api/diagrams/${d1}`).set(a);
      expect(trash.status).toBe(423);
      expect(trash.body).toEqual(lockBody);
      const erase = await request(app).delete(`/api/diagrams/${d1}/permanent`).set(a);
      expect(erase.status).toBe(423);
      expect(erase.body).toEqual(lockBody);
    }
    // Even a diagram that somehow sits in the trash can't be erased while in an open round.
    db.prepare(`UPDATE diagrams SET deleted_at = datetime('now') WHERE id = ?`).run(d1);
    expect((await request(app).delete(`/api/diagrams/${d1}/permanent`).set(a)).status).toBe(423);
    expect(db.prepare('SELECT 1 AS x FROM diagrams WHERE id = ?').get(d1)).toEqual({ x: 1 });
  });

  it('episode status cannot leave vetted, even while unlocked', async () => {
    const { app, a, ops, put, doc, d1, unlock } = await setup();
    expect((await unlock()).status).toBe(204);
    expect((await ops(d1, [{ t: 'set', k: 'episode', value: { status: 'not vetted' } }])).status).toBe(400);
    const notVetted = snap();
    notVetted.episode = { status: 'not vetted', discipline: 'math' };
    expect((await put(d1, notVetted)).status).toBe(423);
    const noEpisode: Record<string, unknown> = snap();
    delete noEpisode.episode;
    expect((await put(d1, noEpisode)).status).toBe(423);
    const bulk = await request(app).post('/api/groups/1/data/apply').set(a).send({
      label: 'Import', edits: [{ diagramId: d1, ops: [{ t: 'set', k: 'episode', value: { status: null } }] }],
    });
    expect(bulk.status).toBe(423);
    expect((await doc(d1)).episode.status).toBe('vetted');
  });

  it('unlock → content writes accepted; relock → refused again; both are logged', async () => {
    const { app, a, ops, put, doc, d1, rid, unlock, relock, m1, db, lockBody } = await setup();
    const ctx = async () => (await request(app).get(`/api/diagrams/${d1}/round`).set(a)).body.current;
    expect(await ctx()).toMatchObject({ locked: true, unlockedBy: null });

    expect((await unlock(m1.token)).status).toBe(204);
    expect(await ctx()).toMatchObject({ locked: false, unlockedBy: 'Member One' });
    expect((await unlock()).status).toBe(409);

    expect((await ops(d1, [contentPatch, { t: 'put', c: 'elements', value: move('m3') }])).status).toBe(200);
    const fixed = await doc(d1);
    expect(fixed.elements.map((e: any) => e.id)).toEqual(['claim', 'm1', 'm2', 'm3']);
    const fullSave = { ...fixed, elements: fixed.elements.filter((e: any) => e.id !== 'm2') };
    expect((await put(d1, fullSave)).status).toBe(200);
    expect((await doc(d1)).elements.map((e: any) => e.id)).toEqual(['claim', 'm1', 'm3']);

    expect((await relock()).status).toBe(204);
    expect(await ctx()).toMatchObject({ locked: true, unlockedBy: null });
    expect((await relock()).status).toBe(409);
    const refused = await ops(d1, [{ t: 'patch', c: 'elements', id: 'm3', fields: { content: 'again' } }]);
    expect(refused.status).toBe(400);
    expect(refused.body).toEqual(lockBody);

    const log = db.prepare(
      `SELECT action, diagram_id AS diagramId, user_id AS userId FROM round_log
       WHERE round_id = ? AND action IN ('unlock','relock') ORDER BY id`,
    ).all(rid);
    expect(log).toEqual([
      { action: 'unlock', diagramId: d1, userId: m1.id },
      { action: 'relock', diagramId: d1, userId: expect.any(Number) },
    ]);
  });

  it('unlock and relock refuse diagrams that are not open in the round; non-members get 403', async () => {
    const { app, a, rid, free, d1 } = await setup();
    expect((await request(app).post(`/api/rounds/${rid}/diagrams/${free}/unlock`).set(a)).status).toBe(404);
    expect((await request(app).post(`/api/rounds/999/diagrams/${d1}/unlock`).set(a)).status).toBe(404);
    expect((await request(app).delete(`/api/rounds/${rid}/diagrams/${d1}`).set(a)).status).toBe(204);
    expect((await request(app).post(`/api/rounds/${rid}/diagrams/${d1}/unlock`).set(a)).status).toBe(409);
    expect((await request(app).post(`/api/rounds/${rid}/diagrams/${d1}/relock`).set(a)).status).toBe(409);

    const g2 = await request(app).post('/api/groups').set(a).send({ name: 'Other' });
    const inv = await request(app).post('/api/invites').set(a).send({ groupId: g2.body.id });
    const out = await request(app).post('/api/auth/register').send({
      inviteToken: inv.body.token, email: 'out@uga.edu', password: 'longenough', displayName: 'Out', acceptedPolicy: true,
    });
    const o = auth(out.body.token);
    expect((await request(app).post(`/api/rounds/${rid}/diagrams/${d1}/unlock`).set(o)).status).toBe(403);
    expect((await request(app).post(`/api/rounds/${rid}/diagrams/${d1}/relock`).set(o)).status).toBe(403);
  });

  it('unlock and relock send a round event to open tabs', async () => {
    const { open, d1, unlock, relock } = await setup();
    const s = open(d1, 'client-open-0002');
    await s.next('hello');
    expect((await unlock()).status).toBe(204);
    expect(await s.next('round')).toEqual({});
    expect((await relock()).status).toBe(204);
    expect(await s.next('round')).toEqual({});
  });

  it('creating a round and adding a diagram send a round event to open tabs', async () => {
    const { app, a, open, ops, free, adminId } = await setup();
    const s = open(free, 'client-open-0004');
    await s.next('hello');
    expect(s.count('round')).toBe(0);
    const created = await request(app).post('/api/groups/1/rounds').set(a)
      .send({ name: 'Week 2', diagramIds: [free], coderIds: [adminId] });
    expect(created.status).toBe(200);
    expect(await s.next('round')).toEqual({});
    expect((await ops(free, [contentPatch])).status).toBe(400);

    // Removed, then added back: each change reaches the open tab.
    const rid2 = created.body.id as number;
    expect((await request(app).delete(`/api/rounds/${rid2}/diagrams/${free}`).set(a)).status).toBe(204);
    expect(await s.next('round')).toEqual({});
    expect((await request(app).post(`/api/rounds/${rid2}/diagrams`).set(a).send({ diagramId: free })).status).toBe(204);
    expect(await s.next('round')).toEqual({});
  });

  it('adding and removing a coder send a round event to open tabs on the round\'s open diagrams', async () => {
    const { app, a, open, d1, rid } = await setup();
    const s = open(d1, 'client-open-0005');
    await s.next('hello');
    expect(s.count('round')).toBe(0);
    const inv = await request(app).post('/api/invites').set(a).send({ groupId: 1 });
    const reg = await request(app).post('/api/auth/register').send({
      inviteToken: inv.body.token, email: 'm2@uga.edu', password: 'longenough', displayName: 'Member Two',
      acceptedPolicy: true,
    });
    const m2 = reg.body.user.id as number;
    expect((await request(app).post(`/api/rounds/${rid}/coders`).set(a).send({ userId: m2 })).status).toBe(204);
    expect(await s.next('round')).toEqual({});
    expect((await request(app).delete(`/api/rounds/${rid}/coders/${m2}`).set(a)).status).toBe(204);
    expect(await s.next('round')).toEqual({});
    // A refused change sends nothing.
    expect((await request(app).delete(`/api/rounds/${rid}/coders/${m2}`).set(a)).status).toBe(409);
    await new Promise((r) => setTimeout(r, 100));
    expect(s.count('round')).toBe(0);
  });

  it('removing a diagram from its round sends a round event', async () => {
    const { app, a, open, ops, d1, rid } = await setup();
    const s = open(d1, 'client-open-0003');
    await s.next('hello');
    expect(s.count('round')).toBe(0);
    const r = await request(app).delete(`/api/rounds/${rid}/diagrams/${d1}`).set(a);
    expect(r.status).toBe(204);
    expect(await s.next('round')).toEqual({});
    // Removing a diagram unlocks it.
    expect((await ops(d1, [contentPatch])).status).toBe(200);
  });

  it('old-tab compatibility: a diagram in no round accepts everything exactly as before', async () => {
    const { app, a, ops, put, doc, free } = await setup();
    expect((await ops(free, [
      contentPatch,
      { t: 'put', c: 'elements', value: move('m3') },
      { t: 'del', c: 'connections', id: 'k1' },
      { t: 'set', k: 'episode', value: { status: 'not vetted' } },
    ])).status).toBe(200);
    expect((await ops(free, [{ t: 'set', k: 'episode', value: null }])).status).toBe(200);
    const after = await doc(free);
    expect(after.elements[1].content).toBe('Edited');
    expect(after.episode).toBeUndefined();
    expect((await put(free, { ...snap(), elements: [] })).status).toBe(200);
    expect((await request(app).post('/api/groups/1/data/apply').set(a).send({
      label: 'Import', edits: [{ diagramId: free, ops: [contentPatch] }],
    })).status).toBe(200);
    expect((await request(app).delete(`/api/diagrams/${free}`).set(a)).status).toBe(204);
    expect((await request(app).delete(`/api/diagrams/${free}/permanent`).set(a)).status).toBe(204);
  });
});
