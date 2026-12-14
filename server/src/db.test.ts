import { describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { openDb } from './db.js';

describe('openDb', () => {
  it('creates all tables', () => {
    const db = openDb(':memory:');
    const names = (
      db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all() as { name: string }[]
    ).map((r) => r.name);
    for (const t of [
      'users', 'groups', 'memberships', 'sessions',
      'diagrams', 'diagram_versions', 'comments', 'invites', 'password_resets',
    ]) {
      expect(names).toContain(t);
    }
  });

  it('enforces foreign keys', () => {
    const db = openDb(':memory:');
    expect(() =>
      db.prepare(`INSERT INTO memberships (user_id, group_id, role) VALUES (999, 999, 'member')`).run(),
    ).toThrow();
  });

  it('adds trash, thumbnail, and folder columns to a database created before they existed', () => {
    const dir = mkdtempSync(join(tmpdir(), 'etd-db-'));
    const path = join(dir, 'old.db');
    const old = new Database(path);
    old.exec(`CREATE TABLE diagrams (
      id INTEGER PRIMARY KEY, group_id INTEGER NOT NULL, creator_id INTEGER NOT NULL,
      title TEXT NOT NULL, current_version_id INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')));
      INSERT INTO diagrams (group_id, creator_id, title) VALUES (1, 1, 'Existing');`);
    old.close();

    const db = openDb(path);
    const cols = (db.prepare('PRAGMA table_info(diagrams)').all() as { name: string }[]).map((c) => c.name);
    expect(cols).toContain('deleted_at');
    expect(cols).toContain('deleted_by');
    expect(cols).toContain('thumbnail');
    expect(cols).toContain('thumbnail_mime');
    expect(cols).toContain('folder_id');
    const row = db.prepare('SELECT title, deleted_at, folder_id FROM diagrams').get() as
      { title: string; deleted_at: string | null; folder_id: number | null };
    expect(row).toEqual({ title: 'Existing', deleted_at: null, folder_id: null });
    db.close();
    // re-opening is a no-op
    openDb(path).close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('adds coding_rounds.practice to a database created before it existed', () => {
    const dir = mkdtempSync(join(tmpdir(), 'etd-db-'));
    const path = join(dir, 'old.db');
    const old = new Database(path);
    old.exec(`CREATE TABLE coding_rounds (
      id INTEGER PRIMARY KEY, group_id INTEGER NOT NULL, name TEXT NOT NULL, created_by INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')));
      INSERT INTO coding_rounds (group_id, name, created_by) VALUES (1, 'Old round', 1);`);
    old.close();
    const db = openDb(path);
    const row = db.prepare('SELECT name, practice FROM coding_rounds').get() as { name: string; practice: number };
    expect(row).toEqual({ name: 'Old round', practice: 0 });
    db.close();
    openDb(path).close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('on start, marks round records of diagrams that no longer exist as removed', () => {
    const dir = mkdtempSync(join(tmpdir(), 'etd-db-'));
    const path = join(dir, 'old.db');
    const first = openDb(path);
    first.prepare('INSERT INTO round_diagrams (round_id, diagram_id, finalized_at, settled_json) VALUES (1, 999, datetime(\'now\'), \'{}\')').run();
    first.prepare("INSERT INTO coder_baselines (round_id, diagram_id, user_id, fingerprints_json) VALUES (1, 999, 1, '{}')").run();
    first.prepare("INSERT INTO coder_checks (round_id, diagram_id, user_id, element_id, reference_json) VALUES (1, 999, 1, 'e', '{}')").run();
    first.close();
    const db = openDb(path);
    const row = db.prepare('SELECT removed_at FROM round_diagrams WHERE diagram_id = 999').get() as { removed_at: string | null };
    expect(row.removed_at).not.toBeNull();
    // Its text (fingerprints) goes: a new diagram reusing the id never shows it.
    expect(db.prepare('SELECT settled_json FROM round_diagrams WHERE diagram_id = 999').get()).toEqual({ settled_json: null });
    expect(db.prepare('SELECT * FROM coder_baselines WHERE diagram_id = 999').all()).toEqual([]);
    expect(db.prepare('SELECT * FROM coder_checks WHERE diagram_id = 999').all()).toEqual([]);
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('adds diagrams.archived_at and archived_by to an old database', () => {
    const dir = mkdtempSync(join(tmpdir(), 'etd-db-'));
    const path = join(dir, 'old.db');
    openDb(path).close();
    const old = new Database(path);
    old.exec('ALTER TABLE diagrams DROP COLUMN archived_at; ALTER TABLE diagrams DROP COLUMN archived_by;');
    old.close();
    const db = openDb(path);
    const cols = (db.prepare('PRAGMA table_info(diagrams)').all() as { name: string }[]).map((c) => c.name);
    expect(cols).toEqual(expect.arrayContaining(['archived_at', 'archived_by']));
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('adds round_diagrams.settled_json to an old database', () => {
    const dir = mkdtempSync(join(tmpdir(), 'etd-db-'));
    const path = join(dir, 'old.db');
    openDb(path).close();
    const old = new Database(path);
    old.exec('ALTER TABLE round_diagrams DROP COLUMN settled_json; DROP TABLE coder_baselines; DROP TABLE coder_checks;');
    old.close();
    const db = openDb(path);
    const cols = (db.prepare('PRAGMA table_info(round_diagrams)').all() as { name: string }[]).map((c) => c.name);
    expect(cols).toContain('settled_json');
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name IN ('coder_baselines','coder_checks')").all()).toHaveLength(2);
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('adds coding_rounds.deleted_at and deleted_by to an old database', () => {
    const dir = mkdtempSync(join(tmpdir(), 'etd-db-'));
    const path = join(dir, 'old.db');
    const old = new Database(path);
    old.exec(`CREATE TABLE coding_rounds (
      id INTEGER PRIMARY KEY, group_id INTEGER NOT NULL, name TEXT NOT NULL, created_by INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')), practice INTEGER NOT NULL DEFAULT 0);
      INSERT INTO coding_rounds (group_id, name, created_by) VALUES (1, 'Old round', 1);`);
    old.close();
    const db = openDb(path);
    expect(db.prepare('SELECT name, deleted_at, deleted_by FROM coding_rounds').get())
      .toEqual({ name: 'Old round', deleted_at: null, deleted_by: null });
    db.close();
    openDb(path).close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('migrate gives existing kinds category rows', () => {
    const dir = mkdtempSync(join(tmpdir(), 'etd-db-'));
    const path = join(dir, 'old-codebook.db');
    const old = new Database(path);
    old.exec(`CREATE TABLE groups (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL DEFAULT (datetime('now')));
      CREATE TABLE codebook_kinds (
        group_id INTEGER NOT NULL REFERENCES groups(id), id TEXT NOT NULL, label TEXT NOT NULL,
        category TEXT NOT NULL, type TEXT NOT NULL CHECK (type IN ('question','other')),
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','retired')),
        merged_into TEXT, position INTEGER NOT NULL, PRIMARY KEY (group_id, id));
      INSERT INTO groups (id, name) VALUES (1, 'G');
      INSERT INTO codebook_kinds (group_id, id, label, category, type, position) VALUES
        (1, 'k1', 'One', 'Directing', 'other', 0),
        (1, 'k2', 'Two', 'Directing', 'other', 1),
        (1, 'k3', 'Three', 'Requesting an idea', 'question', 2);`);
    old.close();

    const db = openDb(path);
    const cats = db.prepare('SELECT id, label, type FROM codebook_categories WHERE group_id = 1 ORDER BY position')
      .all() as { id: string; label: string; type: string }[];
    expect(cats.map((c) => [c.label, c.type])).toEqual([['Directing', 'other'], ['Requesting an idea', 'question']]);
    const kinds = db.prepare('SELECT id, category_id FROM codebook_kinds ORDER BY position')
      .all() as { id: string; category_id: string }[];
    expect(kinds[0].category_id).toBe(cats[0].id);
    expect(kinds[1].category_id).toBe(cats[0].id);
    expect(kinds[2].category_id).toBe(cats[1].id);
    db.close();
    // re-opening creates no more rows
    const again = openDb(path);
    expect((again.prepare('SELECT COUNT(*) AS n FROM codebook_categories').get() as { n: number }).n).toBe(2);
    again.close();
    rmSync(dir, { recursive: true, force: true });
  });
});
