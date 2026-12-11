import type { ArchiveIssue, ArchiveIssueCode } from './archive.ts';
import { isCanonicalUuid } from './archive.ts';
import { isAttachmentMediaType } from './attachment.ts';
import type { AttachmentMediaType } from './limits.ts';
import {
  MAX_ARCHIVE_ATTACHMENTS,
  MAX_ATTACHMENT_BYTES,
  MAX_FIELD_CHARS,
  MAX_WARNINGS,
} from './limits.ts';
import { isRecord, isUtcTimestamp } from './snapshot.ts';

export const ATTACHMENT_MANIFEST_FORMAT = 'total-recall-attachments';
export const ATTACHMENT_MANIFEST_FORMAT_VERSION = 1;

export const ZIP_ISSUE_CODES = [
  'invalid-zip',
  'sha256-mismatch',
  'attachment-type-not-allowed',
  'attachment-too-large',
] as const;

export type ZipIssueCode = (typeof ZIP_ISSUE_CODES)[number];

/** An archive issue, or the same codes on an attachment sidecar row. */
export type ZipIssue =
  | ArchiveIssue
  | { code: ArchiveIssueCode | ZipIssueCode; entity: 'attachments'; recordIndex?: number };

export interface AttachmentManifestEntry {
  id: string;
  conversationId: string;
  sha256: string;
  mediaType: AttachmentMediaType;
  byteSize: number;
  label: string;
  capturedAt: string;
}

export interface AttachmentManifest {
  format: typeof ATTACHMENT_MANIFEST_FORMAT;
  formatVersion: typeof ATTACHMENT_MANIFEST_FORMAT_VERSION;
  attachments: AttachmentManifestEntry[];
}

export interface AttachmentManifestLimits {
  maxAttachments: number;
  maxAttachmentBytes: number;
  maxFieldChars: number;
  maxWarnings: number;
}

export const DEFAULT_ATTACHMENT_MANIFEST_LIMITS: AttachmentManifestLimits = {
  maxAttachments: MAX_ARCHIVE_ATTACHMENTS,
  maxAttachmentBytes: MAX_ATTACHMENT_BYTES,
  maxFieldChars: MAX_FIELD_CHARS,
  maxWarnings: MAX_WARNINGS,
};

export type ValidateAttachmentManifestResult =
  | { ok: true; manifest: AttachmentManifest }
  | { ok: false; issues: ZipIssue[]; issuesTruncated: boolean };

const SHA256_HEX = /^[0-9a-f]{64}$/u;

const ENVELOPE_FIELDS = new Set<string>(['format', 'formatVersion', 'attachments']);

const ENTRY_FIELDS = new Set<string>([
  'id',
  'conversationId',
  'sha256',
  'mediaType',
  'byteSize',
  'label',
  'capturedAt',
]);

interface IssueSink {
  issues: ZipIssue[];
  truncated: boolean;
  issueCount: number;
  push: (issue: ZipIssue) => void;
}

/**
 * Checks `attachments.json` against conversation ids from a parsed `archive.json`.
 * Unknown fields, bad ids, and a conversation that is not in that archive are rejected.
 */
export function validateAttachmentManifest(
  input: unknown,
  conversationIds: ReadonlySet<string>,
  limits: AttachmentManifestLimits = DEFAULT_ATTACHMENT_MANIFEST_LIMITS,
): ValidateAttachmentManifestResult {
  try {
    return validateUntrustedManifest(input, conversationIds, limits);
  } catch {
    return { ok: false, issues: [{ code: 'invalid-shape' }], issuesTruncated: false };
  }
}

function validateUntrustedManifest(
  input: unknown,
  conversationIds: ReadonlySet<string>,
  limits: AttachmentManifestLimits,
): ValidateAttachmentManifestResult {
  if (!isRecord(input)) {
    return { ok: false, issues: [{ code: 'invalid-shape' }], issuesTruncated: false };
  }
  const sink = createIssueSink(limits.maxWarnings);
  reportUnknownKeys(input, ENVELOPE_FIELDS, sink);
  if (input.format !== ATTACHMENT_MANIFEST_FORMAT) sink.push({ code: 'unsupported-format' });
  if (input.formatVersion !== ATTACHMENT_MANIFEST_FORMAT_VERSION) {
    sink.push({ code: 'unsupported-version' });
  }
  const attachments = readEntries(input.attachments, conversationIds, limits, sink);
  if (sink.issueCount > 0 || attachments === undefined) {
    return { ok: false, issues: sink.issues, issuesTruncated: sink.truncated };
  }
  return {
    ok: true,
    manifest: {
      format: ATTACHMENT_MANIFEST_FORMAT,
      formatVersion: ATTACHMENT_MANIFEST_FORMAT_VERSION,
      attachments,
    },
  };
}

function readEntries(
  value: unknown,
  conversationIds: ReadonlySet<string>,
  limits: AttachmentManifestLimits,
  sink: IssueSink,
): AttachmentManifestEntry[] | undefined {
  if (!Array.isArray(value)) {
    sink.push({ code: 'invalid-shape', entity: 'attachments' });
    return undefined;
  }
  if (value.length > limits.maxAttachments) {
    sink.push({ code: 'too-many-records', entity: 'attachments' });
  }
  const seenIds = new Set<string>();
  const seenPairs = new Set<string>();
  const entries: AttachmentManifestEntry[] = [];
  for (let index = 0; index < value.length; index += 1) {
    const entry = readEntry(value[index], index, conversationIds, limits, sink);
    if (!entry) continue;
    if (seenIds.has(entry.id)) {
      sink.push({ code: 'duplicate-id', entity: 'attachments', recordIndex: index });
      continue;
    }
    seenIds.add(entry.id);
    const pair = `${entry.conversationId}\u0000${entry.sha256}`;
    if (seenPairs.has(pair)) {
      sink.push({ code: 'duplicate-key', entity: 'attachments', recordIndex: index });
      continue;
    }
    seenPairs.add(pair);
    entries.push(entry);
  }
  return entries;
}

function readEntry(
  value: unknown,
  index: number,
  conversationIds: ReadonlySet<string>,
  limits: AttachmentManifestLimits,
  sink: IssueSink,
): AttachmentManifestEntry | undefined {
  if (!isRecord(value)) {
    sink.push({ code: 'invalid-shape', entity: 'attachments', recordIndex: index });
    return undefined;
  }
  reportUnknownKeys(value, ENTRY_FIELDS, sink, index);
  const id = readId(value.id, index, sink);
  const conversationId = readId(value.conversationId, index, sink);
  const sha256 = readSha256(value.sha256, index, sink);
  const mediaType = readMediaType(value.mediaType, index, sink);
  const byteSize = readByteSize(value.byteSize, index, limits, sink);
  const label = readLabel(value.label, index, limits, sink);
  const capturedAt = readTimestamp(value.capturedAt, index, sink);
  if (
    id === undefined ||
    conversationId === undefined ||
    sha256 === undefined ||
    mediaType === undefined ||
    byteSize === undefined ||
    label === undefined ||
    capturedAt === undefined
  ) {
    return undefined;
  }
  if (!conversationIds.has(conversationId)) {
    sink.push({ code: 'broken-reference', entity: 'attachments', recordIndex: index });
    return undefined;
  }
  return { id, conversationId, sha256, mediaType, byteSize, label, capturedAt };
}

function readId(value: unknown, index: number, sink: IssueSink): string | undefined {
  if (typeof value !== 'string' || !isCanonicalUuid(value)) {
    sink.push({ code: 'invalid-id', entity: 'attachments', recordIndex: index });
    return undefined;
  }
  return value;
}

function readSha256(value: unknown, index: number, sink: IssueSink): string | undefined {
  if (typeof value !== 'string' || !SHA256_HEX.test(value)) {
    sink.push({ code: 'invalid-field', entity: 'attachments', recordIndex: index });
    return undefined;
  }
  return value;
}

function readMediaType(
  value: unknown,
  index: number,
  sink: IssueSink,
): AttachmentMediaType | undefined {
  if (typeof value !== 'string') {
    sink.push({ code: 'invalid-field', entity: 'attachments', recordIndex: index });
    return undefined;
  }
  if (!isAttachmentMediaType(value)) {
    sink.push({ code: 'attachment-type-not-allowed', entity: 'attachments', recordIndex: index });
    return undefined;
  }
  return value;
}

function readByteSize(
  value: unknown,
  index: number,
  limits: AttachmentManifestLimits,
  sink: IssueSink,
): number | undefined {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    sink.push({ code: 'invalid-field', entity: 'attachments', recordIndex: index });
    return undefined;
  }
  if (value > limits.maxAttachmentBytes) {
    sink.push({ code: 'attachment-too-large', entity: 'attachments', recordIndex: index });
    return undefined;
  }
  return value;
}

function readLabel(
  value: unknown,
  index: number,
  limits: AttachmentManifestLimits,
  sink: IssueSink,
): string | undefined {
  if (typeof value !== 'string') {
    sink.push({ code: 'invalid-field', entity: 'attachments', recordIndex: index });
    return undefined;
  }
  if (value.length > limits.maxFieldChars) {
    sink.push({ code: 'field-too-long', entity: 'attachments', recordIndex: index });
    return undefined;
  }
  return value;
}

function readTimestamp(value: unknown, index: number, sink: IssueSink): string | undefined {
  if (typeof value !== 'string' || !isUtcTimestamp(value)) {
    sink.push({ code: 'invalid-timestamp', entity: 'attachments', recordIndex: index });
    return undefined;
  }
  return value;
}

function reportUnknownKeys(
  value: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  sink: IssueSink,
  recordIndex?: number,
): void {
  for (const key of Object.keys(value)) {
    if (allowed.has(key)) continue;
    if (recordIndex === undefined) sink.push({ code: 'unknown-field' });
    else sink.push({ code: 'unknown-field', entity: 'attachments', recordIndex });
  }
}

function createIssueSink(maxIssues: number): IssueSink {
  const sink: IssueSink = {
    issues: [],
    truncated: false,
    issueCount: 0,
    push(issue) {
      sink.issueCount += 1;
      if (sink.issues.length < maxIssues) sink.issues.push(issue);
      else sink.truncated = true;
    },
  };
  return sink;
}
