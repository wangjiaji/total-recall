import { planArchiveImport } from '../domain/archive-plan.ts';
import type { ArchivePlan } from '../domain/archive-plan.ts';
import type { ArchiveCollision, ArchiveCounts, ArchiveV1 } from '../domain/archive.ts';
import { sha256Hex, isAttachmentMediaType } from '../domain/attachment.ts';
import type { AttachmentManifestEntry, ZipIssue } from '../domain/attachment-manifest.ts';
import {
  ATTACHMENT_MANIFEST_FORMAT,
  ATTACHMENT_MANIFEST_FORMAT_VERSION,
  validateAttachmentManifest,
} from '../domain/attachment-manifest.ts';
import type { ArchiveLimits } from '../domain/limits.ts';
import {
  DEFAULT_ARCHIVE_LIMITS,
  MAX_ARCHIVE_ATTACHMENT_BYTES,
  MAX_ARCHIVE_ATTACHMENTS,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENT_MANIFEST_BYTES,
} from '../domain/limits.ts';
import type { Attachment } from '../domain/types.ts';
import { archiveEntityTables, readArchiveLocalIndex } from '../db/archive-store.ts';
import type { ArchiveDatabase } from '../db/database.ts';
import {
  archiveJsonFromRows,
  commitParsedArchive,
  parseArchive,
  type ArchiveExportOptions,
  type ArchiveImportOptions,
} from './json-archive.ts';
import {
  attachmentFilesMatchManifest,
  attachmentZipPath,
  packArchiveZip,
  unpackArchiveZip,
} from './zip-package.ts';

export interface ZipAttachmentLimits {
  maxAttachments: number;
  maxAttachmentBytes: number;
  maxArchiveAttachmentBytes: number;
  maxManifestBytes: number;
}

export const DEFAULT_ZIP_ATTACHMENT_LIMITS: ZipAttachmentLimits = {
  maxAttachments: MAX_ARCHIVE_ATTACHMENTS,
  maxAttachmentBytes: MAX_ATTACHMENT_BYTES,
  maxArchiveAttachmentBytes: MAX_ARCHIVE_ATTACHMENT_BYTES,
  maxManifestBytes: MAX_ATTACHMENT_MANIFEST_BYTES,
};

export interface ZipExportOptions extends ArchiveExportOptions {
  attachmentLimits?: ZipAttachmentLimits;
}

export type ExportZipResult =
  | { status: 'exported'; bytes: Uint8Array; counts: ArchiveCounts; attachmentCount: number }
  | { status: 'not-restorable'; issues: ZipIssue[]; issuesTruncated: boolean };

export type PreviewZipResult =
  | { status: 'invalid'; issues: ZipIssue[]; issuesTruncated: boolean }
  | {
      status: 'ready' | 'blocked';
      inserts: ArchiveCounts;
      skips: ArchiveCounts;
      remapped: ArchiveCounts;
      collisions: ArchiveCollision[];
      collisionsTruncated: boolean;
      attachmentInserts: number;
      attachmentSkips: number;
    };

export type ImportZipResult =
  | {
      status: 'imported';
      inserts: ArchiveCounts;
      skips: ArchiveCounts;
      remapped: ArchiveCounts;
      attachmentInserts: number;
      attachmentSkips: number;
    }
  | { status: 'rejected'; collisions: ArchiveCollision[]; collisionsTruncated: boolean }
  | { status: 'invalid'; issues: ZipIssue[]; issuesTruncated: boolean };

interface PreparedAttachment {
  entry: AttachmentManifestEntry;
  bytes: Uint8Array;
}

type PreparedZip =
  | { ok: true; archive: ArchiveV1; attachments: PreparedAttachment[] }
  | { ok: false; issues: ZipIssue[]; issuesTruncated: boolean };

export async function exportArchiveZip(
  db: ArchiveDatabase,
  options: ZipExportOptions,
): Promise<ExportZipResult> {
  const limits = options.limits ?? DEFAULT_ARCHIVE_LIMITS;
  const attachmentLimits = options.attachmentLimits ?? DEFAULT_ZIP_ATTACHMENT_LIMITS;
  const snapshot = await db.transaction(
    'r',
    [...archiveEntityTables(db), db.attachments],
    async () => {
      const [conversations, messages, projects, tags, conversationTags, savedItems, attachments] =
        await Promise.all([
          db.conversations.toArray(),
          db.messages.toArray(),
          db.projects.toArray(),
          db.tags.toArray(),
          db.conversationTags.toArray(),
          db.savedItems.toArray(),
          db.attachments.toArray(),
        ]);
      return {
        rows: { conversations, messages, projects, tags, conversationTags, savedItems },
        attachments,
      };
    },
  );
  const encoded = archiveJsonFromRows(snapshot.rows, options, limits);
  if (encoded.status !== 'exported') return encoded;
  const capped = attachmentCapIssue(snapshot.attachments, attachmentLimits);
  if (capped !== undefined) return capped;

  const sorted = [...snapshot.attachments].sort(compareAttachments);
  const files: Array<{ conversationId: string; sha256: string; bytes: Uint8Array }> = [];
  const manifestEntries: AttachmentManifestEntry[] = [];
  for (const row of sorted) {
    const bytes = new Uint8Array(await row.data.arrayBuffer());
    const actual = await sha256Hex(bytes);
    if (
      actual !== row.sha256 ||
      bytes.byteLength !== row.byteSize ||
      !isAttachmentMediaType(row.mediaType)
    ) {
      const code = isAttachmentMediaType(row.mediaType)
        ? 'sha256-mismatch'
        : 'attachment-type-not-allowed';
      return {
        status: 'not-restorable',
        issues: [{ code, entity: 'attachments' }],
        issuesTruncated: false,
      };
    }
    files.push({ conversationId: row.conversationId, sha256: row.sha256, bytes });
    manifestEntries.push({
      id: row.id,
      conversationId: row.conversationId,
      sha256: row.sha256,
      mediaType: row.mediaType,
      byteSize: row.byteSize,
      label: row.label,
      capturedAt: row.capturedAt,
    });
  }
  const manifest = {
    format: ATTACHMENT_MANIFEST_FORMAT,
    formatVersion: ATTACHMENT_MANIFEST_FORMAT_VERSION,
    attachments: manifestEntries,
  };
  let attachmentsJson: string;
  try {
    attachmentsJson = JSON.stringify(manifest);
  } catch (error) {
    if (error instanceof RangeError) {
      return { status: 'not-restorable', issues: [{ code: 'too-large' }], issuesTruncated: false };
    }
    throw error;
  }
  if (new TextEncoder().encode(attachmentsJson).byteLength > attachmentLimits.maxManifestBytes) {
    return { status: 'not-restorable', issues: [{ code: 'too-large' }], issuesTruncated: false };
  }
  let parsedManifest: unknown;
  try {
    parsedManifest = JSON.parse(attachmentsJson);
  } catch {
    return { status: 'not-restorable', issues: [{ code: 'not-json' }], issuesTruncated: false };
  }
  const conversationIds = new Set(snapshot.rows.conversations.map((row) => row.id));
  const validated = validateAttachmentManifest(parsedManifest, conversationIds, {
    maxAttachments: attachmentLimits.maxAttachments,
    maxAttachmentBytes: attachmentLimits.maxAttachmentBytes,
    maxFieldChars: limits.maxFieldChars,
    maxWarnings: limits.maxWarnings,
  });
  if (!validated.ok) {
    return {
      status: 'not-restorable',
      issues: validated.issues,
      issuesTruncated: validated.issuesTruncated,
    };
  }
  const bytes = packArchiveZip({
    archiveJson: utf8(encoded.json),
    attachmentsJson: utf8(attachmentsJson),
    files,
  });
  return {
    status: 'exported',
    bytes,
    counts: encoded.counts,
    attachmentCount: files.length,
  };
}

export async function previewArchiveZip(
  db: ArchiveDatabase,
  bytes: Uint8Array,
  options?: ArchiveImportOptions,
): Promise<PreviewZipResult> {
  const limits = options?.limits ?? DEFAULT_ARCHIVE_LIMITS;
  const prepared = await prepareZip(bytes, limits);
  if (!prepared.ok) {
    return {
      status: 'invalid',
      issues: prepared.issues,
      issuesTruncated: prepared.issuesTruncated,
    };
  }
  const onIdCollision = options?.onIdCollision ?? 'reject';
  const createId = options?.createId ?? defaultCreateId;
  return db.transaction('r', archiveEntityTables(db), async () => {
    const local = await readArchiveLocalIndex(db, prepared.archive);
    const plan = planArchiveImport(local, prepared.archive, {
      onIdCollision,
      createId,
      maxCollisions: limits.maxWarnings,
    });
    const blocked = plan.collisions.length > 0 || plan.collisionsTruncated;
    const attachmentInserts = countPlannedAttachments(plan, prepared.attachments);
    return {
      status: blocked ? 'blocked' : 'ready',
      inserts: countInserts(plan),
      skips: plan.skips,
      remapped: plan.remapped,
      collisions: plan.collisions,
      collisionsTruncated: plan.collisionsTruncated,
      attachmentInserts,
      attachmentSkips: prepared.attachments.length - attachmentInserts,
    };
  });
}

export async function importArchiveZip(
  db: ArchiveDatabase,
  bytes: Uint8Array,
  options?: ArchiveImportOptions,
): Promise<ImportZipResult> {
  const limits = options?.limits ?? DEFAULT_ARCHIVE_LIMITS;
  const prepared = await prepareZip(bytes, limits);
  if (!prepared.ok) {
    return {
      status: 'invalid',
      issues: prepared.issues,
      issuesTruncated: prepared.issuesTruncated,
    };
  }
  const blobs = prepared.attachments.map((item) => {
    const copy = new Uint8Array(item.bytes);
    return new Blob([copy], { type: item.entry.mediaType });
  });
  let attachmentInserts = 0;
  const result = await commitParsedArchive(
    db,
    prepared.archive,
    options,
    async (database, plan, progress) => {
      delete progress.entity;
      attachmentInserts = await addZipAttachments(database, plan, prepared.attachments, blobs);
    },
  );
  if (result.status !== 'imported') return result;
  return {
    status: 'imported',
    inserts: result.inserts,
    skips: result.skips,
    remapped: result.remapped,
    attachmentInserts,
    attachmentSkips: prepared.attachments.length - attachmentInserts,
  };
}

async function prepareZip(bytes: Uint8Array, limits: ArchiveLimits): Promise<PreparedZip> {
  const unpacked = unpackArchiveZip(bytes);
  if (!unpacked.ok) {
    return {
      ok: false,
      issues: [{ code: 'invalid-zip', entity: 'attachments' }],
      issuesTruncated: false,
    };
  }
  const archiveText = decodeUtf8(unpacked.files['archive.json']);
  if (archiveText === undefined) {
    return { ok: false, issues: [{ code: 'not-json' }], issuesTruncated: false };
  }
  const parsed = parseArchive(archiveText, limits);
  if (!parsed.ok) {
    return { ok: false, issues: parsed.issues, issuesTruncated: parsed.issuesTruncated };
  }
  const manifestText = decodeUtf8(unpacked.files['attachments.json']);
  if (manifestText === undefined) {
    return { ok: false, issues: [{ code: 'not-json' }], issuesTruncated: false };
  }
  let manifestValue: unknown;
  try {
    manifestValue = JSON.parse(manifestText);
  } catch {
    return { ok: false, issues: [{ code: 'not-json' }], issuesTruncated: false };
  }
  const conversationIds = new Set(parsed.archive.conversations.map((row) => row.id));
  const manifest = validateAttachmentManifest(manifestValue, conversationIds, {
    maxAttachments: MAX_ARCHIVE_ATTACHMENTS,
    maxAttachmentBytes: MAX_ATTACHMENT_BYTES,
    maxFieldChars: limits.maxFieldChars,
    maxWarnings: limits.maxWarnings,
  });
  if (!manifest.ok) {
    return { ok: false, issues: manifest.issues, issuesTruncated: manifest.issuesTruncated };
  }
  const names = Object.keys(unpacked.files);
  if (!attachmentFilesMatchManifest(names, manifest.manifest.attachments)) {
    return {
      ok: false,
      issues: [{ code: 'invalid-zip', entity: 'attachments' }],
      issuesTruncated: false,
    };
  }
  const attachments: PreparedAttachment[] = [];
  const issues: ZipIssue[] = [];
  let issuesTruncated = false;
  for (let index = 0; index < manifest.manifest.attachments.length; index += 1) {
    const entry = manifest.manifest.attachments[index];
    if (entry === undefined) continue;
    const file = unpacked.files[attachmentZipPath(entry.conversationId, entry.sha256)];
    const hash = file === undefined ? undefined : await sha256Hex(file);
    if (file === undefined || file.byteLength !== entry.byteSize || hash !== entry.sha256) {
      if (issues.length < limits.maxWarnings) {
        issues.push({ code: 'sha256-mismatch', entity: 'attachments', recordIndex: index });
      } else {
        issuesTruncated = true;
      }
    } else {
      attachments.push({ entry, bytes: file });
    }
  }
  if (issues.length > 0 || issuesTruncated) {
    return { ok: false, issues, issuesTruncated };
  }
  return { ok: true, archive: parsed.archive, attachments };
}

async function addZipAttachments(
  db: ArchiveDatabase,
  plan: ArchivePlan,
  attachments: readonly PreparedAttachment[],
  blobs: readonly Blob[],
): Promise<number> {
  const insertedByOriginal = new Map<string, string>();
  for (const [insertedId, origin] of plan.origins.conversations) {
    insertedByOriginal.set(origin.id, insertedId);
  }
  const chosen: Array<{ item: PreparedAttachment; blob: Blob; conversationId: string }> = [];
  for (let index = 0; index < attachments.length; index += 1) {
    const item = attachments[index];
    const blob = blobs[index];
    if (item === undefined || blob === undefined) continue;
    const conversationId = insertedByOriginal.get(item.entry.conversationId);
    if (conversationId === undefined) continue;
    chosen.push({ item, blob, conversationId });
  }
  // A skipped archive awaits no Dexie request after the read. Touching the
  // attachment table then runs outside the transaction. There is nothing to write.
  if (chosen.length === 0) return 0;
  const used = new Set<string>();
  const localKeys = await db.attachments.toCollection().primaryKeys();
  for (const key of localKeys) {
    if (typeof key === 'string') used.add(key);
  }
  const rows: Attachment[] = [];
  for (const { item, blob, conversationId } of chosen) {
    let id = item.entry.id;
    if (used.has(id)) id = crypto.randomUUID();
    used.add(id);
    rows.push({
      id,
      conversationId,
      sha256: item.entry.sha256,
      mediaType: item.entry.mediaType,
      byteSize: item.entry.byteSize,
      label: item.entry.label,
      data: blob,
      capturedAt: item.entry.capturedAt,
    });
  }
  await db.attachments.bulkAdd(rows);
  return rows.length;
}

function attachmentCapIssue(
  attachments: readonly Attachment[],
  limits: ZipAttachmentLimits,
): ExportZipResult | undefined {
  if (attachments.length > limits.maxAttachments) {
    return {
      status: 'not-restorable',
      issues: [{ code: 'too-many-records', entity: 'attachments' }],
      issuesTruncated: false,
    };
  }
  let total = 0;
  for (const row of attachments) {
    const size = Math.max(row.byteSize, row.data.size);
    if (size > limits.maxAttachmentBytes) {
      return {
        status: 'not-restorable',
        issues: [{ code: 'attachment-too-large', entity: 'attachments' }],
        issuesTruncated: false,
      };
    }
    total += size;
    if (total > limits.maxArchiveAttachmentBytes) {
      return {
        status: 'not-restorable',
        issues: [{ code: 'too-large' }],
        issuesTruncated: false,
      };
    }
  }
  return undefined;
}

function countPlannedAttachments(
  plan: ArchivePlan,
  attachments: readonly PreparedAttachment[],
): number {
  const originals = new Set<string>();
  for (const origin of plan.origins.conversations.values()) originals.add(origin.id);
  let count = 0;
  for (const item of attachments) {
    if (originals.has(item.entry.conversationId)) count += 1;
  }
  return count;
}

function countInserts(plan: ArchivePlan): ArchiveCounts {
  return {
    conversations: plan.inserts.conversations.length,
    messages: plan.inserts.messages.length,
    projects: plan.inserts.projects.length,
    tags: plan.inserts.tags.length,
    conversationTags: plan.inserts.conversationTags.length,
    savedItems: plan.inserts.savedItems.length,
  };
}

function compareAttachments(left: Attachment, right: Attachment): number {
  if (left.conversationId < right.conversationId) return -1;
  if (left.conversationId > right.conversationId) return 1;
  if (left.sha256 < right.sha256) return -1;
  if (left.sha256 > right.sha256) return 1;
  return 0;
}

function decodeUtf8(bytes: Uint8Array | undefined): string | undefined {
  if (bytes === undefined) return undefined;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
}

function utf8(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}

function defaultCreateId(): string {
  return crypto.randomUUID();
}
