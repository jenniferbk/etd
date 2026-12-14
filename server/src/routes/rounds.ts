// Coding rounds: starting and changing rounds, round context for a diagram,
// My coding, each coder's private layer with per-diagram Submit, and review:
// consensus, finalize, reopen, and the round export data. Any group member can
// do every round action; every action is written to round_log. See the phase 2
// plan's shared contract.
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireAuth } from '../auth.js';
import { getRole } from '../access.js';
import type { Db } from '../db.js';
import type { LiveRooms } from '../live.js';
import type { LiveDoc, Op } from '../liveOps.js';
import { isDeepStrictEqual } from 'node:util';
import { compareChanges, fingerprintsOf, type Change, type Fingerprint, type Reference } from '../rounds/changes.js';
import { movesOf } from '../rounds/moves.js';
import {
  codedCount, codesDiagram, currentSnapshot, currentVersionIdOf, diagramState, isOpenState,
  isSubmitted, isVetted, openRoundFor, writeRoundLog,
  type DiagramRoundState, type RoundCoderRow, type RoundDiagramRow, type RoundRow, type SupportType,
} from '../rounds/db.js';

interface RoundCoder { userId: number; displayName: string; removed: boolean }
interface RoundDiagramCoder { userId: number; coded: number; submitted: boolean; uncheckedChanges: number }
interface RoundDiagram {
  diagramId: number; title: string; state: DiagramRoundState; unlockedBy: string | null; totalMoves: number;
  coders: RoundDiagramCoder[];
}
interface RoundSummary {
  id: number; name: string; createdAt: string; createdBy: string; practice: boolean; coders: RoundCoder[];
  diagrams: RoundDiagram[];
}
interface MyCodingItem {
  roundId: number; roundName: string; diagramId: number; title: string; state: 'coding' | 'review';
  coded: number; total: number; submitted: boolean; practice: boolean;
}
interface LayerCode {
  moveId: string; supportType: SupportType; category: string | null; subtype: string | null; note: string;
  flagged: boolean;
}
interface ConsensusRow {
  moveId: string; supportType: SupportType | null; category: string | null; subtype: string | null;
  updatedBy: string; updatedAt: string;
}
interface ReviewState {
  roundId: number; roundName: string; diagramId: number; state: 'review' | 'finalized';
  coders: { userId: number; displayName: string; removed: boolean; submitted: boolean }[];
  codes: (LayerCode & { userId: number })[];
  consensus: ConsensusRow[];
}
interface RoundExport {
  round: { id: number; name: string; practice: boolean };
  diagrams: {
    diagramId: number; title: string; snapshot: LiveDoc; review: ReviewState;
    orphanCodes: (LayerCode & { userId: number })[];
  }[];
}

interface CoderCodeRow {
  move_id: string; user_id: number; support_type: SupportType; category: string | null; subtype: string | null;
  note: string; flagged: number;
}

function layerCodeOf(r: CoderCodeRow): LayerCode & { userId: number } {
  return {
    userId: r.user_id,
    moveId: r.move_id,
    supportType: r.support_type,
    category: r.category,
    subtype: r.subtype,
    note: r.note,
    flagged: r.flagged !== 0,
  };
}

/** A refusal raised inside a transaction (rolls it back) and sent as JSON. */
class RoundError extends Error {
  constructor(readonly status: number, readonly body: { error: string } & Record<string, unknown>) {
    super(body.error);
  }
}

function isConstraintConflict(e: unknown): boolean {
  const code = (e as { code?: unknown } | null)?.code;
  return code === 'SQLITE_CONSTRAINT_UNIQUE' || code === 'SQLITE_CONSTRAINT_PRIMARYKEY';
}

function intParam(value: unknown): number | null {
  const n = Number(value);
  return Number.isInteger(n) ? n : null;
}

const nameSchema = z.string().trim().min(1);
const idList = z.array(z.number().int()).min(1);

export function roundRoutes(db: Db, live: LiveRooms): Router {
  const router = Router();
  router.use(requireAuth(db));

  /** Group id from :gid when the caller is a member; else sends 400/403. */
  function groupForMember(req: Request, res: Response): number | null {
    const groupId = intParam(req.params.gid);
    if (groupId === null) {
      res.status(400).json({ error: 'invalid group id' });
      return null;
    }
    if (getRole(db, req.user!.id, groupId) === null) {
      res.status(403).json({ error: 'not a member of this group' });
      return null;
    }
    return groupId;
  }

  /** Round from :rid when the caller is a member of its group; else sends 400/404/403. */
  function roundForMember(req: Request, res: Response): RoundRow | null {
    const roundId = intParam(req.params.rid);
    if (roundId === null) {
      res.status(400).json({ error: 'invalid round id' });
      return null;
    }
    const round = db.prepare('SELECT * FROM coding_rounds WHERE id = ?').get(roundId) as RoundRow | undefined;
    // A deleted round is gone for every route.
    if (!round || round.deleted_at !== null) {
      res.status(404).json({ error: 'round not found' });
      return null;
    }
    if (getRole(db, req.user!.id, round.group_id) === null) {
      res.status(403).json({ error: 'not a member of this round\'s group' });
      return null;
    }
    return round;
  }

  /** Runs a mutation in one transaction; RoundErrors and open-round index
   *  conflicts become JSON refusals. Returns false when a refusal was sent. */
  function mutate(res: Response, fn: () => void, conflict: Record<string, unknown> = {}): boolean {
    try {
      db.transaction(fn)();
      return true;
    } catch (e) {
      if (e instanceof RoundError) {
        res.status(e.status).json(e.body);
        return false;
      }
      if (isConstraintConflict(e)) {
        res.status(409).json({ error: 'diagram is already in an open round', ...conflict });
        return false;
      }
      throw e;
    }
  }

  /** Throws unless the diagram can join a round of this group: in the group,
   *  not trashed, episode Status vetted (400), and in no open round (409). */
  function assertDiagramEligible(groupId: number, diagramId: number): void {
    const d = db.prepare('SELECT group_id, deleted_at, archived_at FROM diagrams WHERE id = ?').get(diagramId) as
      | { group_id: number; deleted_at: string | null; archived_at: string | null } | undefined;
    if (!d || d.group_id !== groupId) {
      throw new RoundError(400, { error: 'diagram is not in this group', diagramId });
    }
    if (d.deleted_at !== null) throw new RoundError(400, { error: 'diagram is in the trash', diagramId });
    if (d.archived_at !== null) throw new RoundError(400, { error: 'diagram is archived', diagramId });
    if (!isVetted(currentSnapshot(db, live, diagramId))) {
      throw new RoundError(400, { error: 'diagram is not vetted', diagramId });
    }
    const open = openRoundFor(db, diagramId);
    if (open) {
      throw new RoundError(409, { error: 'diagram is already in an open round', diagramId, roundName: open.roundName });
    }
  }

  /** Tells open tabs on every open diagram of the round that its context
   *  changed (a coder was added or removed, so isCoder may have flipped). */
  function notifyOpenDiagrams(roundId: number): void {
    const rows = db
      .prepare('SELECT diagram_id FROM round_diagrams WHERE round_id = ? AND removed_at IS NULL AND finalized_at IS NULL')
      .all(roundId) as { diagram_id: number }[];
    for (const r of rows) live.notify(r.diagram_id, 'round', {});
  }

  function assertCoderEligible(groupId: number, userId: number): void {
    if (getRole(db, userId, groupId) === null) {
      throw new RoundError(400, { error: 'coder is not a member of this group', userId });
    }
  }

  // ---- master change marks (spec 2026-12-14-master-change-marks-design.md) ----

  /** Saves the master's fingerprints as the diagram's settled master: when it
   *  joins the round (create, add, re-add) and at each Relock. */
  function settle(roundId: number, diagramId: number): Record<string, Fingerprint> {
    const settled = fingerprintsOf(currentSnapshot(db, live, diagramId));
    db.prepare('UPDATE round_diagrams SET settled_json = ? WHERE round_id = ? AND diagram_id = ?')
      .run(JSON.stringify(settled), roundId, diagramId);
    return settled;
  }

  /** The settled master; rows from before marks settle on first use. */
  function settledOf(rd: RoundDiagramRow): Record<string, Fingerprint> {
    if (rd.settled_json !== null) return JSON.parse(rd.settled_json) as Record<string, Fingerprint>;
    return settle(rd.round_id, rd.diagram_id);
  }

  /** A coder's marks on one diagram. Their starting point is the settled
   *  master the first time it's needed, and never changes after that (a
   *  coder or diagram removed and added back keeps it). */
  function changesFor(rd: RoundDiagramRow, userId: number): Change[] {
    const settled = settledOf(rd);
    const row = db
      .prepare('SELECT fingerprints_json AS j FROM coder_baselines WHERE round_id = ? AND diagram_id = ? AND user_id = ?')
      .get(rd.round_id, rd.diagram_id, userId) as { j: string } | undefined;
    let baseline: Record<string, Fingerprint>;
    if (row) {
      baseline = JSON.parse(row.j) as Record<string, Fingerprint>;
    } else {
      baseline = settled;
      db.prepare('INSERT INTO coder_baselines (round_id, diagram_id, user_id, fingerprints_json) VALUES (?, ?, ?, ?)')
        .run(rd.round_id, rd.diagram_id, userId, JSON.stringify(settled));
    }
    const checks: Record<string, Reference> = {};
    const rows = db
      .prepare('SELECT element_id AS id, reference_json AS j FROM coder_checks WHERE round_id = ? AND diagram_id = ? AND user_id = ?')
      .all(rd.round_id, rd.diagram_id, userId) as { id: string; j: string }[];
    for (const r of rows) checks[r.id] = JSON.parse(r.j) as Reference;
    return compareChanges(baseline, checks, settled);
  }

  function summaryOf(round: RoundRow): RoundSummary {
    const createdBy = db.prepare('SELECT display_name AS n FROM users WHERE id = ?').get(round.created_by) as
      | { n: string } | undefined;
    const coders = db
      .prepare(
        `SELECT rc.*, u.display_name AS displayName FROM round_coders rc JOIN users u ON u.id = rc.user_id
         WHERE rc.round_id = ? ORDER BY u.display_name COLLATE NOCASE, rc.user_id`,
      )
      .all(round.id) as (RoundCoderRow & { displayName: string })[];
    const diagrams = db
      .prepare(
        `SELECT rd.*, d.title, uu.display_name AS unlockedByName
         FROM round_diagrams rd JOIN diagrams d ON d.id = rd.diagram_id
         LEFT JOIN users uu ON uu.id = rd.unlocked_by
         WHERE rd.round_id = ? ORDER BY d.title COLLATE NOCASE, rd.diagram_id`,
      )
      .all(round.id) as (RoundDiagramRow & { title: string; unlockedByName: string | null })[];
    return {
      id: round.id,
      name: round.name,
      createdAt: round.created_at,
      createdBy: createdBy?.n ?? '',
      practice: round.practice !== 0,
      coders: coders.map((c) => ({ userId: c.user_id, displayName: c.displayName, removed: c.removed_at !== null })),
      diagrams: diagrams.map((rd) => {
        const moveIds = new Set(movesOf(currentSnapshot(db, live, rd.diagram_id)).map((m) => m.id));
        return {
          diagramId: rd.diagram_id,
          title: rd.title,
          state: diagramState(rd),
          unlockedBy: rd.unlocked_at !== null ? rd.unlockedByName : null,
          totalMoves: moveIds.size,
          coders: coders.filter((c) => codesDiagram(c, rd)).map((c) => ({
            userId: c.user_id,
            coded: codedCount(db, round.id, rd.diagram_id, c.user_id, moveIds),
            submitted: isSubmitted(db, round.id, rd.diagram_id, c.user_id),
            uncheckedChanges: diagramState(rd) === 'coding' ? changesFor(rd, c.user_id).length : 0,
          })),
        };
      }),
    };
  }

  router.get('/groups/:gid/rounds', (req, res) => {
    const groupId = groupForMember(req, res);
    if (groupId === null) return;
    const rounds = db
      .prepare('SELECT * FROM coding_rounds WHERE group_id = ? AND deleted_at IS NULL ORDER BY created_at DESC, id DESC')
      .all(groupId) as RoundRow[];
    res.json(rounds.map(summaryOf));
  });

  router.get('/groups/:gid/round-candidates', (req, res) => {
    const groupId = groupForMember(req, res);
    if (groupId === null) return;
    const rows = db
      .prepare(
        `SELECT d.id AS diagramId, d.title FROM diagrams d
         WHERE d.group_id = ? AND d.deleted_at IS NULL AND d.archived_at IS NULL
           AND NOT EXISTS (SELECT 1 FROM round_diagrams rd
                           WHERE rd.diagram_id = d.id AND rd.removed_at IS NULL AND rd.finalized_at IS NULL)
         ORDER BY d.title COLLATE NOCASE, d.id`,
      )
      .all(groupId) as { diagramId: number; title: string }[];
    res.json(rows.filter((r) => isVetted(currentSnapshot(db, live, r.diagramId))));
  });

  router.post('/groups/:gid/rounds', (req, res) => {
    const groupId = groupForMember(req, res);
    if (groupId === null) return;
    const parsed = z.object({ name: nameSchema, diagramIds: idList, coderIds: idList, practice: z.boolean().optional() })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid request' });
      return;
    }
    const diagramIds = [...new Set(parsed.data.diagramIds)];
    const coderIds = [...new Set(parsed.data.coderIds)];
    const practice = parsed.data.practice ?? false;
    let roundId = 0;
    const ok = mutate(res, () => {
      for (const id of diagramIds) assertDiagramEligible(groupId, id);
      for (const id of coderIds) assertCoderEligible(groupId, id);
      roundId = Number(
        db.prepare('INSERT INTO coding_rounds (group_id, name, created_by, practice) VALUES (?, ?, ?, ?)')
          .run(groupId, parsed.data.name, req.user!.id, practice ? 1 : 0).lastInsertRowid,
      );
      const addDiagram = db.prepare('INSERT INTO round_diagrams (round_id, diagram_id) VALUES (?, ?)');
      for (const id of diagramIds) {
        addDiagram.run(roundId, id);
        settle(roundId, id);
      }
      const addCoder = db.prepare('INSERT INTO round_coders (round_id, user_id) VALUES (?, ?)');
      for (const id of coderIds) addCoder.run(roundId, id);
      writeRoundLog(db, roundId, null, req.user!.id, 'create', { name: parsed.data.name, diagramIds, coderIds, practice });
    });
    if (!ok) return;
    // Open tabs on these diagrams learn of the new lock at once.
    for (const id of diagramIds) live.notify(id, 'round', {});
    const round = db.prepare('SELECT * FROM coding_rounds WHERE id = ?').get(roundId) as RoundRow;
    res.json(summaryOf(round));
  });

  router.patch('/rounds/:rid', (req, res) => {
    const round = roundForMember(req, res);
    if (!round) return;
    const parsed = z.object({ name: nameSchema }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid request' });
      return;
    }
    const ok = mutate(res, () => {
      db.prepare('UPDATE coding_rounds SET name = ? WHERE id = ?').run(parsed.data.name, round.id);
      writeRoundLog(db, round.id, null, req.user!.id, 'rename', { from: round.name, to: parsed.data.name });
    });
    if (ok) res.status(204).end();
  });

  // Delete round: only once no diagram is left in it (every one removed, or
  // none ever added). Soft delete; codes and the log stay on the server.
  router.delete('/rounds/:rid', (req, res) => {
    const round = roundForMember(req, res);
    if (!round) return;
    const ok = mutate(res, () => {
      const now = db.prepare('SELECT deleted_at FROM coding_rounds WHERE id = ?').get(round.id) as { deleted_at: string | null };
      if (now.deleted_at !== null) throw new RoundError(404, { error: 'round not found' });
      // A diagram erased from the trash no longer counts: the round page
      // (which lists only diagrams that exist) shows nothing left either.
      const left = db.prepare(
        `SELECT COUNT(*) AS n FROM round_diagrams rd JOIN diagrams d ON d.id = rd.diagram_id
          WHERE rd.round_id = ? AND rd.removed_at IS NULL`,
      ).get(round.id) as { n: number };
      if (left.n > 0) throw new RoundError(409, { error: 'round still has diagrams' });
      db.prepare(`UPDATE coding_rounds SET deleted_at = datetime('now'), deleted_by = ? WHERE id = ?`).run(req.user!.id, round.id);
      writeRoundLog(db, round.id, null, req.user!.id, 'delete', { name: round.name });
    });
    if (ok) res.status(204).end();
  });

  router.post('/rounds/:rid/diagrams', (req, res) => {
    const round = roundForMember(req, res);
    if (!round) return;
    const parsed = z.object({ diagramId: z.number().int() }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid request' });
      return;
    }
    const { diagramId } = parsed.data;
    const ok = mutate(res, () => {
      const existing = db
        .prepare('SELECT removed_at FROM round_diagrams WHERE round_id = ? AND diagram_id = ?')
        .get(round.id, diagramId) as Pick<RoundDiagramRow, 'removed_at'> | undefined;
      if (existing && existing.removed_at === null) {
        throw new RoundError(409, { error: 'diagram is already in this round', diagramId });
      }
      assertDiagramEligible(round.group_id, diagramId);
      if (existing) {
        db.prepare('UPDATE round_diagrams SET removed_at = NULL WHERE round_id = ? AND diagram_id = ?')
          .run(round.id, diagramId);
      } else {
        db.prepare('INSERT INTO round_diagrams (round_id, diagram_id) VALUES (?, ?)').run(round.id, diagramId);
      }
      // Coders' starting points and checks stay, so edits made while it was
      // out of the round are marked for coders who had coded it.
      settle(round.id, diagramId);
      writeRoundLog(db, round.id, diagramId, req.user!.id, 'addDiagram', { readded: existing !== undefined });
    }, { diagramId });
    if (!ok) return;
    live.notify(diagramId, 'round', {});
    res.status(204).end();
  });

  router.delete('/rounds/:rid/diagrams/:did', (req, res) => {
    const round = roundForMember(req, res);
    if (!round) return;
    const diagramId = intParam(req.params.did);
    if (diagramId === null) {
      res.status(400).json({ error: 'invalid diagram id' });
      return;
    }
    const ok = mutate(res, () => {
      const rd = db
        .prepare('SELECT * FROM round_diagrams WHERE round_id = ? AND diagram_id = ?')
        .get(round.id, diagramId) as RoundDiagramRow | undefined;
      if (!rd) throw new RoundError(404, { error: 'diagram is not in this round', diagramId });
      const state = diagramState(rd);
      if (state === 'removed') throw new RoundError(409, { error: 'diagram is already removed from this round', diagramId });
      if (state === 'finalized') {
        throw new RoundError(409, { error: 'a finalized diagram cannot be removed from its round', diagramId });
      }
      // Removing unlocks the diagram; its codes stay in the record.
      db.prepare(
        `UPDATE round_diagrams SET removed_at = datetime('now'), unlocked_by = NULL, unlocked_at = NULL
         WHERE round_id = ? AND diagram_id = ?`,
      ).run(round.id, diagramId);
      writeRoundLog(db, round.id, diagramId, req.user!.id, 'removeDiagram');
    });
    if (!ok) return;
    live.notify(diagramId, 'round', {});
    res.status(204).end();
  });

  // Unlock to fix / relock: lifts or restores the content lock on one open
  // diagram (the Status rule stays either way; see rounds/lock.ts).
  for (const action of ['unlock', 'relock'] as const) {
    router.post(`/rounds/:rid/diagrams/:did/${action}`, (req, res) => {
      const round = roundForMember(req, res);
      if (!round) return;
      const diagramId = intParam(req.params.did);
      if (diagramId === null) {
        res.status(400).json({ error: 'invalid diagram id' });
        return;
      }
      const ok = mutate(res, () => {
        const rd = db
          .prepare('SELECT * FROM round_diagrams WHERE round_id = ? AND diagram_id = ?')
          .get(round.id, diagramId) as RoundDiagramRow | undefined;
        if (!rd) throw new RoundError(404, { error: 'diagram is not in this round', diagramId });
        if (!isOpenState(diagramState(rd))) {
          throw new RoundError(409, { error: 'diagram is not open in this round', diagramId });
        }
        if (action === 'unlock' && rd.unlocked_at !== null) {
          throw new RoundError(409, { error: 'diagram is already unlocked', diagramId });
        }
        if (action === 'relock' && rd.unlocked_at === null) {
          throw new RoundError(409, { error: 'diagram is already locked', diagramId });
        }
        if (action === 'unlock') {
          db.prepare(
            `UPDATE round_diagrams SET unlocked_by = ?, unlocked_at = datetime('now')
             WHERE round_id = ? AND diagram_id = ?`,
          ).run(req.user!.id, round.id, diagramId);
        } else {
          db.prepare('UPDATE round_diagrams SET unlocked_by = NULL, unlocked_at = NULL WHERE round_id = ? AND diagram_id = ?')
            .run(round.id, diagramId);
          // The fix is done: coders' marks now compare against it.
          settle(round.id, diagramId);
        }
        writeRoundLog(db, round.id, diagramId, req.user!.id, action);
      });
      if (!ok) return;
      live.notify(diagramId, 'round', {});
      res.status(204).end();
    });
  }

  router.post('/rounds/:rid/coders', (req, res) => {
    const round = roundForMember(req, res);
    if (!round) return;
    const parsed = z.object({ userId: z.number().int() }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid request' });
      return;
    }
    const { userId } = parsed.data;
    const ok = mutate(res, () => {
      const existing = db
        .prepare('SELECT removed_at FROM round_coders WHERE round_id = ? AND user_id = ?')
        .get(round.id, userId) as Pick<RoundCoderRow, 'removed_at'> | undefined;
      if (existing && existing.removed_at === null) {
        throw new RoundError(409, { error: 'already a coder in this round', userId });
      }
      assertCoderEligible(round.group_id, userId);
      if (existing) {
        // added_at moves to now: a coder re-added after a diagram's review
        // started is not a coder for that diagram.
        db.prepare(
          `UPDATE round_coders SET removed_at = NULL, added_at = datetime('now') WHERE round_id = ? AND user_id = ?`,
        ).run(round.id, userId);
      } else {
        db.prepare('INSERT INTO round_coders (round_id, user_id) VALUES (?, ?)').run(round.id, userId);
      }
      writeRoundLog(db, round.id, null, req.user!.id, 'addCoder', { userId, readded: existing !== undefined });
    });
    if (!ok) return;
    notifyOpenDiagrams(round.id);
    res.status(204).end();
  });

  router.delete('/rounds/:rid/coders/:uid', (req, res) => {
    const round = roundForMember(req, res);
    if (!round) return;
    const userId = intParam(req.params.uid);
    if (userId === null) {
      res.status(400).json({ error: 'invalid user id' });
      return;
    }
    const ok = mutate(res, () => {
      const existing = db
        .prepare('SELECT removed_at FROM round_coders WHERE round_id = ? AND user_id = ?')
        .get(round.id, userId) as Pick<RoundCoderRow, 'removed_at'> | undefined;
      if (!existing) throw new RoundError(404, { error: 'not a coder in this round', userId });
      if (existing.removed_at !== null) {
        throw new RoundError(409, { error: 'coder is already removed from this round', userId });
      }
      // The coder's codes and submissions stay in the record.
      db.prepare(`UPDATE round_coders SET removed_at = datetime('now') WHERE round_id = ? AND user_id = ?`)
        .run(round.id, userId);
      writeRoundLog(db, round.id, null, req.user!.id, 'removeCoder', { userId });
    });
    if (!ok) return;
    notifyOpenDiagrams(round.id);
    res.status(204).end();
  });

  router.get('/diagrams/:id/round', (req, res) => {
    const diagramId = intParam(req.params.id);
    if (diagramId === null) {
      res.status(400).json({ error: 'invalid diagram id' });
      return;
    }
    const d = db.prepare('SELECT group_id, archived_at FROM diagrams WHERE id = ?').get(diagramId) as
      | { group_id: number; archived_at: string | null } | undefined;
    if (!d) {
      res.status(404).json({ error: 'diagram not found' });
      return;
    }
    if (getRole(db, req.user!.id, d.group_id) === null) {
      res.status(403).json({ error: 'not a member of this diagram\'s group' });
      return;
    }
    const open = openRoundFor(db, diagramId);
    let current = null;
    if (open) {
      const coder = db
        .prepare('SELECT added_at, removed_at FROM round_coders WHERE round_id = ? AND user_id = ?')
        .get(open.roundId, req.user!.id) as Pick<RoundCoderRow, 'added_at' | 'removed_at'> | undefined;
      const isCoder = coder !== undefined && codesDiagram(coder, { review_started_at: open.reviewStartedAt });
      const unlockedBy = open.unlockedAt !== null && open.unlockedBy !== null
        ? (db.prepare('SELECT display_name AS n FROM users WHERE id = ?').get(open.unlockedBy) as { n: string } | undefined)?.n ?? null
        : null;
      current = {
        roundId: open.roundId,
        roundName: open.roundName,
        state: open.reviewStartedAt !== null ? 'review' : 'coding',
        locked: open.unlockedAt === null,
        unlockedBy,
        isCoder,
        submitted: isCoder && isSubmitted(db, open.roundId, diagramId, req.user!.id),
        practice: open.practice !== 0,
      };
    }
    const lastFinalized = db
      .prepare(
        `SELECT r.id AS roundId, r.name AS roundName, rd.finalized_at AS finalizedAt, r.practice AS practice
         FROM round_diagrams rd JOIN coding_rounds r ON r.id = rd.round_id
         WHERE rd.diagram_id = ? AND rd.removed_at IS NULL AND rd.finalized_at IS NOT NULL
         ORDER BY rd.finalized_at DESC, rd.round_id DESC LIMIT 1`,
      )
      .get(diagramId) as { roundId: number; roundName: string; finalizedAt: string; practice: number } | undefined;
    res.json({
      current,
      lastFinalized: lastFinalized ? { ...lastFinalized, practice: lastFinalized.practice !== 0 } : null,
      currentVersionId: currentVersionIdOf(db, live, diagramId),
      // Archived diagrams are read-only (the client shows them that way).
      archived: d.archived_at !== null,
    });
  });

  // Coder layers (spec 3.5): each coder reads and writes only their own codes
  // for a diagram, and submits per diagram. Before a diagram's review starts
  // nobody else, group or site admins included, can read a coder's layer.

  /** The round diagram from :rid/:did when the caller is a member of the
   *  round's group; else sends 400/403/404. */
  function roundDiagramFor(req: Request, res: Response): { round: RoundRow; rd: RoundDiagramRow } | null {
    const round = roundForMember(req, res);
    if (!round) return null;
    const diagramId = intParam(req.params.did);
    if (diagramId === null) {
      res.status(400).json({ error: 'invalid diagram id' });
      return null;
    }
    const rd = db
      .prepare('SELECT * FROM round_diagrams WHERE round_id = ? AND diagram_id = ?')
      .get(round.id, diagramId) as RoundDiagramRow | undefined;
    if (!rd) {
      res.status(404).json({ error: 'diagram is not in this round', diagramId });
      return null;
    }
    return { round, rd };
  }

  /** The round diagram from :rid/:did when the caller is an active coder of
   *  the round; else sends 400/403/404. */
  function layerFor(req: Request, res: Response): { round: RoundRow; rd: RoundDiagramRow } | null {
    const target = roundDiagramFor(req, res);
    if (!target) return null;
    const { round, rd } = target;
    const coder = db
      .prepare('SELECT removed_at FROM round_coders WHERE round_id = ? AND user_id = ?')
      .get(round.id, req.user!.id) as Pick<RoundCoderRow, 'removed_at'> | undefined;
    if (!coder || coder.removed_at !== null) {
      res.status(403).json({ error: 'not a coder in this round' });
      return null;
    }
    return { round, rd };
  }

  /** Layer writes (codes, submit, take back) are allowed only while the
   *  diagram is being coded; sends 409 'review has started' otherwise
   *  (review started, finalized, or removed: one terminal message for the
   *  client's coding mode). */
  function assertCoding(res: Response, rd: RoundDiagramRow): boolean {
    if (diagramState(rd) === 'coding') return true;
    res.status(409).json({ error: 'review has started' });
    return false;
  }

  const layerCodeSchema = z
    .object({
      supportType: z.enum(['action', 'question', 'other']),
      category: z.string().nullable(),
      subtype: z.string().nullable(),
      note: z.string().max(2000),
      flagged: z.boolean(),
      /** The coder the client means to save for. A tab whose session changed to
       *  another user (sign-in here or in another tab) must not save its
       *  pending codes into that user's layer. */
      coderId: z.number().int().optional(),
    })
    .refine((c) => c.supportType !== 'action' || (c.category === null && c.subtype === null));

  router.get('/rounds/:rid/diagrams/:did/my-codes', (req, res) => {
    const layer = layerFor(req, res);
    if (!layer) return;
    const { round, rd } = layer;
    const moveIds = new Set(movesOf(currentSnapshot(db, live, rd.diagram_id)).map((m) => m.id));
    const rows = db
      .prepare(
        `SELECT move_id, support_type, category, subtype, note, flagged FROM coder_codes
         WHERE round_id = ? AND diagram_id = ? AND user_id = ? ORDER BY move_id`,
      )
      .all(round.id, rd.diagram_id, req.user!.id) as {
        move_id: string; support_type: SupportType; category: string | null; subtype: string | null;
        note: string; flagged: number;
      }[];
    // Codes on moves deleted during an unlock-to-fix stay in the table but
    // aren't part of the layer.
    const codes: LayerCode[] = rows.filter((r) => moveIds.has(r.move_id)).map((r) => ({
      moveId: r.move_id,
      supportType: r.support_type,
      category: r.category,
      subtype: r.subtype,
      note: r.note,
      flagged: r.flagged !== 0,
    }));
    res.json(codes);
  });

  router.put('/rounds/:rid/diagrams/:did/my-codes/:moveId', (req, res) => {
    // Before anything else: a tab whose session is now someone else's (even a
    // non-coder) hears 401, so it keeps the codes until the coder signs in.
    const claimed = (req.body as { coderId?: unknown } | undefined)?.coderId;
    if (typeof claimed === 'number' && claimed !== req.user!.id) {
      res.status(401).json({ error: 'signed in as a different user' });
      return;
    }
    const layer = layerFor(req, res);
    if (!layer) return;
    const { round, rd } = layer;
    if (!assertCoding(res, rd)) return;
    const parsed = layerCodeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid request' });
      return;
    }
    const moveId = req.params.moveId;
    if (!movesOf(currentSnapshot(db, live, rd.diagram_id)).some((m) => m.id === moveId)) {
      res.status(404).json({ error: 'no such responsive move' });
      return;
    }
    const c = parsed.data;
    db.prepare(
      `INSERT INTO coder_codes (round_id, diagram_id, move_id, user_id, support_type, category, subtype, note, flagged)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (round_id, diagram_id, move_id, user_id) DO UPDATE SET
         support_type = excluded.support_type, category = excluded.category, subtype = excluded.subtype,
         note = excluded.note, flagged = excluded.flagged, updated_at = datetime('now')`,
    ).run(round.id, rd.diagram_id, moveId, req.user!.id, c.supportType, c.category, c.subtype, c.note,
      c.flagged ? 1 : 0);
    res.status(204).end();
  });

  // Submit / take back. Repeating either is a no-op (not logged again).
  // The caller's marks: the settled master against what they last checked.
  // A removed move carries the code the caller had given it.
  router.get('/rounds/:rid/diagrams/:did/changes', (req, res) => {
    const layer = layerFor(req, res);
    if (!layer) return;
    const { round, rd } = layer;
    const codeOf = db.prepare(
      `SELECT support_type AS supportType, category, subtype FROM coder_codes
       WHERE round_id = ? AND diagram_id = ? AND move_id = ? AND user_id = ?`,
    );
    const changes = changesFor(rd, req.user!.id).map((c) => {
      if (c.status !== 'removed') return c;
      const code = codeOf.get(round.id, rd.diagram_id, c.elementId, req.user!.id);
      return code ? { ...c, code } : c;
    });
    res.json({ changes });
  });

  // Checked: the caller has looked at this change. `after` is what they saw
  // (null for a removal); if the element has changed since, 409 'changed again'.
  router.post('/rounds/:rid/diagrams/:did/changes/:elementId/check', (req, res) => {
    const layer = layerFor(req, res);
    if (!layer) return;
    const { round, rd } = layer;
    const parsed = z.object({ after: z.record(z.string(), z.unknown()).nullable() }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid request' });
      return;
    }
    const elementId = req.params.elementId;
    const mark = changesFor(rd, req.user!.id).find((c) => c.elementId === elementId);
    if (!mark) {
      res.status(404).json({ error: 'no change to check' });
      return;
    }
    if (!isDeepStrictEqual(mark.after, parsed.data.after)) {
      res.status(409).json({ error: 'changed again' });
      return;
    }
    db.prepare(
      `INSERT INTO coder_checks (round_id, diagram_id, user_id, element_id, reference_json) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (round_id, diagram_id, user_id, element_id)
       DO UPDATE SET reference_json = excluded.reference_json, checked_at = datetime('now')`,
    ).run(round.id, rd.diagram_id, req.user!.id, elementId, JSON.stringify(mark.after ?? { removed: true }));
    writeRoundLog(db, round.id, rd.diagram_id, req.user!.id, 'checkChange', { elementId, status: mark.status });
    res.status(204).end();
  });

  router.post('/rounds/:rid/diagrams/:did/submit', (req, res) => {
    const layer = layerFor(req, res);
    if (!layer) return;
    const { round, rd } = layer;
    if (!assertCoding(res, rd)) return;
    db.transaction(() => {
      const added = db
        .prepare('INSERT OR IGNORE INTO coder_submissions (round_id, diagram_id, user_id) VALUES (?, ?, ?)')
        .run(round.id, rd.diagram_id, req.user!.id).changes;
      if (added > 0) writeRoundLog(db, round.id, rd.diagram_id, req.user!.id, 'submit');
    })();
    res.status(204).end();
  });

  router.delete('/rounds/:rid/diagrams/:did/submit', (req, res) => {
    const layer = layerFor(req, res);
    if (!layer) return;
    const { round, rd } = layer;
    if (!assertCoding(res, rd)) return;
    db.transaction(() => {
      const removed = db
        .prepare('DELETE FROM coder_submissions WHERE round_id = ? AND diagram_id = ? AND user_id = ?')
        .run(round.id, rd.diagram_id, req.user!.id).changes;
      if (removed > 0) writeRoundLog(db, round.id, rd.diagram_id, req.user!.id, 'unsubmit');
    })();
    res.status(204).end();
  });

  router.get('/groups/:gid/my-coding', (req, res) => {
    const groupId = groupForMember(req, res);
    if (groupId === null) return;
    const rows = db
      .prepare(
        `SELECT r.id AS roundId, r.name AS roundName, r.practice AS practice, d.title, rd.*,
                rc.added_at AS coderAddedAt, rc.removed_at AS coderRemovedAt
         FROM round_coders rc
         JOIN coding_rounds r ON r.id = rc.round_id
         JOIN round_diagrams rd ON rd.round_id = rc.round_id
         JOIN diagrams d ON d.id = rd.diagram_id
         WHERE r.group_id = ? AND rc.user_id = ? AND rc.removed_at IS NULL
           AND rd.removed_at IS NULL AND rd.finalized_at IS NULL AND d.deleted_at IS NULL
         ORDER BY r.created_at DESC, r.id DESC, d.title COLLATE NOCASE, d.id`,
      )
      .all(groupId, req.user!.id) as (RoundDiagramRow & {
        roundId: number; roundName: string; title: string; coderAddedAt: string; coderRemovedAt: string | null;
        practice: number;
      })[];
    const items: MyCodingItem[] = [];
    for (const rd of rows) {
      const state = diagramState(rd);
      if (!isOpenState(state)) continue;
      if (!codesDiagram({ added_at: rd.coderAddedAt, removed_at: rd.coderRemovedAt }, rd)) continue;
      const moveIds = new Set(movesOf(currentSnapshot(db, live, rd.diagram_id)).map((m) => m.id));
      items.push({
        roundId: rd.roundId,
        roundName: rd.roundName,
        diagramId: rd.diagram_id,
        title: rd.title,
        state,
        coded: codedCount(db, rd.roundId, rd.diagram_id, req.user!.id, moveIds),
        total: moveIds.size,
        submitted: isSubmitted(db, rd.roundId, rd.diagram_id, req.user!.id),
        practice: rd.practice !== 0,
      });
    }
    res.json(items);
  });

  // Review (spec 3.6–3.7): starting review freezes every coder's layer for
  // the diagram and opens it to every group member; consensus picks are set
  // per move; finalize writes them into the master as one labeled version;
  // reopen goes back to review (relocked, layers still frozen).

  /** A diagram's review: its coders (removed ones flagged), every coder's
   *  codes on moves still in the diagram, the consensus picks, and the codes
   *  left on moves deleted during an unlock-to-fix (orphanCodes). Only for a
   *  diagram whose review has started. */
  /** Every coder's layer for one round diagram: its coders (removed ones
   *  flagged), codes on moves still in the diagram, and codes left on moves
   *  deleted during an unlock-to-fix. Shared by the review and a practice
   *  round's /codes. */
  function layersOf(round: RoundRow, rd: RoundDiagramRow, moveIds: ReadonlySet<string>): {
    coders: ReviewState['coders']; codes: (LayerCode & { userId: number })[]; orphanCodes: (LayerCode & { userId: number })[];
  } {
    const rows = db
      .prepare(
        `SELECT move_id, user_id, support_type, category, subtype, note, flagged FROM coder_codes
         WHERE round_id = ? AND diagram_id = ? ORDER BY user_id, move_id`,
      )
      .all(round.id, rd.diagram_id) as CoderCodeRow[];
    const hasCodes = new Set(rows.map((r) => r.user_id));
    const coders = (db
      .prepare(
        `SELECT rc.*, u.display_name AS displayName FROM round_coders rc JOIN users u ON u.id = rc.user_id
         WHERE rc.round_id = ? ORDER BY u.display_name COLLATE NOCASE, rc.user_id`,
      )
      .all(round.id) as (RoundCoderRow & { displayName: string })[])
      // A coder added after review started is not part of it, unless they
      // hold codes from before (re-added later): those are kept and shown,
      // marked removed, like any coder who no longer codes this diagram.
      .filter((c) => rd.review_started_at === null || c.added_at <= rd.review_started_at || hasCodes.has(c.user_id))
      .map((c) => ({
        userId: c.user_id,
        displayName: c.displayName,
        removed: !codesDiagram(c, rd),
        submitted: isSubmitted(db, round.id, rd.diagram_id, c.user_id),
      }));
    return {
      coders,
      codes: rows.filter((r) => moveIds.has(r.move_id)).map(layerCodeOf),
      orphanCodes: rows.filter((r) => !moveIds.has(r.move_id)).map(layerCodeOf),
    };
  }

  function reviewOf(round: RoundRow, rd: RoundDiagramRow, snapshot: unknown):
    { review: ReviewState; orphanCodes: (LayerCode & { userId: number })[] } {
    const state = diagramState(rd);
    if (state !== 'review' && state !== 'finalized') throw new Error('review has not started');
    const moveIds = new Set(movesOf(snapshot).map((m) => m.id));
    const { coders, codes, orphanCodes } = layersOf(round, rd, moveIds);
    const consensus = (db
      .prepare(
        `SELECT cc.move_id, cc.support_type, cc.category, cc.subtype, cc.updated_at, u.display_name AS updatedBy
         FROM consensus_codes cc LEFT JOIN users u ON u.id = cc.updated_by
         WHERE cc.round_id = ? AND cc.diagram_id = ? ORDER BY cc.move_id`,
      )
      .all(round.id, rd.diagram_id) as {
        move_id: string; support_type: SupportType | null; category: string | null; subtype: string | null;
        updated_at: string; updatedBy: string | null;
      }[])
      .filter((r) => moveIds.has(r.move_id))
      .map((r): ConsensusRow => ({
        moveId: r.move_id,
        supportType: r.support_type,
        category: r.category,
        subtype: r.subtype,
        updatedBy: r.updatedBy ?? '',
        updatedAt: r.updated_at,
      }));
    return {
      review: {
        roundId: round.id,
        roundName: round.name,
        diagramId: rd.diagram_id,
        state,
        coders,
        codes,
        consensus,
      },
      orphanCodes,
    };
  }

  router.post('/rounds/:rid/diagrams/:did/review', (req, res) => {
    const target = roundDiagramFor(req, res);
    if (!target) return;
    const { round, rd } = target;
    const ok = mutate(res, () => {
      const state = diagramState(rd);
      if (state === 'removed') {
        throw new RoundError(409, { error: 'diagram is removed from this round', diagramId: rd.diagram_id });
      }
      if (state !== 'coding') {
        throw new RoundError(409, { error: 'review has already started', diagramId: rd.diagram_id });
      }
      db.prepare(
        `UPDATE round_diagrams SET review_started_at = datetime('now'), review_started_by = ?
         WHERE round_id = ? AND diagram_id = ?`,
      ).run(req.user!.id, round.id, rd.diagram_id);
      writeRoundLog(db, round.id, rd.diagram_id, req.user!.id, 'startReview');
    });
    if (!ok) return;
    live.notify(rd.diagram_id, 'round', {});
    res.status(204).end();
  });

  // Back to coding: undoes Start review. Coders' codes, private notes, and
  // flags stay; submissions and consensus picks are cleared, and the log entry
  // keeps what was cleared. The lock is left as it was.
  router.delete('/rounds/:rid/diagrams/:did/review', (req, res) => {
    const target = roundDiagramFor(req, res);
    if (!target) return;
    const { round } = target;
    const diagramId = target.rd.diagram_id;
    const ok = mutate(res, () => {
      // Re-read inside the transaction so two clicks at once log only one.
      const rd = db
        .prepare('SELECT * FROM round_diagrams WHERE round_id = ? AND diagram_id = ?')
        .get(round.id, diagramId) as RoundDiagramRow;
      if (diagramState(rd) !== 'review') {
        throw new RoundError(409, { error: 'diagram is not in review', diagramId });
      }
      const submissions = db
        .prepare(
          `SELECT user_id AS userId, submitted_at AS submittedAt FROM coder_submissions
           WHERE round_id = ? AND diagram_id = ? ORDER BY user_id`,
        )
        .all(round.id, diagramId);
      const consensus = db
        .prepare(
          `SELECT move_id AS moveId, support_type AS supportType, category, subtype,
                  updated_by AS updatedBy, updated_at AS updatedAt
           FROM consensus_codes WHERE round_id = ? AND diagram_id = ? ORDER BY move_id`,
        )
        .all(round.id, diagramId);
      db.prepare('DELETE FROM coder_submissions WHERE round_id = ? AND diagram_id = ?').run(round.id, diagramId);
      db.prepare('DELETE FROM consensus_codes WHERE round_id = ? AND diagram_id = ?').run(round.id, diagramId);
      db.prepare(
        `UPDATE round_diagrams SET review_started_at = NULL, review_started_by = NULL
         WHERE round_id = ? AND diagram_id = ?`,
      ).run(round.id, diagramId);
      writeRoundLog(db, round.id, diagramId, req.user!.id, 'backToCoding', {
        reviewStartedAt: rd.review_started_at, reviewStartedBy: rd.review_started_by, submissions, consensus,
      });
    });
    if (!ok) return;
    live.notify(diagramId, 'round', {});
    res.status(204).end();
  });

  // Practice rounds: every coder's layer, open to any group member while
  // coding (a normal round never shows a coder's codes before review).
  router.get('/rounds/:rid/diagrams/:did/codes', (req, res) => {
    const target = roundDiagramFor(req, res);
    if (!target) return;
    const { round, rd } = target;
    if (round.practice === 0) {
      res.status(403).json({ error: 'not a practice round' });
      return;
    }
    const moveIds = new Set(movesOf(currentSnapshot(db, live, rd.diagram_id)).map((m) => m.id));
    const { coders, codes } = layersOf(round, rd, moveIds);
    res.json({ coders, codes });
  });

  router.get('/rounds/:rid/diagrams/:did/review', (req, res) => {
    const target = roundDiagramFor(req, res);
    if (!target) return;
    const { round, rd } = target;
    const state = diagramState(rd);
    // Coding and removed diagrams never expose coders' codes.
    if (state !== 'review' && state !== 'finalized') {
      res.status(403).json({ error: 'review has not started' });
      return;
    }
    res.json(reviewOf(round, rd, currentSnapshot(db, live, rd.diagram_id)).review);
  });

  /** Action, and a blank consensus, carry no category or kind. */
  const categoryNeedsType = (c: { supportType: SupportType | null; category: string | null; subtype: string | null }) =>
    (c.supportType !== null && c.supportType !== 'action') || (c.category === null && c.subtype === null);
  const supportTypeSchema = z.enum(['action', 'question', 'other']);
  const consensusSchema = z
    .object({ supportType: supportTypeSchema.nullable(), category: z.string().nullable(), subtype: z.string().nullable() })
    .refine(categoryNeedsType);
  const finalizeSchema = z.object({
    codes: z.array(
      z.object({
        moveId: z.string().min(1), supportType: supportTypeSchema, category: z.string().nullable(),
        subtype: z.string().nullable(),
      }).refine(categoryNeedsType),
    ),
  });

  /** Consensus and finalize need the diagram in review; sends 409 otherwise. */
  function assertReview(res: Response, rd: RoundDiagramRow): boolean {
    if (diagramState(rd) === 'review') return true;
    res.status(409).json({ error: 'diagram is not in review', diagramId: rd.diagram_id });
    return false;
  }

  // Last change wins (spec 3.6); every change is logged with before/after.
  router.put('/rounds/:rid/diagrams/:did/consensus/:moveId', (req, res) => {
    const target = roundDiagramFor(req, res);
    if (!target) return;
    const { round, rd } = target;
    if (!assertReview(res, rd)) return;
    const parsed = consensusSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid request' });
      return;
    }
    const moveId = req.params.moveId;
    if (!movesOf(currentSnapshot(db, live, rd.diagram_id)).some((m) => m.id === moveId)) {
      res.status(404).json({ error: 'no such responsive move' });
      return;
    }
    const after = parsed.data;
    db.transaction(() => {
      const prev = db
        .prepare(
          `SELECT support_type AS supportType, category, subtype FROM consensus_codes
           WHERE round_id = ? AND diagram_id = ? AND move_id = ?`,
        )
        .get(round.id, rd.diagram_id, moveId) as
        | { supportType: SupportType | null; category: string | null; subtype: string | null } | undefined;
      upsertConsensus(round.id, rd.diagram_id, moveId, after, req.user!.id);
      writeRoundLog(db, round.id, rd.diagram_id, req.user!.id, 'consensus', {
        moveId, before: prev ?? null,
        after: { supportType: after.supportType, category: after.category, subtype: after.subtype },
      });
    })();
    live.notify(rd.diagram_id, 'review', { moveId });
    res.status(204).end();
  });

  function upsertConsensus(
    roundId: number, diagramId: number, moveId: string,
    c: { supportType: SupportType | null; category: string | null; subtype: string | null }, userId: number,
  ): void {
    db.prepare(
      `INSERT INTO consensus_codes (round_id, diagram_id, move_id, support_type, category, subtype, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (round_id, diagram_id, move_id) DO UPDATE SET
         support_type = excluded.support_type, category = excluded.category, subtype = excluded.subtype,
         updated_by = excluded.updated_by, updated_at = datetime('now')`,
    ).run(roundId, diagramId, moveId, c.supportType, c.category, c.subtype, userId);
  }

  // Finalize: the client resolves every move's final code (consensus, else
  // the agreed code, else Action) and sends them; the server writes them into
  // the master's moves as one labeled version (bypassing the lock: it is the
  // round's own write), records them as the consensus, and unlocks.
  router.post('/rounds/:rid/diagrams/:did/finalize', (req, res) => {
    const target = roundDiagramFor(req, res);
    if (!target) return;
    const { round, rd } = target;
    if (!assertReview(res, rd)) return;
    const parsed = finalizeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid request' });
      return;
    }
    const moveIds = new Set(movesOf(currentSnapshot(db, live, rd.diagram_id)).map((m) => m.id));
    // Codes for moves not in the diagram are ignored; a repeated move keeps its last code.
    const codes = [...new Map(parsed.data.codes.filter((c) => moveIds.has(c.moveId)).map((c) => [c.moveId, c]))
      .values()];
    // A null field deletes it, so Action (and a type with no kind) leaves no stale category or kind.
    const ops: Op[] = codes.map((c) => ({
      t: 'patch', c: 'elements', id: c.moveId,
      fields: { supportType: c.supportType, category: c.category, subtype: c.subtype },
    }));
    const versionId = live.applyAndSave(
      rd.diagram_id, `finalize:${req.user!.id}`, `finalize:${round.id}:${Date.now()}`, ops, req.user!,
      `${round.practice !== 0 ? 'Practice consensus' : 'Consensus'}: ${round.name}`,
    );
    db.transaction(() => {
      for (const c of codes) upsertConsensus(round.id, rd.diagram_id, c.moveId, c, req.user!.id);
      db.prepare(
        `UPDATE round_diagrams SET finalized_at = datetime('now'), finalized_version_id = ?,
           unlocked_by = NULL, unlocked_at = NULL
         WHERE round_id = ? AND diagram_id = ?`,
      ).run(versionId, round.id, rd.diagram_id);
      writeRoundLog(db, round.id, rd.diagram_id, req.user!.id, 'finalize', { versionId, codes });
    })();
    live.notify(rd.diagram_id, 'round', {});
    res.json({ versionId });
  });

  // Reopen: back to review (relocked; layers stay frozen because
  // review_started_at stays set), unless the diagram is now in another open round.
  router.post('/rounds/:rid/diagrams/:did/reopen', (req, res) => {
    const target = roundDiagramFor(req, res);
    if (!target) return;
    const { round, rd } = target;
    const diagramId = rd.diagram_id;
    const ok = mutate(res, () => {
      if (diagramState(rd) !== 'finalized') {
        throw new RoundError(409, { error: 'diagram is not finalized', diagramId });
      }
      const d = db.prepare('SELECT deleted_at, archived_at FROM diagrams WHERE id = ?').get(diagramId) as
        | { deleted_at: string | null; archived_at: string | null } | undefined;
      if (!d) throw new RoundError(404, { error: 'diagram not found', diagramId });
      if (d.archived_at !== null) throw new RoundError(400, { error: 'diagram is archived', diagramId });
      // An open round never holds a trashed or un-vetted diagram (the master
      // is unlocked after finalize, so either can have changed since).
      if (d.deleted_at !== null) throw new RoundError(400, { error: 'diagram is in the trash', diagramId });
      if (!isVetted(currentSnapshot(db, live, diagramId))) {
        throw new RoundError(400, { error: 'diagram is not vetted', diagramId });
      }
      const open = openRoundFor(db, diagramId);
      if (open) {
        throw new RoundError(409, { error: 'diagram is already in an open round', diagramId, roundName: open.roundName });
      }
      db.prepare('UPDATE round_diagrams SET finalized_at = NULL WHERE round_id = ? AND diagram_id = ?')
        .run(round.id, diagramId);
      writeRoundLog(db, round.id, diagramId, req.user!.id, 'reopen');
    }, { diagramId });
    if (!ok) return;
    live.notify(diagramId, 'round', {});
    res.status(204).end();
  });

  // Round export data (spec 3.9): every diagram whose review has started or
  // that is finalized. Coding and removed diagrams' codes are never exported;
  // permanently deleted diagrams are skipped.
  router.get('/rounds/:rid/export', (req, res) => {
    const round = roundForMember(req, res);
    if (!round) return;
    const rows = db
      .prepare(
        `SELECT rd.*, d.title FROM round_diagrams rd JOIN diagrams d ON d.id = rd.diagram_id
         WHERE rd.round_id = ? ORDER BY d.title COLLATE NOCASE, rd.diagram_id`,
      )
      .all(round.id) as (RoundDiagramRow & { title: string })[];
    const out: RoundExport = { round: { id: round.id, name: round.name, practice: round.practice !== 0 }, diagrams: [] };
    for (const rd of rows) {
      const state = diagramState(rd);
      if (state !== 'review' && state !== 'finalized') continue;
      const snapshot = currentSnapshot(db, live, rd.diagram_id) as LiveDoc;
      const { review, orphanCodes } = reviewOf(round, rd, snapshot);
      out.diagrams.push({ diagramId: rd.diagram_id, title: rd.title, snapshot, review, orphanCodes });
    }
    res.json(out);
  });

  return router;
}
