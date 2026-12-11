import { combineContentHashes, normalizedText } from './content-hash.ts';
import type { ArchiveLimits } from './limits.ts';
import { DEFAULT_ARCHIVE_LIMITS } from './limits.ts';
import { canonicalUrl, contentFingerprintFromSourceKey, sourceKeyFor } from './source-key.ts';
import { isRecord, isUtcTimestamp, readContentBlocks } from './snapshot.ts';
import type { ContentBlockIssueCode } from './snapshot.ts';
import { normalizeTagName } from './tag-name.ts';
import type {
  CaptureIssue,
  CaptureMode,
  CaptureStatus,
  ContentBlock,
  Conversation,
  ConversationTag,
  Message,
  MessageRole,
  Project,
  SavedItem,
  SavedItemKind,
  SourceProvider,
  Tag,
} from './types.ts';
import { CAPTURE_ISSUES, CAPTURE_STATUSES, SOURCE_PROVIDERS } from './types.ts';

export const ARCHIVE_FORMAT = 'total-recall-archive';
export const ARCHIVE_FORMAT_VERSION = 1;

export const ARCHIVE_ENTITIES = [
  'conversations',
  'messages',
  'projects',
  'tags',
  'conversationTags',
  'savedItems',
] as const;

export type ArchiveEntity = (typeof ARCHIVE_ENTITIES)[number];

export type ArchiveCounts = Record<ArchiveEntity, number>;

export const ARCHIVE_ISSUE_CODES = [
  'not-json',
  'too-large',
  'invalid-shape',
  'unsupported-format',
  'unsupported-version',
  'unknown-field',
  'invalid-field',
  'invalid-timestamp',
  'invalid-id',
  'duplicate-id',
  'duplicate-key',
  'too-many-records',
  'field-too-long',
  'text-too-long',
  'too-many-blocks',
  'invalid-block',
  'source-metadata-too-large',
  'source-key-mismatch',
  'url-not-canonical',
  'derived-field-mismatch',
  'content-hash-mismatch',
  'invalid-sequence',
  'broken-reference',
] as const;

export type ArchiveIssueCode = (typeof ARCHIVE_ISSUE_CODES)[number];

export interface ArchiveIssue {
  code: ArchiveIssueCode;
  entity?: ArchiveEntity;
  recordIndex?: number;
}

export const ARCHIVE_COLLISION_CODES = [
  'id-collision',
  'related-record-conflict',
  'unique-key-collision',
  'id-allocation-failed',
] as const;

export type ArchiveCollisionCode = (typeof ARCHIVE_COLLISION_CODES)[number];

export interface ArchiveCollision {
  code: ArchiveCollisionCode;
  entity: ArchiveEntity;
  id: string;
  recordIndex: number;
}

export interface ArchiveV1 {
  format: typeof ARCHIVE_FORMAT;
  formatVersion: typeof ARCHIVE_FORMAT_VERSION;
  exportedAt: string;
  appVersion: string;
  conversations: Conversation[];
  messages: Message[];
  projects: Project[];
  tags: Tag[];
  conversationTags: ConversationTag[];
  savedItems: SavedItem[];
}

export type ValidateArchiveResult =
  | { ok: true; archive: ArchiveV1 }
  | { ok: false; issues: ArchiveIssue[]; issuesTruncated: boolean };

const CANONICAL_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

const ENVELOPE_FIELDS = new Set<string>([
  'format',
  'formatVersion',
  'exportedAt',
  'appVersion',
  'conversations',
  'messages',
  'projects',
  'tags',
  'conversationTags',
  'savedItems',
]);

const CONVERSATION_FIELDS = new Set<string>([
  'id',
  'sourceProvider',
  'sourceKey',
  'sourceConversationId',
  'sourceUrl',
  'title',
  'sourceTitle',
  'projectId',
  'createdAt',
  'updatedAt',
  'firstCapturedAt',
  'lastCapturedAt',
  'captureMode',
  'adapterId',
  'adapterVersion',
  'contentHash',
  'messageCount',
  'pinned',
  'archived',
  'trashedAt',
  'lastCaptureStatus',
  'lastCaptureIssue',
  'sourceMetadata',
]);

const MESSAGE_FIELDS = new Set<string>([
  'id',
  'conversationId',
  'sourceMessageId',
  'sequence',
  'role',
  'content',
  'normalizedText',
  'createdAt',
  'updatedAt',
  'contentHash',
  'isPartial',
  'sourceMetadata',
]);

const PROJECT_FIELDS = new Set<string>(['id', 'name', 'description', 'createdAt', 'updatedAt']);
const TAG_FIELDS = new Set<string>(['id', 'name', 'normalizedName', 'colorToken', 'createdAt']);
const CONVERSATION_TAG_FIELDS = new Set<string>(['id', 'conversationId', 'tagId']);
const SAVED_ITEM_FIELDS = new Set<string>([
  'id',
  'kind',
  'conversationId',
  'messageId',
  'title',
  'exactText',
  'startOffset',
  'endOffset',
  'userNote',
  'createdAt',
  'updatedAt',
]);

interface IssueSink {
  issues: ArchiveIssue[];
  truncated: boolean;
  issueCount: number;
  push: (issue: ArchiveIssue) => void;
}

interface At {
  sink: IssueSink;
  entity: ArchiveEntity;
  index: number;
  limits: ArchiveLimits;
}

type OptionalString = { ok: true; value: string | undefined } | { ok: false };

export function emptyArchiveCounts(): ArchiveCounts {
  return {
    conversations: 0,
    messages: 0,
    projects: 0,
    tags: 0,
    conversationTags: 0,
    savedItems: 0,
  };
}

export function isCanonicalUuid(value: string): boolean {
  return CANONICAL_UUID.test(value);
}

export function isArchiveEntity(value: string): value is ArchiveEntity {
  return ARCHIVE_ENTITIES.some((entity) => entity === value);
}

export function conversationBusinessKey(record: { sourceKey: string }): string {
  return record.sourceKey;
}

export function messageBusinessKey(record: { conversationId: string; sequence: number }): string {
  return pairKey(record.conversationId, String(record.sequence));
}

export function tagBusinessKey(record: { normalizedName: string }): string {
  return record.normalizedName;
}

export function conversationTagBusinessKey(record: {
  conversationId: string;
  tagId: string;
}): string {
  return pairKey(record.conversationId, record.tagId);
}

export function validateArchive(
  input: unknown,
  limits: ArchiveLimits = DEFAULT_ARCHIVE_LIMITS,
): ValidateArchiveResult {
  try {
    return validateUntrustedArchive(input, limits);
  } catch {
    return { ok: false, issues: [{ code: 'invalid-shape' }], issuesTruncated: false };
  }
}

/** Known fields only. Omitted optional fields and `undefined` are both left out. */
export function canonicalEntity(entity: ArchiveEntity, record: object): Record<string, unknown> {
  switch (entity) {
    case 'conversations':
      return canonicalConversation(record);
    case 'messages':
      return canonicalMessage(record);
    case 'projects':
      return canonicalProject(record);
    case 'tags':
      return canonicalTag(record);
    case 'conversationTags':
      return canonicalConversationTag(record);
    case 'savedItems':
      return canonicalSavedItem(record);
  }
}

export function entitiesEqual(entity: ArchiveEntity, left: object, right: object): boolean {
  return (
    stableStringify(canonicalEntity(entity, left)) ===
    stableStringify(canonicalEntity(entity, right))
  );
}

function validateUntrustedArchive(input: unknown, limits: ArchiveLimits): ValidateArchiveResult {
  if (!isRecord(input)) {
    return { ok: false, issues: [{ code: 'invalid-shape' }], issuesTruncated: false };
  }

  const sink = createIssueSink(limits.maxWarnings);
  reportUnknownKeys(input, ENVELOPE_FIELDS, sink);
  if (input.format !== ARCHIVE_FORMAT) sink.push({ code: 'unsupported-format' });
  if (input.formatVersion !== ARCHIVE_FORMAT_VERSION) sink.push({ code: 'unsupported-version' });
  const exportedAt = readEnvelopeTimestamp(input.exportedAt, sink);
  const appVersion = readEnvelopeVersion(input.appVersion, limits, sink);
  const conversationsInput = readEntityArray(
    input.conversations,
    'conversations',
    limits.maxConversations,
    sink,
  );
  const messagesInput = readEntityArray(input.messages, 'messages', limits.maxMessages, sink);
  const projectsInput = readEntityArray(input.projects, 'projects', limits.maxProjects, sink);
  const tagsInput = readEntityArray(input.tags, 'tags', limits.maxTags, sink);
  const conversationTagsInput = readEntityArray(
    input.conversationTags,
    'conversationTags',
    limits.maxConversationTags,
    sink,
  );
  const savedItemsInput = readEntityArray(
    input.savedItems,
    'savedItems',
    limits.maxSavedItems,
    sink,
  );

  if (
    !conversationsInput ||
    !messagesInput ||
    !projectsInput ||
    !tagsInput ||
    !conversationTagsInput ||
    !savedItemsInput
  ) {
    return { ok: false, issues: sink.issues, issuesTruncated: sink.truncated };
  }

  const projects = collectRecords(projectsInput, 'projects', sink, (value, index) =>
    readProject(value, located(sink, 'projects', index, limits)),
  );
  const tags = collectRecords(tagsInput, 'tags', sink, (value, index) =>
    readTag(value, located(sink, 'tags', index, limits)),
  );
  const conversations = collectRecords(conversationsInput, 'conversations', sink, (value, index) =>
    readConversation(value, located(sink, 'conversations', index, limits)),
  );
  const messages = collectRecords(messagesInput, 'messages', sink, (value, index) =>
    readMessage(value, located(sink, 'messages', index, limits)),
  );
  const conversationTags = collectRecords(
    conversationTagsInput,
    'conversationTags',
    sink,
    (value, index) => readConversationTag(value, located(sink, 'conversationTags', index, limits)),
  );
  const savedItems = collectRecords(savedItemsInput, 'savedItems', sink, (value, index) =>
    readSavedItem(value, located(sink, 'savedItems', index, limits)),
  );

  linkRecords({ conversations, messages, projects, tags, conversationTags, savedItems }, sink);

  if (sink.issueCount > 0 || exportedAt === undefined || appVersion === undefined) {
    return { ok: false, issues: sink.issues, issuesTruncated: sink.truncated };
  }

  return {
    ok: true,
    archive: {
      format: ARCHIVE_FORMAT,
      formatVersion: ARCHIVE_FORMAT_VERSION,
      exportedAt,
      appVersion,
      conversations: unwrap(conversations),
      messages: unwrap(messages),
      projects: unwrap(projects),
      tags: unwrap(tags),
      conversationTags: unwrap(conversationTags),
      savedItems: unwrap(savedItems),
    },
  };
}

interface IndexedRecord<T> {
  record: T;
  index: number;
}

function linkRecords(
  records: {
    conversations: IndexedRecord<Conversation>[];
    messages: IndexedRecord<Message>[];
    projects: IndexedRecord<Project>[];
    tags: IndexedRecord<Tag>[];
    conversationTags: IndexedRecord<ConversationTag>[];
    savedItems: IndexedRecord<SavedItem>[];
  },
  sink: IssueSink,
): void {
  const projectIds = new Set(records.projects.map((project) => project.record.id));
  const tagIds = new Set(records.tags.map((tag) => tag.record.id));
  const conversationIds = new Set(
    records.conversations.map((conversation) => conversation.record.id),
  );
  const messagesById = new Map(
    records.messages.map((message) => [message.record.id, message.record]),
  );

  reportDuplicateValues(
    records.conversations.map((conversation) => ({
      key: conversation.record.sourceKey,
      index: conversation.index,
    })),
    'conversations',
    sink,
  );
  reportDuplicateValues(
    records.tags.map((tag) => ({ key: tag.record.normalizedName, index: tag.index })),
    'tags',
    sink,
  );
  reportDuplicateValues(
    records.messages.map((message) => ({
      key: messageBusinessKey(message.record),
      index: message.index,
    })),
    'messages',
    sink,
  );
  reportDuplicateValues(
    records.conversationTags.map((join) => ({
      key: conversationTagBusinessKey(join.record),
      index: join.index,
    })),
    'conversationTags',
    sink,
  );

  for (const conversation of records.conversations) {
    if (
      conversation.record.projectId !== undefined &&
      !projectIds.has(conversation.record.projectId)
    ) {
      sink.push({
        code: 'broken-reference',
        entity: 'conversations',
        recordIndex: conversation.index,
      });
    }
  }

  const messagesByConversation = new Map<string, Message[]>();
  for (const conversation of records.conversations) {
    messagesByConversation.set(conversation.record.id, []);
  }
  for (const message of records.messages) {
    const group = messagesByConversation.get(message.record.conversationId);
    if (!group) {
      sink.push({ code: 'broken-reference', entity: 'messages', recordIndex: message.index });
      continue;
    }
    group.push(message.record);
  }

  for (const conversation of records.conversations) {
    const group = messagesByConversation.get(conversation.record.id) ?? [];
    if (!exactSequences(group, conversation.record.messageCount)) {
      sink.push({
        code: 'invalid-sequence',
        entity: 'conversations',
        recordIndex: conversation.index,
      });
      continue;
    }
    const ordered = [...group].sort((left, right) => left.sequence - right.sequence);
    const expected = combineContentHashes(ordered.map((message) => message.contentHash));
    if (expected !== conversation.record.contentHash) {
      sink.push({
        code: 'content-hash-mismatch',
        entity: 'conversations',
        recordIndex: conversation.index,
      });
    }
  }

  for (const join of records.conversationTags) {
    if (!conversationIds.has(join.record.conversationId) || !tagIds.has(join.record.tagId)) {
      sink.push({
        code: 'broken-reference',
        entity: 'conversationTags',
        recordIndex: join.index,
      });
    }
  }

  for (const saved of records.savedItems) {
    if (!conversationIds.has(saved.record.conversationId)) {
      sink.push({ code: 'broken-reference', entity: 'savedItems', recordIndex: saved.index });
      continue;
    }
    if (saved.record.messageId === undefined) continue;
    const message = messagesById.get(saved.record.messageId);
    if (message === undefined || message.conversationId !== saved.record.conversationId) {
      sink.push({ code: 'broken-reference', entity: 'savedItems', recordIndex: saved.index });
    }
  }
}

function reportDuplicateValues(
  entries: readonly { key: string; index: number }[],
  entity: ArchiveEntity,
  sink: IssueSink,
): void {
  const seen = new Set<string>();
  for (const entry of entries) {
    if (seen.has(entry.key)) {
      sink.push({ code: 'duplicate-key', entity, recordIndex: entry.index });
    }
    seen.add(entry.key);
  }
}

function unwrap<T>(rows: readonly IndexedRecord<T>[]): T[] {
  return rows.map((row) => row.record);
}

function exactSequences(messages: readonly Message[], messageCount: number): boolean {
  if (messages.length !== messageCount) return false;
  const seen = new Set<number>();
  for (const message of messages) {
    if (message.sequence < 0 || message.sequence >= messageCount || seen.has(message.sequence))
      return false;
    seen.add(message.sequence);
  }
  return seen.size === messageCount;
}

function collectRecords<T extends { id: string }>(
  values: unknown[],
  entity: ArchiveEntity,
  sink: IssueSink,
  read: (value: unknown, index: number) => T | undefined,
): IndexedRecord<T>[] {
  const seen = new Set<string>();
  const records: IndexedRecord<T>[] = [];
  for (let index = 0; index < values.length; index += 1) {
    const record = read(values[index], index);
    if (!record) continue;
    if (seen.has(record.id)) {
      sink.push({ code: 'duplicate-id', entity, recordIndex: index });
      continue;
    }
    seen.add(record.id);
    records.push({ record, index });
  }
  return records;
}

function readProject(value: unknown, loc: At): Project | undefined {
  if (!isRecord(value)) {
    fail(loc, 'invalid-shape');
    return undefined;
  }
  reportUnknownKeys(value, PROJECT_FIELDS, loc.sink, loc.entity, loc.index);
  const id = readId(value.id, loc);
  const name = readRequiredBounded(
    value.name,
    loc.limits.maxFieldChars,
    'allow',
    'field-too-long',
    loc,
  );
  const description = readOptionalBounded(
    value.description,
    loc.limits.maxTextChars,
    'text-too-long',
    loc,
  );
  const createdAt = readTimestamp(value.createdAt, true, loc);
  const updatedAt = readTimestamp(value.updatedAt, true, loc);
  if (!id || name === undefined || !createdAt || !updatedAt) return undefined;
  const project: Project = { id, name, createdAt, updatedAt };
  if (description.ok && description.value !== undefined) project.description = description.value;
  return project;
}

function readTag(value: unknown, loc: At): Tag | undefined {
  if (!isRecord(value)) {
    fail(loc, 'invalid-shape');
    return undefined;
  }
  reportUnknownKeys(value, TAG_FIELDS, loc.sink, loc.entity, loc.index);
  const id = readId(value.id, loc);
  const name = readRequiredBounded(
    value.name,
    loc.limits.maxFieldChars,
    'allow',
    'field-too-long',
    loc,
  );
  const normalizedName = readRequiredBounded(
    value.normalizedName,
    loc.limits.maxFieldChars,
    'allow',
    'field-too-long',
    loc,
  );
  const colorToken = readOptionalBounded(
    value.colorToken,
    loc.limits.maxFieldChars,
    'field-too-long',
    loc,
  );
  const createdAt = readTimestamp(value.createdAt, true, loc);
  if (name !== undefined && normalizedName !== undefined) {
    const expected = normalizeTagName(name);
    if (normalizedName.length === 0 || normalizedName !== expected)
      fail(loc, 'derived-field-mismatch');
  }
  if (!id || name === undefined || normalizedName === undefined || !createdAt) return undefined;
  const tag: Tag = { id, name, normalizedName, createdAt };
  if (colorToken.ok && colorToken.value !== undefined) tag.colorToken = colorToken.value;
  return tag;
}

function readConversation(value: unknown, loc: At): Conversation | undefined {
  if (!isRecord(value)) {
    fail(loc, 'invalid-shape');
    return undefined;
  }
  reportUnknownKeys(value, CONVERSATION_FIELDS, loc.sink, loc.entity, loc.index);
  const id = readId(value.id, loc);
  const sourceProvider = readSourceProvider(value.sourceProvider, loc);
  const sourceKey = readSourceKey(value.sourceKey, loc);
  const title = readRequiredBounded(
    value.title,
    loc.limits.maxFieldChars,
    'allow',
    'field-too-long',
    loc,
  );
  const firstCapturedAt = readTimestamp(value.firstCapturedAt, true, loc);
  const lastCapturedAt = readTimestamp(value.lastCapturedAt, true, loc);
  const captureMode = readCaptureMode(value.captureMode, loc);
  const contentHash = readRequiredBounded(
    value.contentHash,
    loc.limits.maxFieldChars,
    'reject',
    'field-too-long',
    loc,
  );
  const messageCount = readCount(value.messageCount, loc);
  const pinned = readBoolean(value.pinned, loc);
  const archived = readBoolean(value.archived, loc);
  const trashedAt = readTimestamp(value.trashedAt, false, loc);
  const lastCaptureStatus = readCaptureStatus(value.lastCaptureStatus, loc);
  const sourceConversationId = readOptionalBounded(
    value.sourceConversationId,
    loc.limits.maxFieldChars,
    'field-too-long',
    loc,
  );
  const sourceUrl = readSourceUrl(value.sourceUrl, loc);
  const sourceTitle = readOptionalBounded(
    value.sourceTitle,
    loc.limits.maxFieldChars,
    'field-too-long',
    loc,
  );
  const projectId = readOptionalId(value.projectId, loc);
  const createdAt = readTimestamp(value.createdAt, false, loc);
  const updatedAt = readTimestamp(value.updatedAt, false, loc);
  const adapterId = readOptionalBounded(
    value.adapterId,
    loc.limits.maxFieldChars,
    'field-too-long',
    loc,
  );
  const adapterVersion = readOptionalBounded(
    value.adapterVersion,
    loc.limits.maxFieldChars,
    'field-too-long',
    loc,
  );
  const lastCaptureIssue = readLastCaptureIssue(value.lastCaptureIssue, lastCaptureStatus, loc);
  const sourceMetadata = readSourceMetadata(value.sourceMetadata, loc);

  const markdownFingerprint =
    sourceKey !== undefined ? contentFingerprintFromSourceKey(sourceKey) : undefined;
  const markdownRow =
    sourceProvider === 'other' &&
    markdownFingerprint !== undefined &&
    adapterId.ok &&
    adapterId.value === 'markdown-transcript' &&
    value.sourceUrl === undefined;
  if (sourceProvider === 'other' && value.sourceUrl === undefined && !markdownRow) {
    fail(loc, 'invalid-field');
  }
  if (
    sourceConversationId.ok &&
    sourceConversationId.value !== undefined &&
    (sourceConversationId.value.length === 0 ||
      sourceConversationId.value !== sourceConversationId.value.trim())
  ) {
    fail(loc, 'invalid-field');
  }
  if (sourceProvider && sourceKey !== undefined) {
    const urlForKey = sourceUrl.ok && sourceUrl.value !== undefined ? sourceUrl.value : undefined;
    const expected = sourceKeyFor({
      sourceProvider,
      ...(sourceConversationId.ok && sourceConversationId.value !== undefined
        ? { sourceConversationId: sourceConversationId.value }
        : {}),
      ...(urlForKey !== undefined ? { canonicalUrl: urlForKey } : {}),
      ...(markdownFingerprint !== undefined ? { contentFingerprint: markdownFingerprint } : {}),
    });
    if (expected !== sourceKey) fail(loc, 'source-key-mismatch');
  }

  if (
    !id ||
    !sourceProvider ||
    sourceKey === undefined ||
    title === undefined ||
    !firstCapturedAt ||
    !lastCapturedAt ||
    !captureMode ||
    contentHash === undefined ||
    messageCount === undefined ||
    pinned === undefined ||
    archived === undefined ||
    !lastCaptureStatus
  ) {
    return undefined;
  }

  const conversation: Conversation = {
    id,
    sourceProvider,
    sourceKey,
    title,
    firstCapturedAt,
    lastCapturedAt,
    captureMode,
    contentHash,
    messageCount,
    pinned,
    archived,
    lastCaptureStatus,
  };
  if (trashedAt !== undefined) conversation.trashedAt = trashedAt;
  if (sourceConversationId.ok && sourceConversationId.value !== undefined) {
    conversation.sourceConversationId = sourceConversationId.value;
  }
  if (sourceUrl.ok && sourceUrl.value !== undefined) conversation.sourceUrl = sourceUrl.value;
  if (sourceTitle.ok && sourceTitle.value !== undefined)
    conversation.sourceTitle = sourceTitle.value;
  if (projectId.ok && projectId.value !== undefined) conversation.projectId = projectId.value;
  if (createdAt !== undefined) conversation.createdAt = createdAt;
  if (updatedAt !== undefined) conversation.updatedAt = updatedAt;
  if (adapterId.ok && adapterId.value !== undefined) conversation.adapterId = adapterId.value;
  if (adapterVersion.ok && adapterVersion.value !== undefined) {
    conversation.adapterVersion = adapterVersion.value;
  }
  if (lastCaptureIssue !== undefined) conversation.lastCaptureIssue = lastCaptureIssue;
  if (sourceMetadata !== undefined) conversation.sourceMetadata = sourceMetadata;
  return conversation;
}

function readMessage(value: unknown, loc: At): Message | undefined {
  if (!isRecord(value)) {
    fail(loc, 'invalid-shape');
    return undefined;
  }
  reportUnknownKeys(value, MESSAGE_FIELDS, loc.sink, loc.entity, loc.index);
  const id = readId(value.id, loc);
  const conversationId = readId(value.conversationId, loc);
  const sequence = readCount(value.sequence, loc);
  const role = readRole(value.role, loc);
  const content = readMessageContent(value.content, loc);
  const normalized = readPlainString(value.normalizedText, loc);
  const contentHash = readRequiredBounded(
    value.contentHash,
    loc.limits.maxFieldChars,
    'reject',
    'field-too-long',
    loc,
  );
  const sourceMessageId = readOptionalBounded(
    value.sourceMessageId,
    loc.limits.maxFieldChars,
    'field-too-long',
    loc,
  );
  const createdAt = readTimestamp(value.createdAt, false, loc);
  const updatedAt = readTimestamp(value.updatedAt, false, loc);
  const isPartial = readOptionalBoolean(value.isPartial, loc);
  const sourceMetadata = readSourceMetadata(value.sourceMetadata, loc);
  if (content && normalized !== undefined && normalizedText(content) !== normalized) {
    fail(loc, 'derived-field-mismatch');
  }
  if (
    !id ||
    !conversationId ||
    sequence === undefined ||
    !role ||
    !content ||
    normalized === undefined ||
    contentHash === undefined
  ) {
    return undefined;
  }
  const message: Message = {
    id,
    conversationId,
    sequence,
    role,
    content,
    normalizedText: normalized,
    contentHash,
  };
  if (sourceMessageId.ok && sourceMessageId.value !== undefined)
    message.sourceMessageId = sourceMessageId.value;
  if (createdAt !== undefined) message.createdAt = createdAt;
  if (updatedAt !== undefined) message.updatedAt = updatedAt;
  if (isPartial !== undefined) message.isPartial = isPartial;
  if (sourceMetadata !== undefined) message.sourceMetadata = sourceMetadata;
  return message;
}

function readConversationTag(value: unknown, loc: At): ConversationTag | undefined {
  if (!isRecord(value)) {
    fail(loc, 'invalid-shape');
    return undefined;
  }
  reportUnknownKeys(value, CONVERSATION_TAG_FIELDS, loc.sink, loc.entity, loc.index);
  const id = readId(value.id, loc);
  const conversationId = readId(value.conversationId, loc);
  const tagId = readId(value.tagId, loc);
  if (!id || !conversationId || !tagId) return undefined;
  return { id, conversationId, tagId };
}

function readSavedItem(value: unknown, loc: At): SavedItem | undefined {
  if (!isRecord(value)) {
    fail(loc, 'invalid-shape');
    return undefined;
  }
  reportUnknownKeys(value, SAVED_ITEM_FIELDS, loc.sink, loc.entity, loc.index);
  const id = readId(value.id, loc);
  const kind = readSavedItemKind(value.kind, loc);
  const conversationId = readId(value.conversationId, loc);
  const exactText = readRequiredBounded(
    value.exactText,
    loc.limits.maxTextChars,
    'allow',
    'text-too-long',
    loc,
  );
  const createdAt = readTimestamp(value.createdAt, true, loc);
  const updatedAt = readTimestamp(value.updatedAt, true, loc);
  const messageId = readOptionalId(value.messageId, loc);
  const title = readOptionalBounded(value.title, loc.limits.maxFieldChars, 'field-too-long', loc);
  const startOffset = readOptionalCount(value.startOffset, loc);
  const endOffset = readOptionalCount(value.endOffset, loc);
  const userNote = readOptionalBounded(
    value.userNote,
    loc.limits.maxTextChars,
    'text-too-long',
    loc,
  );
  if (startOffset !== undefined && endOffset !== undefined && startOffset > endOffset) {
    fail(loc, 'invalid-field');
  }
  if (!id || !kind || !conversationId || exactText === undefined || !createdAt || !updatedAt)
    return undefined;
  const saved: SavedItem = { id, kind, conversationId, exactText, createdAt, updatedAt };
  if (messageId.ok && messageId.value !== undefined) saved.messageId = messageId.value;
  if (title.ok && title.value !== undefined) saved.title = title.value;
  if (startOffset !== undefined) saved.startOffset = startOffset;
  if (endOffset !== undefined) saved.endOffset = endOffset;
  if (userNote.ok && userNote.value !== undefined) saved.userNote = userNote.value;
  return saved;
}

function readMessageContent(value: unknown, loc: At): ContentBlock[] | undefined {
  return readContentBlocks(
    value,
    (code) => {
      fail(loc, archiveBlockIssue(code));
    },
    {
      closedKeys: true,
      requireCanonicalAttachmentUrl: true,
      limits: {
        maxBlocks: loc.limits.maxBlocksPerMessage,
        maxTextChars: loc.limits.maxTextChars,
        maxFieldChars: loc.limits.maxFieldChars,
        maxUrlChars: loc.limits.maxUrlChars,
      },
    },
  );
}

function archiveBlockIssue(code: ContentBlockIssueCode): ArchiveIssueCode {
  switch (code) {
    case 'missing-blocks':
    case 'unknown-block-type':
      return 'invalid-block';
    case 'unknown-field':
      return 'unknown-field';
    case 'too-many-blocks':
    case 'invalid-block':
    case 'text-too-long':
    case 'field-too-long':
      return code;
  }
}

function readEnvelopeTimestamp(value: unknown, sink: IssueSink): string | undefined {
  if (typeof value !== 'string' || !isUtcTimestamp(value)) {
    sink.push({ code: 'invalid-timestamp' });
    return undefined;
  }
  return value;
}

function readEnvelopeVersion(
  value: unknown,
  limits: ArchiveLimits,
  sink: IssueSink,
): string | undefined {
  if (typeof value !== 'string' || value.length === 0) {
    sink.push({ code: 'invalid-field' });
    return undefined;
  }
  if (value.length > limits.maxFieldChars) {
    sink.push({ code: 'field-too-long' });
    return undefined;
  }
  return value;
}

function readEntityArray(
  value: unknown,
  entity: ArchiveEntity,
  max: number,
  sink: IssueSink,
): unknown[] | undefined {
  if (!isUnknownArray(value)) {
    sink.push({ code: 'invalid-shape', entity });
    return undefined;
  }
  if (value.length > max) sink.push({ code: 'too-many-records', entity });
  return value;
}

function isUnknownArray(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

function readId(value: unknown, loc: At): string | undefined {
  if (typeof value !== 'string' || !isCanonicalUuid(value)) {
    fail(loc, 'invalid-id');
    return undefined;
  }
  return value;
}

function readOptionalId(value: unknown, loc: At): OptionalString {
  if (value === undefined) return { ok: true, value: undefined };
  const id = readId(value, loc);
  return id === undefined ? { ok: false } : { ok: true, value: id };
}

function readSourceUrl(value: unknown, loc: At): OptionalString {
  if (value === undefined) return { ok: true, value: undefined };
  if (typeof value !== 'string') {
    fail(loc, 'invalid-field');
    return { ok: false };
  }
  if (value.length > loc.limits.maxUrlChars) {
    fail(loc, 'field-too-long');
    return { ok: false };
  }
  if (canonicalUrl(value) !== value) fail(loc, 'url-not-canonical');
  return { ok: true, value };
}

function maxSourceKeyChars(limits: ArchiveLimits): number {
  let idPrefix = 0;
  for (const provider of SOURCE_PROVIDERS) {
    if (provider === 'other') continue;
    const length = `${provider}:id:`.length;
    if (length > idPrefix) idPrefix = length;
  }
  return Math.max(idPrefix + limits.maxFieldChars, 'other:url:'.length + limits.maxUrlChars);
}

function readSourceKey(value: unknown, loc: At): string | undefined {
  if (typeof value !== 'string' || value.length === 0) {
    fail(loc, 'invalid-field');
    return undefined;
  }
  if (value.length > maxSourceKeyChars(loc.limits)) {
    fail(loc, 'field-too-long');
    return undefined;
  }
  return value;
}

function readRequiredBounded(
  value: unknown,
  max: number,
  empty: 'allow' | 'reject',
  tooLong: 'field-too-long' | 'text-too-long',
  loc: At,
): string | undefined {
  const read = readOptionalBounded(value, max, tooLong, loc);
  if (!read.ok) return undefined;
  if (read.value === undefined) {
    fail(loc, 'invalid-field');
    return undefined;
  }
  if (empty === 'reject' && read.value.length === 0) {
    fail(loc, 'invalid-field');
    return undefined;
  }
  return read.value;
}

function readOptionalBounded(
  value: unknown,
  max: number,
  tooLong: 'field-too-long' | 'text-too-long',
  loc: At,
): OptionalString {
  if (value === undefined) return { ok: true, value: undefined };
  if (typeof value !== 'string') {
    fail(loc, 'invalid-field');
    return { ok: false };
  }
  if (value.length > max) {
    fail(loc, tooLong);
    return { ok: false };
  }
  return { ok: true, value };
}

function readPlainString(value: unknown, loc: At): string | undefined {
  if (typeof value !== 'string') {
    fail(loc, 'invalid-field');
    return undefined;
  }
  return value;
}

function readTimestamp(value: unknown, required: boolean, loc: At): string | undefined {
  if (value === undefined) {
    if (required) fail(loc, 'invalid-timestamp');
    return undefined;
  }
  if (typeof value !== 'string' || !isUtcTimestamp(value)) {
    fail(loc, 'invalid-timestamp');
    return undefined;
  }
  return value;
}

function readCount(value: unknown, loc: At): number | undefined {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    fail(loc, 'invalid-field');
    return undefined;
  }
  return value;
}

function readOptionalCount(value: unknown, loc: At): number | undefined {
  if (value === undefined) return undefined;
  return readCount(value, loc);
}

function readBoolean(value: unknown, loc: At): boolean | undefined {
  if (typeof value !== 'boolean') {
    fail(loc, 'invalid-field');
    return undefined;
  }
  return value;
}

function readOptionalBoolean(value: unknown, loc: At): boolean | undefined {
  if (value === undefined) return undefined;
  return readBoolean(value, loc);
}

function readSourceProvider(value: unknown, loc: At): SourceProvider | undefined {
  if (!isSourceProvider(value)) {
    fail(loc, 'invalid-field');
    return undefined;
  }
  return value;
}

function readCaptureMode(value: unknown, loc: At): CaptureMode | undefined {
  if (value !== 'live' && value !== 'import' && value !== 'manual') {
    fail(loc, 'invalid-field');
    return undefined;
  }
  return value;
}

function readCaptureStatus(value: unknown, loc: At): CaptureStatus | undefined {
  if (!isCaptureStatus(value)) {
    fail(loc, 'invalid-field');
    return undefined;
  }
  return value;
}

function readLastCaptureIssue(
  value: unknown,
  status: CaptureStatus | undefined,
  loc: At,
): CaptureIssue | undefined {
  if (value === undefined) return undefined;
  if (!isCaptureIssue(value) || status !== 'diverged') {
    fail(loc, 'invalid-field');
    return undefined;
  }
  return value;
}

function readRole(value: unknown, loc: At): MessageRole | undefined {
  if (!isMessageRole(value)) {
    fail(loc, 'invalid-field');
    return undefined;
  }
  return value;
}

function readSavedItemKind(value: unknown, loc: At): SavedItemKind | undefined {
  if (value !== 'excerpt' && value !== 'message' && value !== 'note') {
    fail(loc, 'invalid-field');
    return undefined;
  }
  return value;
}

function readSourceMetadata(value: unknown, loc: At): Record<string, unknown> | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value)) {
    fail(loc, 'invalid-field');
    return undefined;
  }
  try {
    const json = JSON.stringify(value);
    if (typeof json !== 'string' || json.length > loc.limits.maxSourceMetadataChars) {
      fail(loc, 'source-metadata-too-large');
      return undefined;
    }
  } catch {
    fail(loc, 'source-metadata-too-large');
    return undefined;
  }
  return value;
}

function reportUnknownKeys(
  value: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  sink: IssueSink,
  entity?: ArchiveEntity,
  recordIndex?: number,
): void {
  for (const key of Object.keys(value)) {
    if (allowed.has(key)) continue;
    const issue: ArchiveIssue = { code: 'unknown-field' };
    if (entity !== undefined) issue.entity = entity;
    if (recordIndex !== undefined) issue.recordIndex = recordIndex;
    sink.push(issue);
  }
}

function fail(loc: At, code: ArchiveIssueCode): void {
  loc.sink.push({ code, entity: loc.entity, recordIndex: loc.index });
}

function located(sink: IssueSink, entity: ArchiveEntity, index: number, limits: ArchiveLimits): At {
  return { sink, entity, index, limits };
}

function createIssueSink(maxIssues: number): IssueSink {
  const sink: IssueSink = {
    issues: [],
    truncated: false,
    issueCount: 0,
    push(issue) {
      sink.issueCount += 1;
      if (sink.issues.length < maxIssues) sink.issues.push(issue);
      else sink.truncated = true;
    },
  };
  return sink;
}

function pairKey(left: string, right: string): string {
  return `${left}\u0000${right}`;
}

function isSourceProvider(value: unknown): value is SourceProvider {
  return SOURCE_PROVIDERS.some((provider) => provider === value);
}

function isCaptureStatus(value: unknown): value is CaptureStatus {
  return CAPTURE_STATUSES.some((status) => status === value);
}

function isCaptureIssue(value: unknown): value is CaptureIssue {
  return CAPTURE_ISSUES.some((issue) => issue === value);
}

function isMessageRole(value: unknown): value is MessageRole {
  return (
    value === 'system' ||
    value === 'developer' ||
    value === 'user' ||
    value === 'assistant' ||
    value === 'tool' ||
    value === 'unknown'
  );
}

function canonicalConversation(record: object): Record<string, unknown> {
  const target: Record<string, unknown> = {};
  put(target, record, 'id');
  put(target, record, 'sourceProvider');
  put(target, record, 'sourceKey');
  put(target, record, 'sourceConversationId');
  put(target, record, 'sourceUrl');
  put(target, record, 'title');
  put(target, record, 'sourceTitle');
  put(target, record, 'projectId');
  put(target, record, 'createdAt');
  put(target, record, 'updatedAt');
  put(target, record, 'firstCapturedAt');
  put(target, record, 'lastCapturedAt');
  put(target, record, 'captureMode');
  put(target, record, 'adapterId');
  put(target, record, 'adapterVersion');
  put(target, record, 'contentHash');
  put(target, record, 'messageCount');
  put(target, record, 'pinned');
  put(target, record, 'archived');
  put(target, record, 'trashedAt');
  put(target, record, 'lastCaptureStatus');
  put(target, record, 'lastCaptureIssue');
  put(target, record, 'sourceMetadata');
  return target;
}

function canonicalMessage(record: object): Record<string, unknown> {
  const target: Record<string, unknown> = {};
  put(target, record, 'id');
  put(target, record, 'conversationId');
  put(target, record, 'sourceMessageId');
  put(target, record, 'sequence');
  put(target, record, 'role');
  const content = readOwn(record, 'content');
  if (Array.isArray(content)) target.content = content.map((block) => canonicalContentBlock(block));
  put(target, record, 'normalizedText');
  put(target, record, 'createdAt');
  put(target, record, 'updatedAt');
  put(target, record, 'contentHash');
  put(target, record, 'isPartial');
  put(target, record, 'sourceMetadata');
  return target;
}

function canonicalProject(record: object): Record<string, unknown> {
  const target: Record<string, unknown> = {};
  put(target, record, 'id');
  put(target, record, 'name');
  put(target, record, 'description');
  put(target, record, 'createdAt');
  put(target, record, 'updatedAt');
  return target;
}

function canonicalTag(record: object): Record<string, unknown> {
  const target: Record<string, unknown> = {};
  put(target, record, 'id');
  put(target, record, 'name');
  put(target, record, 'normalizedName');
  put(target, record, 'colorToken');
  put(target, record, 'createdAt');
  return target;
}

function canonicalConversationTag(record: object): Record<string, unknown> {
  const target: Record<string, unknown> = {};
  put(target, record, 'id');
  put(target, record, 'conversationId');
  put(target, record, 'tagId');
  return target;
}

function canonicalSavedItem(record: object): Record<string, unknown> {
  const target: Record<string, unknown> = {};
  put(target, record, 'id');
  put(target, record, 'kind');
  put(target, record, 'conversationId');
  put(target, record, 'messageId');
  put(target, record, 'title');
  put(target, record, 'exactText');
  put(target, record, 'startOffset');
  put(target, record, 'endOffset');
  put(target, record, 'userNote');
  put(target, record, 'createdAt');
  put(target, record, 'updatedAt');
  return target;
}

function canonicalContentBlock(value: unknown): unknown {
  if (!isRecord(value)) return value;
  switch (value.type) {
    case 'text':
      return pick(value, ['type', 'text']);
    case 'code':
      return pick(value, ['type', 'text', 'language']);
    case 'math':
      return pick(value, ['type', 'text', 'displayMode']);
    case 'attachment-ref':
      return pick(value, ['type', 'label', 'kind', 'url', 'mediaType', 'sha256']);
    case 'unsupported':
      return pick(value, ['type', 'label', 'text']);
    default: {
      const sorted: Record<string, unknown> = {};
      for (const key of Object.keys(value).sort()) {
        const child = value[key];
        if (child !== undefined) sorted[key] = child;
      }
      return sorted;
    }
  }
}

function pick(value: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  const picked: Record<string, unknown> = {};
  for (const key of keys) {
    if (!Object.hasOwn(value, key)) continue;
    const child = value[key];
    if (child !== undefined) picked[key] = child;
  }
  return picked;
}

function put(target: Record<string, unknown>, record: object, key: string): void {
  const value = readOwn(record, key);
  if (value !== undefined) target[key] = value;
}

function readOwn(record: object, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(record, key);
  if (descriptor === undefined || descriptor.get !== undefined || !('value' in descriptor))
    return undefined;
  return descriptor.value;
}

function stableStringify(value: unknown): string {
  const json = JSON.stringify(sortKeys(value));
  return typeof json === 'string' ? json : 'undefined';
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((entry) => sortKeys(entry));
  if (!isRecord(value)) return value;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort()) {
    const child = value[key];
    if (child !== undefined) sorted[key] = sortKeys(child);
  }
  return sorted;
}
