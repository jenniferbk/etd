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

const move = (id: string, extra: Record<string, unknown> = {}) => ({ id, type: 'support', supportType: 'action', content: `Move ${id}`, ...extra });

function snap(status: 'vetted' | 'not vetted' | null, moveIds: string[] = ['m1', 'm2', 'm3'], edits: Record<string, Record<string, unknown>> = {}) {
  return {
    version: '1.9', name: 'D', styleConfig: {}, transcript: null, notes: [], connections: [],
    ...(status ? { episode: { status } } : {}),
    elements: [{ id: 'claim', type: 'claim', content: 'C' }, ...moveIds.map((id) => move(id, edits[id]))],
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


describe('master change marks', () => {
  async function started() {
    const s = await setup();
    const d = await s.mk('One');
    const rid = (await s.createRound({ name: 'R', diagramIds: [d], coderIds: [s.adminId, s.m1.id] })).body.id as number;
    const changes = (token: string) => request(s.app).get(`/api/rounds/${rid}/diagrams/${d}/changes`).set(auth(token));
    const check = (token: string, elementId: string, after: unknown) =>
      request(s.app).post(`/api/rounds/${rid}/diagrams/${d}/changes/${elementId}/check`).set(auth(token)).send({ after });
    const unlock = () => request(s.app).post(`/api/rounds/${rid}/diagrams/${d}/unlock`).set(auth(s.adminToken));
    const relock = () => request(s.app).post(`/api/rounds/${rid}/diagrams/${d}/relock`).set(auth(s.adminToken));
    const save = (moveIds: string[], edits: Record<string, Record<string, unknown>> = {}) =>
      request(s.app).put(`/api/diagrams/${d}`).set(auth(s.adminToken)).send({ snapshot: snap('vetted', moveIds, edits) });
    const fix = async (moveIds: string[], edits: Record<string, Record<string, unknown>> = {}) => {
      expect((await unlock()).status).toBe(204);
      expect((await save(moveIds, edits)).status).toBe(200);
      expect((await relock()).status).toBe(204);
    };
    const unchecked = async () => {
      const round = (await request(s.app).get('/api/groups/1/rounds').set(auth(s.adminToken))).body
        .find((r: any) => r.id === rid);
      return Object.fromEntries(round.diagrams[0].coders.map((c: any) => [c.userId, c.uncheckedChanges]));
    };
    return { ...s, d, rid, changes, check, unlock, relock, save, fix, unchecked };
  }

  it('no marks until the master changes', async () => {
    const { adminToken, changes } = await started();
    const r = await changes(adminToken);
    expect(r.status).toBe(200);
    expect(r.body.changes).toEqual([]);
  });

  it('marks wait for Relock, and a Relock with no edit marks nothing', async () => {
    const { adminToken, changes, unlock, relock, save, unchecked, adminId } = await started();
    await changes(adminToken);
    expect((await unlock()).status).toBe(204);
    expect((await relock()).status).toBe(204);
    expect((await changes(adminToken)).body.changes).toEqual([]);
    expect((await unlock()).status).toBe(204);
    expect((await save(['m1', 'm2', 'm3'], { m1: { content: 'Fixed' } })).status).toBe(200);
    expect((await changes(adminToken)).body.changes).toEqual([]);
    expect((await unchecked())[adminId]).toBe(0);
    expect((await relock()).status).toBe(204);
    const marks = (await changes(adminToken)).body.changes;
    expect(marks).toHaveLength(1);
    expect(marks[0]).toMatchObject({ elementId: 'm1', status: 'changed', aspects: ['text'] });
    expect(marks[0].before.text).toBe('Move m1');
    expect(marks[0].after.text).toBe('Fixed');
  });

  it('Checked clears one coder\'s mark only; the round page counts each coder', async () => {
    const { adminToken, adminId, m1, changes, check, fix, unchecked } = await started();
    await fix(['m1', 'm2', 'm3'], { m2: { attribution: { speaker: 'T', timestamp: '1:00' } } });
    expect(await unchecked()).toEqual({ [adminId]: 1, [m1.id]: 1 });
    const mark = (await changes(adminToken)).body.changes[0];
    expect(mark.aspects).toEqual(['speaker', 'time']);
    expect((await check(adminToken, 'm2', mark.after)).status).toBe(204);
    expect((await changes(adminToken)).body.changes).toEqual([]);
    expect((await changes(m1.token)).body.changes).toHaveLength(1);
    expect(await unchecked()).toEqual({ [adminId]: 0, [m1.id]: 1 });
  });

  it('Checked on something that changed again is refused', async () => {
    const { adminToken, changes, check, fix } = await started();
    await fix(['m1', 'm2', 'm3'], { m1: { content: 'v2' } });
    const stale = (await changes(adminToken)).body.changes[0].after;
    await fix(['m1', 'm2', 'm3'], { m1: { content: 'v3' } });
    const r = await check(adminToken, 'm1', stale);
    expect(r.status).toBe(409);
    expect(r.body.error).toBe('changed again');
    expect((await changes(adminToken)).body.changes).toHaveLength(1);
    expect((await check(adminToken, 'nope', null)).status).toBe(404);
  });

  it('a removed move shows the code its coder gave it; checking the removal clears it', async () => {
    const { app, adminToken, rid, d, changes, check, fix } = await started();
    await request(app).put(`/api/rounds/${rid}/diagrams/${d}/my-codes/m3`).set(auth(adminToken))
      .send({ supportType: 'question', category: null, subtype: null, note: '', flagged: false });
    await fix(['m1', 'm2']);
    const [mark] = (await changes(adminToken)).body.changes;
    expect(mark).toMatchObject({ elementId: 'm3', status: 'removed', after: null, code: { supportType: 'question' } });
    expect((await check(adminToken, 'm3', null)).status).toBe(204);
    expect((await changes(adminToken)).body.changes).toEqual([]);
  });

  it('a coder added after a fix starts from the fixed master; a re-added coder keeps their starting point', async () => {
    const { app, adminToken, rid, m1, m2, changes, fix } = await started();
    await changes(m1.token); // m1 has seen the master as it was
    expect((await request(app).delete(`/api/rounds/${rid}/coders/${m1.id}`).set(auth(adminToken))).status).toBe(204);
    await fix(['m1', 'm2', 'm3', 'm4']);
    expect((await request(app).post(`/api/rounds/${rid}/coders`).set(auth(adminToken)).send({ userId: m2.id })).status).toBe(204);
    expect((await changes(m2.token)).body.changes).toEqual([]);
    expect((await request(app).post(`/api/rounds/${rid}/coders`).set(auth(adminToken)).send({ userId: m1.id })).status).toBe(204);
    expect((await changes(m1.token)).body.changes.map((c: any) => [c.elementId, c.status])).toEqual([['m4', 'new']]);
  });

  it('only coders read marks; a diagram in review counts no unchecked changes', async () => {
    const { app, adminToken, adminId, rid, d, m2, changes, fix, unchecked } = await started();
    await fix(['m1', 'm2', 'm3', 'm4']);
    expect((await changes(m2.token)).status).toBe(403);
    expect((await unchecked())[adminId]).toBe(1);
    expect((await request(app).post(`/api/rounds/${rid}/diagrams/${d}/review`).set(auth(adminToken))).status).toBe(204);
    expect((await unchecked())[adminId]).toBe(0);
  });

  it('a diagram removed from the round and added back marks edits made while it was out', async () => {
    const { app, adminToken, rid, d, changes, save } = await started();
    await changes(adminToken);
    expect((await request(app).delete(`/api/rounds/${rid}/diagrams/${d}`).set(auth(adminToken))).status).toBe(204);
    expect((await save(['m1', 'm2'])).status).toBe(200);
    expect((await request(app).post(`/api/rounds/${rid}/diagrams`).set(auth(adminToken)).send({ diagramId: d })).status).toBe(204);
    expect((await changes(adminToken)).body.changes.map((c: any) => [c.elementId, c.status])).toEqual([['m3', 'removed']]);
  });
});

describe('master change marks — erase', () => {
  it('erasing a diagram deletes its starting points and checks and clears its settled master', async () => {
    const s = await setup();
    const d = await s.mk('Gone');
    const rid = (await s.createRound({ name: 'R', diagramIds: [d], coderIds: [s.adminId] })).body.id as number;
    await request(s.app).get(`/api/rounds/${rid}/diagrams/${d}/changes`).set(auth(s.adminToken));
    s.db.prepare(`INSERT INTO coder_checks (round_id, diagram_id, user_id, element_id, reference_json) VALUES (?, ?, ?, 'm1', '{}')`)
      .run(rid, d, s.adminId);
    expect((await request(s.app).delete(`/api/rounds/${rid}/diagrams/${d}`).set(auth(s.adminToken))).status).toBe(204);
    expect((await request(s.app).delete(`/api/diagrams/${d}`).set(auth(s.adminToken))).status).toBe(204);
    expect((await request(s.app).delete(`/api/diagrams/${d}/permanent`).set(auth(s.adminToken))).status).toBe(204);
    const count = (t: string) => (s.db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE diagram_id = ?`).get(d) as { n: number }).n;
    expect(count('coder_baselines')).toBe(0);
    expect(count('coder_checks')).toBe(0);
    const rd = s.db.prepare('SELECT settled_json FROM round_diagrams WHERE diagram_id = ?').get(d) as { settled_json: string | null };
    expect(rd.settled_json).toBeNull();
  });
});
