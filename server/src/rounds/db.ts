// Coding rounds: row types and shared queries (tables in ../db.ts SCHEMA).
import type { Db } from '../db.js';
import type { LiveRooms } from '../live.js';
import { unpackSnapshot } from '../snapshots.js';

export type SupportType = 'action' | 'question' | 'other';
export type DiagramRoundState = 'coding' | 'review' | 'finalized' | 'removed';

export type RoundAction =
  | 'create' | 'rename' | 'addDiagram' | 'removeDiagram' | 'addCoder' | 'removeCoder'
  | 'unlock' | 'relock' | 'submit' | 'unsubmit' | 'startReview' | 'backToCoding' | 'consensus' | 'finalize'
  | 'reopen' | 'delete' | 'checkChange';

export interface RoundRow {
  id: number;
  group_id: number;
  name: string;
  created_by: number;
  created_at: string;
  /** 1 = practice round: coders see each other's codes while coding. */
  practice: number;
  /** Set when the round was deleted (only allowed with no diagrams left). */
  deleted_at: string | null;
  deleted_by: number | null;
}

export interface RoundDiagramRow {
  round_id: number;
  diagram_id: number;
  added_at: string;
  removed_at: string | null;
  unlocked_by: number | null;
  unlocked_at: string | null;
  review_started_at: string | null;
  review_started_by: number | null;
  finalized_at: string | null;
  finalized_version_id: number | null;
  /** Fingerprints of the settled master (at join and each Relock); null on rows from before marks. */
  settled_json: string | null;
}

export interface RoundCoderRow {
  round_id: number;
  user_id: number;
  added_at: string;
  removed_at: string | null;
}

/** A diagram's state in one round, derived from its round_diagrams row. */
export function diagramState(
  row: Pick<RoundDiagramRow, 'removed_at' | 'finalized_at' | 'review_started_at'>,
): DiagramRoundState {
  if (row.removed_at !== null) return 'removed';
  if (row.finalized_at !== null) return 'finalized';
  if (row.review_started_at !== null) return 'review';
  return 'coding';
}

/** Open = coding or review. */
export function isOpenState(state: DiagramRoundState): state is 'coding' | 'review' {
  return state === 'coding' || state === 'review';
}

/** Whether a round coder counts as a coder for one diagram of the round:
 *  not removed, and added before that diagram's review started (a coder added
 *  or re-added later is left out of its review, agreement, and My coding). */
export function codesDiagram(
  coder: Pick<RoundCoderRow, 'added_at' | 'removed_at'>,
  diagram: Pick<RoundDiagramRow, 'review_started_at'>,
): boolean {
  if (coder.removed_at !== null) return false;
  return diagram.review_started_at === null || coder.added_at <= diagram.review_started_at;
}

/** The diagram's open round (at most one, enforced by round_diagrams_open). */
export function openRoundFor(db: Db, diagramId: number): {
  roundId: number; roundName: string; unlockedBy: number | null; unlockedAt: string | null;
  reviewStartedAt: string | null; practice: number;
} | null {
  const row = db
    .prepare(
      `SELECT r.id AS roundId, r.name AS roundName, r.practice AS practice, rd.unlocked_by AS unlockedBy,
              rd.unlocked_at AS unlockedAt, rd.review_started_at AS reviewStartedAt
       FROM round_diagrams rd JOIN coding_rounds r ON r.id = rd.round_id
       WHERE rd.diagram_id = ? AND rd.removed_at IS NULL AND rd.finalized_at IS NULL`,
    )
    .get(diagramId) as {
      roundId: number; roundName: string; unlockedBy: number | null; unlockedAt: string | null;
      reviewStartedAt: string | null; practice: number;
    } | undefined;
  return row ?? null;
}

export function writeRoundLog(
  db: Db, roundId: number, diagramId: number | null, userId: number | null, action: RoundAction,
  detail?: unknown,
): void {
  db.prepare(
    'INSERT INTO round_log (round_id, diagram_id, user_id, action, detail_json) VALUES (?, ?, ?, ?, ?)',
  ).run(roundId, diagramId, userId, action, detail === undefined ? null : JSON.stringify(detail));
}

/** The diagram's current document: the live doc if its room is open, else
 *  the unpacked current version. null for an unknown diagram. */
export function currentSnapshot(db: Db, live: LiveRooms, diagramId: number): unknown {
  const open = live.liveDoc(diagramId);
  if (open) return open.doc;
  const row = db
    .prepare(
      `SELECT v.snapshot_gz AS gz FROM diagrams d JOIN diagram_versions v ON v.id = d.current_version_id
       WHERE d.id = ?`,
    )
    .get(diagramId) as { gz: Buffer } | undefined;
  return row ? unpackSnapshot(row.gz) : null;
}

/** The diagram's current version id (the live room's, if open). */
export function currentVersionIdOf(db: Db, live: LiveRooms, diagramId: number): number | null {
  const open = live.liveDoc(diagramId);
  if (open) return open.currentVersionId;
  const row = db.prepare('SELECT current_version_id AS v FROM diagrams WHERE id = ?').get(diagramId) as
    | { v: number | null } | undefined;
  return row?.v ?? null;
}

/** Episode Status of a snapshot is 'vetted'. */
export function isVetted(snapshot: unknown): boolean {
  if (snapshot === null || typeof snapshot !== 'object') return false;
  const episode = (snapshot as { episode?: unknown }).episode;
  if (episode === null || typeof episode !== 'object') return false;
  return (episode as { status?: unknown }).status === 'vetted';
}

/** How many of the given moves one coder has coded (type question or other)
 *  in a round diagram. Codes on moves no longer in the diagram don't count. */
export function codedCount(
  db: Db, roundId: number, diagramId: number, userId: number, moveIds: ReadonlySet<string>,
): number {
  const rows = db
    .prepare(
      `SELECT move_id FROM coder_codes
       WHERE round_id = ? AND diagram_id = ? AND user_id = ? AND support_type IN ('question','other')`,
    )
    .all(roundId, diagramId, userId) as { move_id: string }[];
  return rows.filter((r) => moveIds.has(r.move_id)).length;
}

export function isSubmitted(db: Db, roundId: number, diagramId: number, userId: number): boolean {
  return db
    .prepare('SELECT 1 FROM coder_submissions WHERE round_id = ? AND diagram_id = ? AND user_id = ?')
    .get(roundId, diagramId, userId) !== undefined;
}
