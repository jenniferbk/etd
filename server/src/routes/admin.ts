import { Router } from 'express';
import Database from 'better-sqlite3';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { requireAuth } from '../auth.js';
import type { Db } from '../db.js';
import type { LiveRooms } from '../live.js';

const pad = (n: number) => String(n).padStart(2, '0');

/** etd-backup-YYYY-MM-DD-HHMM.sqlite, in the server's local time. */
export function backupFileName(now: Date): string {
  const day = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  return `etd-backup-${day}-${pad(now.getHours())}${pad(now.getMinutes())}.sqlite`;
}

/** Site-admin tools. The backup holds every group's data, so group admins
 *  are refused. Login tokens are stored only as hashes, so the copy is
 *  complete as-is. */
export function adminRoutes(db: Db, live: LiveRooms): Router {
  const router = Router();
  router.use(requireAuth(db));

  router.get('/backup', async (req, res, next) => {
    if (!req.user!.isSiteAdmin) {
      res.status(403).json({ error: 'only site admins can download the database' });
      return;
    }
    let dir: string | null = null;
    try {
      // Save unsaved live edits first (the same autosave the rooms do anyway),
      // then take SQLite's online backup: safe while people keep working.
      live.flushAll();
      dir = await mkdtemp(join(tmpdir(), 'etd-backup-'));
      const file = join(dir, 'etd.sqlite');
      await db.backup(file);
      // The copy inherits WAL mode; switch it to a single self-contained file
      // so it opens anywhere (even read-only) without -wal/-shm side files.
      const copy = new Database(file);
      try {
        copy.pragma('journal_mode = DELETE');
      } finally {
        copy.close();
      }
      const name = backupFileName(new Date());
      console.log(`${new Date().toISOString()}: database backup downloaded by user ${req.user!.id}`);
      res.setHeader('Cache-Control', 'no-store');
      // Let a frontend on another origin (dev, jenkleiman.com) read the file name.
      res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
      const cleanup = dir;
      res.download(file, name, (err) => {
        void rm(cleanup, { recursive: true, force: true });
        if (err && !res.headersSent) next(err);
      });
    } catch (err) {
      if (dir) void rm(dir, { recursive: true, force: true });
      next(err);
    }
  });

  return router;
}
