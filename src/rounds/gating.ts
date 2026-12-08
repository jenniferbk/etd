// What each edit entry point offers under the open diagram's permissions
// (spec §3.4–§3.5). Pure, so the rules are tested apart from the components.
import type { DataColumnKey } from '../data/types';
import type { Permissions } from './modes';

/** Title on the episode Status control while the diagram is in an open round. */
export const STATUS_LOCKED_TITLE = 'Status stays vetted while the diagram is in a coding round.';

export interface ContextMenuItems {
  /** Show in Data view: changes nothing. */
  showInData: boolean;
  /** Everything that changes content: Duplicate, Delete, contributor,
   *  counterclaim, arrowhead, container, convert. */
  edit: boolean;
  /** Code move… */
  codeMove: boolean;
  /** Layout-only items: Bring to Front / Send to Back, Straighten. */
  layout: boolean;
}

/** The canvas right-click menu's item groups under these permissions. */
export function contextMenuItemsFor(p: Permissions): ContextMenuItems {
  return { showInData: true, edit: p.content, codeMove: p.codes, layout: p.layout };
}

const CODE_COLUMNS: ReadonlySet<DataColumnKey> = new Set([
  'untyped_type', 'untyped_category', 'untyped_kind',
  'question_category', 'question_kind', 'other_category', 'other_kind',
]);
// Episode fields other than Status stay editable on a locked master, like
// analytic notes (spec §3.4), and closed in coding mode, so they follow `notes`.
const EPISODE_COLUMNS: ReadonlySet<DataColumnKey> = new Set(['episode', 'clip', 'sgwc', 'discipline']);

/** Whether edits in a Data view column may be made under these permissions.
 *  Every column not named here is diagram content. */
export function dataCellEditable(key: DataColumnKey, p: Permissions): boolean {
  if (key === 'status') return p.status;
  if (CODE_COLUMNS.has(key)) return p.codes;
  if (EPISODE_COLUMNS.has(key)) return p.notes;
  return p.content;
}
