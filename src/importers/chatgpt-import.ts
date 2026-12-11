import type { ArchiveDatabase } from '../db/database.ts';
import { createRepositories, type ArchiveRepositories } from '../db/repositories.ts';
import { upsertCaptureSnapshot } from '../capture/upsert-snapshot.ts';
import { hashMessageContent, normalizedText } from '../domain/content-hash.ts';
import { MAX_WARNINGS } from '../domain/limits.ts';
import * as messageReconcile from '../domain/reconcile-messages.ts';
import type { ValidatedCaptureSnapshot } from '../domain/snapshot.ts';
import type { ImportJob, Message } from '../domain/types.ts';
import type {
  ChatGptExportParseResult,
  ChatGptParseIssue,
  ChatGptSkippedRecord,
} from './chatgpt-export.ts';
import type { CaptureWarning } from '../domain/snapshot.ts';

export type ChatGptImportDisposition =
  'create' | 'aligned' | 'live-capture' | 'stale' | 'ambiguous-time' | 'diverged' | 'trashed';

export interface PlannedChatGptConversation {
  recordIndex: number;
  title?: string;
  messageCount: number;
  disposition: ChatGptImportDisposition;
  snapshot: ValidatedCaptureSnapshot;
  warnings: CaptureWarning[];
}

export interface ChatGptImportPlan {
  valid: boolean;
  conversations: PlannedChatGptConversation[];
  skipped: ChatGptSkippedRecord[];
  warnings: CaptureWarning[];
  warningsTruncated: boolean;
  parseErrors: ChatGptParseIssue[];
}

export interface ChatGptImportRunOptions {
  now: () => string;
  signal: AbortSignal;
  replaceAmbiguous: boolean;
  yieldNow?: () => Promise<void>;
  onProgress?: (saved: number, total: number) => void;
}

export interface ChatGptImportRunResult {
  status: 'completed' | 'cancelled' | 'failed';
  saved: number;
  total: number;
  jobId?: string;
}

export interface ChatGptImportPort {
  plan: (parsed: ChatGptExportParseResult) => Promise<ChatGptImportPlan>;
  run: (
    planned: ChatGptImportPlan,
    options: {
      signal: AbortSignal;
      replaceAmbiguous: boolean;
      onProgress: (saved: number, total: number) => void;
    },
  ) => Promise<ChatGptImportRunResult>;
}

const FAILURE_SUMMARY = 'The import could not be saved.';

const RESULT_SUMMARY: Record<string, string> = {
  'live-capture': 'A conversation already captured from ChatGPT was left unchanged.',
  'stale-source': 'An older export was left unchanged.',
  'ambiguous-time': 'A conversation with no export time was left unchanged.',
  diverged: 'A conversation whose transcript diverged was left unchanged.',
  trashed: 'A conversation in Trash was left unchanged.',
  'stale-snapshot': 'A conversation was left unchanged.',
  'invalid-snapshot': 'A conversation was skipped because it did not validate.',
};

export async function planChatGptImport(
  db: ArchiveDatabase,
  parsed: ChatGptExportParseResult,
  options?: { yieldNow?: () => Promise<void> },
): Promise<ChatGptImportPlan> {
  const yieldNow = options?.yieldNow ?? (async () => {});
  if (!parsed.valid) {
    return {
      valid: false,
      conversations: [],
      skipped: parsed.skipped,
      warnings: parsed.warnings,
      warningsTruncated: parsed.warningsTruncated,
      parseErrors: parsed.parseErrors,
    };
  }

  const repos = createRepositories(db);
  const conversations: PlannedChatGptConversation[] = [];
  for (const conversation of parsed.conversations) {
    const disposition = await classifyConversation(repos, conversation.snapshot);
    const planned: PlannedChatGptConversation = {
      recordIndex: conversation.recordIndex,
      messageCount: conversation.snapshot.messages.length,
      disposition,
      snapshot: conversation.snapshot,
      warnings: conversation.warnings,
    };
    if (conversation.snapshot.sourceTitle !== undefined) {
      planned.title = conversation.snapshot.sourceTitle;
    }
    conversations.push(planned);
    await yieldNow();
  }

  return {
    valid: true,
    conversations,
    skipped: parsed.skipped,
    warnings: parsed.warnings,
    warningsTruncated: parsed.warningsTruncated,
    parseErrors: parsed.parseErrors,
  };
}

async function classifyConversation(
  repos: ArchiveRepositories,
  snapshot: ValidatedCaptureSnapshot,
): Promise<ChatGptImportDisposition> {
  const existing = await repos.conversations.findBySourceKey(snapshot.sourceKey);
  if (!existing) return 'create';
  if (existing.trashedAt !== undefined) return 'trashed';
  if (existing.adapterId !== 'chatgpt-export') return 'live-capture';
  const incoming = snapshot.sourceUpdatedAt;
  if (incoming !== undefined && existing.updatedAt !== undefined && incoming < existing.updatedAt) {
    return 'stale';
  }
  if (incoming === undefined) return 'ambiguous-time';
  const stored = await repos.messages.listByConversation(existing.id);
  const snapshotMessages = await reconcileSnapshot(snapshot);
  const reconciled = messageReconcile.reconcileMessages(
    stored.map(reconcileStored),
    snapshotMessages,
  );
  return reconciled.status === 'diverged' ? 'diverged' : 'aligned';
}

async function reconcileSnapshot(snapshot: ValidatedCaptureSnapshot) {
  return Promise.all(
    snapshot.messages.map(async (message) =>
      messageReconcile.toReconcileSnapshotMessage({
        role: message.role,
        contentHash: await hashMessageContent(message.role, message.content),
        normalizedText: normalizedText(message.content),
        ...(message.sourceMessageId !== undefined
          ? { sourceMessageId: message.sourceMessageId }
          : {}),
        ...(message.isPartial === true ? { isPartial: true } : {}),
      }),
    ),
  );
}

function reconcileStored(message: Message): messageReconcile.ReconcileStoredMessage {
  const stored: messageReconcile.ReconcileStoredMessage = {
    id: message.id,
    sequence: message.sequence,
    role: message.role,
    contentHash: message.contentHash,
    normalizedText: message.normalizedText,
  };
  if (message.sourceMessageId !== undefined) stored.sourceMessageId = message.sourceMessageId;
  if (message.isPartial === true) stored.isPartial = true;
  return stored;
}

export async function runChatGptImport(
  db: ArchiveDatabase,
  planned: ChatGptImportPlan,
  options: ChatGptImportRunOptions,
): Promise<ChatGptImportRunResult> {
  if (!planned.valid) return { status: 'failed', saved: 0, total: 0 };
  const capturedAt = options.now();
  const yieldNow = options.yieldNow ?? (async () => {});
  const included = planned.conversations.filter((conversation) =>
    isIncluded(conversation.disposition, options.replaceAmbiguous),
  );
  const total = included.length;
  const repos = createRepositories(db);
  let job: ImportJob;
  try {
    job = await repos.importJobs.create({
      sourceLabel: 'ChatGPT export',
      sourceFormat: 'chatgpt-export',
      status: 'running',
      startedAt: capturedAt,
    });
  } catch {
    return { status: 'failed', saved: 0, total };
  }

  let saved = 0;
  let messages = 0;
  let skipped = planned.conversations.length - included.length;
  let warnings = 0;
  const errors: NonNullable<ImportJob['errors']> = [];

  try {
    for (const conversation of included) {
      if (options.signal.aborted) {
        const savedJob = await finishJob(
          repos,
          job,
          'cancelled',
          options.now(),
          {
            conversations: saved,
            messages,
            skipped,
            warnings,
          },
          errors,
        );
        return {
          status: savedJob ? 'cancelled' : 'failed',
          saved,
          total,
          ...(savedJob ? { jobId: job.id } : {}),
        };
      }

      const written = await upsertCaptureSnapshot(
        db,
        { ...conversation.snapshot, capturedAt },
        {
          captureMode: 'import',
          onDiverged: 'skip',
          importGuard: {
            adapterId: 'chatgpt-export',
            allowMissingSourceTime: options.replaceAmbiguous,
          },
        },
      );
      if (
        written.status === 'created' ||
        written.status === 'updated' ||
        written.status === 'unchanged'
      ) {
        saved += 1;
        messages += conversation.messageCount;
        warnings += written.warnings.length;
      } else {
        warnings += conversation.warnings.length;
        skipped += 1;
        const code =
          written.status === 'skipped'
            ? written.reason
            : written.status === 'rejected'
              ? written.code
              : 'diverged';
        pushError(errors, code, RESULT_SUMMARY[code] ?? FAILURE_SUMMARY, conversation.recordIndex);
      }
      options.onProgress?.(saved, total);
      await yieldNow();
    }
  } catch {
    pushError(errors, 'import-failed', FAILURE_SUMMARY);
    const savedJob = await finishJob(
      repos,
      job,
      'failed',
      options.now(),
      {
        conversations: saved,
        messages,
        skipped,
        warnings,
      },
      errors,
    );
    return { status: 'failed', saved, total, ...(savedJob ? { jobId: job.id } : {}) };
  }

  const savedJob = await finishJob(
    repos,
    job,
    'completed',
    options.now(),
    {
      conversations: saved,
      messages,
      skipped,
      warnings,
    },
    errors,
  );
  return {
    status: savedJob ? 'completed' : 'failed',
    saved,
    total,
    ...(savedJob ? { jobId: job.id } : {}),
  };
}

function isIncluded(disposition: ChatGptImportDisposition, replaceAmbiguous: boolean): boolean {
  return (
    disposition === 'create' ||
    disposition === 'aligned' ||
    (disposition === 'ambiguous-time' && replaceAmbiguous)
  );
}

function pushError(
  errors: NonNullable<ImportJob['errors']>,
  code: string,
  summary: string,
  recordIndex?: number,
): void {
  if (errors.length >= MAX_WARNINGS) return;
  const error: NonNullable<ImportJob['errors']>[number] = { code, summary };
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
