import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { upsertCaptureSnapshot } from '../../src/capture/upsert-snapshot.ts';
import { validateArchive } from '../../src/domain/archive.ts';
import type { ArchiveV1 } from '../../src/domain/archive.ts';
import { combineContentHashes } from '../../src/domain/content-hash.ts';
import { DEFAULT_ARCHIVE_LIMITS, MAX_CAPTURE_MESSAGES } from '../../src/domain/limits.ts';
import { insertArchiveEntities } from '../../src/db/archive-store.ts';
import type { ArchiveDatabase } from '../../src/db/database.ts';
import { createRepositories } from '../../src/db/repositories.ts';
import { restoreArchive } from '../../src/importers/archive-restore.ts';
import {
  exportArchiveJson,
  importArchiveText,
  previewArchiveImport,
} from '../../src/importers/json-archive.ts';
import type { Conversation, Message, Project } from '../../src/domain/types.ts';
import { createTestDatabase } from './helpers.ts';

const T = '2026-10-24T08:23:00.000Z';
const T2 = '2026-10-24T09:00:00.000Z';
const EMPTY_HASH = combineContentHashes([]);
const fixtureText = readFileSync(
  new URL('../fixtures/archive/v1-round-trip.json', import.meta.url),
  'utf8',
);

function readJson(text: string): unknown {
  return JSON.parse(text) as unknown;
}

function requireArchive(value: unknown): ArchiveV1 {
  const result = validateArchive(value);
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error('Expected a valid archive.');
  return result.archive;
}

async function dump(db: ArchiveDatabase): Promise<Record<string, unknown[]>> {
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
    conversations: byId(conversations),
    messages: byId(messages),
    projects: byId(projects),
    tags: byId(tags),
    conversationTags: byId(conversationTags),
    savedItems: byId(savedItems),
    importJobs: byId(importJobs),
    settings,
  };
}

async function entityRows(db: ArchiveDatabase): Promise<Record<string, unknown[]>> {
  const snapshot = await dump(db);
  return {
    conversations: snapshot.conversations ?? [],
    messages: snapshot.messages ?? [],
    projects: snapshot.projects ?? [],
    tags: snapshot.tags ?? [],
    conversationTags: snapshot.conversationTags ?? [],
    savedItems: snapshot.savedItems ?? [],
  };
}

function byId<T extends { id: string }>(rows: T[]): T[] {
  return [...rows].sort((left, right) => compareText(left.id, right.id));
}

function compareText(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function zeros() {
  return {
    conversations: 0,
    messages: 0,
    projects: 0,
    tags: 0,
    conversationTags: 0,
    savedItems: 0,
  };
}

function conversation(id: string, sourceKey: string, title: string): Conversation {
  const sourceConversationId = sourceKey.slice(sourceKey.lastIndexOf(':') + 1);
  return {
    id,
    sourceProvider: 'chatgpt',
    sourceKey,
    sourceConversationId,
    sourceUrl: `https://chatgpt.com/c/${sourceConversationId}`,
    title,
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

function archiveText(
  conversations: Conversation[],
  extra: { messages?: Message[]; projects?: Project[] } = {},
): string {
  return JSON.stringify({
    format: 'total-recall-archive',
    formatVersion: 1,
    exportedAt: T,
    appVersion: '0.0.1',
    conversations,
    messages: extra.messages ?? [],
    projects: extra.projects ?? [],
    tags: [],
    conversationTags: [],
    savedItems: [],
  });
}

describe('json archive import and export', () => {
  it('round-trips the fixture, leaves settings and import jobs alone, and skips a reimport', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const settings = await repos.settings.get();
    const job = await repos.importJobs.create({
      id: '88888888-8888-4888-8888-888888888888',
      sourceLabel: 'seed-job',
      sourceFormat: 'markdown',
      status: 'completed',
      startedAt: T,
    });

    const imported = await importArchiveText(db, fixtureText);
    expect(imported.status).toBe('imported');
    if (imported.status !== 'imported') return;
    expect(imported.inserts).toEqual({
      conversations: 1,
      messages: 2,
      projects: 1,
      tags: 1,
      conversationTags: 1,
      savedItems: 1,
    });
    expect(imported.skips).toEqual(zeros());

    const exported = await exportArchiveJson(db, {
      exportedAt: '2026-11-01T00:00:00.000Z',
      appVersion: '9.9.9',
    });
    expect(exported.status).toBe('exported');
    if (exported.status !== 'exported') return;
    const fixture = requireArchive(readJson(fixtureText));
    const roundTrip = requireArchive(readJson(exported.json));
    expect({
      ...roundTrip,
      exportedAt: fixture.exportedAt,
      appVersion: fixture.appVersion,
    }).toEqual(fixture);
    expect(exported.json).not.toContain('seed-job');
    expect(exported.json).not.toContain('settingsVersion');

    const restored = createTestDatabase();
    const second = await importArchiveText(restored, exported.json);
    expect(second.status).toBe('imported');
    expect(await dump(restored)).toEqual({
      ...(await dump(db)),
      importJobs: [],
      settings: [],
    });
    const restoredMessages = await restored.messages.toArray();
    expect(restoredMessages.map((row) => row.contentHash).sort()).toEqual([
      'opaque-hash-0',
      'opaque-hash-1',
    ]);

    const beforeAgain = await dump(db);
    const again = await importArchiveText(db, fixtureText);
    expect(again).toEqual({
      status: 'imported',
      inserts: zeros(),
      skips: imported.inserts,
      remapped: zeros(),
    });
    expect(await dump(db)).toEqual(beforeAgain);
    expect(await repos.settings.get()).toEqual(settings);
    expect(await repos.importJobs.get(job.id)).toEqual(job);
  });

  it('previews counts without opening a write', async () => {
    const db = createTestDatabase();
    const modes: Array<'readonly' | 'readwrite'> = [];
    db.use({
      stack: 'dbcore',
      name: 'record-transaction-mode',
      create(downlevel) {
        return {
          ...downlevel,
          transaction(stores, mode, options) {
            modes.push(mode);
            return downlevel.transaction(stores, mode, options);
          },
        };
      },
    });
    const before = await dump(db);

    modes.length = 0;
    const preview = await previewArchiveImport(db, fixtureText);
    expect(modes).toEqual(['readonly']);
    expect(preview.status).toBe('ready');
    if (preview.status !== 'ready') return;
    expect(preview.inserts).toEqual({
      conversations: 1,
      messages: 2,
      projects: 1,
      tags: 1,
      conversationTags: 1,
      savedItems: 1,
    });
    expect(preview.skips).toEqual(zeros());
    expect(preview.collisions).toEqual([]);
    expect(await dump(db)).toEqual(before);

    await importArchiveText(db, fixtureText);
    const after = await dump(db);
    const second = await previewArchiveImport(db, fixtureText);
    expect(second.status).toBe('ready');
    if (second.status !== 'ready') return;
    expect(second.inserts).toEqual(zeros());
    expect(second.skips.conversations).toBe(1);
    expect(second.skips.messages).toBe(2);
    expect(await dump(db)).toEqual(after);
  });

  it('leaves a populated database unchanged when the file is rejected', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    await repos.settings.get();
    expect((await importArchiveText(db, fixtureText)).status).toBe('imported');
    const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
    const stored = conversation(id, 'chatgpt:id:local', 'Local');
    await repos.conversations.create(stored);
    const before = await dump(db);
    const fresh = conversation('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa9', 'chatgpt:id:fresh', 'Fresh');
    const freshProject = {
      id: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc9',
      name: 'Fresh',
      createdAt: T,
      updatedAt: T,
    };

    expect((await importArchiveText(db, '{')).status).toBe('invalid');
    expect(await dump(db)).toEqual(before);
    expect(
      (
        await importArchiveText(db, 'x'.repeat(64), {
          limits: { ...DEFAULT_ARCHIVE_LIMITS, maxArchiveBytes: 8 },
        })
      ).status,
    ).toBe('invalid');
    expect(await dump(db)).toEqual(before);
    expect((await importArchiveText(db, brokenReferenceText())).status).toBe('invalid');
    expect(await dump(db)).toEqual(before);

    const collisionText = archiveText([conversation(id, 'chatgpt:id:other', 'Other'), fresh], {
      projects: [freshProject],
    });
    const idCollision = [{ code: 'id-collision', entity: 'conversations', id, recordIndex: 0 }];

    const blocked = await previewArchiveImport(db, collisionText);
    expect(blocked).toEqual({
      status: 'blocked',
      inserts: { ...zeros(), conversations: 1, projects: 1 },
      skips: zeros(),
      remapped: zeros(),
      collisions: idCollision,
      collisionsTruncated: false,
    });
    expect(await dump(db)).toEqual(before);

    expect(await importArchiveText(db, collisionText)).toEqual({
      status: 'rejected',
      collisions: idCollision,
      collisionsTruncated: false,
    });
    expect(await dump(db)).toEqual(before);

    const related = await importArchiveText(
      db,
      archiveText([conversation(id, 'chatgpt:id:local', 'Edited'), fresh], {
        projects: [freshProject],
      }),
      { onIdCollision: 'remap' },
    );
    expect(related).toEqual({
      status: 'rejected',
      collisions: [
        { code: 'related-record-conflict', entity: 'conversations', id, recordIndex: 0 },
      ],
      collisionsTruncated: false,
    });
    expect(await dump(db)).toEqual(before);
  });

  it('rethrows a write failure that is not a constraint error and writes nothing', async () => {
    const db = createTestDatabase();
    const failure = failAdds(db, () => new Error('synthetic write failure'), 'savedItems');
    await createRepositories(db).conversations.create(
      conversation('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'chatgpt:id:local', 'Local'),
    );
    const before = await dump(db);

    failure.enabled = true;
    await expect(importArchiveText(db, fixtureText)).rejects.toThrow('synthetic write failure');
    failure.enabled = false;
    expect(await dump(db)).toEqual(before);
  });

  it('turns a constraint failure during import into a rejection that names the archive record', async () => {
    const db = createTestDatabase();
    const failure = failAdds(db, () => new DOMException('synthetic duplicate', 'ConstraintError'));
    failure.enabled = true;

    expect(await importArchiveText(db, fixtureText)).toEqual({
      status: 'rejected',
      collisions: [
        {
          code: 'unique-key-collision',
          entity: 'projects',
          id: '11111111-1111-4111-8111-111111111111',
          recordIndex: 0,
        },
      ],
      collisionsTruncated: false,
    });
    failure.enabled = false;
    expect(await entityRows(db)).toEqual(await entityRows(createTestDatabase()));
  });

  it('reports a bulk insert failure with the archive id and index of a remapped row', async () => {
    const db = createTestDatabase();
    const failure = failLastBulkAdd(db, 'conversations');
    expect((await importArchiveText(db, fixtureText)).status).toBe('imported');
    const clashId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
    await createRepositories(db).conversations.create(
      conversation(clashId, 'chatgpt:id:local', 'Local'),
    );
    const before = await dump(db);
    const fixture = requireArchive(readJson(fixtureText));
    const fixtureConversation = fixture.conversations[0];
    if (!fixtureConversation) throw new Error('fixture lacks a conversation');
    const text = JSON.stringify({
      ...fixture,
      conversations: [
        fixtureConversation,
        conversation('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2', 'chatgpt:id:fresh', 'Fresh'),
        conversation(clashId, 'chatgpt:id:other', 'Other'),
      ],
    });
    failure.enabled = true;

    const result = await importArchiveText(db, text, {
      onIdCollision: 'remap',
      createId: () => '11111111-1111-4111-8111-11111111aaaa',
    });

    failure.enabled = false;
    expect(result).toEqual({
      status: 'rejected',
      collisions: [
        { code: 'unique-key-collision', entity: 'conversations', id: clashId, recordIndex: 2 },
      ],
      collisionsTruncated: false,
    });
    expect(await dump(db)).toEqual(before);
  });

  it('exports records in a deterministic order regardless of file order', async () => {
    const db = createTestDatabase();
    const first = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
    const second = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
    const withMessages = (id: string, key: string): Conversation => ({
      ...conversation(id, key, key),
      messageCount: 2,
      contentHash: combineContentHashes(['h0', 'h1']),
    });
    const messages = [
      plainMessage('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb9', second, 1, 'h1'),
      plainMessage('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb8', first, 0, 'h0'),
      plainMessage('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb7', second, 0, 'h0'),
      plainMessage('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', first, 1, 'h1'),
    ];
    const text = archiveText(
      [withMessages(second, 'chatgpt:id:two'), withMessages(first, 'chatgpt:id:one')],
      { messages },
    );
    expect((await importArchiveText(db, text)).status).toBe('imported');

    const exported = await exportArchiveJson(db, { exportedAt: T, appVersion: '0.0.1' });
    expect(exported.status).toBe('exported');
    if (exported.status !== 'exported') return;
    const archive = requireArchive(readJson(exported.json));
    expect(archive.conversations.map((row) => row.id)).toEqual([first, second]);
    expect(archive.messages.map((row) => [row.conversationId, row.sequence])).toEqual([
      [first, 0],
      [first, 1],
      [second, 0],
      [second, 1],
    ]);
  });

  it('rolls back a bulk insert that violates the source key', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const stored = conversation('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'chatgpt:id:same', 'Local');
    await repos.conversations.create(stored);
    const before = await dump(db);
    const projectId = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1';

    const result = await insertArchiveEntities(db, {
      projects: [{ id: projectId, name: 'Extra', createdAt: T, updatedAt: T }],
      tags: [],
      conversations: [
        conversation('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2', 'chatgpt:id:same', 'Copy'),
      ],
      messages: [],
      conversationTags: [],
      savedItems: [],
    });

    expect(result).toEqual({
      status: 'rejected',
      collisions: [
        {
          code: 'unique-key-collision',
          entity: 'conversations',
          id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
          recordIndex: 0,
        },
      ],
      collisionsTruncated: false,
    });
    expect(await dump(db)).toEqual(before);
    expect(await db.projects.get(projectId)).toBeUndefined();
  });

  it('reports a bulk constraint failure on a re-id’d row by its archive id and index', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    await repos.conversations.create(
      conversation('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'chatgpt:id:same', 'Local'),
    );
    const before = await dump(db);
    const archiveId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa7';
    const freshId = '11111111-1111-4111-8111-111111111112';

    const result = await insertArchiveEntities(
      db,
      {
        projects: [
          { id: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1', name: 'P', createdAt: T, updatedAt: T },
        ],
        tags: [],
        conversations: [
          conversation('11111111-1111-4111-8111-111111111111', 'chatgpt:id:ok', 'Ok'),
          conversation(freshId, 'chatgpt:id:same', 'Copy'),
        ],
        messages: [],
        conversationTags: [],
        savedItems: [],
      },
      {
        conversations: new Map([[freshId, { id: archiveId, recordIndex: 5 }]]),
        messages: new Map(),
        projects: new Map(),
        tags: new Map(),
        conversationTags: new Map(),
        savedItems: new Map(),
      },
    );

    expect(result).toEqual({
      status: 'rejected',
      collisions: [
        { code: 'unique-key-collision', entity: 'conversations', id: archiveId, recordIndex: 5 },
      ],
      collisionsTruncated: false,
    });
    expect(await dump(db)).toEqual(before);
  });

  it('exports and restores a capture that grew past the snapshot message cap', async () => {
    const db = createTestDatabase();
    const count = MAX_CAPTURE_MESSAGES;
    const created = await upsertCaptureSnapshot(
      db,
      capture(
        Array.from({ length: count }, (_, index) => textMessage(index)),
        T,
      ),
    );
    expect(created.status).toBe('created');
    const updated = await upsertCaptureSnapshot(
      db,
      capture(
        Array.from({ length: count }, (_, index) => textMessage(index + 1)),
        T2,
      ),
    );
    expect(updated.status).toBe('updated');
    expect(await db.messages.count()).toBe(count + 1);

    const exported = await exportArchiveJson(db, { exportedAt: T2, appVersion: '0.0.1' });
    expect(exported.status).toBe('exported');
    if (exported.status !== 'exported') return;
    expect(exported.counts.messages).toBe(count + 1);

    const restored = createTestDatabase();
    const imported = await importArchiveText(restored, exported.json);
    expect(imported.status).toBe('imported');
    expect(await entityRows(restored)).toEqual(await entityRows(db));
  }, 60_000);

  it('restores an export into an empty database with the same counts and content hashes', async () => {
    const source = createTestDatabase();
    expect((await importArchiveText(source, fixtureText)).status).toBe('imported');
    const exported = await exportArchiveJson(source, { exportedAt: T, appVersion: '0.0.1' });
    expect(exported.status).toBe('exported');
    if (exported.status !== 'exported') return;

    const target = createTestDatabase();
    const restored = await restoreArchive(target, exported.json, { now: () => T2 });
    expect(restored.status).toBe('imported');
    const tables = [
      'conversations',
      'messages',
      'projects',
      'tags',
      'conversationTags',
      'savedItems',
    ] as const;
    for (const table of tables) {
      expect(await target[table].count()).toBe(await source[table].count());
    }
    expect((await target.conversations.toArray()).map((row) => row.contentHash).sort()).toEqual(
      (await source.conversations.toArray()).map((row) => row.contentHash).sort(),
    );
    expect((await target.messages.toArray()).map((row) => row.contentHash).sort()).toEqual(
      (await source.messages.toArray()).map((row) => row.contentHash).sort(),
    );
  });

  it('records insert counts on the job and does not add remapped rows twice', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const convId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
    const sameId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
    const freeId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3';
    await repos.conversations.create({
      ...conversation(convId, 'chatgpt:id:local', 'Local'),
      messageCount: 1,
      contentHash: combineContentHashes(['hash-same']),
    });
    await repos.messages.create(plainMessage(sameId, convId, 0, 'hash-same'));
    const text = archiveText(
      [
        {
          ...conversation(convId, 'chatgpt:id:archive', 'Archive'),
          messageCount: 2,
          contentHash: combineContentHashes(['hash-same', 'hash-free']),
        },
      ],
      {
        messages: [
          plainMessage(sameId, convId, 0, 'hash-same'),
          plainMessage(freeId, convId, 1, 'hash-free'),
        ],
      },
    );
    const preview = await previewArchiveImport(db, text, { onIdCollision: 'remap' });
    expect(preview.status).toBe('ready');
    if (preview.status !== 'ready') return;
    expect(preview.remapped.messages).toBeGreaterThan(0);

    const restored = await restoreArchive(db, text, { now: () => T2, onIdCollision: 'remap' });
    expect(restored.status).toBe('imported');
    if (restored.status !== 'imported') return;
    expect(restored.counts.messages).toBe(preview.inserts.messages);
    expect(restored.counts.skipped).toBe(preview.skips.conversations);
    const job = (await db.importJobs.toArray()).find(
      (item) => item.sourceFormat === 'total-recall-archive',
    );
    expect(job?.status).toBe('completed');
    expect(job?.counts).toEqual({
      conversations: preview.inserts.conversations,
      messages: preview.inserts.messages,
      skipped: preview.skips.conversations,
      warnings: 0,
    });
  });

  it('writes a failed job with zero counts when restore is rejected', async () => {
    const db = createTestDatabase();
    expect((await importArchiveText(db, fixtureText)).status).toBe('imported');
    const before = await entityRows(db);
    const invalid = await restoreArchive(db, '{', { now: () => T2 });
    expect(invalid).toEqual({ status: 'invalid', jobWritten: true });
    expect(await entityRows(db)).toEqual(before);
    const failed = (await db.importJobs.toArray()).find((item) => item.status === 'failed');
    expect(failed?.counts).toEqual({ conversations: 0, messages: 0, skipped: 0, warnings: 0 });

    const fixture = requireArchive(readJson(fixtureText));
    const stored = fixture.conversations[0];
    if (stored === undefined) throw new Error('fixture lacks a conversation');
    const collision = JSON.stringify({
      ...fixture,
      conversations: [
        {
          ...stored,
          sourceKey: 'chatgpt:id:other',
          sourceConversationId: 'other',
          title: 'Other',
        },
      ],
    });
    const rowsBefore = await entityRows(db);
    const rejected = await restoreArchive(db, collision, { now: () => T2 });
    expect(rejected.status).toBe('rejected');
    expect(await entityRows(db)).toEqual(rowsBefore);
    const rejectedJob = (await db.importJobs.toArray()).find((item) =>
      item.errors?.some(
        (error) => error.code === 'id-collision' || error.code === 'related-record-conflict',
      ),
    );
    expect(rejectedJob?.status).toBe('failed');
    expect(rejectedJob?.counts).toEqual({
      conversations: 0,
      messages: 0,
      skipped: 0,
      warnings: 0,
    });
  });

  it('refuses to export JSON the importer would reject', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    await repos.conversations.create(
      conversation('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'chatgpt:id:local', 'Local'),
    );

    const result = await exportArchiveJson(db, {
      exportedAt: T,
      appVersion: '0.0.1',
      limits: { ...DEFAULT_ARCHIVE_LIMITS, maxConversations: 0 },
    });

    expect(result.status).toBe('not-restorable');
    if (result.status !== 'not-restorable') return;
    expect(result.issues.some((issue) => issue.code === 'too-many-records')).toBe(true);
    expect(result).not.toHaveProperty('json');

    expect(
      await exportArchiveJson(db, {
        exportedAt: T,
        appVersion: '0.0.1',
        limits: { ...DEFAULT_ARCHIVE_LIMITS, maxArchiveBytes: 64 },
      }),
    ).toEqual({
      status: 'not-restorable',
      issues: [{ code: 'too-large' }],
      issuesTruncated: false,
    });
  });

  it('copies sha256 into the json archive and leaves the bytes out', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const conversationId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
    const hash = 'ab'.repeat(32);
    await repos.conversations.create({
      ...conversation(conversationId, 'chatgpt:id:files', 'Files'),
      messageCount: 1,
      contentHash: combineContentHashes(['opaque-attachment']),
    });
    await repos.messages.create({
      conversationId,
      sequence: 0,
      role: 'user',
      content: [
        { type: 'attachment-ref', label: 'fixture.png', sha256: hash, mediaType: 'image/png' },
      ],
      normalizedText: 'fixture.png',
      contentHash: 'opaque-attachment',
    });
    await repos.attachments.put({
      conversationId,
      sha256: hash,
      mediaType: 'image/png',
      byteSize: 18,
      label: 'fixture.png',
      data: new Blob(['PNG-BYTES-SENTINEL']),
      capturedAt: T,
    });

    const exported = await exportArchiveJson(db, { exportedAt: T, appVersion: '0.0.1' });
    expect(exported.status).toBe('exported');
    if (exported.status !== 'exported') return;
    expect(exported.attachmentsOmitted).toBe(true);
    expect(exported.json).toContain(hash);
    expect(exported.json).not.toContain('PNG-BYTES-SENTINEL');
  });

  it('round-trips trashedAt and imports a file without it as not in Trash', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const trashed = await repos.conversations.create({
      ...conversation('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', 'chatgpt:id:trashed', 'Trashed'),
      trashedAt: T,
    });
    const kept = await repos.conversations.create(
      conversation('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2', 'chatgpt:id:kept', 'Kept'),
    );
    const exported = await exportArchiveJson(db, { exportedAt: T, appVersion: '0.0.1' });
    expect(exported.status).toBe('exported');
    if (exported.status !== 'exported') return;
    expect(exported.json).toContain('"trashedAt"');

    const restored = createTestDatabase();
    const imported = await importArchiveText(restored, exported.json);
    expect(imported.status).toBe('imported');
    expect(await restored.conversations.get(trashed.id)).toMatchObject({ trashedAt: T });
    expect(await restored.conversations.get(kept.id)).not.toHaveProperty('trashedAt');

    const plain = createTestDatabase();
    const without = await importArchiveText(
      plain,
      archiveText([
        conversation('cccccccc-cccc-4ccc-8ccc-ccccccccccc1', 'chatgpt:id:plain', 'Plain'),
      ]),
    );
    expect(without.status).toBe('imported');
    expect(
      await plain.conversations.get('cccccccc-cccc-4ccc-8ccc-ccccccccccc1'),
    ).not.toHaveProperty('trashedAt');

    const rejected = await importArchiveText(
      createTestDatabase(),
      archiveText([
        {
          ...conversation('dddddddd-dddd-4ddd-8ddd-ddddddddddd1', 'chatgpt:id:bad', 'Bad'),
          trashedAt: 'yesterday',
        },
      ]),
    );
    expect(rejected).toMatchObject({
      status: 'invalid',
      issues: [{ code: 'invalid-timestamp', entity: 'conversations', recordIndex: 0 }],
    });
  });
});

function failAdds(
  db: ArchiveDatabase,
  makeError: () => Error,
  onlyTable?: string,
): { enabled: boolean } {
  const state = { enabled: false };
  db.use({
    stack: 'dbcore',
    name: 'fail-adds',
    create(downlevel) {
      return {
        ...downlevel,
        table(name) {
          const table = downlevel.table(name);
          return {
            ...table,
            mutate(request) {
              if (
                state.enabled &&
                request.type === 'add' &&
                (onlyTable === undefined || onlyTable === name)
              ) {
                return Promise.reject(makeError());
              }
              return table.mutate(request);
            },
          };
        },
      };
    },
  });
  return state;
}

/** Writes all but the last row of a bulk add to `tableName` and reports the last as a constraint failure. */
function failLastBulkAdd(db: ArchiveDatabase, tableName: string): { enabled: boolean } {
  const state = { enabled: false };
  db.use({
    stack: 'dbcore',
    name: 'fail-last-bulk-add',
    create(downlevel) {
      return {
        ...downlevel,
        table(name) {
          const table = downlevel.table(name);
          return {
            ...table,
            async mutate(request) {
              if (!state.enabled || request.type !== 'add' || name !== tableName) {
                return table.mutate(request);
              }
              const last = request.values.length - 1;
              const written = await table.mutate({
                ...request,
                values: request.values.slice(0, last),
                ...(request.keys ? { keys: request.keys.slice(0, last) } : {}),
              });
              return {
                ...written,
                numFailures: written.numFailures + 1,
                failures: {
                  ...written.failures,
                  [last]: new DOMException('synthetic duplicate', 'ConstraintError'),
                },
              };
            },
          };
        },
      };
    },
  });
  return state;
}

function plainMessage(
  id: string,
  conversationId: string,
  sequence: number,
  contentHash: string,
): Message {
  const text = `m${String(sequence)}`;
  return {
    id,
    conversationId,
    sequence,
    role: 'user',
    content: [{ type: 'text', text }],
    normalizedText: text,
    contentHash,
  };
}

function brokenReferenceText(): string {
  return JSON.stringify({
    format: 'total-recall-archive',
    formatVersion: 1,
    exportedAt: T,
    appVersion: '0.0.1',
    conversations: [
      conversation('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', 'chatgpt:id:orphan', 'Orphan'),
    ],
    messages: [
      {
        id: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1',
        conversationId: '99999999-9999-4999-8999-999999999999',
        sequence: 0,
        role: 'user',
        content: [{ type: 'text', text: 'Hello' }],
        normalizedText: 'Hello',
        contentHash: 'opaque',
      },
    ],
    projects: [],
    tags: [],
    conversationTags: [],
    savedItems: [],
  });
}

function textMessage(index: number): Record<string, unknown> {
  return {
    role: 'user',
    content: [{ type: 'text', text: `m${String(index)}` }],
    sourceMessageId: `m${String(index)}`,
  };
}

function capture(messages: Record<string, unknown>[], capturedAt: string): Record<string, unknown> {
  return {
    sourceProvider: 'chatgpt',
    sourceConversationId: 'grown',
    sourceUrl: 'https://chatgpt.com/c/grown',
    sourceTitle: 'Grown',
    messages,
    capturedAt,
    adapterId: 'chatgpt-dom',
    adapterVersion: '1',
    warnings: [],
  };
}
