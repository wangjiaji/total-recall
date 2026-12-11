import { describe, expect, it } from 'vitest';
import type {
  ArchiveRepositories,
  NewConversation,
  NewMessage,
} from '../../src/db/repositories.ts';
import { createRepositories } from '../../src/db/repositories.ts';
import type { ContentBlock } from '../../src/domain/types.ts';
import { LibraryReadError } from '../../src/features/library/library-sections.ts';
import { readConversation } from '../../src/features/library/read-conversation.ts';
import { createTestDatabase } from './helpers.ts';

const capturedAt = '2026-10-24T08:23:00.000Z';

function conversationInput(overrides: Partial<NewConversation> = {}): NewConversation {
  return {
    sourceProvider: 'chatgpt',
    sourceKey: 'chatgpt:id:secret-key',
    title: 'Visible title',
    sourceTitle: 'Provider title',
    sourceUrl: 'https://example.com/c/1',
    sourceConversationId: 'conv-secret',
    contentHash: 'fnv1a64:deadbeef',
    sourceMetadata: { raw: 'do-not-leak' },
    firstCapturedAt: capturedAt,
    lastCapturedAt: capturedAt,
    captureMode: 'live',
    messageCount: 1,
    pinned: true,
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
    sourceMetadata: { raw: 'message-secret' },
    ...overrides,
  };
}

describe('readConversation', () => {
  it('returns messages in sequence order', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const conversation = await repos.conversations.create(conversationInput());
    await repos.messages.create(
      messageInput(conversation.id, { sequence: 2, content: [{ type: 'text', text: 'two' }] }),
    );
    await repos.messages.create(
      messageInput(conversation.id, { sequence: 0, content: [{ type: 'text', text: 'zero' }] }),
    );
    await repos.messages.create(
      messageInput(conversation.id, { sequence: 1, content: [{ type: 'text', text: 'one' }] }),
    );

    const detail = await readConversation(repos, conversation.id);

    expect(detail.messages.map((message) => message.sequence)).toEqual([0, 1, 2]);
    expect(detail.messages.map((message) => message.content)).toEqual([
      [{ type: 'text', text: 'zero' }],
      [{ type: 'text', text: 'one' }],
      [{ type: 'text', text: 'two' }],
    ]);
  });

  it('returns only id, messages, and a canonical source URL', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const conversation = await repos.conversations.create(
      conversationInput({ sourceUrl: 'https://Example.com/c/1/?utm_source=x#top' }),
    );
    await repos.messages.create(messageInput(conversation.id));

    const detail = await readConversation(repos, conversation.id);

    expect(Object.keys(detail).sort()).toEqual(['id', 'messages', 'savedItems', 'sourceUrl']);
    expect(detail.id).toBe(conversation.id);
    expect(detail.sourceUrl).toBe('https://example.com/c/1');
    expect(JSON.stringify(detail)).not.toContain('Visible title');
    expect(JSON.stringify(detail)).not.toContain('secret-key');
    expect(JSON.stringify(detail)).not.toContain('deadbeef');
    expect(JSON.stringify(detail)).not.toContain('do-not-leak');
    expect(JSON.stringify(detail)).not.toContain('conv-secret');
  });

  it('copies only the saved-item view fields, in createdAt order, including a restored note', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const conversation = await repos.conversations.create(conversationInput());
    const message = await repos.messages.create(messageInput(conversation.id));
    const note = await repos.savedItems.create({
      kind: 'note',
      conversationId: conversation.id,
      exactText: 'Restored note',
      title: 'note-title-secret',
      createdAt: '2026-10-24T09:02:00.000Z',
      updatedAt: '2026-10-24T09:05:00.000Z',
    });
    const excerpt = await repos.savedItems.create({
      kind: 'excerpt',
      conversationId: conversation.id,
      messageId: message.id,
      exactText: 'Hel',
      startOffset: 0,
      endOffset: 3,
      userNote: 'why',
      createdAt: '2026-10-24T09:01:00.000Z',
      updatedAt: '2026-10-24T09:01:00.000Z',
    });

    const detail = await readConversation(repos, conversation.id);

    expect(detail.savedItems).toEqual([
      {
        id: excerpt.id,
        kind: 'excerpt',
        exactText: 'Hel',
        createdAt: '2026-10-24T09:01:00.000Z',
        messageId: message.id,
        startOffset: 0,
        endOffset: 3,
        userNote: 'why',
      },
      {
        id: note.id,
        kind: 'note',
        exactText: 'Restored note',
        createdAt: '2026-10-24T09:02:00.000Z',
      },
    ]);
    expect(JSON.stringify(detail.savedItems)).not.toContain('note-title-secret');
  });

  it('omits a source URL that is not http or https', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const conversation = await repos.conversations.create(
      conversationInput({ sourceUrl: 'javascript:alert(1)' }),
    );

    const detail = await readConversation(repos, conversation.id);

    expect(Object.keys(detail).sort()).toEqual(['id', 'messages', 'savedItems']);
    expect(detail).not.toHaveProperty('sourceUrl');
  });

  it('returns only the message view fields', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const conversation = await repos.conversations.create(conversationInput());
    await repos.messages.create(messageInput(conversation.id, { isPartial: true }));

    const detail = await readConversation(repos, conversation.id);
    const message = detail.messages[0];

    expect(message).toBeDefined();
    expect(Object.keys(message ?? {}).sort()).toEqual([
      'content',
      'id',
      'isPartial',
      'role',
      'sequence',
    ]);
    expect(message).not.toHaveProperty('normalizedText');
    expect(message).not.toHaveProperty('contentHash');
    expect(message).not.toHaveProperty('sourceMetadata');
    expect(JSON.stringify(detail)).not.toContain('message-secret');
    expect(JSON.stringify(detail)).not.toContain('hash-hello');
  });

  it('drops unknown content keys without rewriting the stored row', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const conversation = await repos.conversations.create(conversationInput());
    // Rows written outside capture validation can carry extra keys.
    const extra = { type: 'text' as const, text: 'plain', html: '<b>x</b>' } as ContentBlock;
    const stored = await repos.messages.create(messageInput(conversation.id, { content: [extra] }));

    const detail = await readConversation(repos, conversation.id);

    expect(Object.keys(detail.messages[0]?.content[0] ?? {}).sort()).toEqual(['text', 'type']);
    expect(detail.messages[0]?.content[0]).toEqual({ type: 'text', text: 'plain' });
    expect(await repos.messages.get(stored.id)).toEqual(stored);
  });

  it('shows a credential-stripped attachment URL and leaves the stored URL in place', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const conversation = await repos.conversations.create(conversationInput());
    const storedUrl = 'https://user:pass@example.com/a/?q=1#frag';
    const stored = await repos.messages.create(
      messageInput(conversation.id, {
        content: [{ type: 'attachment-ref', label: 'notes', url: storedUrl }],
      }),
    );

    const detail = await readConversation(repos, conversation.id);

    expect(detail.messages[0]?.content[0]).toEqual({
      type: 'attachment-ref',
      label: 'notes',
      url: 'https://example.com/a/?q=1#frag',
    });
    expect((await repos.messages.get(stored.id))?.content).toEqual([
      { type: 'attachment-ref', label: 'notes', url: storedUrl },
    ]);
  });

  it('preserves isPartial and treats an omitted flag as false', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const conversation = await repos.conversations.create(conversationInput());
    await repos.messages.create(
      messageInput(conversation.id, {
        sequence: 0,
        isPartial: true,
        content: [{ type: 'text', text: 'partial' }],
      }),
    );
    await repos.messages.create(
      messageInput(conversation.id, { sequence: 1, content: [{ type: 'text', text: 'done' }] }),
    );

    const detail = await readConversation(repos, conversation.id);

    expect(detail.messages.map((message) => message.isPartial)).toEqual([true, false]);
  });

  it('throws conversation-missing when the row is absent', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);

    const failure = await readConversation(repos, 'missing').then(
      () => undefined,
      (error: unknown) => error,
    );

    expect(failure).toBeInstanceOf(LibraryReadError);
    expect(failure).toMatchObject({
      name: 'LibraryReadError',
      message: 'This conversation is no longer available.',
      code: 'conversation-missing',
    });
    expect(failure).not.toHaveProperty('cause');
  });

  it('maps a conversations.get rejection to conversation-unavailable', async () => {
    const secret = 'https://secret.example/private';
    const source = new Error(`repository blew up ${secret}`);
    const repositories = {
      conversations: { get: () => Promise.reject(source) },
      messages: { listByConversation: () => Promise.resolve([]) },
      savedItems: { listByConversation: () => Promise.resolve([]) },
      attachments: { listByConversation: () => Promise.resolve([]) },
    } as unknown as Pick<
      ArchiveRepositories,
      'conversations' | 'messages' | 'savedItems' | 'attachments'
    >;

    const failure = await readConversation(repositories, 'id').then(
      () => undefined,
      (error: unknown) => error,
    );

    expect(failure).toBeInstanceOf(LibraryReadError);
    expect(failure).toMatchObject({
      name: 'LibraryReadError',
      message: 'Could not load this conversation.',
      code: 'conversation-unavailable',
    });
    expect(failure).not.toHaveProperty('cause');
    expect(ownErrorText(source)).toContain(secret);
    expect(ownErrorText(failure)).not.toContain(secret);
  });

  it('maps a messages.listByConversation rejection to conversation-unavailable', async () => {
    const secret = 'https://secret.example/messages';
    const source = new Error(`messages blew up ${secret}`);
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const conversation = await repos.conversations.create(conversationInput());
    const repositories = {
      conversations: repos.conversations,
      messages: { listByConversation: () => Promise.reject(source) },
      savedItems: repos.savedItems,
      attachments: { listByConversation: () => Promise.resolve([]) },
    } as unknown as Pick<
      ArchiveRepositories,
      'conversations' | 'messages' | 'savedItems' | 'attachments'
    >;

    const failure = await readConversation(repositories, conversation.id).then(
      () => undefined,
      (error: unknown) => error,
    );

    expect(failure).toMatchObject({
      name: 'LibraryReadError',
      message: 'Could not load this conversation.',
      code: 'conversation-unavailable',
    });
    expect(failure).not.toHaveProperty('cause');
    expect(ownErrorText(source)).toContain(secret);
    expect(ownErrorText(failure)).not.toContain(secret);
  });
});

function ownErrorText(error: unknown, seen = new Set<unknown>()): string {
  if (typeof error === 'string') return error;
  if (typeof error !== 'object' || error === null || seen.has(error)) return '';
  seen.add(error);
  return Object.getOwnPropertyNames(error)
    .map((key) => ownErrorText((error as Record<string, unknown>)[key], seen))
    .join('\n');
}
