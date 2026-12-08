import { randomUUID } from 'node:crypto';
import type { Db } from './db.js';

export type CategoryType = 'question' | 'other';

export interface CategoryRow {
  id: string; label: string; type: CategoryType; status: 'active' | 'retired'; position: number;
}

/** The id of the group's category with this label (ignoring case) and type,
 *  creating it at the end of the group's category order if there is none.
 *  Labels are unique per type, so a retired category is found, not duplicated.
 *  `onCreated` gets the new row, so callers can log it as an `addCategory`
 *  (same change log as categories added on purpose). */
export function ensureCategory(
  db: Db, groupId: number, type: CategoryType, label: string, onCreated?: (cat: CategoryRow) => void,
): string {
  const found = db
    .prepare('SELECT id FROM codebook_categories WHERE group_id = ? AND type = ? AND label = ? COLLATE NOCASE')
    .get(groupId, type, label) as { id: string } | undefined;
  if (found) return found.id;
  const id = randomUUID();
  db.prepare('INSERT INTO codebook_categories (group_id, id, label, type, position) VALUES (?, ?, ?, ?, ?)')
    .run(groupId, id, label, type, nextCategoryPosition(db, groupId));
  if (onCreated) {
    onCreated(db.prepare('SELECT id, label, type, status, position FROM codebook_categories WHERE group_id = ? AND id = ?')
      .get(groupId, id) as CategoryRow);
  }
  return id;
}

export function nextCategoryPosition(db: Db, groupId: number): number {
  return (db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM codebook_categories WHERE group_id = ?')
    .get(groupId) as { p: number }).p;
}
