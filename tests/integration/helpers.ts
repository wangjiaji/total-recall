import { afterEach } from 'vitest';
import { ArchiveDatabase } from '../../src/db/database.ts';

const opened: ArchiveDatabase[] = [];

afterEach(async () => {
  const databases = opened.splice(0);
  await Promise.all(databases.map(async (db) => db.delete()));
});

export function createTestDatabase(
  name = `total-recall-test-${crypto.randomUUID()}`,
): ArchiveDatabase {
  const db = new ArchiveDatabase(name);
  opened.push(db);
  return db;
}
