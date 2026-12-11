import { describe, expect, it } from 'vitest';
import type { NewConversation, NewMessage } from '../../src/db/repositories.ts';
import { createRepositories } from '../../src/db/repositories.ts';
import { MAX_TEXT_CHARS } from '../../src/domain/limits.ts';
import { LibraryOrganizeError } from '../../src/features/library/library-sections.ts';
import { loadLibraryConversations } from '../../src/features/library/load-library.ts';
import {
  assignTag,
  deleteConversationForever,
  restoreConversation,
  setConversationProject,
  trashConversation,
} from '../../src/features/library/organize-conversation.ts';
import {
  createProject,
  deleteProject,
  updateProject,
} from '../../src/features/library/projects.ts';
import { saveExcerpt, saveMessage } from '../../src/features/library/save-excerpt.ts';
import { createTag, renameTag } from '../../src/features/library/tags.ts';
import { createTestDatabase } from './helpers.ts';

const capturedAt = '2026-10-24T08:23:00.000Z';
const now = (): string => '2026-10-24T10:00:00.000Z';

function conversationInput(overrides: Partial<NewConversation> = {}): NewConversation {
  return {
    sourceProvider: 'chatgpt',
    sourceKey: `chatgpt:id:${crypto.randomUUID()}`,
    title: 'Provider title',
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

function messageInput(conversationId: string, text: string): NewMessage {
  return {
    conversationId,
    sequence: 0,
    role: 'assistant',
    content: [{ type: 'text', text }],
    normalizedText: text,
    contentHash: 'hash',
  };
}

describe('library organization use cases', () => {
  it('trash and restore change only trashedAt, and permanent delete requires Trash', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const created = await repos.conversations.create(
      conversationInput({ pinned: true, archived: true, title: 'Kept title' }),
    );
    const message = await repos.messages.create(messageInput(created.id, 'Hello'));

    expect(await trashConversation(repos, created.id, now())).toEqual({ trashedAt: now() });
    expect(await trashConversation(repos, created.id, '2026-11-01T00:00:00.000Z')).toEqual({
      trashedAt: now(),
    });
    expect(await repos.conversations.get(created.id)).toMatchObject({
      title: 'Kept title',
      pinned: true,
      archived: true,
      trashedAt: now(),
    });
    expect(await repos.messages.get(message.id)).toEqual(message);

    await restoreConversation(repos, created.id);
    expect(await repos.conversations.get(created.id)).not.toHaveProperty('trashedAt');
    await expect(deleteConversationForever(repos, created.id)).rejects.toMatchObject({
      code: 'conversation-not-in-trash',
      message: 'This conversation is no longer in Trash.',
    });
    expect(await repos.conversations.get(created.id)).toBeDefined();
    expect(await repos.messages.get(message.id)).toEqual(message);

    await trashConversation(repos, created.id, now());
    await deleteConversationForever(repos, created.id);
    expect(await repos.conversations.get(created.id)).toBeUndefined();
    expect(await repos.messages.get(message.id)).toBeUndefined();
    await expect(deleteConversationForever(repos, created.id)).rejects.toMatchObject({
      code: 'conversation-missing',
    });
    await expect(trashConversation(repos, 'missing', now())).rejects.toMatchObject({
      code: 'conversation-missing',
    });
  });

  it('creates an unassigned tag and reuses it when the same name is assigned', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const conversation = await repos.conversations.create(conversationInput());
    const tag = await createTag(repos, now, '  Hello  ');

    expect(await db.conversationTags.count()).toBe(0);
    const assigned = await assignTag(repos, now, conversation.id, 'hello');
    expect(assigned).toEqual({ id: tag.id, name: 'Hello' });
    expect(await db.tags.count()).toBe(1);

    const duplicate = await assignTag(repos, now, conversation.id, 'HELLO').then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(duplicate).toBeInstanceOf(LibraryOrganizeError);
    expect(duplicate).toMatchObject({ code: 'tag-already-assigned' });
    expect(duplicate).not.toHaveProperty('cause');
    expect(await db.conversationTags.count()).toBe(1);
  });

  it('clears projectId when the project is deleted', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const project = await repos.projects.create({
      name: 'Phase 1',
      createdAt: capturedAt,
      updatedAt: capturedAt,
    });
    await repos.conversations.create(conversationInput({ projectId: project.id }));

    await deleteProject(repos, project.id);

    const [summary] = await loadLibraryConversations(repos);
    expect(summary).not.toHaveProperty('projectId');
    expect(summary).not.toHaveProperty('projectName');
  });

  it('omits a dangling project and tag from the summary', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const conversation = await repos.conversations.create(
      conversationInput({ projectId: 'missing-project' }),
    );
    await repos.conversationTags.create({
      conversationId: conversation.id,
      tagId: 'missing-tag',
    });

    const [summary] = await loadLibraryConversations(repos);
    expect(summary?.tags).toEqual([]);
    expect(summary).not.toHaveProperty('projectId');
  });

  it('saves a message and a reliable excerpt, and stores an unreliable excerpt without a message', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const conversation = await repos.conversations.create(conversationInput());
    const message = await repos.messages.create(messageInput(conversation.id, 'Hello world'));

    const savedMessage = await saveMessage(repos, now, {
      conversationId: conversation.id,
      messageId: message.id,
      userNote: '  keep  ',
    });
    expect(savedMessage).toMatchObject({
      kind: 'message',
      exactText: 'Hello world',
      messageId: message.id,
      userNote: 'keep',
    });
    expect(savedMessage).not.toHaveProperty('startOffset');

    const excerpt = await saveExcerpt(repos, now, {
      conversationId: conversation.id,
      messageId: message.id,
      exactText: 'world',
      startOffset: 6,
      endOffset: 11,
    });
    expect(excerpt).toMatchObject({
      kind: 'excerpt',
      exactText: 'world',
      messageId: message.id,
      startOffset: 6,
      endOffset: 11,
    });

    const loose = await saveExcerpt(repos, now, {
      conversationId: conversation.id,
      exactText: '  picked  ',
    });
    expect(loose).toMatchObject({ kind: 'excerpt', exactText: '  picked  ' });
    expect(loose).not.toHaveProperty('messageId');
    expect(await db.savedItems.count()).toBe(3);
  });

  it('writes nothing for a foreign message, an empty excerpt, or text over 200,000 characters', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const conversation = await repos.conversations.create(conversationInput());
    const other = await repos.conversations.create(conversationInput());
    const foreign = await repos.messages.create(messageInput(other.id, 'Other'));
    const huge = await repos.messages.create(
      messageInput(conversation.id, 'x'.repeat(MAX_TEXT_CHARS + 1)),
    );

    const foreignFailure = await saveExcerpt(repos, now, {
      conversationId: conversation.id,
      messageId: foreign.id,
      exactText: 'Other',
      startOffset: 0,
      endOffset: 5,
    }).then(
      () => undefined,
      (error: unknown) => error,
    );
    const emptyFailure = await saveExcerpt(repos, now, {
      conversationId: conversation.id,
      exactText: ' \n ',
    }).then(
      () => undefined,
      (error: unknown) => error,
    );
    const longFailure = await saveMessage(repos, now, {
      conversationId: conversation.id,
      messageId: huge.id,
    }).then(
      () => undefined,
      (error: unknown) => error,
    );

    expect(foreignFailure).toMatchObject({ code: 'saved-source-missing' });
    expect(emptyFailure).toMatchObject({ code: 'excerpt-empty' });
    expect(longFailure).toMatchObject({ code: 'excerpt-too-long' });
    expect(await db.savedItems.count()).toBe(0);
  });

  it('maps a taken tag and missing project or tag to typed errors', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    await createTag(repos, now, 'Hello');
    const conversation = await repos.conversations.create(conversationInput());

    const taken = await createTag(repos, now, 'hello').then(
      () => undefined,
      (error: unknown) => error,
    );
    const missingTag = await renameTag(repos, 'missing', 'Fresh').then(
      () => undefined,
      (error: unknown) => error,
    );
    const missingProject = await updateProject(repos, now, 'missing', { name: 'Gone' }).then(
      () => undefined,
      (error: unknown) => error,
    );
    const dangling = await setConversationProject(repos, conversation.id, 'missing-project').then(
      () => undefined,
      (error: unknown) => error,
    );

    expect(taken).toMatchObject({ code: 'tag-name-taken' });
    expect(missingTag).toMatchObject({ code: 'tag-missing' });
    expect(missingProject).toMatchObject({ code: 'project-missing' });
    expect(dangling).toMatchObject({ code: 'project-missing' });
    for (const failure of [taken, missingTag, missingProject, dangling]) {
      expect(failure).toBeInstanceOf(LibraryOrganizeError);
      expect(failure).not.toHaveProperty('cause');
    }
    expect(await repos.conversations.get(conversation.id)).not.toHaveProperty('projectId');
    expect(await db.tags.count()).toBe(1);
  });

  it('stores timestamps from the injected clock', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const conversation = await repos.conversations.create(conversationInput());
    const message = await repos.messages.create(messageInput(conversation.id, 'Hello world'));
    const created = '2026-10-24T10:00:00.000Z';
    const later = '2026-10-24T11:00:00.000Z';
    let clock = created;
    const tick = (): string => clock;

    const project = await createProject(repos, tick, { name: 'Phase 1' });
    const tag = await createTag(repos, tick, 'Topic');
    const assigned = await assignTag(repos, tick, conversation.id, 'Other');
    const saved = await saveExcerpt(repos, tick, {
      conversationId: conversation.id,
      messageId: message.id,
      exactText: 'Hello',
      startOffset: 0,
      endOffset: 5,
    });
    clock = later;
    await updateProject(repos, tick, project.id, { name: 'Phase 2' });

    expect(await db.projects.get(project.id)).toMatchObject({
      createdAt: created,
      updatedAt: later,
    });
    expect(await db.tags.get(tag.id)).toMatchObject({ createdAt: created });
    expect(await db.tags.get(assigned.id)).toMatchObject({ createdAt: created });
    expect(await db.savedItems.get(saved.id)).toMatchObject({
      createdAt: created,
      updatedAt: created,
    });
    expect(saved.createdAt).toBe(created);
  });

  it('trims project fields and deletes a blank description through the repository', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);

    const project = await createProject(repos, now, {
      name: '  Phase 1  ',
      description: '  Notes  ',
    });
    expect(await db.projects.get(project.id)).toMatchObject({
      name: 'Phase 1',
      description: 'Notes',
    });

    await updateProject(repos, now, project.id, { name: ' Phase 2 ', description: '   ' });
    const stored = await db.projects.get(project.id);
    expect(stored).toMatchObject({ name: 'Phase 2' });
    expect(stored).not.toHaveProperty('description');
  });

  it('writes nothing for mismatched offsets or an over-long note', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const conversation = await repos.conversations.create(conversationInput());
    const message = await repos.messages.create(messageInput(conversation.id, 'Hello world'));
    const failures = await Promise.all(
      [
        saveExcerpt(repos, now, {
          conversationId: conversation.id,
          messageId: message.id,
          exactText: 'Hello',
          startOffset: 1,
          endOffset: 6,
        }),
        saveExcerpt(repos, now, {
          conversationId: conversation.id,
          messageId: message.id,
          exactText: 'Hello',
        }),
        saveExcerpt(repos, now, {
          conversationId: conversation.id,
          messageId: message.id,
          exactText: 'Hello',
          startOffset: 0,
        }),
        saveExcerpt(repos, now, {
          conversationId: conversation.id,
          exactText: 'Hello',
          userNote: 'n'.repeat(MAX_TEXT_CHARS + 1),
        }),
        saveMessage(repos, now, {
          conversationId: conversation.id,
          messageId: message.id,
          userNote: 'n'.repeat(MAX_TEXT_CHARS + 1),
        }),
      ].map((attempt) =>
        attempt.then(
          () => undefined,
          (error: unknown) => error,
        ),
      ),
    );

    expect(
      failures.map((failure) => (failure instanceof LibraryOrganizeError ? failure.code : failure)),
    ).toEqual([
      'excerpt-offsets-invalid',
      'excerpt-offsets-invalid',
      'excerpt-offsets-invalid',
      'note-too-long',
      'note-too-long',
    ]);
    expect(await db.savedItems.count()).toBe(0);
  });

  it('returns only the committed projectId when a project is set', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const project = await repos.projects.create({
      name: 'Phase 1',
      createdAt: capturedAt,
      updatedAt: capturedAt,
    });
    const conversation = await repos.conversations.create(conversationInput());

    expect(await setConversationProject(repos, conversation.id, project.id)).toEqual({
      projectId: project.id,
    });
    expect(await setConversationProject(repos, conversation.id, undefined)).toEqual({});
    expect(await repos.conversations.get(conversation.id)).not.toHaveProperty('projectId');
  });
});
