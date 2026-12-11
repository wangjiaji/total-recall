import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';
import {
  combineContentHashes,
  hashMessageContent,
  type ContentHasher,
} from '../../src/domain/content-hash.ts';
import { createRepositories } from '../../src/db/repositories.ts';
import type { ArchiveDatabase } from '../../src/db/database.ts';
import { sha256Hex } from '../../src/domain/attachment.ts';
import { bytesToBase64 } from '../../src/capture/attachment-reader.ts';
import {
  upsertCaptureSnapshot,
  type UpsertCaptureResult,
} from '../../src/capture/upsert-snapshot.ts';
import { createTestDatabase } from './helpers.ts';

function assertCreated(
  result: UpsertCaptureResult,
): asserts result is UpsertCaptureResult & { status: 'created'; conversationId: string } {
  expect(result.status).toBe('created');
  if (result.status !== 'created') {
    throw new Error('Setup capture was not created.');
  }
}

const t1 = '2026-10-24T08:23:00.000Z';
const t2 = '2026-10-24T09:00:00.000Z';
const t0 = '2026-10-24T07:00:00.000Z';
const t3 = '2026-10-24T10:00:00.000Z';

function text(value: string): { type: 'text'; text: string } {
  return { type: 'text', text: value };
}

function snapshot(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    sourceProvider: 'chatgpt',
    sourceConversationId: 'conv-1',
    sourceUrl: 'https://ChatGPT.com/c/conv-1/?utm_source=test#top',
    sourceTitle: 'Draft',
    messages: [
      { role: 'user', content: [text('Hello')], sourceMessageId: 'u1' },
      { role: 'assistant', content: [text('Hi there')], sourceMessageId: 'a1' },
    ],
    capturedAt: t1,
    adapterId: 'chatgpt-dom',
    adapterVersion: '1',
    warnings: [],
    ...overrides,
  };
}

async function dumpArchive(db: ArchiveDatabase): Promise<Record<string, unknown[]>> {
  const [
    conversations,
    messages,
    projects,
    tags,
    conversationTags,
    savedItems,
    importJobs,
    settings,
  ] = await Promise.all([
    db.conversations.toArray(),
    db.messages.toArray(),
    db.projects.toArray(),
    db.tags.toArray(),
    db.conversationTags.toArray(),
    db.savedItems.toArray(),
    db.importJobs.toArray(),
    db.settings.toArray(),
  ]);
  return {
    conversations,
    messages,
    projects,
    tags,
    conversationTags,
    savedItems,
    importJobs,
    settings,
  };
}

describe('upsertCaptureSnapshot', () => {
  it('hashes before the transaction opens', async () => {
    const db = createTestDatabase();
    const seen: unknown[] = [];
    const hasher: ContentHasher = async (role, content) => {
      seen.push(Dexie.currentTransaction);
      return hashMessageContent(role, content);
    };

    const result = await upsertCaptureSnapshot(db, snapshot(), { hasher });

    expect(result.status).toBe('created');
    expect(seen).toHaveLength(2);
    expect(seen).toEqual([null, null]);
    expect(JSON.stringify(result)).not.toContain('Hello');
    expect(JSON.stringify(result)).not.toContain('chatgpt.com');
  });

  it('returns unchanged for a repeat, keeps ids, and advances lastCapturedAt when newer', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const created = await upsertCaptureSnapshot(db, snapshot());
    expect(created.status).toBe('created');
    assertCreated(created);

    const before = await repos.messages.listByConversation(created.conversationId);
    const messageCount = await db.messages.count();
    const repeated = await upsertCaptureSnapshot(db, snapshot({ capturedAt: t2 }));

    expect(repeated).toMatchObject({
      status: 'unchanged',
      conversationId: created.conversationId,
      warnings: [],
    });
    const after = await repos.messages.listByConversation(created.conversationId);
    expect(after.map((message) => message.id)).toEqual(before.map((message) => message.id));
    expect(await db.messages.count()).toBe(messageCount);
    const conversation = await repos.conversations.get(created.conversationId);
    expect(conversation?.lastCapturedAt).toBe(t2);
    expect(conversation?.firstCapturedAt).toBe(t1);
    expect(conversation?.sourceUrl).toBe('https://chatgpt.com/c/conv-1');
    expect(conversation?.sourceKey).toBe('chatgpt:id:conv-1');
  });

  it('accepts an equal timestamp without marking it stale', async () => {
    const db = createTestDatabase();
    const created = await upsertCaptureSnapshot(db, snapshot());
    assertCreated(created);
    const repeated = await upsertCaptureSnapshot(db, snapshot({ capturedAt: t1 }));
    expect(repeated.status).toBe('unchanged');
    const conversation = await createRepositories(db).conversations.get(created.conversationId);
    expect(conversation?.lastCapturedAt).toBe(t1);
  });

  it('updates the same assistant row when a streaming tail grows and clears isPartial', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const created = await upsertCaptureSnapshot(
      db,
      snapshot({
        messages: [
          { role: 'user', content: [text('Hello')] },
          { role: 'assistant', content: [text('Hel')], isPartial: true },
        ],
      }),
    );
    assertCreated(created);
    const original = await repos.messages.listByConversation(created.conversationId);
    const assistant = original[1];
    expect(assistant?.isPartial).toBe(true);

    const grown = await upsertCaptureSnapshot(
      db,
      snapshot({
        capturedAt: t2,
        messages: [
          { role: 'user', content: [text('Hello')] },
          { role: 'assistant', content: [text('Hello there')] },
        ],
      }),
    );

    expect(grown.status).toBe('updated');
    const messages = await repos.messages.listByConversation(created.conversationId);
    expect(messages).toHaveLength(2);
    expect(messages[1]?.id).toBe(assistant?.id);
    expect(messages[1]?.contentHash).not.toBe(assistant?.contentHash);
    expect(messages[1]?.isPartial).toBeUndefined();
    expect(messages[1]?.normalizedText).toBe('Hello there');
    expect(messages[0]?.id).toBe(original[0]?.id);
  });

  it('grows a streamed answer and appends a later message without diverging', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const created = await upsertCaptureSnapshot(
      db,
      snapshot({
        messages: [
          { role: 'user', content: [text('Hello')] },
          { role: 'assistant', content: [text('Hel')], isPartial: true },
        ],
      }),
    );
    assertCreated(created);
    const original = await repos.messages.listByConversation(created.conversationId);

    const result = await upsertCaptureSnapshot(
      db,
      snapshot({
        capturedAt: t2,
        messages: [
          { role: 'user', content: [text('Hello')] },
          { role: 'assistant', content: [text('Hello there')] },
          { role: 'user', content: [text('Next question')] },
        ],
      }),
    );

    expect(result.status).toBe('updated');
    const messages = await repos.messages.listByConversation(created.conversationId);
    expect(messages.map((message) => message.sequence)).toEqual([0, 1, 2]);
    expect(messages[0]?.id).toBe(original[0]?.id);
    expect(messages[1]?.id).toBe(original[1]?.id);
    expect(messages[1]?.normalizedText).toBe('Hello there');
    expect(messages[1]).not.toHaveProperty('isPartial');
    expect(messages[2]?.normalizedText).toBe('Next question');
    const conversation = await repos.conversations.get(created.conversationId);
    expect(conversation).toMatchObject({ messageCount: 3, lastCaptureStatus: 'ok' });
    expect(conversation?.contentHash).toBe(
      combineContentHashes(messages.map((message) => message.contentHash)),
    );
  });

  it('creates a conversation with the documented initial fields', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const created = await upsertCaptureSnapshot(
      db,
      snapshot({
        messages: [
          {
            role: 'user',
            content: [text('Hello')],
            sourceCreatedAt: '2026-10-24T08:00:00.000Z',
          },
          {
            role: 'assistant',
            content: [text('Hi there')],
            sourceCreatedAt: '2026-10-24T07:59:00.000Z',
          },
          { role: 'user', content: [text('Thanks')], sourceCreatedAt: 'not a time' },
        ],
      }),
    );

    assertCreated(created);
    expect(created.warnings).toEqual(['invalid-source-timestamp']);
    const messages = await repos.messages.listByConversation(created.conversationId);
    expect(messages.map((message) => message.sequence)).toEqual([0, 1, 2]);
    const conversation = await repos.conversations.get(created.conversationId);
    expect(conversation).toMatchObject({
      sourceProvider: 'chatgpt',
      sourceKey: 'chatgpt:id:conv-1',
      sourceConversationId: 'conv-1',
      sourceUrl: 'https://chatgpt.com/c/conv-1',
      title: 'Draft',
      sourceTitle: 'Draft',
      captureMode: 'live',
      pinned: false,
      archived: false,
      lastCaptureStatus: 'ok',
      firstCapturedAt: t1,
      lastCapturedAt: t1,
      createdAt: '2026-10-24T07:59:00.000Z',
      adapterId: 'chatgpt-dom',
      adapterVersion: '1',
      messageCount: 3,
      contentHash: combineContentHashes(messages.map((message) => message.contentHash)),
    });
    expect(conversation).not.toHaveProperty('lastCaptureIssue');
  });

  it('keeps two identical consecutive messages as two stable rows', async () => {
    const db = createTestDatabase();
    const input = snapshot({
      messages: [
        { role: 'user', content: [text('ok')] },
        { role: 'user', content: [text('ok')] },
      ],
    });
    const created = await upsertCaptureSnapshot(db, input);
    assertCreated(created);
    const before = await createRepositories(db).messages.listByConversation(created.conversationId);

    const repeated = await upsertCaptureSnapshot(db, { ...input, capturedAt: t2 });
    const after = await createRepositories(db).messages.listByConversation(created.conversationId);

    expect(repeated.status).toBe('unchanged');
    expect(before).toHaveLength(2);
    expect(after.map((message) => message.id)).toEqual(before.map((message) => message.id));
    expect(after[0]?.id).not.toBe(after[1]?.id);
  });

  it('updates a lazy-loaded window without changing older messages or messageCount', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const created = await upsertCaptureSnapshot(
      db,
      snapshot({
        messages: [
          { role: 'user', content: [text('one')] },
          { role: 'user', content: [text('two')] },
          { role: 'assistant', content: [text('three')] },
        ],
      }),
    );
    assertCreated(created);
    const before = await repos.messages.listByConversation(created.conversationId);
    const hashBefore = (await repos.conversations.get(created.conversationId))?.contentHash;
    expect(hashBefore).toMatch(/^fnv1a64:/u);

    const windowed = await upsertCaptureSnapshot(
      db,
      snapshot({
        capturedAt: t2,
        messages: [
          { role: 'user', content: [text('two')], sourceMessageId: 'late-two' },
          { role: 'assistant', content: [text('three')] },
        ],
      }),
    );

    const after = await repos.messages.listByConversation(created.conversationId);
    const conversation = await repos.conversations.get(created.conversationId);
    expect(windowed.status).toBe('updated');
    expect(after).toHaveLength(3);
    expect(after[0]).toEqual(before[0]);
    expect(after[1]?.id).toBe(before[1]?.id);
    expect(after[1]?.sourceMessageId).toBe('late-two');
    expect(after[2]?.id).toBe(before[2]?.id);
    expect(conversation?.messageCount).toBe(3);
    expect(conversation?.contentHash).toBe(hashBefore);
  });

  it('follows a new source title until the user edits the title', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const created = await upsertCaptureSnapshot(db, snapshot({ sourceTitle: undefined }));
    assertCreated(created);
    expect((await repos.conversations.get(created.conversationId))?.title).toBe(
      'Untitled conversation',
    );

    await upsertCaptureSnapshot(db, snapshot({ capturedAt: t2, sourceTitle: 'Hello' }));
    expect(await repos.conversations.get(created.conversationId)).toMatchObject({
      title: 'Hello',
      sourceTitle: 'Hello',
    });

    await upsertCaptureSnapshot(db, snapshot({ capturedAt: t3, sourceTitle: 'Renamed' }));
    const conversation = await repos.conversations.get(created.conversationId);
    if (!conversation) throw new Error('conversation missing');
    expect(conversation.title).toBe('Renamed');

    await repos.conversations.put({ ...conversation, title: 'My title' });
    await upsertCaptureSnapshot(
      db,
      snapshot({ capturedAt: '2026-10-24T11:00:00.000Z', sourceTitle: 'Provider title' }),
    );
    expect(await repos.conversations.get(created.conversationId)).toMatchObject({
      title: 'My title',
      sourceTitle: 'Provider title',
    });
  });

  it('preserves project, pin, archive, tags, and saved items across recapture', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const created = await upsertCaptureSnapshot(db, snapshot());
    assertCreated(created);
    const project = await repos.projects.create({
      name: 'Phase 1',
      createdAt: t1,
      updatedAt: t1,
    });
    const tag = await repos.tags.create({ name: 'Keep', createdAt: t1 });
    const conversation = await repos.conversations.get(created.conversationId);
    if (!conversation) throw new Error('conversation missing');
    await repos.conversations.put({
      ...conversation,
      projectId: project.id,
      pinned: true,
      archived: true,
    });
    const join = await repos.conversationTags.create({
      conversationId: conversation.id,
      tagId: tag.id,
    });
    const saved = await repos.savedItems.create({
      kind: 'note',
      conversationId: conversation.id,
      exactText: 'Remember this',
      createdAt: t1,
      updatedAt: t1,
    });

    const repeated = await upsertCaptureSnapshot(db, snapshot({ capturedAt: t2 }));
    const stored = await repos.conversations.get(conversation.id);

    expect(repeated.status).toBe('unchanged');
    expect(stored).toMatchObject({
      projectId: project.id,
      pinned: true,
      archived: true,
      captureMode: 'live',
      firstCapturedAt: t1,
      title: 'Draft',
    });
    expect(await repos.conversationTags.get(join.id)).toEqual(join);
    expect(await repos.savedItems.get(saved.id)).toEqual(saved);
  });

  it('records divergence without message writes and clears it on a later match', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const created = await upsertCaptureSnapshot(
      db,
      snapshot({
        messages: [
          { role: 'user', content: [text('Hi')] },
          { role: 'assistant', content: [text('hello')] },
        ],
      }),
    );
    assertCreated(created);
    const before = await db.messages.toArray();
    const beforeHash = (await repos.conversations.get(created.conversationId))?.contentHash;

    const diverged = await upsertCaptureSnapshot(
      db,
      snapshot({
        capturedAt: t2,
        sourceTitle: 'Provider renamed',
        adapterVersion: '2',
        messages: [
          { role: 'user', content: [text('Hi')] },
          { role: 'assistant', content: [text('goodbye')] },
        ],
      }),
    );

    expect(diverged).toMatchObject({
      status: 'diverged',
      conversationId: created.conversationId,
    });
    expect(await db.messages.toArray()).toEqual(before);
    expect(await repos.conversations.get(created.conversationId)).toMatchObject({
      lastCaptureStatus: 'diverged',
      lastCaptureIssue: 'reconciliation-ambiguous',
      lastCapturedAt: t2,
      contentHash: beforeHash,
      title: 'Draft',
      sourceTitle: 'Draft',
      adapterVersion: '1',
      messageCount: 2,
    });

    const recovered = await upsertCaptureSnapshot(
      db,
      snapshot({
        capturedAt: t3,
        messages: [
          { role: 'user', content: [text('Hi')] },
          { role: 'assistant', content: [text('hello')] },
        ],
      }),
    );
    const conversation = await repos.conversations.get(created.conversationId);
    expect(recovered.status).toBe('updated');
    expect(conversation?.lastCaptureStatus).toBe('ok');
    expect(conversation).not.toHaveProperty('lastCaptureIssue');
    expect(conversation?.contentHash).toBe(beforeHash);
    expect(await db.messages.toArray()).toEqual(before);
  });

  it('rejects a stale snapshot and leaves every table unchanged', async () => {
    const db = createTestDatabase();
    const created = await upsertCaptureSnapshot(db, snapshot());
    expect(created.status).toBe('created');
    const before = await dumpArchive(db);

    const stale = await upsertCaptureSnapshot(
      db,
      snapshot({
        capturedAt: t0,
        sourceTitle: 'Should not stick',
        messages: [
          { role: 'user', content: [text('Hello')] },
          { role: 'assistant', content: [text('A brand new answer')] },
        ],
      }),
    );

    expect(stale).toMatchObject({ status: 'rejected', code: 'stale-snapshot' });
    expect(await dumpArchive(db)).toEqual(before);
  });

  it('rejects an invalid snapshot and leaves every table unchanged', async () => {
    const db = createTestDatabase();
    assertCreated(await upsertCaptureSnapshot(db, snapshot()));
    const before = await dumpArchive(db);
    let hashes = 0;

    const rejected = await upsertCaptureSnapshot(db, snapshot({ messages: [] }), {
      hasher: () => {
        hashes += 1;
        return Promise.resolve('unused');
      },
    });

    expect(rejected).toEqual({
      status: 'rejected',
      code: 'invalid-snapshot',
      issues: ['empty-messages'],
    });
    expect(hashes).toBe(0);
    expect(await dumpArchive(db)).toEqual(before);
  });

  it('keeps a live create on captureMode live and does not write metadata', async () => {
    const db = createTestDatabase();
    const created = await upsertCaptureSnapshot(db, snapshot());
    assertCreated(created);
    const conversation = await createRepositories(db).conversations.get(created.conversationId);
    expect(conversation?.captureMode).toBe('live');
    expect(conversation).not.toHaveProperty('sourceMetadata');
    expect(conversation).not.toHaveProperty('updatedAt');
  });

  it('stores import mode, confirm time, export time, and metadata on create', async () => {
    const db = createTestDatabase();
    const created = await upsertCaptureSnapshot(
      db,
      snapshot({
        adapterId: 'chatgpt-export',
        sourceMetadata: { model: 'gpt-4' },
        sourceUpdatedAt: t0,
        sourceCreatedAt: '2026-10-01T00:00:00.000Z',
        messages: [
          { role: 'user', content: [text('Hello')], sourceMessageId: 'u1' },
          { role: 'assistant', content: [text('Hi there')], sourceMessageId: 'a1' },
        ],
      }),
      { captureMode: 'import' },
    );
    assertCreated(created);
    expect(await createRepositories(db).conversations.get(created.conversationId)).toMatchObject({
      captureMode: 'import',
      adapterId: 'chatgpt-export',
      firstCapturedAt: t1,
      lastCapturedAt: t1,
      updatedAt: t0,
      createdAt: '2026-10-01T00:00:00.000Z',
      sourceMetadata: { model: 'gpt-4' },
    });
  });

  it('prefers the earliest message time over the conversation source time', async () => {
    const db = createTestDatabase();
    const created = await upsertCaptureSnapshot(
      db,
      snapshot({
        sourceCreatedAt: t0,
        messages: [
          {
            role: 'user',
            content: [text('Hello')],
            sourceMessageId: 'u1',
            sourceCreatedAt: t2,
          },
        ],
      }),
      { captureMode: 'import' },
    );
    assertCreated(created);
    expect(
      (await createRepositories(db).conversations.get(created.conversationId))?.createdAt,
    ).toBe(t2);
  });

  it('writes a source URL only when the snapshot has one and does not clear a stored URL', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const created = await upsertCaptureSnapshot(
      db,
      snapshot({ sourceUrl: undefined, adapterId: 'chatgpt-export' }),
      { captureMode: 'import' },
    );
    assertCreated(created);
    expect(await repos.conversations.get(created.conversationId)).not.toHaveProperty('sourceUrl');

    await upsertCaptureSnapshot(
      db,
      snapshot({ capturedAt: t2, sourceUrl: 'https://chatgpt.com/c/conv-1' }),
    );
    expect((await repos.conversations.get(created.conversationId))?.sourceUrl).toBe(
      'https://chatgpt.com/c/conv-1',
    );

    await upsertCaptureSnapshot(db, snapshot({ capturedAt: t3, sourceUrl: undefined }));
    expect((await repos.conversations.get(created.conversationId))?.sourceUrl).toBe(
      'https://chatgpt.com/c/conv-1',
    );
  });

  it('marks divergence for a later live capture without changing import mode or updatedAt', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const created = await upsertCaptureSnapshot(
      db,
      snapshot({
        adapterId: 'chatgpt-export',
        sourceUpdatedAt: t0,
        sourceMetadata: { model: 'gpt-4' },
      }),
      { captureMode: 'import' },
    );
    assertCreated(created);

    const diverged = await upsertCaptureSnapshot(
      db,
      snapshot({
        capturedAt: t2,
        adapterId: 'chatgpt-dom',
        messages: [
          { role: 'user', content: [text('different')], sourceMessageId: 'dom-1' },
          { role: 'assistant', content: [text('nope')], sourceMessageId: 'dom-2' },
        ],
      }),
      { captureMode: 'live' },
    );

    expect(diverged.status).toBe('diverged');
    expect(await repos.conversations.get(created.conversationId)).toMatchObject({
      captureMode: 'import',
      updatedAt: t0,
      adapterId: 'chatgpt-export',
      lastCaptureStatus: 'diverged',
      sourceMetadata: { model: 'gpt-4' },
    });
  });

  it('keeps import mode and updatedAt when a live capture aligns by message id', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const created = await upsertCaptureSnapshot(
      db,
      snapshot({
        adapterId: 'chatgpt-export',
        sourceUpdatedAt: t0,
        sourceMetadata: { model: 'gpt-4' },
      }),
      { captureMode: 'import' },
    );
    assertCreated(created);

    const aligned = await upsertCaptureSnapshot(
      db,
      snapshot({
        capturedAt: t2,
        adapterId: 'chatgpt-dom',
        messages: [
          { role: 'user', content: [text('Hello from the page')], sourceMessageId: 'u1' },
          { role: 'assistant', content: [text('Hi from the page')], sourceMessageId: 'a1' },
        ],
      }),
      { captureMode: 'live' },
    );

    expect(aligned.status).toBe('updated');
    expect(await repos.conversations.get(created.conversationId)).toMatchObject({
      captureMode: 'import',
      updatedAt: t0,
      adapterId: 'chatgpt-dom',
      lastCaptureStatus: 'ok',
      sourceMetadata: { model: 'gpt-4' },
    });
    expect(
      (await repos.messages.listByConversation(created.conversationId)).map(
        (message) => message.content,
      ),
    ).toEqual([[text('Hello from the page')], [text('Hi from the page')]]);
  });

  it('skips a diverged write when onDiverged is skip and leaves the row ok', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const created = await upsertCaptureSnapshot(db, snapshot(), { captureMode: 'import' });
    assertCreated(created);
    const before = await dumpArchive(db);

    const diverged = await upsertCaptureSnapshot(
      db,
      snapshot({
        capturedAt: t2,
        messages: [
          { role: 'user', content: [text('different')], sourceMessageId: 'dom-1' },
          { role: 'assistant', content: [text('nope')], sourceMessageId: 'dom-2' },
        ],
      }),
      { onDiverged: 'skip' },
    );

    expect(diverged).toMatchObject({ status: 'diverged', conversationId: created.conversationId });
    expect(await dumpArchive(db)).toEqual(before);
    expect((await repos.conversations.get(created.conversationId))?.lastCaptureStatus).toBe('ok');
  });

  it('returns updated when an import only advances updatedAt', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const created = await upsertCaptureSnapshot(
      db,
      snapshot({ adapterId: 'chatgpt-export', sourceUpdatedAt: t0 }),
      { captureMode: 'import' },
    );
    assertCreated(created);

    const advanced = await upsertCaptureSnapshot(
      db,
      snapshot({ adapterId: 'chatgpt-export', sourceUpdatedAt: t2, capturedAt: t1 }),
      { captureMode: 'import' },
    );

    expect(advanced.status).toBe('updated');
    expect(await repos.conversations.get(created.conversationId)).toMatchObject({
      updatedAt: t2,
      lastCapturedAt: t1,
      captureMode: 'import',
    });
  });

  it('fills missing source metadata once and does not replace it', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const created = await upsertCaptureSnapshot(db, snapshot({ adapterId: 'chatgpt-export' }), {
      captureMode: 'import',
    });
    assertCreated(created);

    const filled = await upsertCaptureSnapshot(
      db,
      snapshot({
        adapterId: 'chatgpt-export',
        capturedAt: t1,
        sourceMetadata: { model: 'gpt-4' },
      }),
      { captureMode: 'import' },
    );
    expect(filled.status).toBe('updated');
    expect((await repos.conversations.get(created.conversationId))?.sourceMetadata).toEqual({
      model: 'gpt-4',
    });

    const replaced = await upsertCaptureSnapshot(
      db,
      snapshot({
        adapterId: 'chatgpt-export',
        capturedAt: t1,
        sourceMetadata: { model: 'other' },
      }),
      { captureMode: 'import' },
    );
    expect(replaced.status).toBe('unchanged');
    expect((await repos.conversations.get(created.conversationId))?.sourceMetadata).toEqual({
      model: 'gpt-4',
    });
  });

  it('skips inside the transaction for a live row, an older source time, and a missing source time', async () => {
    const db = createTestDatabase();
    const guard = { adapterId: 'chatgpt-export', allowMissingSourceTime: false };
    const live = await upsertCaptureSnapshot(db, snapshot({ adapterId: 'chatgpt-dom' }));
    assertCreated(live);
    const liveBefore = await dumpArchive(db);
    const liveSkip = await upsertCaptureSnapshot(
      db,
      snapshot({
        adapterId: 'chatgpt-export',
        capturedAt: t0,
        sourceUpdatedAt: t3,
        messages: [{ role: 'user', content: [text('overwrite')], sourceMessageId: 'new' }],
      }),
      { captureMode: 'import', onDiverged: 'skip', importGuard: guard },
    );
    expect(liveSkip).toEqual({
      status: 'skipped',
      reason: 'live-capture',
      conversationId: live.conversationId,
    });
    expect(await dumpArchive(db)).toEqual(liveBefore);

    const imported = await upsertCaptureSnapshot(
      db,
      snapshot({
        sourceConversationId: 'conv-2',
        sourceUrl: 'https://chatgpt.com/c/conv-2',
        adapterId: 'chatgpt-export',
        sourceUpdatedAt: t2,
      }),
      { captureMode: 'import' },
    );
    assertCreated(imported);
    const importedBefore = await dumpArchive(db);
    const stale = await upsertCaptureSnapshot(
      db,
      snapshot({
        sourceConversationId: 'conv-2',
        sourceUrl: 'https://chatgpt.com/c/conv-2',
        adapterId: 'chatgpt-export',
        capturedAt: t0,
        sourceUpdatedAt: t0,
        messages: [{ role: 'user', content: [text('older export')], sourceMessageId: 'old' }],
      }),
      { captureMode: 'import', onDiverged: 'skip', importGuard: guard },
    );
    expect(stale).toEqual({
      status: 'skipped',
      reason: 'stale-source',
      conversationId: imported.conversationId,
    });
    expect(await dumpArchive(db)).toEqual(importedBefore);

    const ambiguous = await upsertCaptureSnapshot(
      db,
      snapshot({
        sourceConversationId: 'conv-2',
        sourceUrl: 'https://chatgpt.com/c/conv-2',
        adapterId: 'chatgpt-export',
        capturedAt: t3,
      }),
      { captureMode: 'import', onDiverged: 'skip', importGuard: guard },
    );
    expect(ambiguous).toEqual({
      status: 'skipped',
      reason: 'ambiguous-time',
      conversationId: imported.conversationId,
    });
    expect(await dumpArchive(db)).toEqual(importedBefore);
  });

  it('skips an existing markdown row inside the transaction when expectedContentHash differs', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const fingerprint = 'fnv1a64:0123456789abcdef';
    const created = await upsertCaptureSnapshot(db, markdownSnapshot(fingerprint), {
      captureMode: 'import',
    });
    assertCreated(created);
    const stored = await repos.conversations.get(created.conversationId);
    const before = await dumpArchive(db);
    const nextHash = combineContentHashes([await hashMessageContent('user', [text('Changed')])]);
    expect(stored?.contentHash).not.toBe(nextHash);

    const skipped = await upsertCaptureSnapshot(
      db,
      markdownSnapshot(fingerprint, {
        capturedAt: t2,
        messages: [{ role: 'user', content: [text('Changed')], sourceMessageId: '0' }],
      }),
      { captureMode: 'import', onDiverged: 'skip', expectedContentHash: nextHash },
    );

    expect(skipped).toEqual({
      status: 'skipped',
      reason: 'content-mismatch',
      conversationId: created.conversationId,
    });
    expect(await dumpArchive(db)).toEqual(before);
    expect((await repos.conversations.get(created.conversationId))?.lastCapturedAt).toBe(t1);
  });

  it('writes nothing while the chat is in Trash, including a snapshot that would diverge', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const created = await upsertCaptureSnapshot(db, snapshot());
    assertCreated(created);
    await repos.conversations.trash(created.conversationId, t2);
    const before = await dumpArchive(db);
    const bytes = new Uint8Array([9, 8, 7]);
    const hash = await sha256Hex(bytes);
    const diverged = await upsertCaptureSnapshot(
      db,
      snapshot({
        capturedAt: t3,
        messages: [
          { role: 'user', content: [text('A different branch')], sourceMessageId: 'other' },
        ],
      }),
      {
        attachments: [
          {
            sha256: hash,
            mediaType: 'image/png',
            label: 'late.png',
            byteSize: bytes.byteLength,
            dataBase64: bytesToBase64(bytes),
          },
        ],
      },
    );

    expect(diverged).toEqual({
      status: 'skipped',
      reason: 'trashed',
      conversationId: created.conversationId,
    });
    expect(await dumpArchive(db)).toEqual(before);
    expect(await db.attachments.count()).toBe(0);
    const stored = await repos.conversations.get(created.conversationId);
    expect(stored?.trashedAt).toBe(t2);
    expect(stored?.lastCaptureStatus).toBe('ok');
  });

  it('creates a new chat after the trashed source key is deleted', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const created = await upsertCaptureSnapshot(db, snapshot());
    assertCreated(created);
    await repos.conversations.trash(created.conversationId, t2);
    expect(await repos.conversations.deleteTrashed(created.conversationId)).toBe('deleted');

    const again = await upsertCaptureSnapshot(db, snapshot({ capturedAt: t3 }));
    assertCreated(again);
    expect(again.conversationId).not.toBe(created.conversationId);
    expect(await repos.conversations.get(again.conversationId)).toMatchObject({
      sourceKey: 'chatgpt:id:conv-1',
    });
    expect(await repos.conversations.get(again.conversationId)).not.toHaveProperty('trashedAt');
  });
});

function markdownSnapshot(
  fingerprint: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    sourceProvider: 'other',
    contentFingerprint: fingerprint,
    sourceTitle: 'Notes',
    messages: [{ role: 'user', content: [text('Hello')], sourceMessageId: '0' }],
    capturedAt: t1,
    adapterId: 'markdown-transcript',
    adapterVersion: '1',
    warnings: [],
    ...overrides,
  };
}

describe('upsert attachment bytes', () => {
  it('stores bytes once and keeps them when the same file is captured again', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const hash = await sha256Hex(bytes);
    const body = snapshot({
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'Hello' },
            {
              type: 'attachment-ref',
              kind: 'image',
              label: 'fixture.png',
              sha256: hash,
              mediaType: 'image/png',
            },
          ],
        },
      ],
    });
    const transport = {
      sha256: hash,
      mediaType: 'image/png',
      label: 'fixture.png',
      byteSize: bytes.byteLength,
      dataBase64: bytesToBase64(bytes),
    };

    const created = await upsertCaptureSnapshot(db, body, { attachments: [transport] });
    assertCreated(created);
    const again = await upsertCaptureSnapshot(
      db,
      { ...body, capturedAt: t2 },
      { attachments: [transport] },
    );

    expect(again.status).toBe('unchanged');
    const rows = await repos.attachments.listByConversation(created.conversationId);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.sha256).toBe(hash);
    expect(rows[0]?.label).toBe('fixture.png');
    const row = rows[0];
    if (row === undefined) throw new Error('missing attachment');
    expect(new Uint8Array(await row.data.arrayBuffer())).toEqual(bytes);
  });

  it('writes no attachment when the chat is trashed or deleted after the text commits', async () => {
    const bytes = new Uint8Array([4, 3, 2, 1]);
    const hash = await sha256Hex(bytes);
    const transport = {
      sha256: hash,
      mediaType: 'image/png',
      label: 'late.png',
      byteSize: bytes.byteLength,
      dataBase64: bytesToBase64(bytes),
    };

    for (const mutate of ['trash', 'delete'] as const) {
      const db = createTestDatabase();
      const table = db.conversations;
      const originalGet = table.get.bind(table);
      let armed = true;
      table.get = (async (key: string) => {
        const row = await originalGet(key);
        if (!armed || row === undefined || row.trashedAt !== undefined) return row;
        armed = false;
        if (mutate === 'trash') {
          const next = { ...row, trashedAt: t2 };
          await table.put(next);
          return next;
        }
        await table.delete(row.id);
        return undefined;
      }) as typeof table.get;

      const result = await upsertCaptureSnapshot(
        db,
        snapshot({
          sourceConversationId: `conv-${mutate}`,
          messages: [
            {
              role: 'user',
              content: [
                text('Hello'),
                {
                  type: 'attachment-ref',
                  kind: 'image',
                  label: 'late.png',
                  sha256: hash,
                  mediaType: 'image/png',
                },
              ],
            },
          ],
        }),
        { attachments: [transport] },
      );

      expect(result).toMatchObject({
        status: 'created',
        warnings: ['attachment-unavailable'],
      });
      expect(await db.attachments.count()).toBe(0);
    }
  });

  it('saves the text when the attachment hash does not match and keeps user metadata', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const bytes = new Uint8Array([9, 9, 9]);
    const claimed = 'ab'.repeat(32);
    const body = snapshot({
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'Hello' },
            {
              type: 'attachment-ref',
              kind: 'file',
              label: 'notes.txt',
              sha256: claimed,
              mediaType: 'text/plain',
            },
          ],
          sourceMessageId: 'u1',
        },
      ],
    });
    const transport = [
      {
        sha256: claimed,
        mediaType: 'text/plain',
        label: 'notes.txt',
        byteSize: bytes.byteLength,
        dataBase64: bytesToBase64(bytes),
      },
    ];
    const created = await upsertCaptureSnapshot(db, body, { attachments: transport });
    assertCreated(created);
    expect(created.warnings).toContain('sha256-mismatch');
    await repos.conversations.setPinned(created.conversationId, true);
    await repos.conversations.setTitle(created.conversationId, 'Mine');

    const again = await upsertCaptureSnapshot(
      db,
      { ...body, capturedAt: t2 },
      { attachments: transport },
    );

    expect(again.status).toBe('unchanged');
    const stored = await repos.conversations.get(created.conversationId);
    expect(stored?.title).toBe('Mine');
    expect(stored?.pinned).toBe(true);
    const messages = await repos.messages.listByConversation(created.conversationId);
    expect(messages[0]?.normalizedText).toContain('Hello');
    expect(messages[0]?.content[1]).not.toHaveProperty('sha256');
    expect(await repos.attachments.listByConversation(created.conversationId)).toEqual([]);
  });

  it('marks a Gemini recapture diverged when a middle turn gains an image ref', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const base = {
      sourceProvider: 'gemini',
      sourceConversationId: 'gem-1',
      sourceUrl: 'https://gemini.google.com/app/gem-1',
      sourceTitle: 'Plot',
      capturedAt: t1,
      adapterId: 'gemini-dom',
      adapterVersion: '3',
      warnings: [],
    };
    const created = await upsertCaptureSnapshot(db, {
      ...base,
      messages: [
        { role: 'user', content: [text('Question')] },
        { role: 'assistant', content: [text('Answer')] },
        { role: 'user', content: [text('Thanks')] },
      ],
    });
    assertCreated(created);
    const project = await repos.projects.create({ name: 'Phase 1', createdAt: t1, updatedAt: t1 });
    const tag = await repos.tags.create({ name: 'Keep', createdAt: t1 });
    const conversation = await repos.conversations.get(created.conversationId);
    if (!conversation) throw new Error('conversation missing');
    await repos.conversations.put({ ...conversation, projectId: project.id, pinned: true });
    const join = await repos.conversationTags.create({
      conversationId: conversation.id,
      tagId: tag.id,
    });
    const saved = await repos.savedItems.create({
      kind: 'note',
      conversationId: conversation.id,
      exactText: 'Remember this',
      createdAt: t1,
      updatedAt: t1,
    });
    const before = await db.messages.toArray();

    const diverged = await upsertCaptureSnapshot(db, {
      ...base,
      capturedAt: t2,
      messages: [
        { role: 'user', content: [text('Question')] },
        {
          role: 'assistant',
          content: [
            { type: 'attachment-ref', kind: 'generated-image', label: 'Fixture plot' },
            text('Answer'),
          ],
        },
        { role: 'user', content: [text('Thanks')] },
      ],
    });

    expect(diverged).toMatchObject({ status: 'diverged', conversationId: created.conversationId });
    expect(await db.messages.toArray()).toEqual(before);
    expect(await repos.conversations.get(conversation.id)).toMatchObject({
      projectId: project.id,
      pinned: true,
      lastCaptureStatus: 'diverged',
    });
    expect(await repos.conversationTags.get(join.id)).toEqual(join);
    expect(await repos.savedItems.get(saved.id)).toEqual(saved);
  });

  it('updates a ChatGPT middle message in place when the same id gains an image ref', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const created = await upsertCaptureSnapshot(db, {
      ...snapshot(),
      messages: [
        { role: 'user', content: [text('Hello')], sourceMessageId: 'u1' },
        { role: 'assistant', content: [text('Hi there')], sourceMessageId: 'a1' },
        { role: 'user', content: [text('Thanks')], sourceMessageId: 'u2' },
      ],
    });
    assertCreated(created);
    const before = await repos.messages.listByConversation(created.conversationId);

    const updated = await upsertCaptureSnapshot(db, {
      ...snapshot(),
      capturedAt: t2,
      messages: [
        { role: 'user', content: [text('Hello')], sourceMessageId: 'u1' },
        {
          role: 'assistant',
          content: [
            { type: 'attachment-ref', kind: 'image', label: 'Fixture plot' },
            text('Hi there'),
          ],
          sourceMessageId: 'a1',
        },
        { role: 'user', content: [text('Thanks')], sourceMessageId: 'u2' },
      ],
    });

    expect(updated).toMatchObject({ status: 'updated', conversationId: created.conversationId });
    const messages = await repos.messages.listByConversation(created.conversationId);
    expect(messages).toHaveLength(3);
    expect(messages[1]?.id).toBe(before[1]?.id);
    expect(messages[1]?.sourceMessageId).toBe('a1');
    expect(messages[1]?.content[0]).toMatchObject({
      type: 'attachment-ref',
      kind: 'image',
      label: 'Fixture plot',
    });
    expect(messages[1]?.content[1]).toEqual(text('Hi there'));
    expect(messages[0]?.id).toBe(before[0]?.id);
    expect(messages[2]?.id).toBe(before[2]?.id);
    expect(messages[2]?.content).toEqual([text('Thanks')]);
  });
});
