import type { ArchiveDatabase } from '../db/database.ts';
import { createRepositories } from '../db/repositories.ts';
import type { NewMessage } from '../db/repositories.ts';
import { runArchiveTransaction } from '../db/transaction.ts';
import {
  combineContentHashes,
  hashMessageContent,
  normalizedText,
  type ContentHasher,
} from '../domain/content-hash.ts';
import { reconcileMessages, toReconcileSnapshotMessage } from '../domain/reconcile-messages.ts';
import type { SnapshotIssueCode, ValidatedCaptureSnapshot } from '../domain/snapshot.ts';
import { validateCaptureSnapshot } from '../domain/snapshot.ts';
import type {
  CaptureMode,
  ContentBlock,
  Conversation,
  Message,
  MessageRole,
} from '../domain/types.ts';
import { acceptAttachmentTransports, type PreparedAttachment } from './attachment-transport.ts';

const UNTITLED_CONVERSATION = 'Untitled conversation';

export interface PreparedSnapshotMessage {
  role: MessageRole;
  content: ContentBlock[];
  contentHash: string;
  normalizedText: string;
  sourceMessageId?: string;
  sourceCreatedAt?: string;
  isPartial?: boolean;
}

export type UpsertCaptureResult =
  | {
      status: 'created' | 'updated' | 'unchanged' | 'diverged';
      conversationId: string;
      warnings: string[];
    }
  | { status: 'rejected'; code: 'invalid-snapshot'; issues: SnapshotIssueCode[] }
  | {
      status: 'rejected';
      code: 'stale-snapshot';
      conversationId: string;
      warnings: string[];
    }
  | {
      status: 'skipped';
      reason: 'live-capture' | 'stale-source' | 'ambiguous-time' | 'content-mismatch' | 'trashed';
      conversationId: string;
    };

export interface UpsertCaptureOptions {
  hasher?: ContentHasher;
  /** Written on create. Updates keep the stored capture mode. */
  captureMode?: CaptureMode;
  /** Live captures mark divergence. Import passes `skip` and leaves the row unchanged. */
  onDiverged?: 'mark' | 'skip';
  /**
   * Re-checked after the source-key read and before reconcile, inside the write
   * transaction. Live captures omit it.
   */
  importGuard?: { adapterId: string; allowMissingSourceTime: boolean };
  /**
   * Re-checked after the source-key read, inside the write transaction. An existing
   * row with a different `contentHash` is skipped and left unchanged.
   */
  expectedContentHash?: string;
  /**
   * Byte payloads that accompany the snapshot. A hash that does not match is
   * dropped and reported as a warning. The text capture still commits.
   */
  attachments?: readonly unknown[] | undefined;
}

export async function upsertCaptureSnapshot(
  db: ArchiveDatabase,
  input: unknown,
  options?: UpsertCaptureOptions,
): Promise<UpsertCaptureResult> {
  const validated = validateCaptureSnapshot(input);
  if (!validated.ok) {
    return { status: 'rejected', code: 'invalid-snapshot', issues: validated.issues };
  }

  const accepted = await acceptAttachmentTransports(validated.snapshot, options?.attachments);
  const hasher = options?.hasher ?? hashMessageContent;
  const prepared = await Promise.all(
    accepted.snapshot.messages.map(async (message) => prepareMessage(message, hasher)),
  );
  const warnings = warningCodes(accepted.snapshot.warnings);

  const written = await runArchiveTransaction(db, () =>
    writeSnapshot(db, accepted.snapshot, prepared, warnings, options),
  );
  if (
    (written.status === 'created' ||
      written.status === 'updated' ||
      written.status === 'unchanged') &&
    accepted.attachments.length > 0
  ) {
    try {
      // Blob writes commit the surrounding message transaction early, so the
      // bytes are stored in the next archive transaction after the text commits.
      const stored = await storeAttachments(
        db,
        written.conversationId,
        accepted.snapshot.capturedAt,
        accepted.attachments,
      );
      if (!stored) {
        return {
          ...written,
          warnings: [...new Set([...written.warnings, 'attachment-unavailable'])],
        };
      }
    } catch {
      return {
        ...written,
        warnings: [...new Set([...written.warnings, 'attachment-unavailable'])],
      };
    }
  }
  return written;
}

async function prepareMessage(
  message: ValidatedCaptureSnapshot['messages'][number],
  hasher: ContentHasher,
): Promise<PreparedSnapshotMessage> {
  const prepared: PreparedSnapshotMessage = {
    role: message.role,
    content: message.content,
    normalizedText: normalizedText(message.content),
    contentHash: await hasher(message.role, message.content),
  };
  if (message.sourceMessageId !== undefined) prepared.sourceMessageId = message.sourceMessageId;
  if (message.sourceCreatedAt !== undefined) prepared.sourceCreatedAt = message.sourceCreatedAt;
  if (message.isPartial === true) prepared.isPartial = true;
  return prepared;
}

async function writeSnapshot(
  db: ArchiveDatabase,
  snapshot: ValidatedCaptureSnapshot,
  prepared: PreparedSnapshotMessage[],
  warnings: string[],
  options: UpsertCaptureOptions | undefined,
): Promise<UpsertCaptureResult> {
  const repos = createRepositories(db);
  const existing = await repos.conversations.findBySourceKey(snapshot.sourceKey);
  if (existing?.trashedAt !== undefined) {
    return { status: 'skipped', reason: 'trashed', conversationId: existing.id };
  }
  if (
    existing &&
    options?.expectedContentHash !== undefined &&
    existing.contentHash !== options.expectedContentHash
  ) {
    return {
      status: 'skipped',
      reason: 'content-mismatch',
      conversationId: existing.id,
    };
  }
  if (existing && options?.importGuard) {
    const skipped = importSkip(existing, snapshot, options.importGuard);
    if (skipped) return skipped;
  }
  if (existing && snapshot.capturedAt < existing.lastCapturedAt) {
    return {
      status: 'rejected',
      code: 'stale-snapshot',
      conversationId: existing.id,
      warnings,
    };
  }

  if (!existing) {
    const conversationId = await createConversation(db, snapshot, prepared, options);
    return { status: 'created', conversationId, warnings };
  }

  const storedMessages = await repos.messages.listByConversation(existing.id);
  const plan = reconcileMessages(storedMessages, prepared.map(toReconcileSnapshotMessage));
  const latest = await repos.conversations.get(existing.id);
  if (latest?.trashedAt !== undefined) {
    return { status: 'skipped', reason: 'trashed', conversationId: existing.id };
  }
  if (plan.status === 'diverged') {
    if (options?.onDiverged === 'skip') {
      return { status: 'diverged', conversationId: existing.id, warnings };
    }
    const diverged = withDivergence(existing, snapshot.capturedAt);
    if (!sameConversation(existing, diverged)) {
      await repos.conversations.put(diverged);
    }
    return { status: 'diverged', conversationId: existing.id, warnings };
  }

  let messagesChanged = false;
  const hashBySequence = new Map<number, string>();
  for (const message of storedMessages) {
    hashBySequence.set(message.sequence, message.contentHash);
  }
  const storedById = new Map(storedMessages.map((message) => [message.id, message]));

  for (const update of plan.updates) {
    const storedMessage = storedById.get(update.storedId);
    const snapMessage = prepared[update.snapshotIndex];
    if (!storedMessage || !snapMessage) {
      throw new Error('Reconciliation referenced a missing message.');
    }
    const nextMessage = applyMessageUpdate(storedMessage, snapMessage);
    hashBySequence.set(storedMessage.sequence, snapMessage.contentHash);
    if (!sameMessage(storedMessage, nextMessage)) {
      messagesChanged = true;
      await repos.messages.put(nextMessage);
    }
  }

  let maxSequence = storedMessages.reduce((max, message) => Math.max(max, message.sequence), -1);
  for (const snapshotIndex of plan.appends) {
    const snapMessage = prepared[snapshotIndex];
    if (!snapMessage) {
      throw new Error('Reconciliation referenced a missing snapshot message.');
    }
    maxSequence += 1;
    await repos.messages.create(messageFromSnapshot(existing.id, maxSequence, snapMessage));
    hashBySequence.set(maxSequence, snapMessage.contentHash);
    messagesChanged = true;
  }

  const contentHash = combineContentHashes(
    [...hashBySequence.entries()]
      .sort((left, right) => left[0] - right[0])
      .map((entry) => entry[1]),
  );
  const next = buildUpdatedConversation(
    existing,
    snapshot,
    prepared,
    contentHash,
    storedMessages.length + plan.appends.length,
  );
  const metadataChanged = captureMetadataChanged(existing, next);
  if (messagesChanged || metadataChanged || next.lastCapturedAt !== existing.lastCapturedAt) {
    await repos.conversations.put(next);
  }
  return {
    status: messagesChanged || metadataChanged ? 'updated' : 'unchanged',
    conversationId: existing.id,
    warnings,
  };
}

function importSkip(
  existing: Conversation,
  snapshot: ValidatedCaptureSnapshot,
  guard: { adapterId: string; allowMissingSourceTime: boolean },
): UpsertCaptureResult | undefined {
  if (existing.adapterId !== guard.adapterId) {
    return { status: 'skipped', reason: 'live-capture', conversationId: existing.id };
  }
  const incoming = snapshot.sourceUpdatedAt;
  if (incoming !== undefined && existing.updatedAt !== undefined && incoming < existing.updatedAt) {
    return { status: 'skipped', reason: 'stale-source', conversationId: existing.id };
  }
  if (incoming === undefined && !guard.allowMissingSourceTime) {
    return { status: 'skipped', reason: 'ambiguous-time', conversationId: existing.id };
  }
  return undefined;
}

async function createConversation(
  db: ArchiveDatabase,
  snapshot: ValidatedCaptureSnapshot,
  prepared: PreparedSnapshotMessage[],
  options: UpsertCaptureOptions | undefined,
): Promise<string> {
  const repos = createRepositories(db);
  const id = crypto.randomUUID();
  const hashes: string[] = [];
  let sequence = -1;
  for (const message of prepared) {
    sequence += 1;
    hashes.push(message.contentHash);
    await repos.messages.create(messageFromSnapshot(id, sequence, message));
  }

  const conversation: Conversation = {
    id,
    sourceProvider: snapshot.sourceProvider,
    sourceKey: snapshot.sourceKey,
    title: snapshot.sourceTitle ?? UNTITLED_CONVERSATION,
    firstCapturedAt: snapshot.capturedAt,
    lastCapturedAt: snapshot.capturedAt,
    captureMode: options?.captureMode ?? 'live',
    adapterId: snapshot.adapterId,
    adapterVersion: snapshot.adapterVersion,
    contentHash: combineContentHashes(hashes),
    messageCount: prepared.length,
    pinned: false,
    archived: false,
    lastCaptureStatus: 'ok',
  };
  if (snapshot.sourceUrl !== undefined) conversation.sourceUrl = snapshot.sourceUrl;
  if (snapshot.sourceConversationId !== undefined) {
    conversation.sourceConversationId = snapshot.sourceConversationId;
  }
  if (snapshot.sourceTitle !== undefined) conversation.sourceTitle = snapshot.sourceTitle;
  const createdAt = earliestSourceTime(prepared) ?? snapshot.sourceCreatedAt;
  if (createdAt !== undefined) conversation.createdAt = createdAt;
  if (snapshot.sourceUpdatedAt !== undefined) conversation.updatedAt = snapshot.sourceUpdatedAt;
  if (snapshot.sourceMetadata !== undefined) conversation.sourceMetadata = snapshot.sourceMetadata;
  await repos.conversations.create(conversation);
  return id;
}

function messageFromSnapshot(
  conversationId: string,
  sequence: number,
  message: PreparedSnapshotMessage,
): NewMessage {
  const created: NewMessage = {
    id: crypto.randomUUID(),
    conversationId,
    sequence,
    role: message.role,
    content: message.content,
    normalizedText: message.normalizedText,
    contentHash: message.contentHash,
  };
  if (message.sourceMessageId !== undefined) created.sourceMessageId = message.sourceMessageId;
  if (message.sourceCreatedAt !== undefined) created.createdAt = message.sourceCreatedAt;
  if (message.isPartial === true) created.isPartial = true;
  return created;
}

function applyMessageUpdate(stored: Message, snapshot: PreparedSnapshotMessage): Message {
  const next: Message = {
    id: stored.id,
    conversationId: stored.conversationId,
    sequence: stored.sequence,
    role: snapshot.role,
    content: snapshot.content,
    normalizedText: snapshot.normalizedText,
    contentHash: snapshot.contentHash,
  };
  const sourceMessageId = snapshot.sourceMessageId ?? stored.sourceMessageId;
  if (sourceMessageId !== undefined) next.sourceMessageId = sourceMessageId;
  if (stored.createdAt !== undefined) next.createdAt = stored.createdAt;
  if (stored.updatedAt !== undefined) next.updatedAt = stored.updatedAt;
  if (snapshot.isPartial === true) next.isPartial = true;
  if (stored.sourceMetadata !== undefined) next.sourceMetadata = stored.sourceMetadata;
  return next;
}

function buildUpdatedConversation(
  stored: Conversation,
  snapshot: ValidatedCaptureSnapshot,
  prepared: PreparedSnapshotMessage[],
  contentHash: string,
  messageCount: number,
): Conversation {
  const next: Conversation = {
    id: stored.id,
    sourceProvider: stored.sourceProvider,
    sourceKey: stored.sourceKey,
    title: nextTitle(stored, snapshot.sourceTitle),
    firstCapturedAt: stored.firstCapturedAt,
    lastCapturedAt:
      snapshot.capturedAt > stored.lastCapturedAt ? snapshot.capturedAt : stored.lastCapturedAt,
    captureMode: stored.captureMode,
    adapterId: snapshot.adapterId,
    adapterVersion: snapshot.adapterVersion,
    contentHash,
    messageCount,
    pinned: stored.pinned,
    archived: stored.archived,
    lastCaptureStatus: 'ok',
  };
  if (stored.trashedAt !== undefined) next.trashedAt = stored.trashedAt;
  const sourceUrl = snapshot.sourceUrl ?? stored.sourceUrl;
  if (sourceUrl !== undefined) next.sourceUrl = sourceUrl;
  const sourceConversationId = snapshot.sourceConversationId ?? stored.sourceConversationId;
  if (sourceConversationId !== undefined) next.sourceConversationId = sourceConversationId;
  if (snapshot.sourceTitle !== undefined) {
    next.sourceTitle = snapshot.sourceTitle;
  } else if (stored.sourceTitle !== undefined) {
    next.sourceTitle = stored.sourceTitle;
  }
  if (stored.projectId !== undefined) next.projectId = stored.projectId;
  const createdAt = stored.createdAt ?? earliestSourceTime(prepared) ?? snapshot.sourceCreatedAt;
  if (createdAt !== undefined) next.createdAt = createdAt;
  const updatedAt = nextUpdatedAt(stored.updatedAt, snapshot.sourceUpdatedAt);
  if (updatedAt !== undefined) next.updatedAt = updatedAt;
  const sourceMetadata = stored.sourceMetadata ?? snapshot.sourceMetadata;
  if (sourceMetadata !== undefined) next.sourceMetadata = sourceMetadata;
  return next;
}

function nextUpdatedAt(
  stored: string | undefined,
  incoming: string | undefined,
): string | undefined {
  if (incoming === undefined) return stored;
  if (stored === undefined || incoming > stored) return incoming;
  return stored;
}

function withDivergence(stored: Conversation, capturedAt: string): Conversation {
  const next: Conversation = {
    id: stored.id,
    sourceProvider: stored.sourceProvider,
    sourceKey: stored.sourceKey,
    title: stored.title,
    firstCapturedAt: stored.firstCapturedAt,
    lastCapturedAt: capturedAt > stored.lastCapturedAt ? capturedAt : stored.lastCapturedAt,
    captureMode: stored.captureMode,
    contentHash: stored.contentHash,
    messageCount: stored.messageCount,
    pinned: stored.pinned,
    archived: stored.archived,
    lastCaptureStatus: 'diverged',
    lastCaptureIssue: 'reconciliation-ambiguous',
  };
  if (stored.trashedAt !== undefined) next.trashedAt = stored.trashedAt;
  if (stored.sourceConversationId !== undefined) {
    next.sourceConversationId = stored.sourceConversationId;
  }
  if (stored.sourceUrl !== undefined) next.sourceUrl = stored.sourceUrl;
  if (stored.sourceTitle !== undefined) next.sourceTitle = stored.sourceTitle;
  if (stored.projectId !== undefined) next.projectId = stored.projectId;
  if (stored.createdAt !== undefined) next.createdAt = stored.createdAt;
  if (stored.updatedAt !== undefined) next.updatedAt = stored.updatedAt;
  if (stored.adapterId !== undefined) next.adapterId = stored.adapterId;
  if (stored.adapterVersion !== undefined) next.adapterVersion = stored.adapterVersion;
  if (stored.sourceMetadata !== undefined) next.sourceMetadata = stored.sourceMetadata;
  return next;
}

function nextTitle(stored: Conversation, sourceTitle: string | undefined): string {
  if (sourceTitle === undefined) {
    return stored.title;
  }
  const followsProvider =
    stored.sourceTitle !== undefined
      ? stored.title === stored.sourceTitle
      : stored.title === UNTITLED_CONVERSATION;
  return followsProvider ? sourceTitle : stored.title;
}

function earliestSourceTime(messages: readonly PreparedSnapshotMessage[]): string | undefined {
  let earliest: string | undefined;
  for (const message of messages) {
    if (message.sourceCreatedAt === undefined) {
      continue;
    }
    if (earliest === undefined || message.sourceCreatedAt < earliest) {
      earliest = message.sourceCreatedAt;
    }
  }
  return earliest;
}

function sameMessage(left: Message, right: Message): boolean {
  return (
    left.role === right.role &&
    left.sequence === right.sequence &&
    left.contentHash === right.contentHash &&
    left.normalizedText === right.normalizedText &&
    left.sourceMessageId === right.sourceMessageId &&
    left.isPartial === right.isPartial &&
    left.createdAt === right.createdAt &&
    JSON.stringify(left.content) === JSON.stringify(right.content)
  );
}

function captureMetadataChanged(left: Conversation, right: Conversation): boolean {
  return (
    left.sourceUrl !== right.sourceUrl ||
    left.sourceTitle !== right.sourceTitle ||
    left.title !== right.title ||
    left.adapterId !== right.adapterId ||
    left.adapterVersion !== right.adapterVersion ||
    left.contentHash !== right.contentHash ||
    left.messageCount !== right.messageCount ||
    left.createdAt !== right.createdAt ||
    left.updatedAt !== right.updatedAt ||
    metadataJson(left.sourceMetadata) !== metadataJson(right.sourceMetadata) ||
    left.sourceConversationId !== right.sourceConversationId ||
    left.lastCaptureStatus !== right.lastCaptureStatus ||
    left.lastCaptureIssue !== right.lastCaptureIssue
  );
}

function metadataJson(value: Record<string, unknown> | undefined): string {
  return value === undefined ? '' : JSON.stringify(value);
}

function sameConversation(left: Conversation, right: Conversation): boolean {
  return !captureMetadataChanged(left, right) && left.lastCapturedAt === right.lastCapturedAt;
}

function warningCodes(warnings: ReadonlyArray<{ code: string }>): string[] {
  return [...new Set(warnings.map((warning) => warning.code))];
}

async function storeAttachments(
  db: ArchiveDatabase,
  conversationId: string,
  capturedAt: string,
  attachments: readonly PreparedAttachment[],
): Promise<boolean> {
  const repos = createRepositories(db);
  let stored = true;
  for (const attachment of attachments) {
    const result = await repos.attachments.put({
      conversationId,
      sha256: attachment.sha256,
      mediaType: attachment.mediaType,
      byteSize: attachment.byteSize,
      label: attachment.label,
      data: attachment.data,
      capturedAt,
    });
    if (result.status === 'skipped') stored = false;
  }
  return stored;
}
