/* eslint-disable @typescript-eslint/no-explicit-any -- response bodies are free-form JSON */
import { afterEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Server } from 'node:http';
import { LiveRooms } from '../live.js';
import { auth, makeTestServer } from '../../test/helpers.js';

const style = { label: 'X', borderStyle: 'dashed', borderShape: 'ellipse', backgroundColor: '#FFFFFF' };
const STYLES = {
  argumentTypes: Object.fromEntries(['data', 'claim', 'warrant', 'backing', 'qualifier', 'rebuttal'].map((k) => [k, style])),
  supportTypes: { action: style, question: style, other: style },
};

const snap = (content = 'M') => ({
  version: '1.9', name: 'D', styleConfig: {}, transcript: null, notes: [], connections: [],
  episode: { status: 'vetted' },
  elements: [{ id: 'm1', type: 'support', supportType: 'action', content }],
});

let servers: Server[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  servers.forEach((s) => s.closeAllConnections());
  servers.forEach((s) => s.close());
  servers = [];
});

async function setup() {
  const t = await makeTestServer();
  const app = await new Promise<Server>((resolve) => {
    const s = t.app.listen(0, '127.0.0.1', () => resolve(s));
  });
  servers.push(app);
  const adminId = (t.db.prepare('SELECT id FROM users WHERE email = ?').get('admin@test.edu') as { id: number }).id;
  const inv = await request(app).post('/api/invites').set(auth(t.adminToken)).send({ groupId: 1 });
  const member = (await request(app).post('/api/auth/register').send({
    inviteToken: inv.body.token, email: 'm@uga.edu', password: 'longenough', displayName: 'Mem', acceptedPolicy: true,
  })).body.token as string;
  const mk = async (title: string, folderId?: number) =>
    (await request(app).post('/api/diagrams').set(auth(t.adminToken))
      .send({ groupId: 1, title, snapshot: snap(), ...(folderId !== undefined ? { folderId } : {}) })).body.id as number;
  const folder = async (name: string) =>
    (await request(app).post('/api/groups/1/folders').set(auth(t.adminToken)).send({ name })).body.id as number;
  const archive = (id: number, token = t.adminToken) => request(app).post(`/api/diagrams/${id}/archive`).set(auth(token));
  const unarchive = (id: number, token = t.adminToken) => request(app).delete(`/api/diagrams/${id}/archive`).set(auth(token));
  return { ...t, app, adminId, member, mk, folder, archive, unarchive };
}

describe('archive', () => {
  it('archive hides a diagram from the diagram list, data, folder counts, round candidates and element styles, and lists it in the archive', async () => {
    const { app, adminToken, member, mk, folder, archive } = await setup();
    const f = await folder('Old');
    const keep = await mk('Keep');
    const old = await mk('Old version', f);
    expect((await archive(old, member)).status).toBe(204);

    const ids = (r: any) => r.body.map((d: any) => d.id);
    expect(ids(await request(app).get('/api/groups/1/diagrams').set(auth(adminToken)))).toEqual([keep]);
    expect((await request(app).get('/api/groups/1/data').set(auth(adminToken))).body.diagrams.map((d: any) => d.id)).toEqual([keep]);
    expect((await request(app).get('/api/groups/1/folders').set(auth(adminToken))).body)
      .toEqual([{ id: f, name: 'Old', diagramCount: 0 }]);
    expect((await request(app).get('/api/groups/1/round-candidates').set(auth(adminToken))).body)
      .toEqual([{ diagramId: keep, title: 'Keep' }]);
    expect((await request(app).post('/api/groups/1/element-styles').set(auth(adminToken)).send(STYLES)).body)
      .toEqual({ updated: 1, skipped: 0 });

    const list = await request(app).get('/api/groups/1/archive').set(auth(member));
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0]).toMatchObject({ id: old, title: 'Old version', folderId: f, folderName: 'Old', archivedBy: 'Mem' });
    expect(list.body[0].archivedAt).toBeTypeOf('string');
    expect((await archive(old)).status).toBe(409);
  });

  it('unarchive puts it back in its folder', async () => {
    const { app, adminToken, mk, folder, archive, unarchive } = await setup();
    const f = await folder('Old');
    const old = await mk('Old version', f);
    await archive(old);
    expect((await unarchive(old)).status).toBe(204);
    expect((await unarchive(old)).body).toEqual({ error: 'not archived' });
    expect((await request(app).get('/api/groups/1/archive').set(auth(adminToken))).body).toEqual([]);
    expect((await request(app).get('/api/groups/1/folders').set(auth(adminToken))).body[0].diagramCount).toBe(1);
    const listed = (await request(app).get('/api/groups/1/diagrams').set(auth(adminToken))).body;
    expect(listed.find((d: any) => d.id === old).folderId).toBe(f);
  });

  it('an archived diagram opens but refuses saves (423), live ops (400) and data apply (423)', async () => {
    const { app, adminToken, mk, archive } = await setup();
    const id = await mk('Old');
    await archive(id);
    const opened = await request(app).get(`/api/diagrams/${id}`).set(auth(adminToken));
    expect(opened.status).toBe(200);
    const body = { error: 'diagram is archived', diagramId: id, title: 'Old' };
    const save = await request(app).put(`/api/diagrams/${id}`).set(auth(adminToken)).send({ snapshot: snap('changed') });
    expect([save.status, save.body]).toEqual([423, body]);
    const ops = await request(app).post(`/api/diagrams/${id}/live/ops`).set(auth(adminToken))
      .send({ clientId: 'client-A-0001', batchId: 'b1', ops: [{ t: 'patch', c: 'elements', id: 'm1', fields: { content: 'x' } }] });
    expect([ops.status, ops.body]).toEqual([400, body]);
    const apply = await request(app).post('/api/groups/1/data/apply').set(auth(adminToken))
      .send({ label: 'L', edits: [{ diagramId: id, ops: [{ t: 'patch', c: 'elements', id: 'm1', fields: { content: 'x' } }] }] });
    expect(apply.status).toBe(423);
    expect(apply.body).toMatchObject({ error: 'diagram is archived', diagramId: id });
    const after = await request(app).get(`/api/diagrams/${id}`).set(auth(adminToken));
    expect(after.body.snapshot.elements[0].content).toBe('M');
  });

  it('Save (checkpoint) on an archived diagram is refused and adds no version', async () => {
    const { app, adminToken, mk, archive } = await setup();
    const id = await mk('Old');
    await archive(id);
    const before = (await request(app).get(`/api/diagrams/${id}/versions`).set(auth(adminToken))).body.length;
    const r = await request(app).post(`/api/diagrams/${id}/checkpoint`).set(auth(adminToken));
    expect([r.status, r.body]).toEqual([423, { error: 'diagram is archived', diagramId: id, title: 'Old' }]);
    expect((await request(app).get(`/api/diagrams/${id}/versions`).set(auth(adminToken))).body.length).toBe(before);
  });

  it('archive and unarchive notify open live sessions', async () => {
    const { mk, archive, unarchive } = await setup();
    const id = await mk('Old');
    const notify = vi.spyOn(LiveRooms.prototype, 'notify');
    await archive(id);
    await unarchive(id);
    expect(notify.mock.calls.filter(([d, e]) => d === id && e === 'round')).toHaveLength(2);
  });

  it('cannot archive a diagram in an open round; cannot trash an archived diagram; cannot add it to a round', async () => {
    const { app, adminToken, adminId, mk, archive } = await setup();
    const inRound = await mk('In round');
    const round = await request(app).post('/api/groups/1/rounds').set(auth(adminToken))
      .send({ name: 'R', diagramIds: [inRound], coderIds: [adminId] });
    expect(round.status).toBe(200);
    const r1 = await archive(inRound);
    expect([r1.status, r1.body]).toEqual([409, { error: 'diagram is in an open round' }]);

    const old = await mk('Old');
    await archive(old);
    const trash = await request(app).delete(`/api/diagrams/${old}`).set(auth(adminToken));
    expect([trash.status, trash.body]).toEqual([409, { error: 'unarchive this diagram first' }]);
    const add = await request(app).post(`/api/rounds/${round.body.id}/diagrams`).set(auth(adminToken)).send({ diagramId: old });
    expect(add.status).toBe(400);
    expect(add.body).toMatchObject({ error: 'diagram is archived', diagramId: old });
    const create = await request(app).post('/api/groups/1/rounds').set(auth(adminToken))
      .send({ name: 'R2', diagramIds: [old], coderIds: [adminId] });
    expect(create.status).toBe(400);

    const trashed = await mk('Trashed');
    await request(app).delete(`/api/diagrams/${trashed}`).set(auth(adminToken));
    expect((await archive(trashed)).status).toBe(410);
  });

  it('round context reports archived', async () => {
    const { app, adminToken, mk, archive } = await setup();
    const id = await mk('Old');
    expect((await request(app).get(`/api/diagrams/${id}/round`).set(auth(adminToken))).body.archived).toBe(false);
    await archive(id);
    expect((await request(app).get(`/api/diagrams/${id}/round`).set(auth(adminToken))).body.archived).toBe(true);
  });
});
