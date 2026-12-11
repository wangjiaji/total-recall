import { describe, expect, it } from 'vitest';
import type { ObservabilitySet } from 'dexie';
import { archiveSnapshotChanged } from '../../../src/features/library/watch-archive.ts';

const dbName = 'total-recall';

function parts(...keys: string[]): ObservabilitySet {
  // The matcher only reads keys. IntervalTree values are unused.
  return Object.fromEntries(keys.map((key) => [key, { d: 0 }]));
}

describe('archiveSnapshotChanged', () => {
  it('matches archive table keys and the pageshow key', () => {
    expect(archiveSnapshotChanged(dbName, parts(`idb://${dbName}/conversations/`))).toBe(true);
    expect(archiveSnapshotChanged(dbName, parts(`idb://${dbName}/conversations/:dels`))).toBe(true);
    expect(archiveSnapshotChanged(dbName, parts(`idb://${dbName}/conversations/sourceKey`))).toBe(
      true,
    );
    expect(archiveSnapshotChanged(dbName, parts('all'))).toBe(true);
  });

  it('ignores settings and a database name that only extends this one', () => {
    expect(archiveSnapshotChanged(dbName, parts(`idb://${dbName}/settings/`))).toBe(false);
    expect(archiveSnapshotChanged(dbName, parts(`idb://${dbName}/importJobs/`))).toBe(false);
    expect(archiveSnapshotChanged(dbName, parts(`idb://${dbName}-other/conversations/`))).toBe(
      false,
    );
    expect(archiveSnapshotChanged(dbName, parts())).toBe(false);
  });
});
