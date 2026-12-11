import { describe, expect, it } from 'vitest';
import { ARCHIVE_FORMAT, ARCHIVE_FORMAT_VERSION } from '../../../src/domain/archive.ts';
import type { ArchiveV1 } from '../../../src/domain/archive.ts';
import { createArchiveLocalIndex, planArchiveImport } from '../../../src/domain/archive-plan.ts';
import type { ArchiveLocalIndex } from '../../../src/domain/archive-plan.ts';
import { combineContentHashes } from '../../../src/domain/content-hash.ts';
import type {
  Conversation,
  ConversationTag,
  Message,
  Project,
  SavedItem,
  Tag,
} from '../../../src/domain/types.ts';

const T = '2026-10-24T08:23:00.000Z';
const EMPTY_HASH = combineContentHashes([]);

const FRESH = [
  '11111111-1111-4111-8111-111111111111',
  '11111111-1111-4111-8111-111111111112',
  '11111111-1111-4111-8111-111111111113',
  '11111111-1111-4111-8111-111111111114',
] as const;

function conversation(id: string, sourceKey: string): Conversation {
  const sourceConversationId = sourceKey.slice(sourceKey.lastIndexOf(':') + 1);
  return {
    id,
    sourceProvider: 'chatgpt',
    sourceKey,
    sourceConversationId,
    sourceUrl: `https://chatgpt.com/c/${sourceConversationId}`,
    title: 'Title',
    firstCapturedAt: T,
    lastCapturedAt: T,
    captureMode: 'live',
    contentHash: EMPTY_HASH,
    messageCount: 0,
    pinned: false,
    archived: false,
    lastCaptureStatus: 'ok',
  };
}

function message(
  id: string,
  conversationId: string,
  sequence: number,
  text: string,
  hash: string,
): Message {
  return {
    id,
    conversationId,
    sequence,
    role: 'user',
    content: [{ type: 'text', text }],
    normalizedText: text,
    contentHash: hash,
  };
}

function project(id: string, name = 'Project'): Project {
  return { id, name, createdAt: T, updatedAt: T };
}

function tag(id: string, name: string): Tag {
  return { id, name, normalizedName: name.toLowerCase(), createdAt: T };
}

function join(id: string, conversationId: string, tagId: string): ConversationTag {
  return { id, conversationId, tagId };
}

function saved(
  id: string,
  conversationId: string,
  exactText: string,
  messageId?: string,
): SavedItem {
  const item: SavedItem = {
    id,
    kind: 'note',
    conversationId,
    exactText,
    createdAt: T,
    updatedAt: T,
  };
  if (messageId !== undefined) item.messageId = messageId;
  return item;
}

function archive(parts: Partial<ArchiveV1> = {}): ArchiveV1 {
  return {
    format: ARCHIVE_FORMAT,
    formatVersion: ARCHIVE_FORMAT_VERSION,
    exportedAt: T,
    appVersion: '0.0.1',
    conversations: parts.conversations ?? [],
    messages: parts.messages ?? [],
    projects: parts.projects ?? [],
    tags: parts.tags ?? [],
    conversationTags: parts.conversationTags ?? [],
    savedItems: parts.savedItems ?? [],
  };
}

function plan(
  local: ArchiveLocalIndex,
  rows: ArchiveV1,
  onIdCollision: 'reject' | 'remap',
  createId: () => string = () => FRESH[0],
) {
  return planArchiveImport(local, rows, { onIdCollision, createId });
}

describe('planArchiveImport', () => {
  it('skips an identical reimport', () => {
    const shelf = project('cccccccc-cccc-4ccc-8ccc-ccccccccccc1');
    const row = {
      ...conversation('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'chatgpt:id:same'),
      projectId: shelf.id,
      messageCount: 1,
      contentHash: combineContentHashes(['hash-0']),
    };
    const msg = message('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', row.id, 0, 'hello', 'hash-0');
    const topic = tag('dddddddd-dddd-4ddd-8ddd-ddddddddddd1', 'Topic');
    const link = join('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1', row.id, topic.id);
    const note = saved('ffffffff-ffff-4fff-8fff-fffffffffff1', row.id, 'note', msg.id);
    const parts = {
      conversations: [row],
      messages: [msg],
      projects: [shelf],
      tags: [topic],
      conversationTags: [link],
      savedItems: [note],
    };

    const result = plan(createArchiveLocalIndex(parts), archive(parts), 'remap');

    expect(result.collisions).toEqual([]);
    expect(result.inserts).toEqual({
      conversations: [],
      messages: [],
      projects: [],
      tags: [],
      conversationTags: [],
      savedItems: [],
    });
    expect(result.skips).toEqual({
      conversations: 1,
      messages: 1,
      projects: 1,
      tags: 1,
      conversationTags: 1,
      savedItems: 1,
    });
    expect(Object.values(result.remapped).every((count) => count === 0)).toBe(true);
  });

  it('rejects a recaptured conversation in both modes', () => {
    const stored = conversation('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'chatgpt:id:same');
    const recaptured: Conversation = {
      ...stored,
      contentHash: 'fnv1a64:0000000000000001',
      title: 'Recaptured',
    };
    const rows = archive({ conversations: [recaptured] });
    const local = createArchiveLocalIndex({ conversations: [stored] });

    for (const mode of ['reject', 'remap'] as const) {
      const result = plan(local, rows, mode);
      expect(result.collisions).toEqual([
        {
          code: 'related-record-conflict',
          entity: 'conversations',
          id: stored.id,
          recordIndex: 0,
        },
      ]);
      expect(result.inserts.conversations).toEqual([]);
    }
  });

  it('does not remap a changed message or an unchanged conversation-tag pair', () => {
    const conv = conversation('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'chatgpt:id:same');
    conv.messageCount = 1;
    conv.contentHash = combineContentHashes(['hash-old']);
    const storedMessage = message(
      conv.id.replace('aaaaaaaa', 'bbbbbbbb'),
      conv.id,
      0,
      'old',
      'hash-old',
    );
    const changed = message(storedMessage.id, conv.id, 0, 'new', 'hash-new');
    const topic = tag('dddddddd-dddd-4ddd-8ddd-ddddddddddd1', 'Topic');
    const link = join('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1', conv.id, topic.id);
    const rows = archive({
      conversations: [conv],
      messages: [changed],
      tags: [topic],
      conversationTags: [link],
    });
    const local = createArchiveLocalIndex({
      conversations: [conv],
      messages: [storedMessage],
      tags: [topic],
      conversationTags: [link],
    });

    const result = plan(local, rows, 'remap');

    expect(result.collisions).toEqual([
      {
        code: 'related-record-conflict',
        entity: 'messages',
        id: storedMessage.id,
        recordIndex: 0,
      },
    ]);
    expect(result.inserts.messages).toEqual([]);
    expect(result.inserts.conversationTags).toEqual([]);
    expect(result.skips.conversationTags).toBe(1);
    expect(result.remapped.messages).toBe(0);
    expect(result.remapped.conversationTags).toBe(0);
  });

  it('rejects the same conversation-tag pair under a different id', () => {
    const conv = conversation('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'chatgpt:id:same');
    const topic = tag('dddddddd-dddd-4ddd-8ddd-ddddddddddd1', 'Topic');
    const stored = join('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1', conv.id, topic.id);
    const otherId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2';
    const rows = archive({ conversationTags: [join(otherId, conv.id, topic.id)] });
    const local = createArchiveLocalIndex({ conversationTags: [stored] });

    const result = plan(local, rows, 'remap');

    expect(result.collisions).toEqual([
      {
        code: 'unique-key-collision',
        entity: 'conversationTags',
        id: otherId,
        recordIndex: 0,
      },
    ]);
    expect(result.inserts.conversationTags).toEqual([]);
  });

  it('remaps an edited message whose conversation id was remapped', () => {
    const convId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
    const msgId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
    const localConversation = conversation(convId, 'chatgpt:id:local');
    localConversation.messageCount = 1;
    localConversation.contentHash = 'hash-local';
    const archiveConversation = conversation(convId, 'chatgpt:id:archive');
    archiveConversation.title = 'Archive';
    archiveConversation.messageCount = 1;
    archiveConversation.contentHash = 'hash-archive';
    const localMessage = message(msgId, convId, 0, 'local', 'hash-local');
    const archiveMessage = message(msgId, convId, 0, 'archive', 'hash-archive');
    const rows = archive({
      conversations: [archiveConversation],
      messages: [archiveMessage],
    });
    const local = createArchiveLocalIndex({
      conversations: [localConversation],
      messages: [localMessage],
    });
    let cursor = 0;
    const createId = (): string => FRESH[cursor++] ?? 'not-a-uuid';

    const rejected = plan(local, rows, 'reject', () => {
      throw new Error('reject mode must not allocate an id');
    });
    expect(rejected.collisions).toEqual([
      { code: 'id-collision', entity: 'conversations', id: convId, recordIndex: 0 },
      { code: 'related-record-conflict', entity: 'messages', id: msgId, recordIndex: 0 },
    ]);
    expect(rejected.inserts.conversations).toEqual([]);
    expect(rejected.inserts.messages).toEqual([]);

    const remapped = plan(local, rows, 'remap', createId);
    expect(remapped.collisions).toEqual([]);
    expect(remapped.inserts.conversations.map((row) => row.id)).toEqual([FRESH[0]]);
    expect(remapped.inserts.messages).toEqual([
      { ...archiveMessage, id: FRESH[1], conversationId: FRESH[0] },
    ]);
    expect(localMessage).toEqual(message(msgId, convId, 0, 'local', 'hash-local'));
  });

  it('rejects renamed tags, edited projects, and edited saved items without duplicating them', () => {
    const conv = conversation('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'chatgpt:id:same');
    const storedProject = project('cccccccc-cccc-4ccc-8ccc-ccccccccccc1', 'Old');
    const storedTag = tag('dddddddd-dddd-4ddd-8ddd-ddddddddddd1', 'Old');
    const storedNote = saved('ffffffff-ffff-4fff-8fff-fffffffffff1', conv.id, 'old');
    const rows = archive({
      conversations: [conv],
      projects: [{ ...storedProject, name: 'New' }],
      tags: [tag(storedTag.id, 'New')],
      savedItems: [saved(storedNote.id, conv.id, 'new')],
    });
    const local = createArchiveLocalIndex({
      conversations: [conv],
      projects: [storedProject],
      tags: [storedTag],
      savedItems: [storedNote],
    });

    const result = plan(local, rows, 'remap');

    expect(result.collisions.map((collision) => [collision.code, collision.entity])).toEqual([
      ['related-record-conflict', 'projects'],
      ['related-record-conflict', 'tags'],
      ['related-record-conflict', 'savedItems'],
    ]);
    expect(result.inserts.projects).toEqual([]);
    expect(result.inserts.tags).toEqual([]);
    expect(result.inserts.savedItems).toEqual([]);
    expect(result.remapped.projects).toBe(0);
    expect(result.remapped.tags).toBe(0);
    expect(result.remapped.savedItems).toBe(0);
  });

  it('rejects the same business key under a different id', () => {
    const stored = conversation('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'chatgpt:id:same');
    const otherId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
    const rows = archive({
      conversations: [conversation(otherId, stored.sourceKey)],
    });
    const local = createArchiveLocalIndex({ conversations: [stored] });

    const result = plan(local, rows, 'remap');

    expect(result.collisions).toEqual([
      {
        code: 'unique-key-collision',
        entity: 'conversations',
        id: otherId,
        recordIndex: 0,
      },
    ]);
    expect(result.inserts.conversations).toEqual([]);
  });

  it('remaps an unrelated conversation id and rewrites referrers', () => {
    const convId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
    const msgSameId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
    const msgLocalOnlyId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2';
    const msgFreeId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3';
    const projectId = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1';
    const tagId = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1';
    const tagFreeId = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd2';
    const joinSameId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1';
    const joinFreeId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2';
    const savedSameId = 'ffffffff-ffff-4fff-8fff-fffffffffff1';
    const savedFreeId = 'ffffffff-ffff-4fff-8fff-fffffffffff2';

    const localConversation = conversation(convId, 'chatgpt:id:local');
    localConversation.messageCount = 2;
    localConversation.contentHash = combineContentHashes(['hash-same', 'hash-local']);
    localConversation.projectId = projectId;
    const archiveConversation = conversation(convId, 'chatgpt:id:archive');
    archiveConversation.title = 'Archive';
    archiveConversation.messageCount = 2;
    archiveConversation.contentHash = combineContentHashes(['hash-same', 'hash-free']);
    archiveConversation.projectId = projectId;

    const msgSame = message(msgSameId, convId, 0, 'same', 'hash-same');
    const msgLocalOnly = message(msgLocalOnlyId, convId, 1, 'local-only', 'hash-local');
    const msgFree = message(msgFreeId, convId, 1, 'free', 'hash-free');
    const sharedProject = project(projectId);
    const sharedTag = tag(tagId, 'Topic');
    const freeTag = tag(tagFreeId, 'Other');
    const joinSame = join(joinSameId, convId, tagId);
    const joinFree = join(joinFreeId, convId, tagFreeId);
    const savedSame = saved(savedSameId, convId, 'same-note', msgSameId);
    const savedFree = saved(savedFreeId, convId, 'free-note', msgSameId);

    const rows = archive({
      conversations: [archiveConversation],
      messages: [msgSame, msgFree],
      projects: [sharedProject],
      tags: [sharedTag, freeTag],
      conversationTags: [joinSame, joinFree],
      savedItems: [savedSame, savedFree],
    });
    const local = createArchiveLocalIndex({
      conversations: [localConversation],
      messages: [msgSame, msgLocalOnly],
      projects: [sharedProject],
      tags: [sharedTag, freeTag],
      conversationTags: [joinSame],
      savedItems: [savedSame],
    });
    let cursor = 0;
    const createId = (): string => FRESH[cursor++] ?? 'not-a-uuid';

    const rejected = plan(local, rows, 'reject', () => {
      throw new Error('reject mode must not allocate an id');
    });
    expect(rejected.collisions).toEqual([
      { code: 'id-collision', entity: 'conversations', id: convId, recordIndex: 0 },
      { code: 'unique-key-collision', entity: 'messages', id: msgFreeId, recordIndex: 1 },
    ]);
    expect(rejected.inserts.conversations).toEqual([]);

    const remapped = plan(local, rows, 'remap', createId);
    expect(remapped.collisions).toEqual([]);
    expect(remapped.inserts.conversations).toEqual([{ ...archiveConversation, id: FRESH[0] }]);
    expect(remapped.inserts.projects).toEqual([]);
    expect(remapped.inserts.tags).toEqual([]);
    expect(remapped.inserts.messages).toEqual([
      { ...msgSame, id: FRESH[1], conversationId: FRESH[0] },
      { ...msgFree, conversationId: FRESH[0] },
    ]);
    expect(remapped.inserts.conversationTags).toEqual([
      { id: FRESH[2], conversationId: FRESH[0], tagId },
      { id: joinFreeId, conversationId: FRESH[0], tagId: tagFreeId },
    ]);
    expect(remapped.inserts.savedItems).toEqual([
      { ...savedSame, id: FRESH[3], conversationId: FRESH[0], messageId: FRESH[1] },
      { ...savedFree, conversationId: FRESH[0], messageId: FRESH[1] },
    ]);
    expect(remapped.remapped).toEqual({
      conversations: 1,
      messages: 1,
      projects: 0,
      tags: 0,
      conversationTags: 1,
      savedItems: 1,
    });
    expect(remapped.skips).toEqual({
      conversations: 0,
      messages: 0,
      projects: 1,
      tags: 2,
      conversationTags: 0,
      savedItems: 0,
    });
    expect(remapped.origins.conversations.get(FRESH[0])).toEqual({ id: convId, recordIndex: 0 });
    expect(remapped.origins.messages.get(FRESH[1])).toEqual({ id: msgSameId, recordIndex: 0 });
    expect(remapped.origins.messages.get(msgFreeId)).toEqual({ id: msgFreeId, recordIndex: 1 });
  });

  it('rejects an edited saved item even when its conversation is remapped', () => {
    const convId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
    const noteId = 'ffffffff-ffff-4fff-8fff-fffffffffff1';
    const stored = saved(noteId, convId, 'old');
    const rows = archive({
      conversations: [conversation(convId, 'chatgpt:id:archive')],
      savedItems: [saved(noteId, convId, 'new')],
    });
    const local = createArchiveLocalIndex({
      conversations: [conversation(convId, 'chatgpt:id:local')],
      savedItems: [stored],
    });

    const result = plan(local, rows, 'remap');

    expect(result.collisions).toEqual([
      { code: 'related-record-conflict', entity: 'savedItems', id: noteId, recordIndex: 0 },
    ]);
    expect(result.inserts.savedItems).toEqual([]);
  });

  it('fails closed when createId cannot return a fresh canonical id', () => {
    const convId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
    const localId = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1';
    const stored = conversation(convId, 'chatgpt:id:local');
    const incoming = conversation(convId, 'chatgpt:id:archive');
    const msg = message('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', convId, 0, 'same', 'hash-same');
    const baseLocal = createArchiveLocalIndex({
      conversations: [stored],
      projects: [project(localId)],
    });

    const fileOnlyId = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc2';
    const fileId = plan(
      baseLocal,
      archive({ conversations: [incoming], projects: [project(fileOnlyId)] }),
      'remap',
      () => fileOnlyId,
    );
    expect(fileId.collisions).toEqual([
      { code: 'id-allocation-failed', entity: 'conversations', id: convId, recordIndex: 0 },
    ]);
    expect(fileId.inserts.conversations).toEqual([]);

    const uppercase = plan(
      baseLocal,
      archive({ conversations: [incoming] }),
      'remap',
      () => 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA',
    );
    expect(uppercase.collisions.map((collision) => collision.code)).toEqual([
      'id-allocation-failed',
    ]);

    const localClash = plan(
      baseLocal,
      archive({ conversations: [incoming] }),
      'remap',
      () => localId,
    );
    expect(localClash.collisions.map((collision) => collision.code)).toEqual([
      'id-allocation-failed',
    ]);

    const repeat = plan(
      createArchiveLocalIndex({ conversations: [stored], messages: [msg] }),
      archive({ conversations: [incoming], messages: [msg] }),
      'remap',
      () => FRESH[0],
    );
    expect(repeat.collisions).toEqual([
      {
        code: 'id-allocation-failed',
        entity: 'messages',
        id: msg.id,
        recordIndex: 0,
      },
    ]);

    const malformed = plan(
      baseLocal,
      archive({ conversations: [incoming] }),
      'remap',
      () => 'not-a-uuid',
    );
    expect(malformed.collisions.map((collision) => collision.code)).toEqual([
      'id-allocation-failed',
    ]);
    expect(malformed.inserts.conversations).toEqual([]);
  });

  it('fails closed when the local index lists an archive id without loading its row', () => {
    const row = conversation('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'chatgpt:id:same');
    const local = createArchiveLocalIndex({ ids: { conversations: [row.id] } });

    for (const mode of ['reject', 'remap'] as const) {
      const result = plan(local, archive({ conversations: [row] }), mode);
      expect(result.collisions).toEqual([
        { code: 'id-collision', entity: 'conversations', id: row.id, recordIndex: 0 },
      ]);
      expect(result.inserts.conversations).toEqual([]);
    }
  });

  it('rejects a tag name owned by a different local tag id', () => {
    const stored = tag('dddddddd-dddd-4ddd-8ddd-ddddddddddd1', 'Topic');
    const incoming = tag('dddddddd-dddd-4ddd-8ddd-ddddddddddd2', 'TOPIC');
    const result = plan(
      createArchiveLocalIndex({ tags: [stored] }),
      archive({ tags: [incoming] }),
      'remap',
    );

    expect(result.collisions).toEqual([
      { code: 'unique-key-collision', entity: 'tags', id: incoming.id, recordIndex: 0 },
    ]);
    expect(result.inserts.tags).toEqual([]);
  });

  it('truncates the collision list at maxCollisions', () => {
    const rows = archive({
      projects: [
        project('cccccccc-cccc-4ccc-8ccc-ccccccccccc1', 'New'),
        project('cccccccc-cccc-4ccc-8ccc-ccccccccccc2', 'New'),
        project('cccccccc-cccc-4ccc-8ccc-ccccccccccc3', 'New'),
      ],
    });
    const local = createArchiveLocalIndex({
      projects: rows.projects.map((row) => ({ ...row, name: 'Old' })),
    });

    const result = planArchiveImport(local, rows, {
      onIdCollision: 'remap',
      createId: () => FRESH[0],
      maxCollisions: 1,
    });

    expect(result.collisions).toEqual([
      {
        code: 'related-record-conflict',
        entity: 'projects',
        id: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1',
        recordIndex: 0,
      },
    ]);
    expect(result.collisionsTruncated).toBe(true);
  });
});
