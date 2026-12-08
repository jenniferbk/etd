// Jumps between a Data view row and its element on the diagram (coding-rounds spec §5).
import type { DataColumnKey, DataRow, MoveSlot } from './types';

/** Below this zoom, "Show on diagram" zooms the canvas to 100% so the element can be read. */
export const READABLE_ZOOM = 0.8;

export function readableZoom(zoom: number): number {
  return zoom >= READABLE_ZOOM ? zoom : 1;
}

/** The move slot a column belongs to, or null for a component/episode column. */
function slotOf(col: DataColumnKey): MoveSlot | null {
  if (col.startsWith('untyped_') || col === 'move_id_untyped') return 'untyped';
  if (col.startsWith('question_') || col === 'move_id_question') return 'question';
  if (col.startsWith('other_') || col === 'move_id_other') return 'other';
  return null;
}

const firstMove = (row: DataRow) => row.untyped ?? row.question ?? row.other;

/** The element a cell stands for: a move cell → that move; any other cell →
 *  the row's component, or the row's first move when the group is unlinked. */
export function elementForCell(row: DataRow, col: DataColumnKey): string | null {
  const slot = slotOf(col);
  const move = slot ? row[slot] : undefined;
  if (move) return move.id;
  return row.group.component?.id ?? firstMove(row)?.id ?? null;
}

/** The row to show for an element: a move's own row, a component's first row
 *  (a folded qualifier counts as its component), or -1 when it has no row. */
export function rowIndexForElement(rows: DataRow[], elementId: string): number {
  return rows.findIndex((r) => {
    if (r.untyped?.id === elementId || r.question?.id === elementId || r.other?.id === elementId) return true;
    const c = r.group.component;
    return r.firstOfGroup && c !== null && (c.id === elementId || c.qualifierIds.includes(elementId));
  });
}
