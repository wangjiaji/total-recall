import Dexie, { type ObservabilitySet } from 'dexie';
import { ARCHIVE_DATABASE_NAME } from '../../db/database.ts';

const ARCHIVE_TABLES = [
  'conversations',
  'messages',
  'projects',
  'tags',
  'conversationTags',
  'savedItems',
] as const;

/**
 * True when a Dexie `storagemutated` set touches a table the open library reloads.
 * Keys look like `idb://total-recall/conversations/`, `.../conversations/:dels`,
 * and `.../conversations/sourceKey`. The third segment is an index name.
 * `all` is the back-forward-cache `pageshow` signal.
 */
export function archiveSnapshotChanged(dbName: string, parts: ObservabilitySet): boolean {
  for (const key of Object.keys(parts)) {
    if (key === 'all') return true;
    for (const table of ARCHIVE_TABLES) {
      if (key.startsWith(`idb://${dbName}/${table}/`)) return true;
    }
  }
  return false;
}

export function watchLibraryArchive(onChange: () => void): () => void {
  return watchArchiveChanges(ARCHIVE_DATABASE_NAME, onChange);
}

export function watchArchiveChanges(dbName: string, onChange: () => void): () => void {
  const listener = (parts: ObservabilitySet): void => {
    if (archiveSnapshotChanged(dbName, parts)) onChange();
  };
  Dexie.on('storagemutated', listener);
  return () => {
    Dexie.on('storagemutated').unsubscribe(listener);
  };
}
