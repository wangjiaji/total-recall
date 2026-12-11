import type { ArchiveDatabase } from '../db/database.ts';
import { createRepositories, type ArchiveRepositories } from '../db/repositories.ts';
import type { ArchiveCollision } from '../domain/archive.ts';
import type { ZipIssue } from '../domain/attachment-manifest.ts';
import { MAX_WARNINGS } from '../domain/limits.ts';
import type { ImportJob } from '../domain/types.ts';
import { importArchiveZip, type ImportZipResult } from './zip-archive.ts';
import {
  importArchiveText,
  type ArchiveImportOptions,
  type ImportArchiveResult,
} from './json-archive.ts';

export interface RestoreArchiveOptions extends ArchiveImportOptions {
  now: () => string;
}

export type RestoreArchiveResult =
  | {
      status: 'imported';
      counts: { conversations: number; messages: number; skipped: number };
      jobWritten: boolean;
    }
  | { status: 'rejected' | 'invalid' | 'failed'; jobWritten: boolean };

export type RestoreZipResult =
  | {
      status: 'imported';
      counts: { conversations: number; messages: number; skipped: number; attachments: number };
      jobWritten: boolean;
    }
  | { status: 'rejected' | 'invalid' | 'failed'; jobWritten: boolean };

type RestoreCommitResult = ImportArchiveResult | ImportZipResult;

interface FinishedRestore {
  status: 'imported' | 'rejected' | 'invalid' | 'failed';
  jobWritten: boolean;
  counts: { conversations: number; messages: number; skipped: number; attachments: number };
}

const FAILURE_SUMMARY = 'The archive was not saved.';

const ISSUE_SUMMARY: Record<string, string> = {
  'not-json': 'The file is not JSON.',
  'too-large': 'The file is larger than the archive limit.',
  'invalid-shape': 'The archive shape is invalid.',
  'unsupported-format': 'The archive format is not supported.',
  'unsupported-version': 'The archive version is not supported.',
  'unknown-field': 'The archive has a field this version does not use.',
  'invalid-field': 'The archive has a field this version cannot read.',
  'invalid-timestamp': 'The archive has a timestamp this version cannot read.',
  'invalid-id': 'The archive has an id this version cannot read.',
  'duplicate-id': 'The archive repeats an id.',
  'duplicate-key': 'The archive repeats a key.',
  'too-many-records': 'The archive has too many records.',
  'field-too-long': 'The archive has a field that is too long.',
  'text-too-long': 'The archive has text that is too long.',
  'too-many-blocks': 'The archive has too many content blocks.',
  'invalid-block': 'The archive has a content block this version cannot read.',
  'source-metadata-too-large': 'The archive has source metadata that is too large.',
  'source-key-mismatch': 'The archive has a source key that does not match its row.',
  'url-not-canonical': 'The archive has a URL that is not canonical.',
  'derived-field-mismatch': 'The archive has a derived field that does not match.',
  'content-hash-mismatch': 'The archive has a content hash that does not match.',
  'invalid-sequence': 'The archive has a message sequence that is not contiguous.',
  'broken-reference': 'The archive has a reference to a missing record.',
  'id-collision': 'A record uses an id that is already in this library.',
  'related-record-conflict': 'A related record conflicts with this library.',
  'unique-key-collision': 'A record uses a key that is already in this library.',
  'id-allocation-failed': 'A new id could not be chosen.',
  'import-failed': FAILURE_SUMMARY,
  'invalid-zip': 'The ZIP archive is invalid.',
  'sha256-mismatch': 'An attachment hash does not match its bytes.',
  'attachment-type-not-allowed': 'An attachment type is not allowed.',
  'attachment-too-large': 'An attachment is larger than the limit.',
};

export function archiveIssueSummary(code: string): string {
  return ISSUE_SUMMARY[code] ?? FAILURE_SUMMARY;
}

export async function restoreArchive(
  db: ArchiveDatabase,
  text: string,
  options: RestoreArchiveOptions,
): Promise<RestoreArchiveResult> {
  const finished = await finishArchiveRestore(db, options, 'total-recall-archive', () =>
    importArchiveText(db, text, options),
  );
  return jsonRestoreResult(finished);
}

export async function restoreZip(
  db: ArchiveDatabase,
  bytes: Uint8Array,
  options: RestoreArchiveOptions,
): Promise<RestoreZipResult> {
  const finished = await finishArchiveRestore(db, options, 'total-recall-zip', () =>
    importArchiveZip(db, bytes, options),
  );
  if (finished.status !== 'imported') {
    return { status: finished.status, jobWritten: finished.jobWritten };
  }
  return {
    status: 'imported',
    counts: finished.counts,
    jobWritten: finished.jobWritten,
  };
}

async function finishArchiveRestore(
  db: ArchiveDatabase,
  options: RestoreArchiveOptions,
  sourceFormat: string,
  commit: () => Promise<RestoreCommitResult>,
): Promise<FinishedRestore> {
  const repos = createRepositories(db);
  const startedAt = options.now();
  try {
    const result = await commit();
    if (result.status === 'imported') {
      const counts = {
        conversations: result.inserts.conversations,
        messages: result.inserts.messages,
        skipped: result.skips.conversations,
        warnings: 0,
      };
      const jobWritten = await writeJob(
        repos,
        startedAt,
        options.now(),
        'completed',
        counts,
        [],
        sourceFormat,
      );
      return {
        status: 'imported',
        jobWritten,
        counts: {
          conversations: counts.conversations,
          messages: counts.messages,
          skipped: counts.skipped,
          attachments: attachmentInserts(result),
        },
      };
    }
    const errors =
      result.status === 'rejected'
        ? collisionErrors(result.collisions)
        : issueErrors(result.issues);
    const jobWritten = await writeJob(
      repos,
      startedAt,
      options.now(),
      'failed',
      zeroCounts(),
      errors,
      sourceFormat,
    );
    return {
      status: result.status,
      jobWritten,
      counts: { conversations: 0, messages: 0, skipped: 0, attachments: 0 },
    };
  } catch {
    const jobWritten = await writeJob(
      repos,
      startedAt,
      options.now(),
      'failed',
      zeroCounts(),
      [{ code: 'import-failed', summary: FAILURE_SUMMARY }],
      sourceFormat,
    );
    return {
      status: 'failed',
      jobWritten,
      counts: { conversations: 0, messages: 0, skipped: 0, attachments: 0 },
    };
  }
}

function jsonRestoreResult(finished: FinishedRestore): RestoreArchiveResult {
  if (finished.status !== 'imported') {
    return { status: finished.status, jobWritten: finished.jobWritten };
  }
  return {
    status: 'imported',
    counts: {
      conversations: finished.counts.conversations,
      messages: finished.counts.messages,
      skipped: finished.counts.skipped,
    },
    jobWritten: finished.jobWritten,
  };
}

function attachmentInserts(result: RestoreCommitResult): number {
  if (result.status !== 'imported' || !('attachmentInserts' in result)) return 0;
  return result.attachmentInserts;
}

function zeroCounts(): NonNullable<ImportJob['counts']> {
  return { conversations: 0, messages: 0, skipped: 0, warnings: 0 };
}

function issueErrors(issues: readonly ZipIssue[]): NonNullable<ImportJob['errors']> {
  return issues.slice(0, MAX_WARNINGS).map((issue) => {
    const error: NonNullable<ImportJob['errors']>[number] = {
      code: issue.code,
      summary: archiveIssueSummary(issue.code),
    };
    if (issue.recordIndex !== undefined) error.recordIndex = issue.recordIndex;
    return error;
  });
}

function collisionErrors(
  collisions: readonly ArchiveCollision[],
): NonNullable<ImportJob['errors']> {
  return collisions.slice(0, MAX_WARNINGS).map((collision) => ({
    code: collision.code,
    summary: archiveIssueSummary(collision.code),
    recordIndex: collision.recordIndex,
  }));
}

async function writeJob(
  repos: ArchiveRepositories,
  startedAt: string,
  finishedAt: string,
  status: 'completed' | 'failed',
  counts: NonNullable<ImportJob['counts']>,
  errors: NonNullable<ImportJob['errors']>,
  sourceFormat: string,
): Promise<boolean> {
  try {
    await repos.importJobs.create({
      sourceLabel: 'Total Recall archive',
      sourceFormat,
      status,
      startedAt,
      finishedAt,
      counts,
      ...(errors.length > 0 ? { errors } : {}),
    });
    return true;
  } catch {
    return false;
  }
}
