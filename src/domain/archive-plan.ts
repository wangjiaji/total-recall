import {
  conversationBusinessKey,
  conversationTagBusinessKey,
  emptyArchiveCounts,
  entitiesEqual,
  isCanonicalUuid,
  messageBusinessKey,
  tagBusinessKey,
} from './archive.ts';
import type { ArchiveCollision, ArchiveCounts, ArchiveEntity, ArchiveV1 } from './archive.ts';
import { MAX_WARNINGS } from './limits.ts';
import type { Conversation, ConversationTag, Message, Project, SavedItem, Tag } from './types.ts';

const ID_ALLOCATION_ATTEMPTS = 8;

export interface ArchiveInsertSet {
  conversations: Conversation[];
  messages: Message[];
  projects: Project[];
  tags: Tag[];
  conversationTags: ConversationTag[];
  savedItems: SavedItem[];
}

/** Where an inserted row came from in the archive file. */
export interface ArchiveRecordOrigin {
  id: string;
  recordIndex: number;
}

/** Per entity, keyed by the id the row is inserted under. */
export type ArchiveInsertOrigins = Record<ArchiveEntity, ReadonlyMap<string, ArchiveRecordOrigin>>;

export interface ArchivePlan {
  inserts: ArchiveInsertSet;
  origins: ArchiveInsertOrigins;
  skips: ArchiveCounts;
  remapped: ArchiveCounts;
  collisions: ArchiveCollision[];
  collisionsTruncated: boolean;
}

export interface ArchiveLocalIndex {
  ids: Record<ArchiveEntity, ReadonlySet<string>>;
  conversations: ReadonlyMap<string, Conversation>;
  messages: ReadonlyMap<string, Message>;
  projects: ReadonlyMap<string, Project>;
  tags: ReadonlyMap<string, Tag>;
  conversationTags: ReadonlyMap<string, ConversationTag>;
  savedItems: ReadonlyMap<string, SavedItem>;
  conversationIdBySourceKey: ReadonlyMap<string, string>;
  messageIdByKey: ReadonlyMap<string, string>;
  tagIdByNormalizedName: ReadonlyMap<string, string>;
  conversationTagIdByKey: ReadonlyMap<string, string>;
}

export interface PlanArchiveImportOptions {
  onIdCollision: 'reject' | 'remap';
  createId: () => string;
  maxCollisions?: number;
}

export function createArchiveLocalIndex(input: {
  ids?: Partial<Record<ArchiveEntity, Iterable<string>>>;
  conversations?: readonly Conversation[];
  messages?: readonly Message[];
  projects?: readonly Project[];
  tags?: readonly Tag[];
  conversationTags?: readonly ConversationTag[];
  savedItems?: readonly SavedItem[];
}): ArchiveLocalIndex {
  const conversations = input.conversations ?? [];
  const messages = input.messages ?? [];
  const projects = input.projects ?? [];
  const tags = input.tags ?? [];
  const conversationTags = input.conversationTags ?? [];
  const savedItems = input.savedItems ?? [];
  return {
    ids: {
      conversations: idSet(input.ids?.conversations, conversations),
      messages: idSet(input.ids?.messages, messages),
      projects: idSet(input.ids?.projects, projects),
      tags: idSet(input.ids?.tags, tags),
      conversationTags: idSet(input.ids?.conversationTags, conversationTags),
      savedItems: idSet(input.ids?.savedItems, savedItems),
    },
    conversations: byId(conversations),
    messages: byId(messages),
    projects: byId(projects),
    tags: byId(tags),
    conversationTags: byId(conversationTags),
    savedItems: byId(savedItems),
    conversationIdBySourceKey: keyMap(conversations, (row) => row.sourceKey),
    messageIdByKey: keyMap(messages, (row) => messageBusinessKey(row)),
    tagIdByNormalizedName: keyMap(tags, (row) => row.normalizedName),
    conversationTagIdByKey: keyMap(conversationTags, (row) => conversationTagBusinessKey(row)),
  };
}

export function planArchiveImport(
  local: ArchiveLocalIndex,
  archive: ArchiveV1,
  options: PlanArchiveImportOptions,
): ArchivePlan {
  const maxCollisions = options.maxCollisions ?? MAX_WARNINGS;
  const collisions: ArchiveCollision[] = [];
  let collisionsTruncated = false;
  const pushCollision = (collision: ArchiveCollision): void => {
    if (collisions.length < maxCollisions) collisions.push(collision);
    else collisionsTruncated = true;
  };

  const inserts: ArchiveInsertSet = {
    conversations: [],
    messages: [],
    projects: [],
    tags: [],
    conversationTags: [],
    savedItems: [],
  };
  const skips = emptyArchiveCounts();
  const remapped = emptyArchiveCounts();
  const takenIds = collectTakenIds(local, archive);
  const origins: Record<ArchiveEntity, Map<string, ArchiveRecordOrigin>> = {
    conversations: new Map(),
    messages: new Map(),
    projects: new Map(),
    tags: new Map(),
    conversationTags: new Map(),
    savedItems: new Map(),
  };
  const projectIds = new Map<string, string>();
  const tagIds = new Map<string, string>();
  const conversationIds = new Map<string, string>();
  const messageIds = new Map<string, string>();

  const allocateId = (): string | undefined => {
    for (let attempt = 0; attempt < ID_ALLOCATION_ATTEMPTS; attempt += 1) {
      const id = options.createId();
      if (!isCanonicalUuid(id) || takenIds.has(id)) continue;
      takenIds.add(id);
      return id;
    }
    return undefined;
  };

  consider({
    entity: 'projects',
    records: archive.projects,
    localById: local.projects,
    rewrite: (record) => record,
    remappable: false,
    insert: (record) => {
      inserts.projects.push(record);
    },
    remember: (from, to) => {
      projectIds.set(from, to);
    },
    skips,
    remapped,
    onIdCollision: options.onIdCollision,
    allocateId,
    pushCollision,
    localIds: local.ids.projects,
    origins: origins.projects,
  });
  consider({
    entity: 'tags',
    records: archive.tags,
    localById: local.tags,
    rewrite: (record) => record,
    businessKey: tagBusinessKey,
    localKeys: local.tagIdByNormalizedName,
    insertedKeys: new Map(),
    remappable: false,
    insert: (record) => {
      inserts.tags.push(record);
    },
    remember: (from, to) => {
      tagIds.set(from, to);
    },
    skips,
    remapped,
    onIdCollision: options.onIdCollision,
    allocateId,
    pushCollision,
    localIds: local.ids.tags,
    origins: origins.tags,
  });
  consider({
    entity: 'conversations',
    records: archive.conversations,
    localById: local.conversations,
    rewrite: (record) => rewriteConversation(record, projectIds),
    businessKey: conversationBusinessKey,
    localKeys: local.conversationIdBySourceKey,
    insertedKeys: new Map(),
    remappable: true,
    insert: (record) => {
      inserts.conversations.push(record);
    },
    remember: (from, to) => {
      conversationIds.set(from, to);
    },
    skips,
    remapped,
    onIdCollision: options.onIdCollision,
    allocateId,
    pushCollision,
    localIds: local.ids.conversations,
    origins: origins.conversations,
  });
  consider({
    entity: 'messages',
    records: archive.messages,
    localById: local.messages,
    rewrite: (record) => rewriteMessage(record, conversationIds),
    businessKey: messageBusinessKey,
    localKeys: local.messageIdByKey,
    insertedKeys: new Map(),
    remappable: true,
    insert: (record) => {
      inserts.messages.push(record);
    },
    remember: (from, to) => {
      messageIds.set(from, to);
    },
    skips,
    remapped,
    onIdCollision: options.onIdCollision,
    allocateId,
    pushCollision,
    localIds: local.ids.messages,
    origins: origins.messages,
  });
  consider({
    entity: 'conversationTags',
    records: archive.conversationTags,
    localById: local.conversationTags,
    rewrite: (record) => rewriteConversationTag(record, conversationIds, tagIds),
    businessKey: conversationTagBusinessKey,
    localKeys: local.conversationTagIdByKey,
    insertedKeys: new Map(),
    remappable: true,
    insert: (record) => {
      inserts.conversationTags.push(record);
    },
    skips,
    remapped,
    onIdCollision: options.onIdCollision,
    allocateId,
    pushCollision,
    localIds: local.ids.conversationTags,
    origins: origins.conversationTags,
  });
  consider({
    entity: 'savedItems',
    records: archive.savedItems,
    localById: local.savedItems,
    rewrite: (record) => rewriteSavedItem(record, conversationIds, messageIds),
    remappable: false,
    insert: (record) => {
      inserts.savedItems.push(record);
    },
    skips,
    remapped,
    onIdCollision: options.onIdCollision,
    allocateId,
    pushCollision,
    localIds: local.ids.savedItems,
    origins: origins.savedItems,
  });

  recheckUniqueKeys(inserts, local, pushCollision, origins);

  return { inserts, origins, skips, remapped, collisions, collisionsTruncated };
}

interface ConsiderArgs<T extends { id: string }> {
  entity: ArchiveEntity;
  records: readonly T[];
  localById: ReadonlyMap<string, T>;
  rewrite: (record: T) => T;
  businessKey?: (record: T) => string;
  localKeys?: ReadonlyMap<string, string>;
  insertedKeys?: Map<string, string>;
  remappable: boolean;
  insert: (record: T) => void;
  remember?: (from: string, to: string) => void;
  skips: ArchiveCounts;
  remapped: ArchiveCounts;
  onIdCollision: 'reject' | 'remap';
  allocateId: () => string | undefined;
  pushCollision: (collision: ArchiveCollision) => void;
  localIds: ReadonlySet<string>;
  origins: Map<string, ArchiveRecordOrigin>;
}

function consider<T extends { id: string }>(args: ConsiderArgs<T>): void {
  for (let recordIndex = 0; recordIndex < args.records.length; recordIndex += 1) {
    const record = args.records[recordIndex];
    if (record === undefined) continue;
    const rewritten = args.rewrite(record);
    const local = args.localById.get(record.id);
    const rewrittenKey = args.businessKey?.(rewritten);

    if (local === undefined && args.localIds.has(record.id)) {
      // The index lists the id but did not load its row, so the payload cannot be compared.
      args.pushCollision({ code: 'id-collision', entity: args.entity, id: record.id, recordIndex });
      continue;
    }

    if (local === undefined) {
      if (rejectTakenKey(args, rewrittenKey, record.id, recordIndex)) continue;
      args.insert(copyWithId(rewritten, record.id));
      claim(args.insertedKeys, rewrittenKey, record.id);
      args.origins.set(record.id, { id: record.id, recordIndex });
      continue;
    }

    if (entitiesEqual(args.entity, rewritten, local)) {
      args.skips[args.entity] += 1;
      continue;
    }

    if (entitiesEqual(args.entity, record, local)) {
      if (rejectTakenKey(args, rewrittenKey, record.id, recordIndex)) continue;
      const allocated = args.allocateId();
      if (allocated === undefined) {
        args.pushCollision({
          code: 'id-allocation-failed',
          entity: args.entity,
          id: record.id,
          recordIndex,
        });
        continue;
      }
      args.insert(copyWithId(rewritten, allocated));
      claim(args.insertedKeys, rewrittenKey, allocated);
      args.origins.set(allocated, { id: record.id, recordIndex });
      args.remember?.(record.id, allocated);
      args.remapped[args.entity] += 1;
      continue;
    }

    if (!args.remappable || sameBusinessKey(args.businessKey, rewritten, local)) {
      args.pushCollision({
        code: 'related-record-conflict',
        entity: args.entity,
        id: record.id,
        recordIndex,
      });
      continue;
    }

    if (rejectTakenKey(args, rewrittenKey, record.id, recordIndex)) continue;
    if (args.onIdCollision === 'reject') {
      args.pushCollision({ code: 'id-collision', entity: args.entity, id: record.id, recordIndex });
      continue;
    }

    const allocated = args.allocateId();
    if (allocated === undefined) {
      args.pushCollision({
        code: 'id-allocation-failed',
        entity: args.entity,
        id: record.id,
        recordIndex,
      });
      continue;
    }
    args.insert(copyWithId(rewritten, allocated));
    claim(args.insertedKeys, rewrittenKey, allocated);
    args.origins.set(allocated, { id: record.id, recordIndex });
    args.remember?.(record.id, allocated);
    args.remapped[args.entity] += 1;
  }
}

function rejectTakenKey<T extends { id: string }>(
  args: ConsiderArgs<T>,
  key: string | undefined,
  id: string,
  recordIndex: number,
): boolean {
  if (key === undefined) return false;
  const owner = args.insertedKeys?.get(key) ?? args.localKeys?.get(key);
  if (owner === undefined) return false;
  args.pushCollision({ code: 'unique-key-collision', entity: args.entity, id, recordIndex });
  return true;
}

function sameBusinessKey<T extends { id: string }>(
  businessKey: ((record: T) => string) | undefined,
  record: T,
  local: T,
): boolean {
  if (!businessKey) return false;
  return businessKey(record) === businessKey(local);
}

function claim(keys: Map<string, string> | undefined, key: string | undefined, id: string): void {
  if (key !== undefined && keys) keys.set(key, id);
}

function copyWithId<T extends { id: string }>(record: T, id: string): T {
  return { ...record, id };
}

function rewriteConversation(
  record: Conversation,
  projectIds: ReadonlyMap<string, string>,
): Conversation {
  if (record.projectId === undefined) return record;
  const projectId = projectIds.get(record.projectId) ?? record.projectId;
  if (projectId === record.projectId) return record;
  return { ...record, projectId };
}

function rewriteMessage(record: Message, conversationIds: ReadonlyMap<string, string>): Message {
  const conversationId = conversationIds.get(record.conversationId) ?? record.conversationId;
  if (conversationId === record.conversationId) return record;
  return { ...record, conversationId };
}

function rewriteConversationTag(
  record: ConversationTag,
  conversationIds: ReadonlyMap<string, string>,
  tagIds: ReadonlyMap<string, string>,
): ConversationTag {
  const conversationId = conversationIds.get(record.conversationId) ?? record.conversationId;
  const tagId = tagIds.get(record.tagId) ?? record.tagId;
  if (conversationId === record.conversationId && tagId === record.tagId) return record;
  return { ...record, conversationId, tagId };
}

function rewriteSavedItem(
  record: SavedItem,
  conversationIds: ReadonlyMap<string, string>,
  messageIds: ReadonlyMap<string, string>,
): SavedItem {
  const conversationId = conversationIds.get(record.conversationId) ?? record.conversationId;
  const messageId =
    record.messageId === undefined
      ? undefined
      : (messageIds.get(record.messageId) ?? record.messageId);
  if (conversationId === record.conversationId && messageId === record.messageId) return record;
  const next: SavedItem = { ...record, conversationId };
  if (messageId !== undefined) next.messageId = messageId;
  return next;
}

function recheckUniqueKeys(
  inserts: ArchiveInsertSet,
  local: ArchiveLocalIndex,
  pushCollision: (collision: ArchiveCollision) => void,
  origins: ArchiveInsertOrigins,
): void {
  recheckRows(
    'conversations',
    inserts.conversations,
    local.conversationIdBySourceKey,
    conversationBusinessKey,
    pushCollision,
    origins.conversations,
  );
  recheckRows(
    'messages',
    inserts.messages,
    local.messageIdByKey,
    messageBusinessKey,
    pushCollision,
    origins.messages,
  );
  recheckRows(
    'tags',
    inserts.tags,
    local.tagIdByNormalizedName,
    tagBusinessKey,
    pushCollision,
    origins.tags,
  );
  recheckRows(
    'conversationTags',
    inserts.conversationTags,
    local.conversationTagIdByKey,
    conversationTagBusinessKey,
    pushCollision,
    origins.conversationTags,
  );
}

function recheckRows<T extends { id: string }>(
  entity: ArchiveEntity,
  rows: readonly T[],
  localKeys: ReadonlyMap<string, string>,
  keyOf: (row: T) => string,
  pushCollision: (collision: ArchiveCollision) => void,
  origins: ReadonlyMap<string, ArchiveRecordOrigin>,
): void {
  const owners = new Map(localKeys);
  for (let recordIndex = 0; recordIndex < rows.length; recordIndex += 1) {
    const row = rows[recordIndex];
    if (!row) continue;
    const key = keyOf(row);
    const owner = owners.get(key);
    if (owner !== undefined && owner !== row.id) {
      const origin = origins.get(row.id);
      pushCollision({
        code: 'unique-key-collision',
        entity,
        id: origin?.id ?? row.id,
        recordIndex: origin?.recordIndex ?? recordIndex,
      });
      continue;
    }
    owners.set(key, row.id);
  }
}

function collectTakenIds(local: ArchiveLocalIndex, archive: ArchiveV1): Set<string> {
  const taken = new Set<string>();
  for (const id of local.ids.conversations) taken.add(id);
  for (const id of local.ids.messages) taken.add(id);
  for (const id of local.ids.projects) taken.add(id);
  for (const id of local.ids.tags) taken.add(id);
  for (const id of local.ids.conversationTags) taken.add(id);
  for (const id of local.ids.savedItems) taken.add(id);
  for (const record of archive.conversations) taken.add(record.id);
  for (const record of archive.messages) taken.add(record.id);
  for (const record of archive.projects) taken.add(record.id);
  for (const record of archive.tags) taken.add(record.id);
  for (const record of archive.conversationTags) taken.add(record.id);
  for (const record of archive.savedItems) taken.add(record.id);
  return taken;
}

function idSet(
  explicit: Iterable<string> | undefined,
  rows: readonly { id: string }[],
): Set<string> {
  const ids = new Set<string>(explicit ?? []);
  for (const row of rows) ids.add(row.id);
  return ids;
}

function byId<T extends { id: string }>(rows: readonly T[]): Map<string, T> {
  const map = new Map<string, T>();
  for (const row of rows) map.set(row.id, row);
  return map;
}

function keyMap<T extends { id: string }>(
  rows: readonly T[],
  keyOf: (row: T) => string,
): Map<string, string> {
  const map = new Map<string, string>();
  for (const row of rows) map.set(keyOf(row), row.id);
  return map;
}
