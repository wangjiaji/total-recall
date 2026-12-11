import Dexie, { type BulkError, type Table } from 'dexie';
import type { ArchiveCollision, ArchiveEntity, ArchiveV1 } from '../domain/archive.ts';
import { createArchiveLocalIndex } from '../domain/archive-plan.ts';
import type {
  ArchiveInsertOrigins,
  ArchiveInsertSet,
  ArchiveLocalIndex,
} from '../domain/archive-plan.ts';
import { MAX_WARNINGS } from '../domain/limits.ts';
import type {
  Conversation,
  ConversationTag,
  Message,
  Project,
  SavedItem,
  Tag,
} from '../domain/types.ts';
import type { ArchiveDatabase } from './database.ts';
import { runArchiveTransaction } from './transaction.ts';

export interface InsertArchiveEntitiesResult {
  status: 'inserted';
}

export interface RejectArchiveEntitiesResult {
  status: 'rejected';
  collisions: ArchiveCollision[];
  collisionsTruncated: boolean;
}

export type InsertArchiveResult = InsertArchiveEntitiesResult | RejectArchiveEntitiesResult;

export interface ArchiveEntityRows {
  conversations: Conversation[];
  messages: Message[];
  projects: Project[];
  tags: Tag[];
  conversationTags: ConversationTag[];
  savedItems: SavedItem[];
}

export function archiveEntityTables(db: ArchiveDatabase): Array<Table<unknown, string>> {
  return [db.conversations, db.messages, db.projects, db.tags, db.conversationTags, db.savedItems];
}

/** Records which table `addArchiveInserts` is writing, so a failure can name it. */
export interface ArchiveInsertProgress {
  entity?: ArchiveEntity;
}

/**
 * Loads primary keys plus the rows an archive can collide with.
 * Callers run this inside their own transaction so the plan and the write share one snapshot.
 */
export async function readArchiveLocalIndex(
  db: ArchiveDatabase,
  archive: ArchiveV1,
): Promise<ArchiveLocalIndex> {
  const messagePairs = uniquePairs(
    archive.messages.map((message) => [message.conversationId, message.sequence] as const),
  );
  const joinPairs = uniquePairs(
    archive.conversationTags.map((join) => [join.conversationId, join.tagId] as const),
  );
  const [
    conversationIds,
    messageIds,
    projectIds,
    tagIds,
    conversationTagIds,
    savedItemIds,
    conversationsById,
    messagesById,
    projectsById,
    tagsById,
    conversationTagsById,
    savedItemsById,
    conversationsByKey,
    tagsByName,
    messagesByPair,
    joinsByPair,
  ] = await Promise.all([
    primaryKeyIds(db.conversations),
    primaryKeyIds(db.messages),
    primaryKeyIds(db.projects),
    primaryKeyIds(db.tags),
    primaryKeyIds(db.conversationTags),
    primaryKeyIds(db.savedItems),
    rowsById(
      db.conversations,
      archive.conversations.map((row) => row.id),
    ),
    rowsById(
      db.messages,
      archive.messages.map((row) => row.id),
    ),
    rowsById(
      db.projects,
      archive.projects.map((row) => row.id),
    ),
    rowsById(
      db.tags,
      archive.tags.map((row) => row.id),
    ),
    rowsById(
      db.conversationTags,
      archive.conversationTags.map((row) => row.id),
    ),
    rowsById(
      db.savedItems,
      archive.savedItems.map((row) => row.id),
    ),
    rowsByStrings(
      archive.conversations.map((row) => row.sourceKey),
      (keys) => db.conversations.where('sourceKey').anyOf(keys).toArray(),
    ),
    rowsByStrings(
      archive.tags.map((row) => row.normalizedName),
      (keys) => db.tags.where('normalizedName').anyOf(keys).toArray(),
    ),
    rowsByPairs(messagePairs, (keys) =>
      db.messages.where('[conversationId+sequence]').anyOf(keys).toArray(),
    ),
    rowsByPairs(joinPairs, (keys) =>
      db.conversationTags.where('[conversationId+tagId]').anyOf(keys).toArray(),
    ),
  ]);

  return createArchiveLocalIndex({
    ids: {
      conversations: conversationIds,
      messages: messageIds,
      projects: projectIds,
      tags: tagIds,
      conversationTags: conversationTagIds,
      savedItems: savedItemIds,
    },
    conversations: mergeById(conversationsById, conversationsByKey),
    messages: mergeById(messagesById, messagesByPair),
    projects: projectsById,
    tags: mergeById(tagsById, tagsByName),
    conversationTags: mergeById(conversationTagsById, joinsByPair),
    savedItems: savedItemsById,
  });
}

export async function readAllArchiveEntities(db: ArchiveDatabase): Promise<ArchiveEntityRows> {
  return db.transaction('r', archiveEntityTables(db), async () => {
    const [conversations, messages, projects, tags, conversationTags, savedItems] =
      await Promise.all([
        db.conversations.toArray(),
        db.messages.toArray(),
        db.projects.toArray(),
        db.tags.toArray(),
        db.conversationTags.toArray(),
        db.savedItems.toArray(),
      ]);
    return { conversations, messages, projects, tags, conversationTags, savedItems };
  });
}

/** Inserts only the plan's new rows. A constraint failure aborts the surrounding transaction. */
export async function addArchiveInserts(
  db: ArchiveDatabase,
  inserts: ArchiveInsertSet,
  progress: ArchiveInsertProgress = {},
): Promise<void> {
  if (inserts.projects.length > 0) {
    progress.entity = 'projects';
    await db.projects.bulkAdd(inserts.projects);
  }
  if (inserts.tags.length > 0) {
    progress.entity = 'tags';
    await db.tags.bulkAdd(inserts.tags);
  }
  if (inserts.conversations.length > 0) {
    progress.entity = 'conversations';
    await db.conversations.bulkAdd(inserts.conversations);
  }
  if (inserts.messages.length > 0) {
    progress.entity = 'messages';
    await db.messages.bulkAdd(inserts.messages);
  }
  if (inserts.conversationTags.length > 0) {
    progress.entity = 'conversationTags';
    await db.conversationTags.bulkAdd(inserts.conversationTags);
  }
  if (inserts.savedItems.length > 0) {
    progress.entity = 'savedItems';
    await db.savedItems.bulkAdd(inserts.savedItems);
  }
}

/**
 * Inserts a prepared set in one transaction. Without `origins`, a collision's `id` and
 * `recordIndex` refer to the row and its position in `inserts`.
 */
export async function insertArchiveEntities(
  db: ArchiveDatabase,
  inserts: ArchiveInsertSet,
  origins?: ArchiveInsertOrigins,
): Promise<InsertArchiveResult> {
  const progress: ArchiveInsertProgress = {};
  try {
    await runArchiveTransaction(db, () => addArchiveInserts(db, inserts, progress));
    return { status: 'inserted' };
  } catch (error) {
    const rejected = constraintRejection(error, inserts, progress, origins);
    if (rejected) return { status: 'rejected', ...rejected };
    throw error;
  }
}

export function constraintRejection(
  error: unknown,
  inserts: ArchiveInsertSet,
  progress: ArchiveInsertProgress,
  origins?: ArchiveInsertOrigins,
): { collisions: ArchiveCollision[]; collisionsTruncated: boolean } | undefined {
  const entity = progress.entity;
  if (entity === undefined) return undefined;
  if (isBulkError(error)) {
    const failures = Object.values(error.failuresByPos);
    if (failures.length === 0 || !failures.every((failure) => isConstraintError(failure)))
      return undefined;
    return collisionsForBulkError(error, entity, inserts, origins);
  }
  if (isConstraintError(error)) {
    return {
      collisions: [collisionAt(entity, 0, inserts, origins)],
      collisionsTruncated: false,
    };
  }
  return undefined;
}

function collisionsForBulkError(
  error: BulkError,
  entity: ArchiveEntity,
  inserts: ArchiveInsertSet,
  origins: ArchiveInsertOrigins | undefined,
): { collisions: ArchiveCollision[]; collisionsTruncated: boolean } {
  const collisions: ArchiveCollision[] = [];
  let collisionsTruncated = false;
  for (const pos of Object.keys(error.failuresByPos)) {
    const position = Number(pos);
    const collision = collisionAt(
      entity,
      Number.isInteger(position) ? position : 0,
      inserts,
      origins,
    );
    if (collisions.length < MAX_WARNINGS) collisions.push(collision);
    else collisionsTruncated = true;
  }
  if (collisions.length === 0) collisions.push(collisionAt(entity, 0, inserts, origins));
  return { collisions, collisionsTruncated };
}

function collisionAt(
  entity: ArchiveEntity,
  position: number,
  inserts: ArchiveInsertSet,
  origins: ArchiveInsertOrigins | undefined,
): ArchiveCollision {
  const id = inserts[entity][position]?.id ?? inserts[entity][0]?.id ?? '';
  const origin = origins?.[entity].get(id);
  return {
    code: 'unique-key-collision',
    entity,
    id: origin?.id ?? id,
    recordIndex: origin?.recordIndex ?? position,
  };
}

function isBulkError(error: unknown): error is BulkError {
  return error instanceof Dexie.BulkError;
}

function isConstraintError(error: unknown): error is Error {
  return error instanceof Error && error.name === Dexie.errnames.Constraint;
}

async function primaryKeyIds<T>(table: Table<T, string>): Promise<string[]> {
  const keys = await table.toCollection().primaryKeys();
  const ids: string[] = [];
  for (const key of keys) {
    if (typeof key === 'string') ids.push(key);
  }
  return ids;
}

async function rowsById<T>(table: Table<T, string>, ids: readonly string[]): Promise<T[]> {
  const unique = uniqueStrings(ids);
  if (unique.length === 0) return [];
  const rows = await table.bulkGet(unique);
  return rows.filter((row): row is T => row !== undefined);
}

async function rowsByStrings<T>(
  keys: readonly string[],
  query: (keys: string[]) => Promise<T[]>,
): Promise<T[]> {
  const unique = uniqueStrings(keys);
  if (unique.length === 0) return [];
  return query(unique);
}

async function rowsByPairs<T>(
  keys: ReadonlyArray<readonly [string, string | number]>,
  query: (keys: Array<[string, string | number]>) => Promise<T[]>,
): Promise<T[]> {
  if (keys.length === 0) return [];
  return query(keys.map((key) => [key[0], key[1]]));
}

function mergeById<T extends { id: string }>(first: readonly T[], second: readonly T[]): T[] {
  const merged = new Map<string, T>();
  for (const row of first) merged.set(row.id, row);
  for (const row of second) merged.set(row.id, row);
  return [...merged.values()];
}

function uniqueStrings(values: readonly string[]): string[] {
  return [...new Set(values)];
}

function uniquePairs(
  pairs: ReadonlyArray<readonly [string, string | number]>,
): Array<[string, string | number]> {
  const seen = new Set<string>();
  const unique: Array<[string, string | number]> = [];
  for (const pair of pairs) {
    const key = `${pair[0]}\u0000${String(pair[1])}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push([pair[0], pair[1]]);
  }
  return unique;
}
