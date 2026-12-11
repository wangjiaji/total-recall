import { upsertCaptureSnapshot, type UpsertCaptureResult } from '../capture/upsert-snapshot.ts';
import type { ArchiveDatabase } from '../db/database.ts';
import { createRepositories, type ArchiveRepositories } from '../db/repositories.ts';
import { combineContentHashes, hashMessageContent } from '../domain/content-hash.ts';
import { MAX_WARNINGS } from '../domain/limits.ts';
import type { ImportJob } from '../domain/types.ts';
import type { MarkdownTranscriptPreview } from './markdown-transcript.ts';

export interface MarkdownImportRunOptions {
  now: () => string;
  signal: AbortSignal;
  yieldNow?: () => Promise<void>;
  onProgress?: (saved: number, total: number) => void;
}

export interface MarkdownImportRunResult {
  status: 'completed' | 'cancelled' | 'failed';
  saved: number;
  total: number;
  jobId?: string;
}

export interface MarkdownImportPort {
  run: (
    preview: MarkdownTranscriptPreview,
    options: {
      signal: AbortSignal;
      onProgress: (saved: number, total: number) => void;
    },
  ) => Promise<MarkdownImportRunResult>;
}

const FAILURE_SUMMARY = 'The import could not be saved.';

const RESULT_SUMMARY: Record<string, string> = {
  'rollup-mismatch': 'A stored transcript with different content was left unchanged.',
  'duplicate-transcript': 'A repeated transcript was skipped.',
  'invalid-snapshot': 'A conversation was skipped because it did not validate.',
  'stale-snapshot': 'A conversation was left unchanged.',
  diverged: 'A conversation whose transcript diverged was left unchanged.',
  trashed: 'A conversation in Trash was left unchanged.',
};

export async function runMarkdownImport(
  db: ArchiveDatabase,
  preview: MarkdownTranscriptPreview,
  options: MarkdownImportRunOptions,
): Promise<MarkdownImportRunResult> {
  if (!preview.valid) return { status: 'failed', saved: 0, total: 0 };
  const capturedAt = options.now();
  const yieldNow = options.yieldNow ?? (async () => {});
  const total = preview.conversations.length;
  const repos = createRepositories(db);
  let job: ImportJob;
  try {
    job = await repos.importJobs.create({
      sourceLabel: 'Markdown transcript',
      sourceFormat: 'markdown-transcript',
      status: 'running',
      startedAt: capturedAt,
    });
  } catch {
    return { status: 'failed', saved: 0, total };
  }

  let saved = 0;
  let messages = 0;
  let skipped = 0;
  const savedIndexes = new Set<number>();
  const seen = new Set<string>();
  const errors: NonNullable<ImportJob['errors']> = [];

  try {
    for (let index = 0; index < preview.conversations.length; index += 1) {
      if (options.signal.aborted) {
        return await finishCancelled(
          repos,
          job,
          options,
          saved,
          total,
          messages,
          skipped,
          preview,
          savedIndexes,
          errors,
        );
      }
      const conversation = preview.conversations[index];
      if (conversation === undefined) continue;
      const rollup = combineContentHashes(
        await Promise.all(
          conversation.messages.map((message) => hashMessageContent(message.role, message.content)),
        ),
      );
      if (seen.has(rollup)) {
        skipped += 1;
        pushError(errors, 'duplicate-transcript', index);
      } else {
        seen.add(rollup);
        const written = await upsertCaptureSnapshot(
          db,
          {
            sourceProvider: 'other',
            contentFingerprint: rollup,
            ...(conversation.title === undefined ? {} : { sourceTitle: conversation.title }),
            messages: conversation.messages.map((message, sequence) => ({
              role: message.role,
              content: message.content,
              sourceMessageId: String(sequence),
              ...(message.sourceCreatedAt === undefined
                ? {}
                : { sourceCreatedAt: message.sourceCreatedAt }),
            })),
            capturedAt,
            adapterId: 'markdown-transcript',
            adapterVersion: '1',
            warnings: [],
          },
          {
            captureMode: 'import',
            onDiverged: 'skip',
            expectedContentHash: rollup,
          },
        );
        if (
          written.status === 'created' ||
          written.status === 'updated' ||
          written.status === 'unchanged'
        ) {
          saved += 1;
          messages += conversation.messages.length;
          savedIndexes.add(index);
        } else {
          skipped += 1;
          pushError(errors, outcomeCode(written), index);
        }
      }
      options.onProgress?.(saved, total);
      await yieldNow();
    }
  } catch {
    pushError(errors, 'import-failed');
    const counts = countsFor(saved, messages, skipped, preview, savedIndexes);
    const savedJob = await finishJob(repos, job, 'failed', options.now(), counts, errors);
    return { status: 'failed', saved, total, ...(savedJob ? { jobId: job.id } : {}) };
  }

  const counts = countsFor(saved, messages, skipped, preview, savedIndexes);
  const savedJob = await finishJob(repos, job, 'completed', options.now(), counts, errors);
  return {
    status: savedJob ? 'completed' : 'failed',
    saved,
    total,
    ...(savedJob ? { jobId: job.id } : {}),
  };
}

async function finishCancelled(
  repos: ArchiveRepositories,
  job: ImportJob,
  options: MarkdownImportRunOptions,
  saved: number,
  total: number,
  messages: number,
  skipped: number,
  preview: MarkdownTranscriptPreview,
  savedIndexes: ReadonlySet<number>,
  errors: NonNullable<ImportJob['errors']>,
): Promise<MarkdownImportRunResult> {
  const savedJob = await finishJob(
    repos,
    job,
    'cancelled',
    options.now(),
    countsFor(saved, messages, skipped, preview, savedIndexes),
    errors,
  );
  return {
    status: savedJob ? 'cancelled' : 'failed',
    saved,
    total,
    ...(savedJob ? { jobId: job.id } : {}),
  };
}

function countsFor(
  saved: number,
  messages: number,
  skipped: number,
  preview: MarkdownTranscriptPreview,
  savedIndexes: ReadonlySet<number>,
): NonNullable<ImportJob['counts']> {
  const warnings = preview.warnings.filter(
    (warning) =>
      warning.conversationIndex !== undefined && savedIndexes.has(warning.conversationIndex),
  ).length;
  return { conversations: saved, messages, skipped, warnings };
}

function outcomeCode(written: UpsertCaptureResult): string {
  if (written.status === 'skipped') {
    return written.reason === 'content-mismatch' ? 'rollup-mismatch' : written.reason;
  }
  if (written.status === 'rejected') return written.code;
  return 'diverged';
}

function pushError(
  errors: NonNullable<ImportJob['errors']>,
  code: string,
  recordIndex?: number,
): void {
  if (errors.length >= MAX_WARNINGS) return;
  const error: NonNullable<ImportJob['errors']>[number] = {
    code,
    summary: RESULT_SUMMARY[code] ?? FAILURE_SUMMARY,
  };
  if (recordIndex !== undefined) error.recordIndex = recordIndex;
  errors.push(error);
}

async function finishJob(
  repos: ArchiveRepositories,
  job: ImportJob,
  status: 'completed' | 'cancelled' | 'failed',
  finishedAt: string,
  counts: NonNullable<ImportJob['counts']>,
  errors: NonNullable<ImportJob['errors']>,
): Promise<boolean> {
  const next: ImportJob = {
    id: job.id,
    sourceLabel: job.sourceLabel,
    sourceFormat: job.sourceFormat,
    status,
    counts,
    finishedAt,
  };
  if (job.startedAt !== undefined) next.startedAt = job.startedAt;
  if (errors.length > 0) next.errors = errors;
  try {
    await repos.importJobs.update(next);
    return true;
  } catch {
    return false;
  }
}
