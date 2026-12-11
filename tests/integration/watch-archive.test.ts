import { describe, expect, it } from 'vitest';
import { createDefaultSettings } from '../../src/domain/types.ts';
import type {
  Conversation,
  ConversationTag,
  ImportJob,
  Message,
  Project,
  SavedItem,
  Tag,
} from '../../src/domain/types.ts';
import { watchArchiveChanges } from '../../src/features/library/watch-archive.ts';
import { createTestDatabase } from './helpers.ts';

const at = '2026-10-24T08:23:00.000Z';

describe('watchArchiveChanges', () => {
  it('hears archive-table writes in this database and ignores the rest', async () => {
    const db = createTestDatabase();
    const other = createTestDatabase(`${db.name}-other`);
    await db.open();
    await other.open();
    let calls = 0;
    const stop = watchArchiveChanges(db.name, () => {
      calls += 1;
    });

    const conversation: Conversation = {
      id: 'conversation-1',
      sourceProvider: 'chatgpt',
      sourceKey: 'chatgpt:id:one',
      title: 'One',
      firstCapturedAt: at,
      lastCapturedAt: at,
      captureMode: 'live',
      contentHash: 'hash-conversation',
      messageCount: 1,
      pinned: false,
      archived: false,
      lastCaptureStatus: 'ok',
    };
    await db.conversations.add(conversation);
    expect(calls).toBe(1);

    const message: Message = {
      id: 'message-1',
      conversationId: conversation.id,
      sequence: 0,
      role: 'user',
      content: [{ type: 'text', text: 'Hello' }],
      normalizedText: 'Hello',
      contentHash: 'hash-message',
    };
    await db.messages.add(message);
    expect(calls).toBe(2);

    const project: Project = {
      id: 'project-1',
      name: 'Project',
      createdAt: at,
      updatedAt: at,
    };
    await db.projects.add(project);
    expect(calls).toBe(3);

    const tag: Tag = {
      id: 'tag-1',
      name: 'Topic',
      normalizedName: 'topic',
      createdAt: at,
    };
    await db.tags.add(tag);
    expect(calls).toBe(4);

    const link: ConversationTag = {
      id: 'link-1',
      conversationId: conversation.id,
      tagId: tag.id,
    };
    await db.conversationTags.add(link);
    expect(calls).toBe(5);

    const saved: SavedItem = {
      id: 'saved-1',
      kind: 'excerpt',
      conversationId: conversation.id,
      exactText: 'Hello',
      createdAt: at,
      updatedAt: at,
    };
    await db.savedItems.add(saved);
    expect(calls).toBe(6);

    await db.settings.add(createDefaultSettings(at));
    expect(calls).toBe(6);

    const job: ImportJob = {
      id: 'job-1',
      sourceLabel: 'archive',
      sourceFormat: 'total-recall',
      status: 'completed',
    };
    await db.importJobs.add(job);
    expect(calls).toBe(6);

    await other.conversations.add({
      ...conversation,
      id: 'conversation-2',
      sourceKey: 'chatgpt:id:two',
    });
    expect(calls).toBe(6);

    stop();
    await db.conversations.add({
      ...conversation,
      id: 'conversation-3',
      sourceKey: 'chatgpt:id:three',
    });
    expect(calls).toBe(6);
  });
});
