import { describe, expect, it } from 'vitest';
import {
  createRepositories,
  type NewConversation,
  type NewMessage,
} from '../../src/db/repositories.ts';
import { createLibraryClient } from '../../src/features/library/load-library.ts';
import { LibrarySearchError } from '../../src/features/library/library-sections.ts';
import { loadSearchCorpus } from '../../src/features/library/search-library.ts';
import { buildSearchIndex } from '../../src/search/index.ts';
import { toSearchDocuments } from '../../src/search/corpus.ts';
import { createTestDatabase } from './helpers.ts';

const capturedAt = '2026-10-24T08:23:00.000Z';

function conversationInput(overrides: Partial<NewConversation> = {}): NewConversation {
  return {
    sourceProvider: 'chatgpt',
    sourceKey: `chatgpt:id:${crypto.randomUUID()}`,
    title: 'Untitled conversation',
    firstCapturedAt: capturedAt,
    lastCapturedAt: capturedAt,
    captureMode: 'live',
    contentHash: 'fnv1a64:cbf29ce484222325',
    messageCount: 1,
    pinned: false,
    archived: false,
    lastCaptureStatus: 'ok',
    ...overrides,
  };
}

function messageInput(conversationId: string, overrides: Partial<NewMessage> = {}): NewMessage {
  return {
    conversationId,
    sequence: 0,
    role: 'user',
    content: [{ type: 'text', text: 'Hello' }],
    normalizedText: 'Hello',
    contentHash: 'hash-hello',
    ...overrides,
  };
}

describe('search corpus', () => {
  it('lists messages by conversation id then sequence and skips orphans', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const later = await repos.conversations.create(
      conversationInput({ id: 'conv-b', title: 'Later', sourceKey: 'chatgpt:id:conv-b' }),
    );
    const earlier = await repos.conversations.create(
      conversationInput({
        id: 'conv-a',
        title: 'Earlier',
        sourceKey: 'chatgpt:id:conv-a',
        pinned: true,
        archived: true,
        sourceProvider: 'claude',
      }),
    );
    await repos.messages.create(
      messageInput(later.id, { id: 'message-b', sequence: 0, normalizedText: 'beta' }),
    );
    await repos.messages.create(
      messageInput(earlier.id, { id: 'message-a1', sequence: 1, normalizedText: 'second' }),
    );
    await repos.messages.create(
      messageInput(earlier.id, { id: 'message-a0', sequence: 0, normalizedText: 'first' }),
    );
    await repos.messages.create(
      messageInput('missing-conversation', {
        id: 'orphan',
        sequence: 0,
        normalizedText: 'orphan term',
      }),
    );
    const project = await repos.projects.create({
      name: 'Geometry',
      createdAt: capturedAt,
      updatedAt: capturedAt,
    });
    await repos.conversations.put({ ...earlier, projectId: project.id });
    const tag = await repos.tags.create({ name: 'Hodge', createdAt: capturedAt });
    await repos.conversationTags.create({ conversationId: earlier.id, tagId: tag.id });
    await repos.conversations.put({ ...later, projectId: 'deleted-project' });
    await repos.conversationTags.create({ conversationId: later.id, tagId: 'missing-tag' });

    expect(
      (await repos.messages.list()).map((message) => [message.conversationId, message.sequence]),
    ).toEqual([
      ['conv-a', 0],
      ['conv-a', 1],
      ['conv-b', 0],
      ['missing-conversation', 0],
    ]);

    const [conversations, messages, projects, tags, conversationTags] = await Promise.all([
      repos.conversations.list(),
      repos.messages.list(),
      repos.projects.list(),
      repos.tags.list(),
      repos.conversationTags.list(),
    ]);
    const pure = toSearchDocuments({ conversations, messages, projects, tags, conversationTags });
    const loaded = await loadSearchCorpus(repos);
    expect(loaded).toEqual(pure);
    expect(loaded.some((document) => document.kind === 'message' && document.id === 'orphan')).toBe(
      false,
    );
    const conversation = loaded.find(
      (document) => document.kind === 'conversation' && document.id === 'conv-a',
    );
    expect(conversation).toMatchObject({
      kind: 'conversation',
      title: 'Earlier',
      projectName: 'Geometry',
      tagNames: [{ id: tag.id, name: 'Hodge' }],
    });
    expect(conversation).not.toHaveProperty('pinned');
    expect(conversation).not.toHaveProperty('archived');
    expect(conversation).not.toHaveProperty('sourceProvider');
    expect(conversation).not.toHaveProperty('lastCapturedAt');
    const unassigned = loaded.find(
      (document) => document.kind === 'conversation' && document.id === 'conv-b',
    );
    expect(unassigned).toMatchObject({ kind: 'conversation', tagNames: [] });
    expect(unassigned).not.toHaveProperty('projectName');
  });

  it('leaves trashed chats, their messages, and their tag links out of search', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const visible = await repos.conversations.create(
      conversationInput({ id: 'visible', title: 'Visible', sourceKey: 'chatgpt:id:visible' }),
    );
    const hidden = await repos.conversations.create(
      conversationInput({
        id: 'hidden',
        title: 'Hidden',
        sourceKey: 'chatgpt:id:hidden',
        trashedAt: capturedAt,
      }),
    );
    await repos.messages.create(
      messageInput(visible.id, { id: 'visible-message', normalizedText: 'visible term' }),
    );
    await repos.messages.create(
      messageInput(hidden.id, { id: 'hidden-message', normalizedText: 'hidden term' }),
    );
    const tag = await repos.tags.create({ name: 'Secret', createdAt: capturedAt });
    await repos.conversationTags.create({ conversationId: hidden.id, tagId: tag.id });
    await repos.conversationTags.create({ conversationId: visible.id, tagId: tag.id });

    const documents = await loadSearchCorpus(repos);
    expect(documents.map((document) => document.id).sort()).toEqual(['visible', 'visible-message']);
    const conversation = documents.find((document) => document.kind === 'conversation');
    expect(conversation).toMatchObject({
      tagNames: [{ id: tag.id, name: 'Secret' }],
    });
  });

  it('drops a replaced message term on the next build', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const conversation = await repos.conversations.create(
      conversationInput({ id: 'conv-1', title: 'Notes', sourceKey: 'chatgpt:id:conv-1' }),
    );
    const stored = await repos.messages.create(
      messageInput(conversation.id, {
        id: 'message-1',
        role: 'assistant',
        normalizedText: 'oldterm unique',
      }),
    );
    const facts = new Map([
      [
        conversation.id,
        {
          id: conversation.id,
          sourceProvider: conversation.sourceProvider,
          lastCapturedAt: conversation.lastCapturedAt,
          pinned: conversation.pinned,
          archived: conversation.archived,
          tagIds: [],
        },
      ],
    ]);
    const first = await buildSearchIndex(await loadSearchCorpus(repos), () => Promise.resolve());
    expect(first.search('oldterm', facts).total).toBe(1);

    await repos.messages.put({ ...stored, normalizedText: 'newterm unique' });
    const second = await buildSearchIndex(await loadSearchCorpus(repos), () => Promise.resolve());
    expect(second.search('oldterm', facts).total).toBe(0);
    expect(second.search('newterm', facts).hits[0]?.messageId).toBe('message-1');
  });

  it('maps a repository failure to LibrarySearchError', async () => {
    const client = createLibraryClient(() => {
      throw new Error('database unavailable');
    });
    const failure = await client.loadSearchCorpus().then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(LibrarySearchError);
    expect(failure).toMatchObject({ code: 'search-unavailable' });
  });

  it('maps a rejected message list to LibrarySearchError', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const client = createLibraryClient(() => ({
      ...repos,
      messages: {
        ...repos.messages,
        list: () => Promise.reject(new Error('read failed')),
      },
    }));
    const failure = await client.loadSearchCorpus().then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(LibrarySearchError);
    expect(failure).toMatchObject({ code: 'search-unavailable' });
  });
});
