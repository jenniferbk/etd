import { api } from './client';
import type { LiveDoc } from '../live/ops';

// Client mirror of the coding-rounds API (server/src/routes/rounds.ts).

export type SupportType = 'action' | 'question' | 'other';
export type DiagramRoundState = 'coding' | 'review' | 'finalized' | 'removed';
export interface RoundCoder { userId: number; displayName: string; removed: boolean }
export interface RoundDiagramCoder { userId: number; coded: number; submitted: boolean; uncheckedChanges: number }
export interface RoundDiagram {
  diagramId: number; title: string; state: DiagramRoundState; unlockedBy: string | null;
  totalMoves: number; coders: RoundDiagramCoder[];
}
export interface RoundSummary {
  id: number; name: string; createdAt: string; createdBy: string; coders: RoundCoder[]; diagrams: RoundDiagram[];
  /** Practice round: coders see each other's codes while coding. */
  practice: boolean;
}
export interface RoundContext {
  /** The diagram's open round. */
  current: {
    roundId: number; roundName: string; state: 'coding' | 'review'; locked: boolean; unlockedBy: string | null;
    isCoder: boolean; submitted: boolean; practice: boolean;
  } | null;
  lastFinalized: { roundId: number; roundName: string; finalizedAt: string; practice: boolean } | null;
  /** The diagram's current version, so one light poll detects unlock-to-fix edits. */
  currentVersionId: number;
  /** Archived: read-only until unarchived (absent from an older server). */
  archived?: boolean;
}
export interface LayerCode {
  moveId: string; supportType: SupportType; category: string | null; subtype: string | null; note: string; flagged: boolean;
}
export interface MyCodingItem {
  roundId: number; roundName: string; diagramId: number; title: string; state: 'coding' | 'review';
  coded: number; total: number; submitted: boolean; practice: boolean;
}
export interface ConsensusRow {
  moveId: string; supportType: SupportType | null; category: string | null; subtype: string | null;
  updatedBy: string; updatedAt: string;
}
export interface ReviewState {
  roundId: number; roundName: string; diagramId: number; state: 'review' | 'finalized';
  coders: { userId: number; displayName: string; removed: boolean; submitted: boolean }[];
  codes: (LayerCode & { userId: number })[];
  consensus: ConsensusRow[];
}
export interface RoundExport {
  round: { id: number; name: string; practice: boolean };
  diagrams: {
    diagramId: number; title: string; snapshot: LiveDoc; review: ReviewState;
    /** Codes on moves no longer in the diagram. */
    orphanCodes: (LayerCode & { userId: number })[];
  }[];
}
export interface NewRound { name: string; diagramIds: number[]; coderIds: number[]; practice?: boolean }
/** Every coder's layer for one diagram of a practice round (GET …/codes). */
export interface RoundCodes {
  coders: ReviewState['coders'];
  codes: (LayerCode & { userId: number })[];
}
export interface RoundCandidate { diagramId: number; title: string }

/** What counts as a change to a master element (server/src/rounds/changes.ts). */
export interface Fingerprint {
  text: string; label: string; image: boolean; speaker: string; contributor: string; time: string; kind: string; attached: string;
}
export type ChangeAspect = 'text' | 'speaker' | 'time' | 'kind' | 'attached';
/** One master change marked in the coder's copy; `code` is the coder's code on a removed move. */
export interface MasterChange {
  elementId: string;
  status: 'new' | 'changed' | 'removed';
  aspects: ChangeAspect[];
  before: Fingerprint | null;
  after: Fingerprint | null;
  code?: { supportType: SupportType; category: string | null; subtype: string | null };
}
/** A consensus pick; a null type is an explicit blank. */
export interface ConsensusCode { supportType: SupportType | null; category: string | null; subtype: string | null }
export interface FinalCode { moveId: string; supportType: SupportType; category: string | null; subtype: string | null }

const roundDiagram = (rid: number, did: number) => `/api/rounds/${rid}/diagrams/${did}`;
const move = (moveId: string) => encodeURIComponent(moveId);

export const listRounds = (gid: number) => api<RoundSummary[]>(`/api/groups/${gid}/rounds`);

export const roundCandidates = (gid: number) => api<RoundCandidate[]>(`/api/groups/${gid}/round-candidates`);

export const createRound = (gid: number, body: NewRound) =>
  api<RoundSummary>(`/api/groups/${gid}/rounds`, { method: 'POST', body });

export const renameRound = (rid: number, name: string) =>
  api<void>(`/api/rounds/${rid}`, { method: 'PATCH', body: { name } });

export const addRoundDiagram = (rid: number, did: number) =>
  api<void>(`/api/rounds/${rid}/diagrams`, { method: 'POST', body: { diagramId: did } });

export const removeRoundDiagram = (rid: number, did: number) =>
  api<void>(roundDiagram(rid, did), { method: 'DELETE' });

export const addRoundCoder = (rid: number, uid: number) =>
  api<void>(`/api/rounds/${rid}/coders`, { method: 'POST', body: { userId: uid } });

export const removeRoundCoder = (rid: number, uid: number) =>
  api<void>(`/api/rounds/${rid}/coders/${uid}`, { method: 'DELETE' });

export const unlockDiagram = (rid: number, did: number) =>
  api<void>(`${roundDiagram(rid, did)}/unlock`, { method: 'POST' });

export const relockDiagram = (rid: number, did: number) =>
  api<void>(`${roundDiagram(rid, did)}/relock`, { method: 'POST' });

export const getRoundContext = (did: number) => api<RoundContext>(`/api/diagrams/${did}/round`);

export const getMyCoding = (gid: number) => api<MyCodingItem[]>(`/api/groups/${gid}/my-coding`);

export const getMyCodes = (rid: number, did: number) => api<LayerCode[]>(`${roundDiagram(rid, did)}/my-codes`);

/** `coderId`: the user the codes belong to; the server refuses (401) when the
 *  session is someone else's. */
export const putMyCode = (rid: number, did: number, code: LayerCode, coderId?: number) => {
  const { moveId, supportType, category, subtype, note, flagged } = code;
  return api<void>(`${roundDiagram(rid, did)}/my-codes/${move(moveId)}`, {
    method: 'PUT', body: { supportType, category, subtype, note, flagged, coderId },
  });
};

export const submitDiagram = (rid: number, did: number) =>
  api<void>(`${roundDiagram(rid, did)}/submit`, { method: 'POST' });

export const unsubmitDiagram = (rid: number, did: number) =>
  api<void>(`${roundDiagram(rid, did)}/submit`, { method: 'DELETE' });

export const startReview = (rid: number, did: number) =>
  api<void>(`${roundDiagram(rid, did)}/review`, { method: 'POST' });

/** Back to coding: undoes Start review (codes kept; submissions and consensus picks cleared). */
export const backToCoding = (rid: number, did: number) =>
  api<void>(`${roundDiagram(rid, did)}/review`, { method: 'DELETE' });

/** Delete a round with no diagrams left in it (soft delete; its record stays). */
export const deleteRound = (rid: number) => api<void>(`/api/rounds/${rid}`, { method: 'DELETE' });

/** Practice rounds only: every coder's codes while coding. */
export const getRoundCodes = (rid: number, did: number) => api<RoundCodes>(`${roundDiagram(rid, did)}/codes`);
export const getChanges = (rid: number, did: number) =>
  api<{ changes: MasterChange[] }>(`${roundDiagram(rid, did)}/changes`);
export const checkChange = (rid: number, did: number, elementId: string, after: Fingerprint | null) =>
  api<void>(`${roundDiagram(rid, did)}/changes/${encodeURIComponent(elementId)}/check`, { method: 'POST', body: { after } });

export const getReview = (rid: number, did: number) => api<ReviewState>(`${roundDiagram(rid, did)}/review`);

export const putConsensus = (rid: number, did: number, moveId: string, code: ConsensusCode) => {
  const { supportType, category, subtype } = code;
  return api<void>(`${roundDiagram(rid, did)}/consensus/${move(moveId)}`, {
    method: 'PUT', body: { supportType, category, subtype },
  });
};

export const finalizeDiagram = (rid: number, did: number, codes: FinalCode[]) =>
  api<{ versionId: number }>(`${roundDiagram(rid, did)}/finalize`, { method: 'POST', body: { codes } });

export const reopenReview = (rid: number, did: number) =>
  api<void>(`${roundDiagram(rid, did)}/reopen`, { method: 'POST' });

export const getRoundExport = (rid: number) => api<RoundExport>(`/api/rounds/${rid}/export`);
