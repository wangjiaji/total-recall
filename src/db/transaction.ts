import type { ArchiveDatabase } from './database.ts';

/**
 * Opens one read-write transaction over every archive table.
 * A nested call joins the outer transaction because the table set matches,
 * so a cascade delete rolls back with the caller that invoked it.
 * The callback must not await non-Dexie promises; IndexedDB commits when no
 * request is pending.
 */
export function runArchiveTransaction<T>(
  db: ArchiveDatabase,
  work: () => Promise<T> | T,
): Promise<T> {
  return db.transaction('rw', db.tables, () => work());
}
