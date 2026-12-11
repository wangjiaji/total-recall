import Dexie from 'dexie';
import { afterEach, describe, expect, it } from 'vitest';
import { ArchiveDatabase, ARCHIVE_STORES_V1, ARCHIVE_STORES_V2 } from '../../src/db/database.ts';
import { ArchiveError } from '../../src/db/errors.ts';
import { createRepositories } from '../../src/db/repositories.ts';
import { runArchiveTransaction } from '../../src/db/transaction.ts';
import type { NewConversation, NewMessage } from '../../src/db/repositories.ts';
import { createTestDatabase } from './helpers.ts';

const EXPECTED_STORES_V1 = {
  conversations: 'id, &sourceKey, projectId, lastCapturedAt, sourceProvider',
  messages: 'id, conversationId, &[conversationId+sequence]',
  projects: 'id',
  tags: 'id, &normalizedName',
  conversationTags: 'id, conversationId, tagId, &[conversationId+tagId]',
  savedItems: 'id, conversationId, messageId',
  importJobs: 'id, status',
  settings: 'id',
} as const;

const EXPECTED_STORES_V2 = {
  ...EXPECTED_STORES_V1,
  attachments: 'id, conversationId, &[conversationId+sha256]',
} as const;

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

describe('archive schema v1', () => {
  const opened: ArchiveDatabase[] = [];

  afterEach(async () => {
    const databases = opened.splice(0);
    await Promise.all(databases.map(async (db) => db.delete()));
  });

  it('locks the v1 store map and opens schema v2', async () => {
    expect(ARCHIVE_STORES_V1).toEqual(EXPECTED_STORES_V1);
    expect(ARCHIVE_STORES_V2).toEqual(EXPECTED_STORES_V2);

    const named = new ArchiveDatabase();
    opened.push(named);
    expect(named.name).toBe('total-recall');

    const db = new ArchiveDatabase(`total-recall-test-${crypto.randomUUID()}`);
    opened.push(db);
    await db.open();

    expect(db.verno).toBe(7);
    expect(db.tables.map((table) => table.name)).toEqual(Object.keys(EXPECTED_STORES_V2));

    for (const table of db.tables) {
      const spec = EXPECTED_STORES_V2[table.name as keyof typeof EXPECTED_STORES_V2];
      expect(schemaString(table)).toBe(spec);
    }

    const indexedFields = db.tables.flatMap((table) => [
      table.schema.primKey.keyPath,
      ...table.schema.indexes.map((index) => index.keyPath),
    ]);
    expect(indexedFields.flat()).not.toContain('pinned');
    expect(indexedFields.flat()).not.toContain('archived');
    expect(indexedFields.flat()).not.toContain('trashedAt');

    const backend = db.backendDB();
    expect(backend.version).toBe(70);
    expect([...backend.objectStoreNames].sort()).toEqual(Object.keys(EXPECTED_STORES_V2).sort());
    const transaction = backend.transaction([...backend.objectStoreNames], 'readonly');
    const uniqueIndexes: Record<string, Record<string, boolean>> = {};
    for (const name of backend.objectStoreNames) {
      const store = transaction.objectStore(name);
      uniqueIndexes[name] = Object.fromEntries(
        [...store.indexNames].map((indexName) => [indexName, store.index(indexName).unique]),
      );
    }
    expect(uniqueIndexes).toEqual({
      conversations: {
        sourceKey: true,
        projectId: false,
        lastCapturedAt: false,
        sourceProvider: false,
      },
      messages: { conversationId: false, '[conversationId+sequence]': true },
      projects: {},
      tags: { normalizedName: true },
      conversationTags: {
        conversationId: false,
        tagId: false,
        '[conversationId+tagId]': true,
      },
      savedItems: { conversationId: false, messageId: false },
      importJobs: { status: false },
      settings: {},
      attachments: { conversationId: false, '[conversationId+sha256]': true },
    });
  });

  it('keeps v1 rows and relations when opening schema v2', async () => {
    const name = `total-recall-test-${crypto.randomUUID()}`;
    const v1 = new Dexie(name);
    v1.version(1).stores({ ...ARCHIVE_STORES_V1 });
    await v1.open();
    const conversation = {
      id: 'conversation-1',
      sourceProvider: 'chatgpt',
      sourceKey: 'chatgpt:id:conversation-1',
      title: 'Kept title',
      firstCapturedAt: capturedAt,
      lastCapturedAt: capturedAt,
      captureMode: 'live',
      contentHash: 'fnv1a64:cbf29ce484222325',
      messageCount: 1,
      pinned: true,
      archived: false,
      lastCaptureStatus: 'ok',
    };
    const message = {
      id: 'message-1',
      conversationId: conversation.id,
      sequence: 0,
      role: 'user',
      content: [{ type: 'text', text: 'Hello' }],
      normalizedText: 'Hello',
      contentHash: 'hash-hello',
    };
    const tag = {
      id: 'tag-1',
      name: 'Kept',
      normalizedName: 'kept',
      createdAt: capturedAt,
    };
    const join = {
      id: 'join-1',
      conversationId: conversation.id,
      tagId: tag.id,
    };
    await v1.table('conversations').add(conversation);
    await v1.table('messages').add(message);
    await v1.table('tags').add(tag);
    await v1.table('conversationTags').add(join);
    v1.close();

    const db = new ArchiveDatabase(name);
    opened.push(db);
    await db.open();

    expect(db.verno).toBe(7);
    expect(await db.conversations.get(conversation.id)).toEqual(conversation);
    expect(await db.messages.get(message.id)).toEqual(message);
    expect(await db.tags.get(tag.id)).toEqual(tag);
    expect(await db.conversationTags.get(join.id)).toEqual(join);
    expect(await db.attachments.count()).toBe(0);
  });

  it('backfills math preview and preview style when a version 2 database opens', async () => {
    const name = `total-recall-test-${crypto.randomUUID()}`;
    const prior = new Dexie(name);
    prior.version(1).stores({ ...ARCHIVE_STORES_V1 });
    prior.version(2).stores({ ...ARCHIVE_STORES_V2 });
    await prior.open();
    await prior.table('settings').add(legacySettingsRow());
    prior.close();

    const db = new ArchiveDatabase(name);
    opened.push(db);
    await db.open();

    expect(db.verno).toBe(7);
    expect(await db.settings.get('app')).toEqual(migratedSettings());
  });

  it('upgrades a version 1 database straight to the latest schema', async () => {
    const name = `total-recall-test-${crypto.randomUUID()}`;
    const prior = new Dexie(name);
    prior.version(1).stores({ ...ARCHIVE_STORES_V1 });
    await prior.open();
    await prior.table('settings').add(legacySettingsRow());
    prior.close();

    const db = new ArchiveDatabase(name);
    opened.push(db);
    await db.open();

    expect(db.verno).toBe(7);
    expect(await db.settings.get('app')).toEqual(migratedSettings());
  });

  it('keeps provider flags when a version 3 database gains preview style', async () => {
    const db = await openPriorDatabase(3, {
      ...legacySettingsRow(),
      settingsVersion: 2,
      providers: {
        chatgpt: { enabled: true, autoCapture: false, mathPreview: true },
        claude: { enabled: false, autoCapture: true, mathPreview: false },
        gemini: { enabled: true, autoCapture: true, mathPreview: true },
        deepseek: { enabled: false, autoCapture: false, mathPreview: false },
      },
    });

    expect(db.verno).toBe(7);
    expect(await db.settings.get('app')).toEqual({
      ...migratedSettings(),
      providers: {
        chatgpt: { enabled: true, autoCapture: false, mathPreview: true },
        claude: { enabled: false, autoCapture: true, mathPreview: false },
        gemini: { enabled: true, autoCapture: true, mathPreview: true },
        deepseek: { enabled: false, autoCapture: false, mathPreview: false },
      },
    });
  });

  it('repairs a malformed preview style field by field', async () => {
    const stringStyle = await openPriorDatabase(3, {
      ...version3Settings(),
      mathPreviewStyle: 'nope',
    });
    expect(await stringStyle.settings.get('app')).toMatchObject({
      settingsVersion: 5,
      mathPreviewStyle: { fontSizePx: 16, glass: false, toolbar: true },
      mathPreviewLayout: defaultLayout(),
      providers: version3Settings().providers,
    });

    const unsafeFont = await openPriorDatabase(3, {
      ...version3Settings(),
      mathPreviewStyle: { fontSizePx: Number.NaN, glass: true },
    });
    expect(await unsafeFont.settings.get('app')).toMatchObject({
      mathPreviewStyle: { fontSizePx: 16, glass: true },
      providers: version3Settings().providers,
    });

    const outOfRange = await openPriorDatabase(3, {
      ...version3Settings(),
      mathPreviewStyle: { fontSizePx: 30, glass: 'yes' },
    });
    expect(await outOfRange.settings.get('app')).toMatchObject({
      mathPreviewStyle: { fontSizePx: 28, glass: false },
    });

    const betweenSteps = await openPriorDatabase(3, {
      ...version3Settings(),
      mathPreviewStyle: { fontSizePx: 13, glass: true },
    });
    expect(await betweenSteps.settings.get('app')).toMatchObject({
      mathPreviewStyle: { fontSizePx: 14, glass: true },
      providers: version3Settings().providers,
    });
  });

  it('repairs a malformed preview layout field by field and keeps style and provider flags', async () => {
    const unknownDock = await openPriorDatabase(4, {
      ...version4Settings(),
      mathPreviewLayout: {
        dock: 'top',
        minimized: 'yes',
        sideWidthPx: Number.NaN,
        bottomHeightPx: 100.6,
        floatWidthPx: 400,
        floatHeightPx: 300,
      },
    });
    expect(await unknownDock.settings.get('app')).toMatchObject({
      settingsVersion: 5,
      mathPreviewStyle: version4Settings().mathPreviewStyle,
      providers: version4Settings().providers,
      mathPreviewLayout: {
        dock: 'float',
        minimized: false,
        sideWidthPx: 360,
        bottomHeightPx: 120,
        floatWidthPx: 400,
        floatHeightPx: 300,
      },
    });

    const halfSet = await openPriorDatabase(4, {
      ...version4Settings(),
      mathPreviewLayout: {
        dock: 'right',
        minimized: true,
        sideWidthPx: 800.4,
        bottomHeightPx: 800.6,
        floatWidthPx: 200.2,
        floatHeightPx: null,
      },
    });
    expect(await halfSet.settings.get('app')).toMatchObject({
      mathPreviewStyle: version4Settings().mathPreviewStyle,
      providers: version4Settings().providers,
      mathPreviewLayout: {
        dock: 'right',
        minimized: true,
        sideWidthPx: 720,
        bottomHeightPx: 720,
        floatWidthPx: null,
        floatHeightPx: null,
      },
    });

    const missing = await openPriorDatabase(4, version4Settings());
    expect(await missing.settings.get('app')).toMatchObject({
      settingsVersion: 5,
      mathPreviewStyle: version4Settings().mathPreviewStyle,
      providers: version4Settings().providers,
      mathPreviewLayout: defaultLayout(),
    });
  });

  it('adds the toolbar flag when a version 5 database opens', async () => {
    const kept = await openPriorDatabase(5, {
      id: 'app',
      settingsVersion: 4,
      mathPreviewStyle: { fontSizePx: 18, glass: true, toolbar: false },
      mathPreviewLayout: defaultLayout(),
      providers: version4Settings().providers,
      updatedAt: capturedAt,
    });
    expect(kept.verno).toBe(7);
    expect(await kept.settings.get('app')).toMatchObject({
      settingsVersion: 5,
      mathPreviewStyle: { fontSizePx: 18, glass: true, toolbar: false },
      mathPreviewLayout: defaultLayout(),
      providers: version4Settings().providers,
    });

    const filled = await openPriorDatabase(5, {
      id: 'app',
      settingsVersion: 4,
      mathPreviewStyle: { fontSizePx: 22, glass: false, toolbar: 'yes' },
      mathPreviewLayout: { ...defaultLayout(), dock: 'left', sideWidthPx: 400 },
      providers: version4Settings().providers,
      updatedAt: capturedAt,
    });
    expect(await filled.settings.get('app')).toMatchObject({
      settingsVersion: 5,
      mathPreviewStyle: { fontSizePx: 22, glass: false, toolbar: true },
      mathPreviewLayout: { ...defaultLayout(), dock: 'left', sideWidthPx: 400 },
      providers: version4Settings().providers,
    });
  });

  it('opens a version 6 database at version 7 with rows and settings unchanged', async () => {
    const name = `total-recall-test-${crypto.randomUUID()}`;
    const prior = new Dexie(name);
    prior.version(1).stores({ ...ARCHIVE_STORES_V1 });
    prior.version(2).stores({ ...ARCHIVE_STORES_V2 });
    prior.version(3).stores({ ...ARCHIVE_STORES_V2 });
    prior.version(4).stores({ ...ARCHIVE_STORES_V2 });
    prior.version(5).stores({ ...ARCHIVE_STORES_V2 });
    prior.version(6).stores({ ...ARCHIVE_STORES_V2 });
    await prior.open();
    const settings = {
      id: 'app',
      settingsVersion: 5,
      mathPreviewStyle: { fontSizePx: 18, glass: true, toolbar: false },
      mathPreviewLayout: defaultLayout(),
      providers: version4Settings().providers,
      updatedAt: capturedAt,
    };
    const conversation = {
      id: 'conversation-v6',
      sourceProvider: 'chatgpt',
      sourceKey: 'chatgpt:id:conversation-v6',
      title: 'Kept title',
      firstCapturedAt: capturedAt,
      lastCapturedAt: capturedAt,
      captureMode: 'live',
      contentHash: 'fnv1a64:cbf29ce484222325',
      messageCount: 1,
      pinned: true,
      archived: false,
      lastCaptureStatus: 'ok',
    };
    await prior.table('settings').add(settings);
    await prior.table('conversations').add(conversation);
    prior.close();

    const db = new ArchiveDatabase(name);
    opened.push(db);
    await db.open();

    expect(db.verno).toBe(7);
    expect(await db.settings.get('app')).toEqual(settings);
    const stored = await db.conversations.get(conversation.id);
    expect(stored).toEqual(conversation);
    expect(stored).not.toHaveProperty('trashedAt');
  });

  async function openPriorDatabase(
    versions: 1 | 2 | 3 | 4 | 5,
    row: Record<string, unknown>,
  ): Promise<ArchiveDatabase> {
    const name = `total-recall-test-${crypto.randomUUID()}`;
    const prior = new Dexie(name);
    prior.version(1).stores({ ...ARCHIVE_STORES_V1 });
    if (versions >= 2) prior.version(2).stores({ ...ARCHIVE_STORES_V2 });
    if (versions >= 3) prior.version(3).stores({ ...ARCHIVE_STORES_V2 });
    if (versions >= 4) prior.version(4).stores({ ...ARCHIVE_STORES_V2 });
    if (versions >= 5) prior.version(5).stores({ ...ARCHIVE_STORES_V2 });
    await prior.open();
    await prior.table('settings').add(row);
    prior.close();
    const db = new ArchiveDatabase(name);
    opened.push(db);
    await db.open();
    return db;
  }
});

describe('archive repositories', () => {
  it('creates and reads every archive entity', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const project = await repos.projects.create({
      name: 'Phase 1',
      description: 'Local archive',
      createdAt: capturedAt,
      updatedAt: later,
    });
    const conversation = await repos.conversations.create(
      conversationInput({
        projectId: project.id,
        sourceConversationId: 'conv-1',
        sourceUrl: 'https://example.com/c/1',
        sourceTitle: 'Draft',
        pinned: true,
        archived: true,
      }),
    );
    const message = await repos.messages.create(
      messageInput(conversation.id, { sourceMessageId: 'msg-1', isPartial: true }),
    );
    const tag = await repos.tags.create({ name: '  Hello   World  ', createdAt: capturedAt });
    const join = await repos.conversationTags.create({
      conversationId: conversation.id,
      tagId: tag.id,
    });
    const saved = await repos.savedItems.create({
      kind: 'excerpt',
      conversationId: conversation.id,
      messageId: message.id,
      title: 'Snippet',
      exactText: 'Hello',
      startOffset: 0,
      endOffset: 5,
      userNote: 'keep',
      createdAt: capturedAt,
      updatedAt: later,
    });
    const job = await repos.importJobs.create({
      sourceLabel: 'markdown',
      sourceFormat: 'markdown-transcript',
      status: 'completed',
      startedAt: capturedAt,
      finishedAt: later,
      counts: { conversations: 1, messages: 1, skipped: 0, warnings: 0 },
      errors: [{ code: 'skipped-row', summary: 'blank heading', recordIndex: 2 }],
    });
    const settings = await repos.settings.get();

    expect(project.id).toMatch(/^[0-9a-f-]{36}$/u);
    expect(await repos.projects.get(project.id)).toEqual(project);
    expect(await repos.conversations.get(conversation.id)).toEqual(conversation);
    expect(await repos.conversations.findBySourceKey(conversation.sourceKey)).toEqual(conversation);
    expect(conversation.pinned).toBe(true);
    expect(conversation.archived).toBe(true);
    expect(await repos.messages.get(message.id)).toEqual(message);
    expect(await repos.messages.listByConversation(conversation.id)).toEqual([message]);
    expect(tag).toMatchObject({ name: '  Hello   World  ', normalizedName: 'hello world' });
    expect(await repos.tags.get(tag.id)).toEqual(tag);
    expect(await repos.conversationTags.get(join.id)).toEqual(join);
    expect(await repos.savedItems.get(saved.id)).toEqual(saved);
    expect(await repos.importJobs.get(job.id)).toEqual(job);
    expect(settings).toMatchObject({
      id: 'app',
      settingsVersion: 5,
      mathPreviewStyle: { fontSizePx: 16, glass: false, toolbar: true },
      mathPreviewLayout: defaultLayout(),
      providers: {
        chatgpt: { enabled: false, autoCapture: false, mathPreview: false },
        claude: { enabled: false, autoCapture: false, mathPreview: false },
        gemini: { enabled: false, autoCapture: false, mathPreview: false },
        deepseek: { enabled: false, autoCapture: false, mathPreview: false },
      },
    });
    expect(settings.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u);
    expect(await repos.settings.get()).toEqual(settings);
    expect(await db.settings.count()).toBe(1);
  });

  it('keeps a caller-supplied id and lists messages by sequence', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const conversationId = crypto.randomUUID();
    const conversation = await repos.conversations.create(
      conversationInput({ id: conversationId, messageCount: 2 }),
    );
    const second = await repos.messages.create(
      messageInput(conversation.id, { sequence: 1, normalizedText: 'Second', contentHash: 'b' }),
    );
    const first = await repos.messages.create(
      messageInput(conversation.id, { sequence: 0, normalizedText: 'First', contentHash: 'a' }),
    );

    expect(conversation.id).toBe(conversationId);
    expect(await repos.messages.listByConversation(conversation.id)).toEqual([first, second]);
  });

  it('deletes a conversation’s messages, joins, and saved items while keeping the project and tag', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const project = await repos.projects.create({
      name: 'Keep',
      createdAt: capturedAt,
      updatedAt: capturedAt,
    });
    const tag = await repos.tags.create({ name: 'Keep', createdAt: capturedAt });
    const conversation = await repos.conversations.create(
      conversationInput({ projectId: project.id }),
    );
    const other = await repos.conversations.create(conversationInput());
    const message = await repos.messages.create(messageInput(conversation.id));
    const otherMessage = await repos.messages.create(messageInput(other.id));
    const join = await repos.conversationTags.create({
      conversationId: conversation.id,
      tagId: tag.id,
    });
    const otherJoin = await repos.conversationTags.create({
      conversationId: other.id,
      tagId: tag.id,
    });
    await repos.savedItems.create({
      kind: 'note',
      conversationId: conversation.id,
      messageId: message.id,
      exactText: 'Hello',
      createdAt: capturedAt,
      updatedAt: capturedAt,
    });
    const storedAttachment = await repos.attachments.put({
      conversationId: conversation.id,
      sha256: 'ab'.repeat(32),
      mediaType: 'image/png',
      byteSize: 4,
      label: 'fixture.png',
      data: new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/png' }),
      capturedAt,
    });
    const storedOther = await repos.attachments.put({
      conversationId: other.id,
      sha256: 'cd'.repeat(32),
      mediaType: 'text/plain',
      byteSize: 5,
      label: 'notes.txt',
      data: new Blob(['notes']),
      capturedAt,
    });
    if (storedAttachment.status !== 'stored' || storedOther.status !== 'stored') {
      throw new Error('Setup attachment was not stored.');
    }
    const attachment = storedAttachment.attachment;
    const otherAttachment = storedOther.attachment;

    await repos.conversations.delete(conversation.id);

    expect(await repos.conversations.get(conversation.id)).toBeUndefined();
    expect(await repos.messages.get(message.id)).toBeUndefined();
    expect(await repos.conversationTags.get(join.id)).toBeUndefined();
    expect(await db.savedItems.where('conversationId').equals(conversation.id).count()).toBe(0);
    expect(await db.attachments.where('conversationId').equals(conversation.id).count()).toBe(0);
    expect(await repos.projects.get(project.id)).toEqual(project);
    expect(await repos.tags.get(tag.id)).toEqual(tag);
    expect(await repos.conversations.get(other.id)).toEqual(other);
    expect(await repos.messages.get(otherMessage.id)).toEqual(otherMessage);
    expect(await repos.conversationTags.get(otherJoin.id)).toEqual(otherJoin);
    expect(await repos.attachments.listByConversation(other.id)).toEqual([otherAttachment]);
    expect(attachment.conversationId).toBe(conversation.id);
  });

  it('writes nothing when the same conversation stores the same sha256 again', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const conversation = await repos.conversations.create(conversationInput());
    const input = {
      conversationId: conversation.id,
      sha256: 'ef'.repeat(32),
      mediaType: 'image/png',
      byteSize: 4,
      label: 'first.png',
      data: new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/png' }),
      capturedAt,
    };
    const first = await repos.attachments.put(input);
    const second = await repos.attachments.put({
      ...input,
      label: 'second.png',
      data: new Blob([new Uint8Array([9, 9, 9, 9])], { type: 'image/png' }),
      capturedAt: later,
    });

    expect(second).toEqual(first);
    if (first.status !== 'stored') throw new Error('Setup attachment was not stored.');
    expect(await repos.attachments.listByConversation(conversation.id)).toEqual([first.attachment]);
    expect(first.attachment.label).toBe('first.png');
  });

  it('clears projectId when a project is deleted and leaves conversations in place', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const project = await repos.projects.create({
      name: 'Temporary',
      createdAt: capturedAt,
      updatedAt: capturedAt,
    });
    const assigned = await repos.conversations.create(conversationInput({ projectId: project.id }));
    const loose = await repos.conversations.create(conversationInput());

    await repos.projects.delete(project.id);

    expect(await repos.projects.get(project.id)).toBeUndefined();
    const stored = await repos.conversations.get(assigned.id);
    const { projectId, ...assignedWithoutProject } = assigned;
    expect(projectId).toBe(project.id);
    expect(stored).not.toHaveProperty('projectId');
    expect(stored).toStrictEqual(assignedWithoutProject);
    expect(await db.conversations.where('projectId').equals(project.id).count()).toBe(0);
    expect(await repos.conversations.get(loose.id)).toEqual(loose);
  });

  it('removes tag joins when a tag is deleted and leaves conversations in place', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const tag = await repos.tags.create({ name: 'Temporary', createdAt: capturedAt });
    const conversation = await repos.conversations.create(conversationInput());
    await repos.conversationTags.create({ conversationId: conversation.id, tagId: tag.id });

    await repos.tags.delete(tag.id);

    expect(await repos.tags.get(tag.id)).toBeUndefined();
    expect(await db.conversationTags.count()).toBe(0);
    expect(await repos.conversations.get(conversation.id)).toEqual(conversation);
  });

  it('rejects an empty tag name and a duplicate normalized name with typed errors', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);

    await expect(repos.tags.create({ name: '   ', createdAt: capturedAt })).rejects.toMatchObject({
      name: 'ArchiveError',
      code: 'tag-name-empty',
    });

    const tag = await repos.tags.create({ name: 'Hello', createdAt: capturedAt });
    await expect(repos.tags.create({ name: '  hello  ', createdAt: later })).rejects.toMatchObject({
      name: 'ArchiveError',
      code: 'tag-name-taken',
    });
    await expect(repos.tags.create({ name: 'Ｈｅｌｌｏ', createdAt: later })).rejects.toMatchObject(
      {
        code: 'tag-name-taken',
      },
    );

    expect(await db.tags.toArray()).toEqual([tag]);
  });

  it('rejects a duplicate conversation-tag join with a typed error', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const conversation = await repos.conversations.create(conversationInput());
    const tag = await repos.tags.create({ name: 'Pinned topic', createdAt: capturedAt });
    const join = await repos.conversationTags.create({
      conversationId: conversation.id,
      tagId: tag.id,
    });

    await expect(
      repos.conversationTags.create({ conversationId: conversation.id, tagId: tag.id }),
    ).rejects.toMatchObject({
      name: 'ArchiveError',
      code: 'conversation-tag-exists',
    });
    expect(await db.conversationTags.toArray()).toEqual([join]);
  });

  it('lets a caller catch a typed tag error inside an outer transaction and still commit', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const conversation = await repos.conversations.create(conversationInput());
    const existing = await repos.tags.create({ name: 'Reuse', createdAt: capturedAt });
    await repos.conversationTags.create({ conversationId: conversation.id, tagId: existing.id });

    const caught: unknown[] = [];
    await runArchiveTransaction(db, async () => {
      await repos.projects.create({ name: 'Kept', createdAt: capturedAt, updatedAt: capturedAt });
      try {
        await repos.tags.create({ name: 'reuse', createdAt: later });
      } catch (error) {
        caught.push(error);
      }
      try {
        await repos.conversationTags.create({
          conversationId: conversation.id,
          tagId: existing.id,
        });
      } catch (error) {
        caught.push(error);
      }
      await repos.projects.create({ name: 'After', createdAt: later, updatedAt: later });
    });

    expect(caught).toMatchObject([{ code: 'tag-name-taken' }, { code: 'conversation-tag-exists' }]);
    expect(await db.projects.count()).toBe(2);
  });

  it('propagates a primary-key collision instead of mislabelling it as a tag error', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const tag = await repos.tags.create({ name: 'First', createdAt: capturedAt });

    const failure = await repos.tags
      .create({ id: tag.id, name: 'Brand new', createdAt: later })
      .then(
        () => undefined,
        (error: unknown) => error,
      );

    expect(failure).toBeInstanceOf(Error);
    expect(failure).not.toBeInstanceOf(ArchiveError);
    expect(await db.tags.toArray()).toEqual([tag]);
  });

  it('propagates an unexpected unique-index failure', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const input = conversationInput({ sourceKey: 'chatgpt:id:same' });
    await repos.conversations.create(input);

    await expect(
      repos.conversations.create({ ...input, id: crypto.randomUUID() }),
    ).rejects.toThrow();
    expect(await db.conversations.count()).toBe(1);
  });

  it('rolls back an insert when the archive transaction throws', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);

    await expect(
      runArchiveTransaction(db, async () => {
        await repos.projects.create({
          name: 'Rolled back',
          createdAt: capturedAt,
          updatedAt: capturedAt,
        });
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');

    expect(await db.projects.count()).toBe(0);
  });

  it('joins a cascade delete to the outer transaction and rolls it back', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const conversation = await repos.conversations.create(conversationInput());
    const message = await repos.messages.create(messageInput(conversation.id));

    await expect(
      runArchiveTransaction(db, async () => {
        await repos.conversations.delete(conversation.id);
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');

    expect(await repos.conversations.get(conversation.id)).toEqual(conversation);
    expect(await repos.messages.get(message.id)).toEqual(message);
  });

  it('lists no conversations when the store is empty', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);

    expect(await repos.conversations.list()).toEqual([]);
  });

  it('lists newest lastCapturedAt first', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const older = await repos.conversations.create(
      conversationInput({ lastCapturedAt: '2026-10-01T00:00:00.000Z', title: 'Older' }),
    );
    const newer = await repos.conversations.create(
      conversationInput({ lastCapturedAt: '2026-10-20T00:00:00.000Z', title: 'Newer' }),
    );
    const middle = await repos.conversations.create(
      conversationInput({ lastCapturedAt: '2026-10-10T00:00:00.000Z', title: 'Middle' }),
    );

    expect(await repos.conversations.list()).toEqual([newer, middle, older]);
  });

  it('includes archived conversations', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const archived = await repos.conversations.create(
      conversationInput({ archived: true, lastCapturedAt: later, title: 'Archived' }),
    );
    const active = await repos.conversations.create(
      conversationInput({ archived: false, lastCapturedAt: capturedAt, title: 'Active' }),
    );

    expect(await repos.conversations.list()).toEqual([archived, active]);
  });

  it('returns the same list after the database is reopened', async () => {
    const name = `total-recall-test-${crypto.randomUUID()}`;
    const db = createTestDatabase(name);
    const repos = createRepositories(db);
    const older = await repos.conversations.create(
      conversationInput({ lastCapturedAt: capturedAt }),
    );
    const newer = await repos.conversations.create(
      conversationInput({ lastCapturedAt: later, archived: true }),
    );
    const listed = await repos.conversations.list();
    db.close();

    const reopened = createTestDatabase(name);
    expect(await createRepositories(reopened).conversations.list()).toEqual(listed);
    expect(listed).toEqual([newer, older]);
  });

  it('setTitle writes only the title and returns the updated row', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const project = await repos.projects.create({
      name: 'Kept',
      createdAt: capturedAt,
      updatedAt: capturedAt,
    });
    const created = await repos.conversations.create(
      conversationInput({
        title: 'Provider title',
        sourceTitle: 'Provider title',
        sourceUrl: 'https://example.com/c/1',
        sourceConversationId: 'conv-1',
        projectId: project.id,
        pinned: true,
        contentHash: 'fnv1a64:abc',
        sourceMetadata: { raw: 'keep' },
      }),
    );
    const before = await repos.conversations.get(created.id);

    const updated = await repos.conversations.setTitle(created.id, 'My title');

    expect(before).toBeDefined();
    expect(updated).toEqual({ ...before, title: 'My title' });
    expect(await repos.conversations.get(created.id)).toEqual(updated);
  });

  it('setTitle returns undefined and writes nothing when the conversation is missing', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const before = await db.conversations.toArray();

    expect(await repos.conversations.setTitle('missing', 'My title')).toBeUndefined();
    expect(await db.conversations.toArray()).toEqual(before);
  });

  it('reads conversation, message, and tag join rows after the database is reopened', async () => {
    const name = `total-recall-test-${crypto.randomUUID()}`;
    const db = createTestDatabase(name);
    const repos = createRepositories(db);
    const conversation = await repos.conversations.create(conversationInput());
    const message = await repos.messages.create(messageInput(conversation.id));
    const tag = await repos.tags.create({ name: 'Persisted', createdAt: capturedAt });
    const join = await repos.conversationTags.create({
      conversationId: conversation.id,
      tagId: tag.id,
    });
    db.close();

    const reopened = createTestDatabase(name);
    const reopenedRepos = createRepositories(reopened);
    expect(await reopenedRepos.conversations.get(conversation.id)).toEqual(conversation);
    expect(await reopenedRepos.messages.get(message.id)).toEqual(message);
    expect(await reopenedRepos.conversationTags.get(join.id)).toEqual(join);
  });

  it('setPinned, setArchived, and setProject each change only their own field', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const project = await repos.projects.create({
      name: 'Kept',
      description: 'Stay',
      createdAt: capturedAt,
      updatedAt: capturedAt,
    });
    const other = await repos.projects.create({
      name: 'Other',
      createdAt: capturedAt,
      updatedAt: capturedAt,
    });
    const created = await repos.conversations.create(
      conversationInput({
        title: 'Provider title',
        projectId: project.id,
        pinned: false,
        archived: false,
        updatedAt: capturedAt,
      }),
    );
    const tag = await repos.tags.create({ name: 'Kept tag', createdAt: capturedAt });
    const join = await repos.conversationTags.create({
      conversationId: created.id,
      tagId: tag.id,
    });

    const pinned = await repos.conversations.setPinned(created.id, true);
    expect(pinned).toEqual({ ...created, pinned: true });
    const archived = await repos.conversations.setArchived(created.id, true);
    expect(archived).toEqual({ ...created, pinned: true, archived: true });
    const moved = await repos.conversations.setProject(created.id, other.id);
    expect(moved).toEqual({ ...created, pinned: true, archived: true, projectId: other.id });
    expect(moved?.updatedAt).toBe(capturedAt);
    expect(await repos.projects.get(project.id)).toEqual(project);
    expect(await repos.conversationTags.get(join.id)).toEqual(join);

    const cleared = await repos.conversations.setProject(created.id, undefined);
    const { projectId: _projectId, ...withoutProject } = created;
    expect(_projectId).toBe(project.id);
    expect(cleared).toEqual({ ...withoutProject, pinned: true, archived: true });
    const stored = await repos.conversations.get(created.id);
    expect(stored).not.toHaveProperty('projectId');
    expect(stored?.title).toBe('Provider title');
    expect(stored?.updatedAt).toBe(capturedAt);
  });

  it('setPinned and setArchived return undefined for a missing row and keep an unchanged row', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const created = await repos.conversations.create(
      conversationInput({ pinned: true, archived: true, updatedAt: capturedAt }),
    );

    expect(await repos.conversations.setPinned('missing', true)).toBeUndefined();
    expect(await repos.conversations.setArchived('missing', true)).toBeUndefined();
    expect(await db.conversations.count()).toBe(1);
    expect(await repos.conversations.setPinned(created.id, true)).toEqual(created);
    expect(await repos.conversations.setArchived(created.id, true)).toEqual(created);
    expect(await repos.conversations.get(created.id)).toEqual(created);
  });

  it('trash and restore change only trashedAt', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const project = await repos.projects.create({
      name: 'Kept',
      createdAt: capturedAt,
      updatedAt: capturedAt,
    });
    const created = await repos.conversations.create(
      conversationInput({
        title: 'Provider title',
        projectId: project.id,
        pinned: true,
        archived: true,
        updatedAt: capturedAt,
      }),
    );
    const message = await repos.messages.create(messageInput(created.id));

    const trashed = await repos.conversations.trash(created.id, later);
    expect(trashed).toEqual({ ...created, trashedAt: later });
    expect(await repos.conversations.trash(created.id, '2026-11-01T00:00:00.000Z')).toEqual(
      trashed,
    );
    expect(await repos.conversations.trash('missing', later)).toBeUndefined();
    expect(await repos.messages.get(message.id)).toEqual(message);
    expect(await repos.projects.get(project.id)).toEqual(project);

    const restored = await repos.conversations.restore(created.id);
    expect(restored).toEqual(created);
    expect(restored).not.toHaveProperty('trashedAt');
    expect(await repos.conversations.restore(created.id)).toEqual(created);
    expect(await repos.conversations.restore('missing')).toBeUndefined();
    expect(await repos.conversations.get(created.id)).toEqual(created);
  });

  it('a full overwrite keeps a chat in Trash', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const created = await repos.conversations.create(conversationInput({ title: 'Kept title' }));
    await repos.conversations.trash(created.id, later);
    const stale = await repos.conversations.get(created.id);
    if (stale === undefined) throw new Error('Expected the trashed chat.');
    const overwritten = { ...stale, title: 'Captured title' };
    delete overwritten.trashedAt;

    await repos.conversations.put(overwritten);

    expect(await repos.conversations.get(created.id)).toMatchObject({
      title: 'Kept title',
      trashedAt: later,
    });
  });

  it('deleteTrashed cascades only a chat that is in Trash', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const project = await repos.projects.create({
      name: 'Keep',
      createdAt: capturedAt,
      updatedAt: capturedAt,
    });
    const tag = await repos.tags.create({ name: 'Keep', createdAt: capturedAt });
    const library = await repos.conversations.create(
      conversationInput({ projectId: project.id, title: 'Library' }),
    );
    const trashed = await repos.conversations.create(
      conversationInput({ projectId: project.id, title: 'Trashed' }),
    );
    await repos.messages.create(messageInput(library.id));
    const trashedMessage = await repos.messages.create(messageInput(trashed.id));
    await repos.conversationTags.create({
      conversationId: library.id,
      tagId: tag.id,
    });
    const trashedJoin = await repos.conversationTags.create({
      conversationId: trashed.id,
      tagId: tag.id,
    });
    await repos.savedItems.create({
      kind: 'note',
      conversationId: trashed.id,
      exactText: 'Hello',
      createdAt: capturedAt,
      updatedAt: capturedAt,
    });
    const storedAttachment = await repos.attachments.put({
      conversationId: trashed.id,
      sha256: 'ab'.repeat(32),
      mediaType: 'image/png',
      byteSize: 4,
      label: 'fixture.png',
      data: new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/png' }),
      capturedAt,
    });
    expect(storedAttachment.status).toBe('stored');
    await repos.savedItems.create({
      kind: 'note',
      conversationId: library.id,
      exactText: 'Library note',
      createdAt: capturedAt,
      updatedAt: capturedAt,
    });
    const libraryAttachment = await repos.attachments.put({
      conversationId: library.id,
      sha256: 'cd'.repeat(32),
      mediaType: 'image/png',
      byteSize: 4,
      label: 'library.png',
      data: new Blob([new Uint8Array([5, 6, 7, 8])], { type: 'image/png' }),
      capturedAt,
    });
    expect(libraryAttachment.status).toBe('stored');
    await repos.conversations.trash(trashed.id, later);
    const before = {
      conversations: await db.conversations.toArray(),
      messages: await db.messages.toArray(),
      projects: await db.projects.toArray(),
      tags: await db.tags.toArray(),
      conversationTags: await db.conversationTags.toArray(),
      savedItems: await db.savedItems.toArray(),
      attachments: await db.attachments.toArray(),
      importJobs: await db.importJobs.toArray(),
      settings: await db.settings.toArray(),
    };

    expect(await repos.conversations.deleteTrashed(library.id)).toBe('not-in-trash');
    expect({
      conversations: await db.conversations.toArray(),
      messages: await db.messages.toArray(),
      projects: await db.projects.toArray(),
      tags: await db.tags.toArray(),
      conversationTags: await db.conversationTags.toArray(),
      savedItems: await db.savedItems.toArray(),
      attachments: await db.attachments.toArray(),
      importJobs: await db.importJobs.toArray(),
      settings: await db.settings.toArray(),
    }).toEqual(before);

    expect(await repos.conversations.deleteTrashed('missing')).toBe('missing');
    expect(await repos.conversations.deleteTrashed(trashed.id)).toBe('deleted');
    expect(await repos.conversations.get(trashed.id)).toBeUndefined();
    expect(await repos.messages.get(trashedMessage.id)).toBeUndefined();
    expect(await repos.conversationTags.get(trashedJoin.id)).toBeUndefined();
    expect(await db.savedItems.where('conversationId').equals(trashed.id).count()).toBe(0);
    expect(await db.attachments.where('conversationId').equals(trashed.id).count()).toBe(0);
    expect(await repos.projects.get(project.id)).toEqual(project);
    expect(await repos.tags.get(tag.id)).toEqual(tag);
    expect(await repos.conversations.get(library.id)).toEqual(library);
  });

  it('skips an attachment write when the conversation is missing or in Trash', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const conversation = await repos.conversations.create(conversationInput());
    const input = {
      conversationId: conversation.id,
      sha256: 'ef'.repeat(32),
      mediaType: 'image/png',
      byteSize: 4,
      label: 'first.png',
      data: new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/png' }),
      capturedAt,
    };

    expect(
      await repos.attachments.put({ ...input, conversationId: 'missing-conversation' }),
    ).toEqual({ status: 'skipped' });
    await repos.conversations.trash(conversation.id, later);
    expect(await repos.attachments.put(input)).toEqual({ status: 'skipped' });
    expect(await db.attachments.count()).toBe(0);
    await repos.conversations.restore(conversation.id);
    const stored = await repos.attachments.put(input);
    expect(stored.status).toBe('stored');
    if (stored.status !== 'stored') return;
    expect(await repos.attachments.listByConversation(conversation.id)).toEqual([
      stored.attachment,
    ]);
  });

  it('rejects a blank tag name on rename and assign without writing', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const conversation = await repos.conversations.create(conversationInput());
    const tag = await repos.tags.create({ name: 'Topic', createdAt: capturedAt });

    expect(await repos.conversationTags.assignByName(conversation.id, '   ', later)).toEqual({
      status: 'tag-name-empty',
    });
    const renameFailure = await repos.tags.rename(tag.id, '   ').then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(renameFailure).toMatchObject({ code: 'tag-name-empty' });
    expect(await repos.tags.list()).toEqual([tag]);
    expect(await db.conversationTags.count()).toBe(0);
  });

  it('setProject writes nothing when the project is missing', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const created = await repos.conversations.create(conversationInput({ updatedAt: capturedAt }));
    const before = await db.conversations.toArray();

    await expect(
      repos.conversations.setProject(created.id, 'missing-project'),
    ).rejects.toMatchObject({
      name: 'ArchiveError',
      code: 'project-missing',
    });
    expect(await db.conversations.toArray()).toEqual(before);
    expect(await repos.conversations.setProject('missing-conversation', undefined)).toBeUndefined();
  });

  it('updates a project, clears a blank description, and rejects an over-long description', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const project = await repos.projects.create({
      name: 'Phase 1',
      description: 'Local',
      createdAt: capturedAt,
      updatedAt: capturedAt,
    });

    const cleared = await repos.projects.update(project.id, {
      name: '  Phase 1  ',
      description: '   ',
      updatedAt: later,
    });
    expect(cleared).toEqual({
      id: project.id,
      name: 'Phase 1',
      createdAt: capturedAt,
      updatedAt: later,
    });
    expect(cleared).not.toHaveProperty('description');

    const kept = await repos.projects.update(project.id, {
      name: 'Phase 1',
      description: '  keep  ',
      updatedAt: later,
    });
    expect(kept?.description).toBe('  keep  ');

    const removed = await repos.projects.update(project.id, {
      name: 'Phase 1',
      description: undefined,
      updatedAt: later,
    });
    expect(removed).toEqual({
      id: project.id,
      name: 'Phase 1',
      createdAt: capturedAt,
      updatedAt: later,
    });
    expect(removed).not.toHaveProperty('description');

    await expect(
      repos.projects.update(project.id, {
        name: '   ',
        description: undefined,
        updatedAt: capturedAt,
      }),
    ).rejects.toMatchObject({ code: 'project-name-empty' });
    await expect(
      repos.projects.update(project.id, {
        name: 'n'.repeat(2049),
        description: undefined,
        updatedAt: capturedAt,
      }),
    ).rejects.toMatchObject({ code: 'project-name-too-long' });
    expect(await repos.projects.get(project.id)).toEqual(removed);

    const tooLong = `${'d'.repeat(200_000)}x`;
    const padded = ` ${'d'.repeat(200_000)}`;
    await expect(
      repos.projects.update(project.id, {
        name: 'Phase 1',
        description: tooLong,
        updatedAt: capturedAt,
      }),
    ).rejects.toMatchObject({ code: 'description-too-long' });
    await expect(
      repos.projects.update(project.id, {
        name: 'Phase 1',
        description: padded,
        updatedAt: capturedAt,
      }),
    ).rejects.toMatchObject({ code: 'description-too-long' });
    expect(await repos.projects.get(project.id)).toEqual(removed);
    expect(
      await repos.projects.update('missing', {
        name: 'Gone',
        description: undefined,
        updatedAt: later,
      }),
    ).toBeUndefined();
  });

  it('lists projects by name and tags by normalized name', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const beta = await repos.projects.create({
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      name: 'Beta',
      createdAt: capturedAt,
      updatedAt: capturedAt,
    });
    const alpha = await repos.projects.create({
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      name: 'Alpha',
      createdAt: capturedAt,
      updatedAt: capturedAt,
    });
    const alphaLater = await repos.projects.create({
      id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      name: 'Alpha',
      createdAt: later,
      updatedAt: later,
    });
    const zed = await repos.projects.create({
      id: '11111111-1111-4111-8111-111111111111',
      name: 'Z',
      createdAt: capturedAt,
      updatedAt: capturedAt,
    });
    const lower = await repos.projects.create({
      id: '22222222-2222-4222-8222-222222222222',
      name: 'a',
      createdAt: capturedAt,
      updatedAt: capturedAt,
    });
    expect(await repos.projects.list()).toEqual([alpha, alphaLater, beta, zed, lower]);
    expect('Z'.localeCompare('a')).toBeGreaterThan(0);

    const topic = await repos.tags.create({
      id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      name: 'Topic',
      createdAt: capturedAt,
    });
    const apple = await repos.tags.create({
      id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
      name: 'apple',
      createdAt: capturedAt,
    });
    const accent = await repos.tags.create({
      id: '99999999-9999-4999-8999-999999999999',
      name: 'é',
      createdAt: capturedAt,
    });
    const eff = await repos.tags.create({
      id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
      name: 'f',
      createdAt: capturedAt,
    });
    expect(await repos.tags.list()).toEqual([apple, eff, topic, accent]);
    expect('f'.localeCompare('é')).toBeGreaterThan(0);
  });

  it('rejects an over-long tag name on create, rename, and assign', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const conversation = await repos.conversations.create(conversationInput());
    const longName = 'a'.repeat(2049);

    await expect(
      repos.tags.create({ name: longName, createdAt: capturedAt }),
    ).rejects.toMatchObject({
      code: 'tag-name-too-long',
    });
    const tag = await repos.tags.create({ name: 'Hello', createdAt: capturedAt });
    await expect(repos.tags.rename(tag.id, longName)).rejects.toMatchObject({
      code: 'tag-name-too-long',
    });
    expect(await repos.conversationTags.assignByName(conversation.id, longName, later)).toEqual({
      status: 'tag-name-too-long',
    });
    expect(await db.tags.toArray()).toEqual([tag]);
    expect(await db.conversationTags.count()).toBe(0);
  });

  it('renames a tag in place, rejects a taken name, and returns undefined when it is missing', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const tag = await repos.tags.create({
      name: 'Hello',
      createdAt: capturedAt,
      colorToken: 'blue',
    });
    const other = await repos.tags.create({ name: 'Other', createdAt: capturedAt });
    const conversation = await repos.conversations.create(conversationInput());
    const join = await repos.conversationTags.create({
      conversationId: conversation.id,
      tagId: tag.id,
    });

    const renamed = await repos.tags.rename(tag.id, 'HELLO');
    expect(renamed).toEqual({ ...tag, name: 'HELLO' });
    expect(await repos.conversationTags.get(join.id)).toEqual(join);
    const moved = await repos.tags.rename(tag.id, 'World');
    expect(moved).toEqual({
      id: tag.id,
      name: 'World',
      normalizedName: 'world',
      createdAt: tag.createdAt,
      colorToken: 'blue',
    });
    expect(await repos.conversationTags.get(join.id)).toEqual(join);
    await expect(repos.tags.rename(tag.id, 'other')).rejects.toMatchObject({
      code: 'tag-name-taken',
    });
    expect(await repos.tags.get(tag.id)).toEqual(moved);
    expect(await repos.tags.get(other.id)).toEqual(other);
    expect(await repos.tags.rename('missing', 'Fresh')).toBeUndefined();
  });

  it('assignByName reuses a tag and does not leave a tag behind when the conversation is missing', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const conversation = await repos.conversations.create(conversationInput());
    const tag = await repos.tags.create({ name: 'Hello', createdAt: capturedAt });

    const assigned = await repos.conversationTags.assignByName(conversation.id, '  hello  ', later);
    expect(assigned.status).toBe('assigned');
    if (assigned.status !== 'assigned') return;
    expect(assigned.tag).toEqual(tag);
    expect(assigned.join).toMatchObject({ conversationId: conversation.id, tagId: tag.id });
    expect(await repos.conversationTags.assignByName(conversation.id, 'HELLO', later)).toEqual({
      status: 'already-assigned',
    });
    expect(await db.tags.count()).toBe(1);
    expect(await db.conversationTags.count()).toBe(1);

    const missing = await repos.conversationTags.assignByName(
      'missing-conversation',
      'Brand new',
      later,
    );
    expect(missing).toEqual({ status: 'conversation-missing' });
    expect(await db.tags.count()).toBe(1);
    expect(await db.conversationTags.count()).toBe(1);

    await repos.conversationTags.remove(conversation.id, tag.id);
    await repos.conversationTags.remove(conversation.id, tag.id);
    expect(await db.conversationTags.count()).toBe(0);
  });

  it('deletes a missing project or tag without throwing', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    await repos.projects.delete('missing-project');
    await repos.tags.delete('missing-tag');
    expect(await db.projects.count()).toBe(0);
    expect(await db.tags.count()).toBe(0);
  });

  it('createLinked checks the conversation and message, and list sorts by createdAt', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const conversation = await repos.conversations.create(conversationInput());
    const other = await repos.conversations.create(conversationInput());
    const message = await repos.messages.create(messageInput(conversation.id));
    const foreign = await repos.messages.create(messageInput(other.id));

    expect(
      await repos.savedItems.createLinked({
        kind: 'excerpt',
        conversationId: 'missing',
        exactText: 'Hello',
        createdAt: capturedAt,
        updatedAt: capturedAt,
      }),
    ).toEqual({ status: 'conversation-missing' });
    expect(
      await repos.savedItems.createLinked({
        kind: 'excerpt',
        conversationId: conversation.id,
        messageId: foreign.id,
        exactText: 'Hello',
        createdAt: capturedAt,
        updatedAt: capturedAt,
      }),
    ).toEqual({ status: 'source-missing' });
    expect(
      await repos.savedItems.createLinked({
        kind: 'excerpt',
        conversationId: conversation.id,
        messageId: 'missing-message',
        exactText: 'Hello',
        createdAt: capturedAt,
        updatedAt: capturedAt,
      }),
    ).toEqual({ status: 'source-missing' });
    expect(await db.savedItems.count()).toBe(0);

    const laterItem = await repos.savedItems.createLinked({
      id: '11111111-1111-4111-8111-111111111111',
      kind: 'message',
      conversationId: conversation.id,
      messageId: message.id,
      exactText: 'Later',
      createdAt: later,
      updatedAt: later,
    });
    const earlierItem = await repos.savedItems.createLinked({
      id: '22222222-2222-4222-8222-222222222222',
      kind: 'excerpt',
      conversationId: conversation.id,
      exactText: 'Earlier',
      createdAt: capturedAt,
      updatedAt: capturedAt,
    });
    expect(laterItem.status).toBe('created');
    expect(earlierItem.status).toBe('created');
    if (laterItem.status !== 'created' || earlierItem.status !== 'created') return;
    const tieLow = await repos.savedItems.createLinked({
      id: '33333333-3333-4333-8333-333333333333',
      kind: 'excerpt',
      conversationId: conversation.id,
      exactText: 'Low',
      createdAt: later,
      updatedAt: later,
    });
    const tieHigh = await repos.savedItems.createLinked({
      id: '44444444-4444-4444-8444-444444444444',
      kind: 'excerpt',
      conversationId: conversation.id,
      exactText: 'High',
      createdAt: later,
      updatedAt: later,
    });
    expect(tieLow.status).toBe('created');
    expect(tieHigh.status).toBe('created');
    if (tieLow.status !== 'created' || tieHigh.status !== 'created') return;
    expect(await repos.savedItems.listByConversation(conversation.id)).toEqual([
      earlierItem.item,
      laterItem.item,
      tieLow.item,
      tieHigh.item,
    ]);

    await repos.savedItems.delete(earlierItem.item.id);
    await repos.savedItems.delete(earlierItem.item.id);
    expect(await repos.savedItems.listByConversation(conversation.id)).toEqual([
      laterItem.item,
      tieLow.item,
      tieHigh.item,
    ]);
  });
});

describe('setProviderEnabled', () => {
  it('changes only that provider enabled flag', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const created = await repos.settings.get();
    await db.settings.put({
      ...created,
      providers: {
        ...created.providers,
        chatgpt: { enabled: false, autoCapture: true, mathPreview: false },
        claude: { enabled: true, autoCapture: true, mathPreview: true },
        gemini: { enabled: false, autoCapture: true, mathPreview: false },
        deepseek: { enabled: false, autoCapture: true, mathPreview: false },
      },
    });

    const enabled = await repos.settings.setProviderEnabled('chatgpt', true, later);

    expect(enabled.providers).toEqual({
      chatgpt: { enabled: true, autoCapture: true, mathPreview: false },
      claude: { enabled: true, autoCapture: true, mathPreview: true },
      gemini: { enabled: false, autoCapture: true, mathPreview: false },
      deepseek: { enabled: false, autoCapture: true, mathPreview: false },
    });
    expect(enabled.updatedAt).toBe(later);
    expect(enabled.id).toBe('app');
    expect(enabled.settingsVersion).toBe(5);
    expect(enabled.mathPreviewStyle).toEqual({ fontSizePx: 16, glass: false, toolbar: true });
    expect(enabled.mathPreviewLayout).toEqual(defaultLayout());

    const disabled = await repos.settings.setProviderEnabled('chatgpt', false, capturedAt);
    expect(disabled.providers.chatgpt).toEqual({
      enabled: false,
      autoCapture: true,
      mathPreview: false,
    });
    expect(disabled.providers.claude).toEqual({
      enabled: true,
      autoCapture: true,
      mathPreview: true,
    });
    expect(disabled.providers.deepseek).toEqual({
      enabled: false,
      autoCapture: true,
      mathPreview: false,
    });
    expect(await db.settings.count()).toBe(1);
  });

  it('rejects deepseek before writing', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);

    await expect(
      repos.settings.setProviderEnabled('deepseek' as 'chatgpt', true, later),
    ).rejects.toThrow(/provider/iu);
    expect(await db.settings.get('app')).toBeUndefined();
  });
});

describe('setProviderAutoCapture', () => {
  it('changes only that provider autoCapture flag', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const created = await repos.settings.get();
    await db.settings.put({
      ...created,
      providers: {
        ...created.providers,
        chatgpt: { enabled: true, autoCapture: false, mathPreview: true },
        claude: { enabled: false, autoCapture: true, mathPreview: false },
        gemini: { enabled: true, autoCapture: false, mathPreview: false },
        deepseek: { enabled: false, autoCapture: false, mathPreview: false },
      },
    });

    const enabled = await repos.settings.setProviderAutoCapture('chatgpt', true, later);

    expect(enabled.providers).toEqual({
      chatgpt: { enabled: true, autoCapture: true, mathPreview: true },
      claude: { enabled: false, autoCapture: true, mathPreview: false },
      gemini: { enabled: true, autoCapture: false, mathPreview: false },
      deepseek: { enabled: false, autoCapture: false, mathPreview: false },
    });
    expect(enabled.providers.chatgpt.enabled).toBe(true);
    expect(enabled.updatedAt).toBe(later);
    expect(await db.settings.count()).toBe(1);

    const cleared = await repos.settings.setProviderAutoCapture('claude', false, capturedAt);
    expect(cleared.providers.claude).toEqual({
      enabled: false,
      autoCapture: false,
      mathPreview: false,
    });
    expect(cleared.providers.chatgpt).toEqual({
      enabled: true,
      autoCapture: true,
      mathPreview: true,
    });
  });

  it('rejects deepseek before writing', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);

    await expect(
      repos.settings.setProviderAutoCapture('deepseek' as 'chatgpt', true, later),
    ).rejects.toThrow(/provider/iu);
    expect(await db.settings.get('app')).toBeUndefined();
  });
});

describe('setProviderMathPreview', () => {
  it('changes only that provider mathPreview flag', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const created = await repos.settings.get();
    await db.settings.put({
      ...created,
      providers: {
        ...created.providers,
        chatgpt: { enabled: true, autoCapture: true, mathPreview: false },
        claude: { enabled: false, autoCapture: true, mathPreview: true },
        gemini: { enabled: true, autoCapture: false, mathPreview: false },
        deepseek: { enabled: false, autoCapture: false, mathPreview: false },
      },
    });

    const enabled = await repos.settings.setProviderMathPreview('chatgpt', true, later);

    expect(enabled.providers.chatgpt).toEqual({
      enabled: true,
      autoCapture: true,
      mathPreview: true,
    });
    expect(enabled.providers.claude).toEqual({
      enabled: false,
      autoCapture: true,
      mathPreview: true,
    });
    expect(enabled.providers.gemini.enabled).toBe(true);
    expect(enabled.providers.gemini.autoCapture).toBe(false);
    expect(enabled.providers.deepseek).toEqual({
      enabled: false,
      autoCapture: false,
      mathPreview: false,
    });
    expect(enabled.updatedAt).toBe(later);
    expect(await db.settings.count()).toBe(1);

    const cleared = await repos.settings.setProviderMathPreview('claude', false, capturedAt);
    expect(cleared.providers.claude).toEqual({
      enabled: false,
      autoCapture: true,
      mathPreview: false,
    });
    expect(cleared.providers.chatgpt).toEqual({
      enabled: true,
      autoCapture: true,
      mathPreview: true,
    });
  });

  it('rejects deepseek before writing', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);

    await expect(
      repos.settings.setProviderMathPreview('deepseek' as 'chatgpt', true, later),
    ).rejects.toThrow(/provider/iu);
    expect(await db.settings.get('app')).toBeUndefined();
  });
});

describe('setMathPreviewStyle', () => {
  it('rounds and clamps the font size and leaves provider flags untouched', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const created = await repos.settings.get();
    await db.settings.put({
      ...created,
      providers: {
        ...created.providers,
        chatgpt: { enabled: true, autoCapture: true, mathPreview: true },
        claude: { enabled: false, autoCapture: false, mathPreview: false },
      },
    });

    const sized = await repos.settings.setMathPreviewStyle({ fontSizePx: 13 }, later);

    expect(sized.mathPreviewStyle).toEqual({ fontSizePx: 14, glass: false, toolbar: true });
    expect(sized.providers.chatgpt).toEqual({
      enabled: true,
      autoCapture: true,
      mathPreview: true,
    });
    expect(sized.providers.claude).toEqual({
      enabled: false,
      autoCapture: false,
      mathPreview: false,
    });
    expect(sized.updatedAt).toBe(later);

    const glass = await repos.settings.setMathPreviewStyle({ glass: true }, capturedAt);
    expect(glass.mathPreviewStyle).toEqual({ fontSizePx: 14, glass: true, toolbar: true });
    expect(glass.providers.chatgpt.mathPreview).toBe(true);
    expect(await db.settings.count()).toBe(1);
  });

  it('rejects an empty patch, a non-finite font size, and a non-boolean glass without writing', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);

    await expect(repos.settings.setMathPreviewStyle({}, later)).rejects.toThrow(/empty/iu);
    expect(await db.settings.get('app')).toBeUndefined();

    const created = await repos.settings.get();
    await expect(
      repos.settings.setMathPreviewStyle({ fontSizePx: Number.NaN }, later),
    ).rejects.toThrow(/font size/iu);
    await expect(
      repos.settings.setMathPreviewStyle({ fontSizePx: Number.POSITIVE_INFINITY }, later),
    ).rejects.toThrow(/font size/iu);
    await expect(
      repos.settings.setMathPreviewStyle({ glass: 'yes' as unknown as boolean }, later),
    ).rejects.toThrow(/glass/iu);
    await expect(repos.settings.setMathPreviewStyle({}, capturedAt)).rejects.toThrow(/empty/iu);
    expect(await db.settings.get('app')).toEqual(created);

    await expect(
      repos.settings.setMathPreviewStyle({ toolbar: 'yes' as unknown as boolean }, later),
    ).rejects.toThrow(/toolbar/iu);
    expect(await db.settings.get('app')).toEqual(created);
  });

  it('saves a toolbar-only patch and keeps the font size and glass flag', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const created = await repos.settings.get();
    await db.settings.put({
      ...created,
      mathPreviewStyle: { fontSizePx: 22, glass: true, toolbar: true },
    });

    const hidden = await repos.settings.setMathPreviewStyle({ toolbar: false }, later);

    expect(hidden.mathPreviewStyle).toEqual({ fontSizePx: 22, glass: true, toolbar: false });
    expect(hidden.providers).toEqual(created.providers);
    expect(hidden.mathPreviewLayout).toEqual(created.mathPreviewLayout);
    expect(await db.settings.count()).toBe(1);
  });
});

describe('setMathPreviewLayout', () => {
  it('clamps sizes, merges a float pair, and leaves provider flags and style untouched', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const created = await repos.settings.get();
    await db.settings.put({
      ...created,
      mathPreviewStyle: { fontSizePx: 18, glass: true, toolbar: true },
      providers: {
        ...created.providers,
        chatgpt: { enabled: true, autoCapture: true, mathPreview: true },
      },
    });

    const docked = await repos.settings.setMathPreviewLayout(
      { dock: 'left', sideWidthPx: 100.4 },
      later,
    );

    expect(docked.mathPreviewLayout).toEqual({
      dock: 'left',
      minimized: false,
      sideWidthPx: 240,
      bottomHeightPx: 240,
      floatWidthPx: null,
      floatHeightPx: null,
    });
    expect(docked.mathPreviewStyle).toEqual({ fontSizePx: 18, glass: true, toolbar: true });
    expect(docked.providers.chatgpt).toEqual({
      enabled: true,
      autoCapture: true,
      mathPreview: true,
    });
    expect(docked.updatedAt).toBe(later);

    const sized = await repos.settings.setMathPreviewLayout(
      { floatWidthPx: 200.2, floatHeightPx: 1300 },
      capturedAt,
    );
    expect(sized.mathPreviewLayout).toEqual({
      dock: 'left',
      minimized: false,
      sideWidthPx: 240,
      bottomHeightPx: 240,
      floatWidthPx: 240,
      floatHeightPx: 1200,
    });
    expect(sized.mathPreviewStyle).toEqual({ fontSizePx: 18, glass: true, toolbar: true });

    const cleared = await repos.settings.setMathPreviewLayout(
      { floatWidthPx: null, floatHeightPx: null, minimized: true, bottomHeightPx: 800.6 },
      later,
    );
    expect(cleared.mathPreviewLayout).toEqual({
      dock: 'left',
      minimized: true,
      sideWidthPx: 240,
      bottomHeightPx: 720,
      floatWidthPx: null,
      floatHeightPx: null,
    });

    const styled = await repos.settings.setMathPreviewStyle({ glass: false }, capturedAt);
    expect(styled.mathPreviewStyle).toEqual({ fontSizePx: 18, glass: false, toolbar: true });
    expect(styled.mathPreviewLayout).toEqual(cleared.mathPreviewLayout);
    expect(await db.settings.count()).toBe(1);
  });

  it('rejects an empty patch, unsafe numbers, an unknown dock, and a half-set float pair without writing', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);

    await expect(repos.settings.setMathPreviewLayout({}, later)).rejects.toThrow(/empty/iu);
    expect(await db.settings.get('app')).toBeUndefined();

    const created = await repos.settings.get();
    await expect(
      repos.settings.setMathPreviewLayout({ sideWidthPx: Number.NaN }, later),
    ).rejects.toThrow(/size/iu);
    await expect(
      repos.settings.setMathPreviewLayout({ bottomHeightPx: Number.POSITIVE_INFINITY }, later),
    ).rejects.toThrow(/size/iu);
    await expect(
      repos.settings.setMathPreviewLayout({ floatWidthPx: Number.NaN, floatHeightPx: 200 }, later),
    ).rejects.toThrow(/float/iu);
    await expect(
      repos.settings.setMathPreviewLayout({ dock: 'top' as 'float' }, later),
    ).rejects.toThrow(/dock/iu);
    await expect(
      repos.settings.setMathPreviewLayout({ minimized: 'yes' as unknown as boolean }, later),
    ).rejects.toThrow(/minimized/iu);
    await expect(repos.settings.setMathPreviewLayout({ floatWidthPx: 400 }, later)).rejects.toThrow(
      /float/iu,
    );
    await expect(
      repos.settings.setMathPreviewLayout({ floatWidthPx: 400, floatHeightPx: null }, later),
    ).rejects.toThrow(/float/iu);
    await expect(repos.settings.setMathPreviewLayout({}, capturedAt)).rejects.toThrow(/empty/iu);
    expect(await db.settings.get('app')).toEqual(created);
  });
});

function legacySettingsRow(): Record<string, unknown> {
  return {
    id: 'app',
    settingsVersion: 1,
    providers: {
      chatgpt: { enabled: true, autoCapture: false },
      claude: { enabled: false, autoCapture: true },
      gemini: { enabled: true, autoCapture: true },
      deepseek: { enabled: false, autoCapture: false },
    },
    updatedAt: capturedAt,
  };
}

function version3Settings(): Record<string, unknown> {
  return {
    id: 'app',
    settingsVersion: 2,
    providers: {
      chatgpt: { enabled: true, autoCapture: true, mathPreview: true },
      claude: { enabled: false, autoCapture: true, mathPreview: false },
      gemini: { enabled: true, autoCapture: false, mathPreview: false },
      deepseek: { enabled: false, autoCapture: false, mathPreview: false },
    },
    updatedAt: capturedAt,
  };
}

function defaultLayout(): {
  dock: 'float';
  minimized: false;
  sideWidthPx: 360;
  bottomHeightPx: 240;
  floatWidthPx: null;
  floatHeightPx: null;
} {
  return {
    dock: 'float',
    minimized: false,
    sideWidthPx: 360,
    bottomHeightPx: 240,
    floatWidthPx: null,
    floatHeightPx: null,
  };
}

function version4Settings(): Record<string, unknown> {
  return {
    id: 'app',
    settingsVersion: 3,
    mathPreviewStyle: { fontSizePx: 18, glass: true },
    providers: {
      chatgpt: { enabled: true, autoCapture: false, mathPreview: true },
      claude: { enabled: false, autoCapture: true, mathPreview: false },
      gemini: { enabled: true, autoCapture: true, mathPreview: false },
      deepseek: { enabled: false, autoCapture: false, mathPreview: false },
    },
    updatedAt: capturedAt,
  };
}

function migratedSettings(): {
  id: 'app';
  settingsVersion: 5;
  mathPreviewStyle: { fontSizePx: number; glass: boolean; toolbar: boolean };
  mathPreviewLayout: ReturnType<typeof defaultLayout>;
  providers: Record<string, { enabled: boolean; autoCapture: boolean; mathPreview: boolean }>;
  updatedAt: string;
} {
  return {
    id: 'app',
    settingsVersion: 5,
    mathPreviewStyle: { fontSizePx: 16, glass: false, toolbar: true },
    mathPreviewLayout: defaultLayout(),
    providers: {
      chatgpt: { enabled: true, autoCapture: false, mathPreview: false },
      claude: { enabled: false, autoCapture: true, mathPreview: false },
      gemini: { enabled: true, autoCapture: true, mathPreview: false },
      deepseek: { enabled: false, autoCapture: false, mathPreview: false },
    },
    updatedAt: capturedAt,
  };
}

function schemaString(table: ArchiveDatabase['tables'][number]): string {
  return [table.schema.primKey.src, ...table.schema.indexes.map((index) => index.src)].join(', ');
}
