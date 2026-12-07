import { randomUUID } from 'node:crypto';
import type { Db } from './db.js';

export type CategoryType = 'question' | 'other';

/** The id of the group's category with this label (ignoring case) and type,
 *  creating it at the end of the group's category order if there is none.
 *  Labels are unique per type, so a retired category is found, not duplicated. */
export function ensureCategory(db: Db, groupId: number, type: CategoryType, label: string): string {
  const found = db
    .prepare('SELECT id FROM codebook_categories WHERE group_id = ? AND type = ? AND label = ? COLLATE NOCASE')
    .get(groupId, type, label) as { id: string } | undefined;
  if (found) return found.id;
  const id = randomUUID();
  db.prepare('INSERT INTO codebook_categories (group_id, id, label, type, position) VALUES (?, ?, ?, ?, ?)')
    .run(groupId, id, label, type, nextCategoryPosition(db, groupId));
  return id;
}

export function nextCategoryPosition(db: Db, groupId: number): number {
  return (db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM codebook_categories WHERE group_id = ?')
    .get(groupId) as { p: number }).p;
}
