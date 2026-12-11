import { describe, expect, it } from 'vitest';
import type {
  AttachmentRepository,
  ConversationRepository,
  ConversationTagRepository,
  MessageRepository,
  NewConversation,
  ProjectRepository,
  SavedItemRepository,
  TagRepository,
} from '../../src/db/repositories.ts';
import { createRepositories } from '../../src/db/repositories.ts';
import {
  LibraryLoadError,
  LibraryOrganizeError,
  LibraryReadError,
  LibraryRenameError,
} from '../../src/features/library/library-sections.ts';
import {
  createLibraryClient,
  loadLibraryConversations,
} from '../../src/features/library/load-library.ts';
import { createTestDatabase } from './helpers.ts';

const capturedAt = '2026-10-24T08:23:00.000Z';
const later = '2026-10-24T09:00:00.000Z';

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

describe('load library conversations', () => {
  it('maps repository rows to the summary allowlist', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const created = await repos.conversations.create(
      conversationInput({
        title: 'Visible title',
        sourceUrl: 'https://example.com/private-thread',
        sourceKey: 'chatgpt:id:secret-key',
        contentHash: 'fnv1a64:deadbeef',
        sourceMetadata: { raw: 'do-not-leak' },
        sourceConversationId: 'conv-secret',
        messageCount: 4,
        pinned: true,
      }),
    );

    const summaries = await loadLibraryConversations(repos);
    const summary = summaries[0];

    expect(summaries).toHaveLength(1);
    expect(summary).toBeDefined();
    expect(Object.keys(summary ?? {}).sort()).toEqual([
      'archived',
      'id',
      'lastCapturedAt',
      'messageCount',
      'pinned',
      'sourceProvider',
      'tags',
      'title',
    ]);
    expect(summary).toEqual({
      id: created.id,
      title: 'Visible title',
      sourceProvider: 'chatgpt',
      lastCapturedAt: capturedAt,
      messageCount: 4,
      pinned: true,
      archived: false,
      tags: [],
    });
    const serialized = JSON.stringify(summaries);
    expect(serialized).not.toContain('example.com');
    expect(serialized).not.toContain('secret-key');
    expect(serialized).not.toContain('deadbeef');
    expect(serialized).not.toContain('do-not-leak');
    expect(serialized).not.toContain('conv-secret');
  });

  it('keeps newest lastCapturedAt first and includes archived rows', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const older = await repos.conversations.create(
      conversationInput({ lastCapturedAt: capturedAt, title: 'Older' }),
    );
    const archived = await repos.conversations.create(
      conversationInput({ lastCapturedAt: later, archived: true, title: 'Archived' }),
    );

    expect(await loadLibraryConversations(repos)).toEqual([
      {
        id: archived.id,
        title: 'Archived',
        sourceProvider: 'chatgpt',
        lastCapturedAt: later,
        messageCount: 1,
        pinned: false,
        archived: true,
        tags: [],
      },
      {
        id: older.id,
        title: 'Older',
        sourceProvider: 'chatgpt',
        lastCapturedAt: capturedAt,
        messageCount: 1,
        pinned: false,
        archived: false,
        tags: [],
      },
    ]);
  });

  it('createLibraryClient maps a repository failure to LibraryLoadError', async () => {
    const fakeTitle = 'Do not leak this conversation title';
    const source = new Error(`failed while reading ${fakeTitle}`);
    Object.defineProperty(source, 'details', {
      value: { note: fakeTitle },
      enumerable: true,
    });
    const client = createLibraryClient(() => ({
      conversations: rejectingConversations(source),
      messages: rejectingMessages(source),
      ...rejectingOrganization(source),
    }));

    const failure = await client.listConversations().then(
      () => undefined,
      (error: unknown) => error,
    );

    expect(failure).toBeInstanceOf(LibraryLoadError);
    expect(failure).toMatchObject({
      name: 'LibraryLoadError',
      message: 'Could not load the library.',
      code: 'library-unavailable',
    });
    expect(failure).not.toHaveProperty('cause');
    expect(ownErrorText(source)).toContain(fakeTitle);
    expect(ownErrorText(failure)).not.toContain(fakeTitle);
  });

  it('passes LibraryReadError through and maps other read failures', async () => {
    const secret = 'https://secret.example/private';
    const source = new Error(`failed while reading ${secret}`);
    const db = createTestDatabase();
    const missing = createLibraryClient(() => createRepositories(db));
    const failing = createLibraryClient(() => ({
      conversations: {
        ...rejectingConversations(source),
        get: () => Promise.reject(source),
      },
      messages: rejectingMessages(source),
      ...rejectingOrganization(source),
    }));

    const missingFailure = await missing.readConversation('absent').then(
      () => undefined,
      (error: unknown) => error,
    );
    const readFailure = await failing.readConversation('absent').then(
      () => undefined,
      (error: unknown) => error,
    );

    expect(missingFailure).toBeInstanceOf(LibraryReadError);
    expect(missingFailure).toMatchObject({
      name: 'LibraryReadError',
      message: 'This conversation is no longer available.',
      code: 'conversation-missing',
    });
    expect(missingFailure).not.toHaveProperty('cause');
    expect(readFailure).toBeInstanceOf(LibraryReadError);
    expect(readFailure).toMatchObject({
      name: 'LibraryReadError',
      message: 'Could not load this conversation.',
      code: 'conversation-unavailable',
    });
    expect(readFailure).not.toHaveProperty('cause');
    expect(ownErrorText(source)).toContain(secret);
    expect(ownErrorText(readFailure)).not.toContain(secret);
  });

  it('passes LibraryRenameError through and maps other rename failures', async () => {
    const secret = 'https://secret.example/private';
    const source = new Error(`failed while saving ${secret}`);
    const client = createLibraryClient(() => ({
      conversations: rejectingConversations(source),
      messages: rejectingMessages(source),
      ...rejectingOrganization(source),
    }));

    const tooLong = await client.renameConversation('absent', 'a'.repeat(2049)).then(
      () => undefined,
      (error: unknown) => error,
    );
    const renameFailure = await client.renameConversation('absent', 'My title').then(
      () => undefined,
      (error: unknown) => error,
    );

    expect(tooLong).toBeInstanceOf(LibraryRenameError);
    expect(tooLong).toMatchObject({
      name: 'LibraryRenameError',
      message: 'Title must be 2048 characters or fewer.',
      code: 'title-too-long',
    });
    expect(tooLong).not.toHaveProperty('cause');
    expect(renameFailure).toBeInstanceOf(LibraryRenameError);
    expect(renameFailure).toMatchObject({
      name: 'LibraryRenameError',
      message: 'Could not save the title.',
      code: 'rename-failed',
    });
    expect(renameFailure).not.toHaveProperty('cause');
    expect(ownErrorText(source)).toContain(secret);
    expect(ownErrorText(renameFailure)).not.toContain(secret);
  });

  it('maps a project and orders summary tags like the tag list', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const project = await repos.projects.create({
      name: 'Phase 1',
      createdAt: capturedAt,
      updatedAt: capturedAt,
    });
    const conversation = await repos.conversations.create(
      conversationInput({ projectId: project.id, title: 'Mapped' }),
    );
    const beta = await repos.tags.create({ name: 'beta', createdAt: capturedAt });
    const alpha = await repos.tags.create({ name: 'Alpha', createdAt: capturedAt });
    await repos.conversationTags.create({ conversationId: conversation.id, tagId: beta.id });
    await repos.conversationTags.create({ conversationId: conversation.id, tagId: alpha.id });

    const [summary] = await loadLibraryConversations(repos);
    expect(summary?.projectId).toBe(project.id);
    expect(summary?.projectName).toBe('Phase 1');
    expect(summary?.tags).toEqual([
      { id: alpha.id, name: 'Alpha' },
      { id: beta.id, name: 'beta' },
    ]);
  });

  it('maps unexpected organization failures without leaking the cause', async () => {
    const secret = 'https://secret.example/private';
    const source = new Error(`failed while saving ${secret}`);
    const client = createLibraryClient(() => ({
      conversations: rejectingConversations(source),
      messages: rejectingMessages(source),
      ...rejectingOrganization(source),
    }));
    const calls = [
      () => client.createProject({ name: 'Phase' }),
      () => client.updateProject('id', { name: 'Phase' }),
      () => client.deleteProject('id'),
      () => client.createTag('Topic'),
      () => client.renameTag('id', 'Topic'),
      () => client.deleteTag('id'),
      () => client.setPinned('id', true),
      () => client.setArchived('id', true),
      () => client.setConversationProject('id', 'project'),
      () => client.assignTag('id', 'Topic'),
      () => client.removeTag('id', 'tag'),
      () => client.saveMessage({ conversationId: 'id', messageId: 'message' }),
      () =>
        client.saveExcerpt({
          conversationId: 'id',
          exactText: 'Hello',
          messageId: 'message',
          startOffset: 0,
          endOffset: 5,
        }),
      () => client.saveExcerpt({ conversationId: 'id', exactText: 'Hello' }),
      () => client.deleteSavedItem('id'),
    ];

    for (const call of calls) {
      const failure = await call().then(
        () => undefined,
        (error: unknown) => error,
      );
      expect(failure).toBeInstanceOf(LibraryOrganizeError);
      expect(failure).toMatchObject({
        code: 'organize-failed',
        message: 'Could not save that change.',
      });
      expect(failure).not.toHaveProperty('cause');
      expect(ownErrorText(failure)).not.toContain(secret);
    }
  });

  it('maps a repository factory or clock that throws to organize-failed', async () => {
    const secret = 'https://secret.example/open';
    const throwingFactory = createLibraryClient(() => {
      throw new Error(`open failed ${secret}`);
    });
    const throwingClock = createLibraryClient(
      () => createRepositories(createTestDatabase()),
      () => {
        throw new Error(`clock failed ${secret}`);
      },
    );
    const calls = [
      () => throwingFactory.setPinned('id', true),
      () => throwingFactory.deleteSavedItem('id'),
      () => throwingClock.createProject({ name: 'Phase' }),
      () => throwingClock.createTag('Topic'),
    ];

    for (const call of calls) {
      const failure = await call().then(
        () => undefined,
        (error: unknown) => error,
      );
      expect(failure).toBeInstanceOf(LibraryOrganizeError);
      expect(failure).toMatchObject({ code: 'organize-failed' });
      expect(ownErrorText(failure)).not.toContain(secret);
    }
  });
});

function rejectingConversations(error: Error): ConversationRepository {
  const fail = (): Promise<never> => Promise.reject(error);
  return {
    create: fail,
    get: fail,
    findBySourceKey: fail,
    list: fail,
    put: fail,
    delete: fail,
    setTitle: fail,
    setPinned: fail,
    setArchived: fail,
    setProject: fail,
    trash: fail,
    restore: fail,
    deleteTrashed: fail,
  };
}

function rejectingMessages(error: Error): MessageRepository {
  const fail = (): Promise<never> => Promise.reject(error);
  return {
    create: fail,
    get: fail,
    listByConversation: fail,
    list: fail,
    put: fail,
  };
}

function rejectingOrganization(error: Error): {
  projects: ProjectRepository;
  tags: TagRepository;
  conversationTags: ConversationTagRepository;
  savedItems: SavedItemRepository;
  attachments: AttachmentRepository;
} {
  const fail = (): Promise<never> => Promise.reject(error);
  return {
    projects: { create: fail, get: fail, list: fail, update: fail, delete: fail },
    tags: { create: fail, get: fail, list: fail, rename: fail, delete: fail },
    conversationTags: { create: fail, get: fail, list: fail, remove: fail, assignByName: fail },
    savedItems: {
      create: fail,
      createLinked: fail,
      get: fail,
      listByConversation: fail,
      delete: fail,
    },
    attachments: { put: fail, listByConversation: fail },
  };
}

function ownErrorText(error: unknown, seen = new Set<unknown>()): string {
  if (typeof error === 'string') return error;
  if (typeof error !== 'object' || error === null || seen.has(error)) return '';
  seen.add(error);
  return Object.getOwnPropertyNames(error)
    .map((key) => ownErrorText((error as Record<string, unknown>)[key], seen))
    .join('\n');
}
