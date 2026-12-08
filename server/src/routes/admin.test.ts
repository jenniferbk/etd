import { describe, expect, it } from 'vitest';
import request from 'supertest';
import Database from 'better-sqlite3';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ADMIN_EMAIL, ADMIN_PASSWORD, auth, makeTestServer } from '../../test/helpers.js';
import { createApp } from '../app.js';
import { bootstrap } from '../bootstrap.js';
import { openDb } from '../db.js';

const binary = (res: import('superagent').Response, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

async function registerMember(app: import('express').Express, adminToken: string, email: string): Promise<string> {
  const inv = await request(app).post('/api/invites').set(auth(adminToken)).send({ groupId: 1 });
  const reg = await request(app).post('/api/auth/register').send({
    inviteToken: inv.body.token, email, password: 'longenough', displayName: email, acceptedPolicy: true,
  });
  return reg.body.token as string;
}

describe('database backup download', () => {
  it('gives a site admin a complete, openable copy of the database', async () => {
    const { app, adminToken } = await makeTestServer();
    const made = await request(app).post('/api/diagrams').set(auth(adminToken))
      .send({ groupId: 1, title: 'Backed up', snapshot: { version: '1.6', name: 'Test', elements: [], connections: [], styleConfig: {}, transcript: null } });
    expect(made.status).toBe(200);

    const res = await request(app).get('/api/admin/backup').set(auth(adminToken)).buffer(true).parse(binary);
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="etd-backup-\d{4}-\d{2}-\d{2}-\d{4}\.sqlite"/);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['access-control-expose-headers']).toBe('Content-Disposition');
    const body = res.body as Buffer;
    expect(body.subarray(0, 15).toString()).toBe('SQLite format 3');

    const dir = mkdtempSync(join(tmpdir(), 'etd-backup-test-'));
    try {
      const file = join(dir, 'copy.sqlite');
      writeFileSync(file, body);
      const copy = new Database(file, { readonly: true });
      expect(copy.prepare('SELECT title FROM diagrams').all()).toEqual([{ title: 'Backed up' }]);
      expect(copy.prepare('SELECT email FROM users').all()).toEqual([{ email: 'admin@test.edu' }]);
      copy.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('refuses group members, including group admins who are not site admins', async () => {
    const { app, db, adminToken } = await makeTestServer();
    const token = await registerMember(app, adminToken, 'm@uga.edu');
    expect((await request(app).get('/api/admin/backup').set(auth(token))).status).toBe(403);
    db.prepare("UPDATE memberships SET role = 'admin' WHERE user_id = (SELECT id FROM users WHERE email = 'm@uga.edu')").run();
    expect((await request(app).get('/api/admin/backup').set(auth(token))).status).toBe(403);
  });

  it('refuses a request with no session', async () => {
    const { app } = await makeTestServer();
    expect((await request(app).get('/api/admin/backup')).status).toBe(401);
  });

  it('sends a single self-contained file even when the live database uses WAL', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'etd-backup-wal-'));
    try {
      const db = openDb(join(dir, 'live.sqlite')); // file databases run in WAL mode
      await bootstrap(db, { adminEmail: ADMIN_EMAIL, adminPassword: ADMIN_PASSWORD, initialGroup: 'COMS' });
      const app = createApp(db);
      const login = await request(app).post('/api/auth/login').send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
      const res = await request(app).get('/api/admin/backup').set(auth(login.body.token)).buffer(true).parse(binary);
      expect(res.status).toBe(200);
      const body = res.body as Buffer;
      // Header bytes 18-19 are 1 for a rollback journal, 2 for WAL: the copy opens anywhere, even read-only.
      expect([body[18], body[19]]).toEqual([1, 1]);
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
