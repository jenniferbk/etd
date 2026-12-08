// Coding rounds: starting and changing rounds, round context for a diagram,
// My coding, and each coder's private layer with per-diagram Submit. Any group
// member can do every round action; every action is written to round_log. See
// the phase 2 plan's shared contract.
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireAuth } from '../auth.js';
import { getRole } from '../access.js';
import type { Db } from '../db.js';
import type { LiveRooms } from '../live.js';
import { movesOf } from '../rounds/moves.js';
import {
  codedCount, codesDiagram, currentSnapshot, currentVersionIdOf, diagramState, isOpenState,
  isSubmitted, isVetted, openRoundFor, writeRoundLog,
  type DiagramRoundState, type RoundCoderRow, type RoundDiagramRow, type RoundRow, type SupportType,
} from '../rounds/db.js';

interface RoundCoder { userId: number; displayName: string; removed: boolean }
interface RoundDiagramCoder { userId: number; coded: number; submitted: boolean }
interface RoundDiagram {
  diagramId: number; title: string; state: DiagramRoundState; unlockedBy: string | null; totalMoves: number;
  coders: RoundDiagramCoder[];
}
interface RoundSummary {
  id: number; name: string; createdAt: string; createdBy: string; coders: RoundCoder[]; diagrams: RoundDiagram[];
}
interface MyCodingItem {
  roundId: number; roundName: string; diagramId: number; title: string; state: 'coding' | 'review';
  coded: number; total: number; submitted: boolean;
}
interface LayerCode {
  moveId: string; supportType: SupportType; category: string | null; subtype: string | null; note: string;
  flagged: boolean;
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
    if (!round) {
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
    const d = db.prepare('SELECT group_id, deleted_at FROM diagrams WHERE id = ?').get(diagramId) as
      | { group_id: number; deleted_at: string | null } | undefined;
    if (!d || d.group_id !== groupId) {
      throw new RoundError(400, { error: 'diagram is not in this group', diagramId });
    }
    if (d.deleted_at !== null) throw new RoundError(400, { error: 'diagram is in the trash', diagramId });
    if (!isVetted(currentSnapshot(db, live, diagramId))) {
      throw new RoundError(400, { error: 'diagram is not vetted', diagramId });
    }
    const open = openRoundFor(db, diagramId);
    if (open) {
      throw new RoundError(409, { error: 'diagram is already in an open round', diagramId, roundName: open.roundName });
    }
  }

  function assertCoderEligible(groupId: number, userId: number): void {
    if (getRole(db, userId, groupId) === null) {
      throw new RoundError(400, { error: 'coder is not a member of this group', userId });
    }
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
          })),
        };
      }),
    };
  }

  router.get('/groups/:gid/rounds', (req, res) => {
    const groupId = groupForMember(req, res);
    if (groupId === null) return;
    const rounds = db
      .prepare('SELECT * FROM coding_rounds WHERE group_id = ? ORDER BY created_at DESC, id DESC')
      .all(groupId) as RoundRow[];
    res.json(rounds.map(summaryOf));
  });

  router.get('/groups/:gid/round-candidates', (req, res) => {
    const groupId = groupForMember(req, res);
    if (groupId === null) return;
    const rows = db
      .prepare(
        `SELECT d.id AS diagramId, d.title FROM diagrams d
         WHERE d.group_id = ? AND d.deleted_at IS NULL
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
    const parsed = z.object({ name: nameSchema, diagramIds: idList, coderIds: idList }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid request' });
      return;
    }
    const diagramIds = [...new Set(parsed.data.diagramIds)];
    const coderIds = [...new Set(parsed.data.coderIds)];
    let roundId = 0;
    const ok = mutate(res, () => {
      for (const id of diagramIds) assertDiagramEligible(groupId, id);
      for (const id of coderIds) assertCoderEligible(groupId, id);
      roundId = Number(
        db.prepare('INSERT INTO coding_rounds (group_id, name, created_by) VALUES (?, ?, ?)')
          .run(groupId, parsed.data.name, req.user!.id).lastInsertRowid,
      );
      const addDiagram = db.prepare('INSERT INTO round_diagrams (round_id, diagram_id) VALUES (?, ?)');
      for (const id of diagramIds) addDiagram.run(roundId, id);
      const addCoder = db.prepare('INSERT INTO round_coders (round_id, user_id) VALUES (?, ?)');
      for (const id of coderIds) addCoder.run(roundId, id);
      writeRoundLog(db, roundId, null, req.user!.id, 'create', { name: parsed.data.name, diagramIds, coderIds });
    });
    if (!ok) return;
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
      writeRoundLog(db, round.id, diagramId, req.user!.id, 'addDiagram', { readded: existing !== undefined });
    }, { diagramId });
    if (ok) res.status(204).end();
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
    if (ok) res.status(204).end();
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
    if (ok) res.status(204).end();
  });

  router.get('/diagrams/:id/round', (req, res) => {
    const diagramId = intParam(req.params.id);
    if (diagramId === null) {
      res.status(400).json({ error: 'invalid diagram id' });
      return;
    }
    const d = db.prepare('SELECT group_id FROM diagrams WHERE id = ?').get(diagramId) as
      | { group_id: number } | undefined;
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
      };
    }
    const lastFinalized = db
      .prepare(
        `SELECT r.id AS roundId, r.name AS roundName, rd.finalized_at AS finalizedAt
         FROM round_diagrams rd JOIN coding_rounds r ON r.id = rd.round_id
         WHERE rd.diagram_id = ? AND rd.removed_at IS NULL AND rd.finalized_at IS NOT NULL
         ORDER BY rd.finalized_at DESC, rd.round_id DESC LIMIT 1`,
      )
      .get(diagramId) as { roundId: number; roundName: string; finalizedAt: string } | undefined;
    res.json({ current, lastFinalized: lastFinalized ?? null, currentVersionId: currentVersionIdOf(db, live, diagramId) });
  });

  // Coder layers (spec 3.5): each coder reads and writes only their own codes
  // for a diagram, and submits per diagram. Before a diagram's review starts
  // nobody else, group or site admins included, can read a coder's layer.

  /** The round diagram from :rid/:did when the caller is an active coder of
   *  the round; else sends 400/403/404. */
  function layerFor(req: Request, res: Response): { round: RoundRow; rd: RoundDiagramRow } | null {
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
        `SELECT r.id AS roundId, r.name AS roundName, d.title, rd.*,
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
      });
    }
    res.json(items);
  });

  return router;
}
