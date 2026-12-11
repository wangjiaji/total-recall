import { describe, expect, it } from 'vitest';
import { upsertCaptureSnapshot } from '../../src/capture/upsert-snapshot.ts';
import type {
  ArchiveRepositories,
  NewConversation,
  NewMessage,
} from '../../src/db/repositories.ts';
import { createRepositories } from '../../src/db/repositories.ts';
import { LibraryRenameError } from '../../src/features/library/library-sections.ts';
import { renameConversation } from '../../src/features/library/rename-conversation.ts';
import { createTestDatabase } from './helpers.ts';

const capturedAt = '2026-10-24T08:23:00.000Z';
const later = '2026-10-24T09:00:00.000Z';

function conversationInput(overrides: Partial<NewConversation> = {}): NewConversation {
  return {
    sourceProvider: 'chatgpt',
    sourceKey: `chatgpt:id:${crypto.randomUUID()}`,
    title: 'Provider title',
    sourceTitle: 'Provider title',
    sourceUrl: 'https://example.com/c/1',
    firstCapturedAt: capturedAt,
    lastCapturedAt: capturedAt,
    captureMode: 'live',
    contentHash: 'fnv1a64:cbf29ce484222325',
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
    ...overrides,
  };
}

function text(value: string): { type: 'text'; text: string } {
  return { type: 'text', text: value };
}

function snapshot(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    sourceProvider: 'chatgpt',
    sourceConversationId: 'conv-1',
    sourceUrl: 'https://chatgpt.com/c/conv-1',
    sourceTitle: 'Provider title',
    messages: [
      { role: 'user', content: [text('Hello')], sourceMessageId: 'u1' },
      { role: 'assistant', content: [text('Hi there')], sourceMessageId: 'a1' },
    ],
    capturedAt,
    adapterId: 'chatgpt-dom',
    adapterVersion: '1',
    warnings: [],
    ...overrides,
  };
}

describe('renameConversation', () => {
  it('changes the display title and leaves capture metadata and messages in place', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const project = await repos.projects.create({
      name: 'Kept',
      createdAt: capturedAt,
      updatedAt: capturedAt,
    });
    const created = await repos.conversations.create(
      conversationInput({ projectId: project.id, contentHash: 'fnv1a64:abc' }),
    );
    const message = await repos.messages.create(messageInput(created.id));
    const before = await repos.conversations.get(created.id);

    const result = await renameConversation(repos, created.id, '  My title  ');

    expect(result).toEqual({ title: 'My title' });
    expect(await repos.conversations.get(created.id)).toEqual({ ...before, title: 'My title' });
    expect(await repos.messages.listByConversation(created.id)).toEqual([message]);
  });

  it('stores a whitespace title as an empty string', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const created = await repos.conversations.create(conversationInput());

    expect(await renameConversation(repos, created.id, '   ')).toEqual({ title: '' });
    expect((await repos.conversations.get(created.id))?.title).toBe('');
    expect((await repos.conversations.get(created.id))?.title).not.toBe('Untitled');
    expect((await repos.conversations.get(created.id))?.title).not.toBe('Untitled conversation');
  });

  it('rejects an overlong title before writing', async () => {
    let calls = 0;
    const repositories = {
      conversations: {
        setTitle: () => {
          calls += 1;
          return Promise.resolve(undefined);
        },
      },
    } as unknown as Pick<ArchiveRepositories, 'conversations'>;

    const failure = await renameConversation(repositories, 'id', 'a'.repeat(2049)).then(
      () => undefined,
      (error: unknown) => error,
    );

    expect(calls).toBe(0);
    expect(failure).toBeInstanceOf(LibraryRenameError);
    expect(failure).toMatchObject({
      name: 'LibraryRenameError',
      message: 'Title must be 2048 characters or fewer.',
      code: 'title-too-long',
    });
    expect(failure).not.toHaveProperty('cause');
  });

  it('throws conversation-missing when the row is absent', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);

    const failure = await renameConversation(repos, 'missing', 'My title').then(
      () => undefined,
      (error: unknown) => error,
    );

    expect(failure).toMatchObject({
      name: 'LibraryRenameError',
      message: 'This conversation is no longer available.',
      code: 'conversation-missing',
    });
    expect(failure).not.toHaveProperty('cause');
  });

  it('maps a setTitle rejection to rename-failed', async () => {
    const secret = 'https://secret.example/private';
    const source = new Error(`setTitle blew up ${secret}`);
    const repositories = {
      conversations: { setTitle: () => Promise.reject(source) },
    } as unknown as Pick<ArchiveRepositories, 'conversations'>;

    const failure = await renameConversation(repositories, 'id', 'My title').then(
      () => undefined,
      (error: unknown) => error,
    );

    expect(failure).toBeInstanceOf(LibraryRenameError);
    expect(failure).toMatchObject({
      name: 'LibraryRenameError',
      message: 'Could not save the title.',
      code: 'rename-failed',
    });
    expect(failure).not.toHaveProperty('cause');
    expect(ownErrorText(source)).toContain(secret);
    expect(ownErrorText(failure)).not.toContain(secret);
  });

  it('keeps a renamed title when a later capture changes the provider title', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const created = await upsertCaptureSnapshot(db, snapshot());
    expect(created.status).toBe('created');
    if (created.status !== 'created') return;
    const stored = await repos.conversations.get(created.conversationId);
    expect(stored?.title).toBe('Provider title');
    expect(stored?.sourceTitle).toBe('Provider title');

    await renameConversation(repos, created.conversationId, 'My title');
    const recaptured = await upsertCaptureSnapshot(
      db,
      snapshot({ sourceTitle: 'Renamed at source', capturedAt: later }),
    );

    expect(recaptured.status).not.toBe('rejected');
    const after = await repos.conversations.get(created.conversationId);
    expect(after?.title).toBe('My title');
    expect(after?.sourceTitle).toBe('Renamed at source');
  });

  it('keeps a blank title when the next capture supplies a provider title', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const created = await upsertCaptureSnapshot(db, snapshot({ sourceTitle: undefined }));
    expect(created.status).toBe('created');
    if (created.status !== 'created') return;
    const stored = await repos.conversations.get(created.conversationId);
    expect(stored?.title).toBe('Untitled conversation');
    expect(stored).not.toHaveProperty('sourceTitle');

    await renameConversation(repos, created.conversationId, '   ');
    expect((await repos.conversations.get(created.conversationId))?.title).toBe('');

    await upsertCaptureSnapshot(
      db,
      snapshot({ sourceTitle: 'Renamed at source', capturedAt: later }),
    );

    const after = await repos.conversations.get(created.conversationId);
    expect(after?.title).toBe('');
    expect(after?.sourceTitle).toBe('Renamed at source');
  });

  it('keeps the edited title when a capture commits alongside the rename', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const created = await upsertCaptureSnapshot(db, snapshot());
    expect(created.status).toBe('created');
    if (created.status !== 'created') return;

    await Promise.all([
      renameConversation(repos, created.conversationId, 'My title'),
      upsertCaptureSnapshot(
        db,
        snapshot({
          capturedAt: later,
          messages: [
            { role: 'user', content: [text('Hello')], sourceMessageId: 'u1' },
            { role: 'assistant', content: [text('Hi there')], sourceMessageId: 'a1' },
            { role: 'user', content: [text('Extra')], sourceMessageId: 'u2' },
          ],
        }),
      ),
    ]);

    const after = await repos.conversations.get(created.conversationId);
    expect(after?.title).toBe('My title');
    expect(after?.messageCount).toBe(3);
    expect(after?.lastCapturedAt).toBe(later);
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
