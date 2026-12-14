import Database from 'better-sqlite3';
import { ensureCategory, type CategoryType } from './codebookCategories.js';

export type Db = Database.Database;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL,
  is_site_admin INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS groups (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS memberships (
  user_id INTEGER NOT NULL REFERENCES users(id),
  group_id INTEGER NOT NULL REFERENCES groups(id),
  role TEXT NOT NULL CHECK (role IN ('admin','member')),
  PRIMARY KEY (user_id, group_id)
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS diagrams (
  id INTEGER PRIMARY KEY,
  group_id INTEGER NOT NULL REFERENCES groups(id),
  creator_id INTEGER NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  current_version_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS diagram_versions (
  id INTEGER PRIMARY KEY,
  diagram_id INTEGER NOT NULL REFERENCES diagrams(id),
  author_id INTEGER NOT NULL REFERENCES users(id),
  snapshot_gz BLOB NOT NULL,
  label TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS folders (
  id INTEGER PRIMARY KEY,
  group_id INTEGER NOT NULL REFERENCES groups(id),
  name TEXT NOT NULL,
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS folders_group_name ON folders (group_id, name COLLATE NOCASE);
CREATE TABLE IF NOT EXISTS codebook_kinds (
  group_id INTEGER NOT NULL REFERENCES groups(id),
  id TEXT NOT NULL,
  label TEXT NOT NULL,
  category TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('question','other')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','retired')),
  merged_into TEXT,
  position INTEGER NOT NULL,
  PRIMARY KEY (group_id, id)
);
CREATE TABLE IF NOT EXISTS codebook_categories (
  group_id INTEGER NOT NULL REFERENCES groups(id),
  id TEXT NOT NULL,
  label TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('question','other')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','retired')),
  position INTEGER NOT NULL,
  PRIMARY KEY (group_id, id)
);
CREATE TABLE IF NOT EXISTS codebook_log (
  id INTEGER PRIMARY KEY,
  group_id INTEGER NOT NULL,
  user_id INTEGER REFERENCES users(id),
  at TEXT NOT NULL DEFAULT (datetime('now')),
  action TEXT NOT NULL,
  kind_id TEXT,
  before_json TEXT,
  after_json TEXT
);
CREATE TABLE IF NOT EXISTS comments (
  id INTEGER PRIMARY KEY,
  diagram_id INTEGER NOT NULL REFERENCES diagrams(id),
  author_id INTEGER NOT NULL REFERENCES users(id),
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS comments_diagram ON comments (diagram_id, id);
CREATE TABLE IF NOT EXISTS invites (
  token_hash TEXT PRIMARY KEY,
  group_id INTEGER NOT NULL REFERENCES groups(id),
  created_by INTEGER NOT NULL REFERENCES users(id),
  expires_at TEXT NOT NULL,
  used_at TEXT
);
CREATE TABLE IF NOT EXISTS password_resets (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  expires_at TEXT NOT NULL,
  used_at TEXT
);
CREATE TABLE IF NOT EXISTS coding_rounds (
  id INTEGER PRIMARY KEY,
  group_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  created_by INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  practice INTEGER NOT NULL DEFAULT 0,
  deleted_at TEXT,
  deleted_by INTEGER
);
CREATE TABLE IF NOT EXISTS round_diagrams (
  round_id INTEGER NOT NULL,
  diagram_id INTEGER NOT NULL,
  added_at TEXT NOT NULL DEFAULT (datetime('now')),
  removed_at TEXT,
  unlocked_by INTEGER,
  unlocked_at TEXT,
  review_started_at TEXT,
  review_started_by INTEGER,
  finalized_at TEXT,
  finalized_version_id INTEGER,
  settled_json TEXT,
  PRIMARY KEY (round_id, diagram_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS round_diagrams_open ON round_diagrams (diagram_id)
  WHERE removed_at IS NULL AND finalized_at IS NULL;
CREATE TABLE IF NOT EXISTS round_coders (
  round_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  added_at TEXT NOT NULL DEFAULT (datetime('now')),
  removed_at TEXT,
  PRIMARY KEY (round_id, user_id)
);
CREATE TABLE IF NOT EXISTS coder_codes (
  round_id INTEGER NOT NULL,
  diagram_id INTEGER NOT NULL,
  move_id TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  support_type TEXT NOT NULL CHECK (support_type IN ('action','question','other')),
  category TEXT,
  subtype TEXT,
  note TEXT NOT NULL DEFAULT '',
  flagged INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (round_id, diagram_id, move_id, user_id)
);
CREATE TABLE IF NOT EXISTS coder_submissions (
  round_id INTEGER NOT NULL,
  diagram_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  submitted_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (round_id, diagram_id, user_id)
);
CREATE TABLE IF NOT EXISTS consensus_codes (
  round_id INTEGER NOT NULL,
  diagram_id INTEGER NOT NULL,
  move_id TEXT NOT NULL,
  support_type TEXT CHECK (support_type IS NULL OR support_type IN ('action','question','other')),
  category TEXT,
  subtype TEXT,
  updated_by INTEGER NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (round_id, diagram_id, move_id)
);
CREATE TABLE IF NOT EXISTS coder_baselines (
  round_id INTEGER NOT NULL,
  diagram_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  fingerprints_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (round_id, diagram_id, user_id)
);
CREATE TABLE IF NOT EXISTS coder_checks (
  round_id INTEGER NOT NULL,
  diagram_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  element_id TEXT NOT NULL,
  reference_json TEXT NOT NULL,
  checked_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (round_id, diagram_id, user_id, element_id)
);
CREATE TABLE IF NOT EXISTS round_log (
  id INTEGER PRIMARY KEY,
  round_id INTEGER NOT NULL,
  diagram_id INTEGER,
  user_id INTEGER,
  at TEXT NOT NULL DEFAULT (datetime('now')),
  action TEXT NOT NULL,
  detail_json TEXT
);
`;

export function openDb(path: string): Db {
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(SCHEMA);
  migrate(db);
  return db;
}

// Additive, idempotent migrations for databases created by an older SCHEMA
// (CREATE TABLE IF NOT EXISTS never alters an existing table).
function migrate(db: Db): void {
  const diagramCols = new Set(
    (db.prepare('PRAGMA table_info(diagrams)').all() as { name: string }[]).map((c) => c.name),
  );
  // Trash: a non-null deleted_at means the diagram is in its group's trash.
  if (!diagramCols.has('deleted_at')) db.exec('ALTER TABLE diagrams ADD COLUMN deleted_at TEXT');
  if (!diagramCols.has('deleted_by')) {
    db.exec('ALTER TABLE diagrams ADD COLUMN deleted_by INTEGER REFERENCES users(id)');
  }
  // Archive (2026-12-14): deprecated diagrams kept for the record, out of
  // every list and read-only until unarchived.
  if (!diagramCols.has('archived_at')) db.exec('ALTER TABLE diagrams ADD COLUMN archived_at TEXT');
  if (!diagramCols.has('archived_by')) db.exec('ALTER TABLE diagrams ADD COLUMN archived_by INTEGER REFERENCES users(id)');
  // Workspace card thumbnail: the latest one sent with a save (not versioned).
  if (!diagramCols.has('thumbnail')) db.exec('ALTER TABLE diagrams ADD COLUMN thumbnail BLOB');
  if (!diagramCols.has('thumbnail_mime')) db.exec('ALTER TABLE diagrams ADD COLUMN thumbnail_mime TEXT');
  // Workspace folders (one level). NULL = top level.
  if (!diagramCols.has('folder_id')) {
    db.exec('ALTER TABLE diagrams ADD COLUMN folder_id INTEGER REFERENCES folders(id)');
  }
  // Live collaboration: autosaved versions (auto = 1) are updated in place
  // within an editing window; saved_at is when a version's content was last
  // written (created_at is when the window opened).
  const versionCols = new Set(
    (db.prepare('PRAGMA table_info(diagram_versions)').all() as { name: string }[]).map((c) => c.name),
  );
  // Practice rounds: coders see each other's codes while coding.
  const roundCols = new Set(
    (db.prepare('PRAGMA table_info(coding_rounds)').all() as { name: string }[]).map((c) => c.name),
  );
  if (!roundCols.has('practice')) {
    db.exec('ALTER TABLE coding_rounds ADD COLUMN practice INTEGER NOT NULL DEFAULT 0');
  }
  // Delete round (2026-12-14): a round with no diagrams left can be deleted
  // (soft: kept with its log, hidden everywhere).
  if (!roundCols.has('deleted_at')) db.exec('ALTER TABLE coding_rounds ADD COLUMN deleted_at TEXT');
  if (!roundCols.has('deleted_by')) db.exec('ALTER TABLE coding_rounds ADD COLUMN deleted_by INTEGER');
  const rdCols = new Set((db.prepare('PRAGMA table_info(round_diagrams)').all() as { name: string }[]).map((c) => c.name));
  if (!rdCols.has('settled_json')) db.exec('ALTER TABLE round_diagrams ADD COLUMN settled_json TEXT');
  // A permanently erased diagram's round records are marked removed, so a new
  // diagram that reuses its id (SQLite reuses the highest id) never inherits
  // them. Erase does this since 2026-12-14; this catches earlier erases.
  db.exec(`UPDATE round_diagrams SET removed_at = datetime('now')
           WHERE removed_at IS NULL AND diagram_id NOT IN (SELECT id FROM diagrams)`);
  // Change-mark fingerprints of erased diagrams hold their text: erase it too.
  db.exec(`UPDATE round_diagrams SET settled_json = NULL
           WHERE settled_json IS NOT NULL AND diagram_id NOT IN (SELECT id FROM diagrams);
           DELETE FROM coder_baselines WHERE diagram_id NOT IN (SELECT id FROM diagrams);
           DELETE FROM coder_checks WHERE diagram_id NOT IN (SELECT id FROM diagrams);`);
  if (!versionCols.has('auto')) db.exec('ALTER TABLE diagram_versions ADD COLUMN auto INTEGER NOT NULL DEFAULT 0');
  if (!versionCols.has('saved_at')) db.exec('ALTER TABLE diagram_versions ADD COLUMN saved_at TEXT');
  // Codebook categories: kinds reference a category row by id. The legacy
  // `category` text column stays (NOT NULL) and is kept in step on writes, but
  // the label is always read through codebook_categories. Kinds without a
  // category id get one category per distinct (group, type, label).
  const kindCols = new Set(
    (db.prepare('PRAGMA table_info(codebook_kinds)').all() as { name: string }[]).map((c) => c.name),
  );
  if (!kindCols.has('category_id')) db.exec('ALTER TABLE codebook_kinds ADD COLUMN category_id TEXT');
  const unlinked = db
    .prepare('SELECT group_id, id, type, category FROM codebook_kinds WHERE category_id IS NULL ORDER BY group_id, position, id')
    .all() as { group_id: number; id: string; type: CategoryType; category: string }[];
  if (unlinked.length > 0) {
    const link = db.prepare('UPDATE codebook_kinds SET category_id = ? WHERE group_id = ? AND id = ?');
    db.transaction(() => {
      for (const k of unlinked) link.run(ensureCategory(db, k.group_id, k.type, k.category), k.group_id, k.id);
    })();
  }
}
