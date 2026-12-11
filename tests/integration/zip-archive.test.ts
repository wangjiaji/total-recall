import { describe, expect, it } from 'vitest';
import { combineContentHashes } from '../../src/domain/content-hash.ts';
import { sha256Hex } from '../../src/domain/attachment.ts';
import {
  DEFAULT_ARCHIVE_LIMITS,
  MAX_ARCHIVE_ATTACHMENT_BYTES,
  MAX_ARCHIVE_ATTACHMENTS,
  MAX_ARCHIVE_BYTES,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENT_MANIFEST_BYTES,
} from '../../src/domain/limits.ts';
import type { ArchiveDatabase } from '../../src/db/database.ts';
import { createRepositories } from '../../src/db/repositories.ts';
import { exportArchiveJson, importArchiveText } from '../../src/importers/json-archive.ts';
import { restoreZip } from '../../src/importers/archive-restore.ts';
import { exportArchiveZip, previewArchiveZip } from '../../src/importers/zip-archive.ts';
import { packArchiveZip, unpackArchiveZip } from '../../src/importers/zip-package.ts';
import type { Conversation } from '../../src/domain/types.ts';
import { createTestDatabase } from './helpers.ts';

const T = '2026-10-24T08:23:00.000Z';
const T2 = '2026-10-24T09:00:00.000Z';
const KEPT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const TRASHED_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
const KEPT_ATTACHMENT = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
const TRASHED_ATTACHMENT = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2';
const FREE_ATTACHMENT = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3';
const NEW_CONVERSATION = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1';
const KEPT_BYTES = new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4]);
const TRASHED_BYTES = new Uint8Array([137, 80, 78, 71, 9, 8, 7, 6]);

const exportOptions = { exportedAt: T, appVersion: '0.0.1' };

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
    contentHash: combineContentHashes([]),
    messageCount: 0,
    pinned: false,
    archived: false,
    lastCaptureStatus: 'ok',
  };
}

async function seedLibrary(
  db: ArchiveDatabase,
): Promise<{ keptHash: string; trashedHash: string }> {
  const repos = createRepositories(db);
  const keptHash = await sha256Hex(KEPT_BYTES);
  const trashedHash = await sha256Hex(TRASHED_BYTES);
  await repos.conversations.create(conversation(KEPT_ID, 'chatgpt:id:kept', 'Kept'));
  await repos.conversations.create(conversation(TRASHED_ID, 'chatgpt:id:trashed', 'Trashed'));
  await repos.attachments.put({
    id: KEPT_ATTACHMENT,
    conversationId: KEPT_ID,
    sha256: keptHash,
    mediaType: 'image/png',
    byteSize: KEPT_BYTES.byteLength,
    label: 'kept.png',
    data: new Blob([KEPT_BYTES], { type: 'image/png' }),
    capturedAt: T,
  });
  await repos.attachments.put({
    id: TRASHED_ATTACHMENT,
    conversationId: TRASHED_ID,
    sha256: trashedHash,
    mediaType: 'image/png',
    byteSize: TRASHED_BYTES.byteLength,
    label: 'trashed.png',
    data: new Blob([TRASHED_BYTES], { type: 'image/png' }),
    capturedAt: T,
  });
  await repos.conversations.trash(TRASHED_ID, T);
  return { keptHash, trashedHash };
}

async function blobBytes(blob: Blob): Promise<Uint8Array> {
  return new Uint8Array(await blob.arrayBuffer());
}

describe('attachment zip archive', () => {
  it('round-trips a stored image, including one on a trashed chat', async () => {
    const source = createTestDatabase();
    const { keptHash, trashedHash } = await seedLibrary(source);
    const exported = await exportArchiveZip(source, exportOptions);
    expect(exported.status).toBe('exported');
    if (exported.status !== 'exported') return;
    expect(exported.attachmentCount).toBe(2);

    const fresh = createTestDatabase();
    const preview = await previewArchiveZip(fresh, exported.bytes);
    expect(preview).toMatchObject({
      status: 'ready',
      attachmentInserts: 2,
      attachmentSkips: 0,
    });
    const restored = await restoreZip(fresh, exported.bytes, { now: () => T2 });
    expect(restored).toMatchObject({
      status: 'imported',
      counts: { conversations: 2, messages: 0, skipped: 0, attachments: 2 },
      jobWritten: true,
    });
    const kept = await fresh.attachments.get(KEPT_ATTACHMENT);
    const trashed = await fresh.attachments.get(TRASHED_ATTACHMENT);
    expect(kept).toMatchObject({
      id: KEPT_ATTACHMENT,
      conversationId: KEPT_ID,
      sha256: keptHash,
      mediaType: 'image/png',
      label: 'kept.png',
      capturedAt: T,
    });
    expect(trashed).toMatchObject({
      id: TRASHED_ATTACHMENT,
      conversationId: TRASHED_ID,
      sha256: trashedHash,
      mediaType: 'image/png',
      label: 'trashed.png',
      capturedAt: T,
    });
    if (kept === undefined || trashed === undefined) return;
    expect(await blobBytes(kept.data)).toEqual(KEPT_BYTES);
    expect(await blobBytes(trashed.data)).toEqual(TRASHED_BYTES);
    expect(await fresh.conversations.get(TRASHED_ID)).toMatchObject({ trashedAt: T });
    expect((await fresh.importJobs.toArray())[0]).toMatchObject({
      status: 'completed',
      sourceFormat: 'total-recall-zip',
    });

    const json = await exportArchiveJson(source, exportOptions);
    expect(json.status).toBe('exported');
    if (json.status !== 'exported') return;
    expect(json.attachmentsOmitted).toBe(true);
    expect(json.json).not.toContain(String.fromCharCode(...KEPT_BYTES));
  });

  it('stores a remapped attachment under the new conversation id and a new attachment id when that id is local', async () => {
    const source = createTestDatabase();
    const repos = createRepositories(source);
    const hash = await sha256Hex(KEPT_BYTES);
    const otherHash = await sha256Hex(TRASHED_BYTES);
    await repos.conversations.create(conversation(KEPT_ID, 'chatgpt:id:archive', 'Archive'));
    await repos.attachments.put({
      id: KEPT_ATTACHMENT,
      conversationId: KEPT_ID,
      sha256: hash,
      mediaType: 'image/png',
      byteSize: KEPT_BYTES.byteLength,
      label: 'kept.png',
      data: new Blob([KEPT_BYTES], { type: 'image/png' }),
      capturedAt: T,
    });
    await repos.attachments.put({
      id: FREE_ATTACHMENT,
      conversationId: KEPT_ID,
      sha256: otherHash,
      mediaType: 'image/png',
      byteSize: TRASHED_BYTES.byteLength,
      label: 'free.png',
      data: new Blob([TRASHED_BYTES], { type: 'image/png' }),
      capturedAt: T,
    });
    const exported = await exportArchiveZip(source, exportOptions);
    expect(exported.status).toBe('exported');
    if (exported.status !== 'exported') return;

    const target = createTestDatabase();
    const local = createRepositories(target);
    await local.conversations.create(conversation(KEPT_ID, 'chatgpt:id:local', 'Local'));
    await local.attachments.put({
      id: KEPT_ATTACHMENT,
      conversationId: KEPT_ID,
      sha256: hash,
      mediaType: 'image/png',
      byteSize: KEPT_BYTES.byteLength,
      label: 'local.png',
      data: new Blob([KEPT_BYTES], { type: 'image/png' }),
      capturedAt: T,
    });
    const restored = await restoreZip(target, exported.bytes, {
      now: () => T2,
      onIdCollision: 'remap',
      createId: () => NEW_CONVERSATION,
    });
    expect(restored.status).toBe('imported');
    const moved = await target.attachments
      .where('conversationId')
      .equals(NEW_CONVERSATION)
      .toArray();
    expect(moved).toHaveLength(2);
    const taken = moved.find((row) => row.sha256 === hash);
    const free = moved.find((row) => row.sha256 === otherHash);
    expect(taken?.id).not.toBe(KEPT_ATTACHMENT);
    expect(free?.id).toBe(FREE_ATTACHMENT);
    expect(await target.conversations.get(KEPT_ID)).toMatchObject({ title: 'Local' });
    expect(await target.attachments.get(KEPT_ATTACHMENT)).toMatchObject({ label: 'local.png' });
  });

  it('skips an equal conversation and does not add bytes from a later zip', async () => {
    const source = createTestDatabase();
    await seedLibrary(source);
    const json = await exportArchiveJson(source, exportOptions);
    const zip = await exportArchiveZip(source, exportOptions);
    expect(json.status).toBe('exported');
    expect(zip.status).toBe('exported');
    if (json.status !== 'exported' || zip.status !== 'exported') return;

    const target = createTestDatabase();
    expect((await importArchiveText(target, json.json)).status).toBe('imported');
    const restored = await restoreZip(target, zip.bytes, { now: () => T2 });
    expect(restored).toMatchObject({
      status: 'imported',
      counts: { conversations: 0, attachments: 0, skipped: 2 },
    });
    expect(await target.attachments.count()).toBe(0);
  });

  it('imports the same zip twice without touching an edited title, project, tags, or pin', async () => {
    const source = createTestDatabase();
    await seedLibrary(source);
    const zip = await exportArchiveZip(source, exportOptions);
    expect(zip.status).toBe('exported');
    if (zip.status !== 'exported') return;
    const target = createTestDatabase();
    expect((await restoreZip(target, zip.bytes, { now: () => T2 })).status).toBe('imported');
    const again = await restoreZip(target, zip.bytes, { now: () => T2 });
    expect(again).toMatchObject({
      status: 'imported',
      counts: { conversations: 0, attachments: 0, skipped: 2 },
    });
    expect(await target.attachments.count()).toBe(2);

    const repos = createRepositories(target);
    const project = await repos.projects.create({ name: 'North', createdAt: T2, updatedAt: T2 });
    const tag = await repos.tags.create({ name: 'Keepsake', createdAt: T2 });
    await repos.conversationTags.create({ conversationId: KEPT_ID, tagId: tag.id });
    await repos.conversations.setTitle(KEPT_ID, 'Shelf label');
    await repos.conversations.setPinned(KEPT_ID, true);
    await repos.conversations.setProject(KEPT_ID, project.id);
    const rejected = await restoreZip(target, zip.bytes, { now: () => T2 });
    expect(rejected.status).toBe('rejected');
    expect(await target.attachments.count()).toBe(2);
    expect(await target.conversations.get(KEPT_ID)).toMatchObject({
      title: 'Shelf label',
      pinned: true,
      projectId: project.id,
    });
    expect(await target.conversationTags.where('conversationId').equals(KEPT_ID).toArray()).toEqual(
      [expect.objectContaining({ tagId: tag.id })],
    );
  });

  it('writes nothing and a failed job for a rejected collision and for a zip the importer rejects', async () => {
    const source = createTestDatabase();
    await seedLibrary(source);
    const zip = await exportArchiveZip(source, exportOptions);
    expect(zip.status).toBe('exported');
    if (zip.status !== 'exported') return;
    const target = createTestDatabase();
    await createRepositories(target).conversations.create(
      conversation(KEPT_ID, 'chatgpt:id:local', 'Local'),
    );
    const collision = await restoreZip(target, zip.bytes, { now: () => T2 });
    expect(collision.status).toBe('rejected');
    expect(await target.conversations.count()).toBe(1);
    expect(await target.attachments.count()).toBe(0);
    expect((await target.importJobs.toArray())[0]?.status).toBe('failed');

    const unpacked = unpackArchiveZip(zip.bytes);
    expect(unpacked.ok).toBe(true);
    if (!unpacked.ok) return;
    const archiveJson = unpacked.files['archive.json'];
    const attachmentsJson = unpacked.files['attachments.json'];
    if (archiveJson === undefined || attachmentsJson === undefined) return;
    const manifest = JSON.parse(new TextDecoder().decode(attachmentsJson)) as {
      attachments: Array<Record<string, unknown>>;
    };
    const first = manifest.attachments[0];
    if (first === undefined) return;
    const badHash = packArchiveZip({
      archiveJson,
      attachmentsJson,
      files: manifest.attachments.map((entry) => ({
        conversationId: String(entry.conversationId),
        sha256: String(entry.sha256),
        bytes: new Uint8Array([1, 2, 3]),
      })),
    });
    const badType = repack(
      archiveJson,
      {
        ...manifest,
        attachments: manifest.attachments.map((entry) => ({ ...entry, mediaType: 'image/tiff' })),
      },
      [],
    );
    const duplicateId = repack(
      archiveJson,
      {
        ...manifest,
        attachments: [first, { ...first, sha256: 'cd'.repeat(32) }],
      },
      [],
    );
    const duplicatePair = repack(
      archiveJson,
      {
        ...manifest,
        attachments: [first, { ...first, id: FREE_ATTACHMENT }],
      },
      [],
    );
    const missingFile = packArchiveZip({ archiveJson, attachmentsJson, files: [] });
    const extraFile = packArchiveZip({
      archiveJson,
      attachmentsJson,
      files: [
        ...filesFrom(manifest.attachments, KEPT_BYTES),
        {
          conversationId: KEPT_ID,
          sha256: 'ef'.repeat(32),
          bytes: new Uint8Array([5]),
        },
      ],
    });
    const cases: Array<[string, Uint8Array]> = [
      [
        'duplicate-name',
        handZip([
          stored('archive.json', '{}'),
          stored('archive.json', '{}'),
          stored('attachments.json', '{}'),
        ]),
      ],
      ['bad-hash', badHash],
      ['bad-type', badType],
      ['duplicate-id', duplicateId],
      ['duplicate-pair', duplicatePair],
      ['missing-file', missingFile],
      ['extra-file', extraFile],
      ['malformed', new Uint8Array([1, 2, 3])],
      [
        'dotdot',
        handZip([
          stored('archive.json', '{}'),
          stored('attachments.json', '{}'),
          stored('../secret', 'x'),
        ]),
      ],
      ['short', shortZip()],
      [
        'compression',
        handZip([
          stored('archive.json', '{}'),
          { ...stored('attachments.json', '{}'), compression: 12 },
        ]),
      ],
      [
        'oversized',
        handZip([
          {
            ...stored('archive.json', '{}'),
            compressedSize: MAX_ARCHIVE_BYTES + 1,
            originalSize: MAX_ARCHIVE_BYTES + 1,
          },
          stored('attachments.json', '{}'),
        ]),
      ],
      [
        'entry-cap',
        handZip(
          Array.from({ length: MAX_ARCHIVE_ATTACHMENTS + 3 }, (_, index) =>
            stored(`file-${String(index)}`, 'x'),
          ),
        ),
      ],
    ];
    for (const [name, bytes] of cases) {
      const db = createTestDatabase();
      const result = await restoreZip(db, bytes, { now: () => T2 });
      expect(result.status, name).not.toBe('imported');
      expect(await db.conversations.count(), name).toBe(0);
      expect(await db.attachments.count(), name).toBe(0);
      expect((await db.importJobs.toArray())[0]?.status, name).toBe('failed');
    }
  });

  it('rolls back conversations when an attachment bulkAdd hits a constraint and reports failed', async () => {
    const source = createTestDatabase();
    await seedLibrary(source);
    const zip = await exportArchiveZip(source, exportOptions);
    expect(zip.status).toBe('exported');
    if (zip.status !== 'exported') return;
    const target = createTestDatabase();
    const failure = failAdds(target);
    failure.enabled = true;
    const result = await restoreZip(target, zip.bytes, { now: () => T2 });
    expect(result.status).toBe('failed');
    expect(await target.conversations.count()).toBe(0);
    expect(await target.attachments.count()).toBe(0);
    const job = (await target.importJobs.toArray())[0];
    expect(job?.status).toBe('failed');
    expect(job?.errors?.some((error) => error.code === 'unique-key-collision')).toBe(false);
  });

  it('refuses a zip export when the json cap or the attachment cap would be exceeded', async () => {
    const db = createTestDatabase();
    await seedLibrary(db);
    const jsonCap = await exportArchiveZip(db, {
      ...exportOptions,
      limits: { ...DEFAULT_ARCHIVE_LIMITS, maxConversations: 0 },
    });
    expect(jsonCap.status).toBe('not-restorable');
    expect(jsonCap).not.toHaveProperty('bytes');
    const attachmentCap = await exportArchiveZip(db, {
      ...exportOptions,
      attachmentLimits: {
        maxAttachments: 0,
        maxAttachmentBytes: MAX_ATTACHMENT_BYTES,
        maxArchiveAttachmentBytes: MAX_ARCHIVE_ATTACHMENT_BYTES,
        maxManifestBytes: MAX_ATTACHMENT_MANIFEST_BYTES,
      },
    });
    expect(attachmentCap).toMatchObject({
      status: 'not-restorable',
      issues: [{ code: 'too-many-records', entity: 'attachments' }],
    });
    expect(attachmentCap).not.toHaveProperty('bytes');
    const totalCap = await exportArchiveZip(db, {
      ...exportOptions,
      attachmentLimits: {
        maxAttachments: MAX_ARCHIVE_ATTACHMENTS,
        maxAttachmentBytes: MAX_ATTACHMENT_BYTES,
        maxArchiveAttachmentBytes: 0,
        maxManifestBytes: MAX_ATTACHMENT_MANIFEST_BYTES,
      },
    });
    expect(totalCap).toMatchObject({
      status: 'not-restorable',
      issues: [{ code: 'too-large' }],
    });
    expect(totalCap).not.toHaveProperty('bytes');
    const fileCap = await exportArchiveZip(db, {
      ...exportOptions,
      attachmentLimits: {
        maxAttachments: MAX_ARCHIVE_ATTACHMENTS,
        maxAttachmentBytes: 0,
        maxArchiveAttachmentBytes: MAX_ARCHIVE_ATTACHMENT_BYTES,
        maxManifestBytes: MAX_ATTACHMENT_MANIFEST_BYTES,
      },
    });
    expect(fileCap).toMatchObject({
      status: 'not-restorable',
      issues: [{ code: 'attachment-too-large', entity: 'attachments' }],
    });
    expect(fileCap).not.toHaveProperty('bytes');
  });
});

function repack(
  archiveJson: Uint8Array,
  manifest: unknown,
  files: Array<{ conversationId: string; sha256: string; bytes: Uint8Array }>,
): Uint8Array {
  return packArchiveZip({
    archiveJson,
    attachmentsJson: new TextEncoder().encode(JSON.stringify(manifest)),
    files,
  });
}

function filesFrom(
  entries: Array<Record<string, unknown>>,
  bytes: Uint8Array,
): Array<{ conversationId: string; sha256: string; bytes: Uint8Array }> {
  return entries.map((entry) => ({
    conversationId: String(entry.conversationId),
    sha256: String(entry.sha256),
    bytes,
  }));
}

function failAdds(db: ArchiveDatabase): { enabled: boolean } {
  const state = { enabled: false };
  db.use({
    stack: 'dbcore',
    name: 'fail-attachment-adds',
    create(downlevel) {
      return {
        ...downlevel,
        table(name) {
          const table = downlevel.table(name);
          return {
            ...table,
            mutate(request) {
              if (state.enabled && request.type === 'add' && name === 'attachments') {
                return Promise.reject(new DOMException('synthetic duplicate', 'ConstraintError'));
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

interface HandZipEntry {
  name: string;
  data: Uint8Array;
  compression?: number;
  compressedSize?: number;
  originalSize?: number;
}

function stored(name: string, data: string): HandZipEntry {
  return { name, data: new TextEncoder().encode(data) };
}

function shortZip(): Uint8Array {
  const deflate = new Uint8Array([0x01, 0x02, 0x00, 0xfd, 0xff, 0x68, 0x69]);
  return handZip([
    stored('archive.json', '{}'),
    stored('attachments.json', '{}'),
    {
      name: `attachments/${KEPT_ID}/${'ab'.repeat(32)}`,
      data: deflate,
      compression: 8,
      compressedSize: deflate.length,
      originalSize: 4,
    },
  ]);
}

function handZip(entries: readonly HandZipEntry[]): Uint8Array {
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = new TextEncoder().encode(entry.name);
    const compression = entry.compression ?? 0;
    const compressedSize = entry.compressedSize ?? entry.data.length;
    const originalSize = entry.originalSize ?? compressedSize;
    const local = new Uint8Array(30 + name.length + entry.data.length);
    const view = new DataView(local.buffer);
    view.setUint32(0, 0x04034b50, true);
    view.setUint16(4, 20, true);
    view.setUint16(8, compression, true);
    view.setUint32(18, compressedSize, true);
    view.setUint32(22, originalSize, true);
    view.setUint16(26, name.length, true);
    local.set(name, 30);
    local.set(entry.data, 30 + name.length);
    locals.push(local);
    const central = new Uint8Array(46 + name.length);
    const centralView = new DataView(central.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint16(10, compression, true);
    centralView.setUint32(20, compressedSize, true);
    centralView.setUint32(24, originalSize, true);
    centralView.setUint16(28, name.length, true);
    centralView.setUint32(42, offset, true);
    central.set(name, 46);
    centrals.push(central);
    offset += local.length;
  }
  const directorySize = centrals.reduce((sum, part) => sum + part.length, 0);
  const footer = new Uint8Array(22);
  const footerView = new DataView(footer.buffer);
  footerView.setUint32(0, 0x06054b50, true);
  footerView.setUint16(8, entries.length, true);
  footerView.setUint16(10, entries.length, true);
  footerView.setUint32(12, directorySize, true);
  footerView.setUint32(16, offset, true);
  const parts = [...locals, ...centrals, footer];
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let cursor = 0;
  for (const part of parts) {
    out.set(part, cursor);
    cursor += part.length;
  }
  return out;
}
