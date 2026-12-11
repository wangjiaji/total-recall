import type {
  ArchiveCollision,
  ArchiveCounts,
  ArchiveIssue,
  ArchiveV1,
} from '../domain/archive.ts';
import { canonicalEntity, validateArchive } from '../domain/archive.ts';
import { planArchiveImport } from '../domain/archive-plan.ts';
import type { ArchiveInsertSet, ArchivePlan } from '../domain/archive-plan.ts';
import type { ArchiveLimits } from '../domain/limits.ts';
import { DEFAULT_ARCHIVE_LIMITS } from '../domain/limits.ts';
import {
  type ArchiveInsertProgress,
  addArchiveInserts,
  archiveEntityTables,
  constraintRejection,
  readAllArchiveEntities,
  readArchiveLocalIndex,
} from '../db/archive-store.ts';
import type { ArchiveDatabase } from '../db/database.ts';
import { runArchiveTransaction } from '../db/transaction.ts';

export interface ArchiveImportOptions {
  onIdCollision?: 'reject' | 'remap';
  createId?: () => string;
  limits?: ArchiveLimits;
}

export interface ArchiveExportOptions {
  exportedAt: string;
  appVersion: string;
  limits?: ArchiveLimits;
}

export type ImportArchiveResult =
  | { status: 'invalid'; issues: ArchiveIssue[]; issuesTruncated: boolean }
  | { status: 'rejected'; collisions: ArchiveCollision[]; collisionsTruncated: boolean }
  | { status: 'imported'; inserts: ArchiveCounts; skips: ArchiveCounts; remapped: ArchiveCounts };

export type PreviewArchiveResult =
  | { status: 'invalid'; issues: ArchiveIssue[]; issuesTruncated: boolean }
  | {
      status: 'ready' | 'blocked';
      inserts: ArchiveCounts;
      skips: ArchiveCounts;
      remapped: ArchiveCounts;
      collisions: ArchiveCollision[];
      collisionsTruncated: boolean;
    };

export type ExportArchiveResult =
  | { status: 'exported'; json: string; counts: ArchiveCounts; attachmentsOmitted: boolean }
  | { status: 'not-restorable'; issues: ArchiveIssue[]; issuesTruncated: boolean };

export function parseArchive(
  text: string,
  limits: ArchiveLimits = DEFAULT_ARCHIVE_LIMITS,
): ReturnType<typeof validateArchive> {
  if (new TextEncoder().encode(text).byteLength > limits.maxArchiveBytes) {
    return { ok: false, issues: [{ code: 'too-large' }], issuesTruncated: false };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, issues: [{ code: 'not-json' }], issuesTruncated: false };
  }
  return validateArchive(parsed, limits);
}

export async function previewArchiveImport(
  db: ArchiveDatabase,
  text: string,
  options?: ArchiveImportOptions,
): Promise<PreviewArchiveResult> {
  const limits = options?.limits ?? DEFAULT_ARCHIVE_LIMITS;
  const parsed = parseArchive(text, limits);
  if (!parsed.ok) {
    return { status: 'invalid', issues: parsed.issues, issuesTruncated: parsed.issuesTruncated };
  }
  const onIdCollision = options?.onIdCollision ?? 'reject';
  const createId = options?.createId ?? defaultCreateId;
  return db.transaction('r', archiveEntityTables(db), async () => {
    const local = await readArchiveLocalIndex(db, parsed.archive);
    const plan = planArchiveImport(local, parsed.archive, {
      onIdCollision,
      createId,
      maxCollisions: limits.maxWarnings,
    });
    const blocked = plan.collisions.length > 0 || plan.collisionsTruncated;
    return {
      status: blocked ? 'blocked' : 'ready',
      inserts: countInserts(plan.inserts),
      skips: plan.skips,
      remapped: plan.remapped,
      collisions: plan.collisions,
      collisionsTruncated: plan.collisionsTruncated,
    };
  });
}

export async function importArchiveText(
  db: ArchiveDatabase,
  text: string,
  options?: ArchiveImportOptions,
): Promise<ImportArchiveResult> {
  const limits = options?.limits ?? DEFAULT_ARCHIVE_LIMITS;
  const parsed = parseArchive(text, limits);
  if (!parsed.ok) {
    return { status: 'invalid', issues: parsed.issues, issuesTruncated: parsed.issuesTruncated };
  }
  return commitParsedArchive(db, parsed.archive, options);
}

/**
 * Inserts one parsed archive. `afterInserts` runs in the same transaction, after the
 * archive rows. Clearing `progress.entity` there keeps a later constraint failure from
 * being reported as a collision on the last archive table.
 */
export async function commitParsedArchive(
  db: ArchiveDatabase,
  archive: ArchiveV1,
  options: ArchiveImportOptions | undefined,
  afterInserts?: (
    database: ArchiveDatabase,
    plan: ArchivePlan,
    progress: ArchiveInsertProgress,
  ) => Promise<void>,
): Promise<ImportArchiveResult> {
  const limits = options?.limits ?? DEFAULT_ARCHIVE_LIMITS;
  const onIdCollision = options?.onIdCollision ?? 'reject';
  const createId = options?.createId ?? defaultCreateId;
  let pendingPlan: ArchivePlan | undefined;
  const progress: ArchiveInsertProgress = {};
  try {
    return await runArchiveTransaction(db, async () => {
      const local = await readArchiveLocalIndex(db, archive);
      const plan = planArchiveImport(local, archive, {
        onIdCollision,
        createId,
        maxCollisions: limits.maxWarnings,
      });
      if (plan.collisions.length > 0 || plan.collisionsTruncated) {
        return {
          status: 'rejected',
          collisions: plan.collisions,
          collisionsTruncated: plan.collisionsTruncated,
        };
      }
      pendingPlan = plan;
      await addArchiveInserts(db, plan.inserts, progress);
      if (afterInserts !== undefined) await afterInserts(db, plan, progress);
      return {
        status: 'imported',
        inserts: countInserts(plan.inserts),
        skips: plan.skips,
        remapped: plan.remapped,
      };
    });
  } catch (error) {
    const rejected = pendingPlan
      ? constraintRejection(error, pendingPlan.inserts, progress, pendingPlan.origins)
      : undefined;
    if (rejected) {
      return {
        status: 'rejected',
        collisions: rejected.collisions,
        collisionsTruncated: rejected.collisionsTruncated,
      };
    }
    throw error;
  }
}

export async function exportArchiveJson(
  db: ArchiveDatabase,
  options: ArchiveExportOptions,
): Promise<ExportArchiveResult> {
  const limits = options.limits ?? DEFAULT_ARCHIVE_LIMITS;
  const rows = await readAllArchiveEntities(db);
  const attachmentCount = await db.attachments.count();
  const attachmentsOmitted =
    attachmentCount > 0 ||
    rows.messages.some((message) =>
      message.content.some(
        (block) => block.type === 'attachment-ref' && block.sha256 !== undefined,
      ),
    );
  const encoded = archiveJsonFromRows(rows, options, limits);
  if (encoded.status !== 'exported') return encoded;
  return { status: 'exported', json: encoded.json, counts: encoded.counts, attachmentsOmitted };
}

/** JSON text the version 1 exporter would write for these rows. */
export function archiveJsonFromRows(
  rows: {
    conversations: readonly object[];
    messages: readonly object[];
    projects: readonly object[];
    tags: readonly object[];
    conversationTags: readonly object[];
    savedItems: readonly object[];
  },
  meta: { exportedAt: string; appVersion: string },
  limits: ArchiveLimits = DEFAULT_ARCHIVE_LIMITS,
):
  | { status: 'exported'; json: string; counts: ArchiveCounts }
  | { status: 'not-restorable'; issues: ArchiveIssue[]; issuesTruncated: boolean } {
  const archive = {
    format: 'total-recall-archive' as const,
    formatVersion: 1 as const,
    exportedAt: meta.exportedAt,
    appVersion: meta.appVersion,
    conversations: rows.conversations
      .map((row) => canonicalEntity('conversations', row))
      .sort(compareById),
    messages: rows.messages.map((row) => canonicalEntity('messages', row)).sort(compareMessages),
    projects: rows.projects.map((row) => canonicalEntity('projects', row)).sort(compareById),
    tags: rows.tags.map((row) => canonicalEntity('tags', row)).sort(compareById),
    conversationTags: rows.conversationTags
      .map((row) => canonicalEntity('conversationTags', row))
      .sort(compareById),
    savedItems: rows.savedItems.map((row) => canonicalEntity('savedItems', row)).sort(compareById),
  };
  let json: string;
  try {
    json = JSON.stringify(archive);
  } catch (error) {
    // V8 throws RangeError when the serialized string exceeds the engine's maximum length.
    if (error instanceof RangeError) {
      return { status: 'not-restorable', issues: [{ code: 'too-large' }], issuesTruncated: false };
    }
    throw error;
  }
  if (new TextEncoder().encode(json).byteLength > limits.maxArchiveBytes) {
    return { status: 'not-restorable', issues: [{ code: 'too-large' }], issuesTruncated: false };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return { status: 'not-restorable', issues: [{ code: 'not-json' }], issuesTruncated: false };
  }
  const validated = validateArchive(parsed, limits);
  if (!validated.ok) {
    return {
      status: 'not-restorable',
      issues: validated.issues,
      issuesTruncated: validated.issuesTruncated,
    };
  }
  return { status: 'exported', json, counts: countRows(rows) };
}

function defaultCreateId(): string {
  return crypto.randomUUID();
}

function countInserts(inserts: ArchiveInsertSet): ArchiveCounts {
  return {
    conversations: inserts.conversations.length,
    messages: inserts.messages.length,
    projects: inserts.projects.length,
    tags: inserts.tags.length,
    conversationTags: inserts.conversationTags.length,
    savedItems: inserts.savedItems.length,
  };
}

function countRows(rows: {
  conversations: readonly unknown[];
  messages: readonly unknown[];
  projects: readonly unknown[];
  tags: readonly unknown[];
  conversationTags: readonly unknown[];
  savedItems: readonly unknown[];
}): ArchiveCounts {
  return {
    conversations: rows.conversations.length,
    messages: rows.messages.length,
    projects: rows.projects.length,
    tags: rows.tags.length,
    conversationTags: rows.conversationTags.length,
    savedItems: rows.savedItems.length,
  };
}

function compareById(left: Record<string, unknown>, right: Record<string, unknown>): number {
  return compareText(textField(left, 'id'), textField(right, 'id'));
}

function compareMessages(left: Record<string, unknown>, right: Record<string, unknown>): number {
  const byConversation = compareText(
    textField(left, 'conversationId'),
    textField(right, 'conversationId'),
  );
  if (byConversation !== 0) return byConversation;
  return numberField(left, 'sequence') - numberField(right, 'sequence');
}

function textField(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  return typeof value === 'string' ? value : '';
}

function numberField(record: Record<string, unknown>, key: string): number {
  const value = record[key];
  return typeof value === 'number' ? value : 0;
}

function compareText(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}
