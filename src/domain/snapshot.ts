import {
  MAX_BLOCKS_PER_MESSAGE,
  MAX_CAPTURE_MESSAGES,
  MAX_FIELD_CHARS,
  MAX_SOURCE_METADATA_CHARS,
  MAX_TEXT_CHARS,
  MAX_URL_CHARS,
  MAX_WARNINGS,
} from './limits.ts';
import { canonicalUrl, MARKDOWN_FINGERPRINT, sourceKeyFor } from './source-key.ts';
import {
  ATTACHMENT_KINDS,
  SOURCE_PROVIDERS,
  type AttachmentKind,
  type ContentBlock,
  type MessageRole,
  type SourceProvider,
} from './types.ts';

const MESSAGE_ROLES = new Set<string>([
  'system',
  'developer',
  'user',
  'assistant',
  'tool',
  'unknown',
]);

const UTC_MILLIS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u;

export interface CaptureWarning {
  code: string;
  message: string;
}

export interface CaptureSnapshotMessage {
  sourceMessageId?: string;
  role: MessageRole;
  content: ContentBlock[];
  sourceCreatedAt?: string;
  isPartial?: boolean;
}

export interface CaptureSnapshot {
  sourceProvider: SourceProvider;
  sourceConversationId?: string;
  sourceUrl?: string;
  sourceTitle?: string;
  sourceCreatedAt?: string;
  sourceUpdatedAt?: string;
  sourceMetadata?: Record<string, unknown>;
  messages: CaptureSnapshotMessage[];
  capturedAt: string;
  adapterId: string;
  adapterVersion: string;
  warnings: CaptureWarning[];
}

export interface ValidatedCaptureSnapshot extends CaptureSnapshot {
  sourceKey: string;
}

export const SNAPSHOT_ISSUE_CODES = [
  'invalid-shape',
  'invalid-provider',
  'missing-conversation-id',
  'missing-captured-at',
  'invalid-captured-at',
  'missing-adapter-id',
  'missing-adapter-version',
  'invalid-source-url',
  'uncanonicalizable-url',
  'invalid-content-fingerprint',
  'invalid-source-title',
  'missing-messages',
  'empty-messages',
  'too-many-messages',
  'invalid-message',
  'invalid-role',
  'missing-blocks',
  'too-many-blocks',
  'text-too-long',
  'field-too-long',
  'unknown-block-type',
  'invalid-block',
  'source-metadata-too-large',
  'invalid-source-metadata',
  'invalid-warnings',
] as const;

export type SnapshotIssueCode = (typeof SNAPSHOT_ISSUE_CODES)[number];

export type ValidateCaptureSnapshotResult =
  | { ok: true; snapshot: ValidatedCaptureSnapshot; warnings: CaptureWarning[] }
  | { ok: false; code: 'invalid-snapshot'; issues: SnapshotIssueCode[] };

export const CONTENT_BLOCK_ISSUE_CODES = [
  'missing-blocks',
  'too-many-blocks',
  'unknown-block-type',
  'invalid-block',
  'text-too-long',
  'field-too-long',
  'unknown-field',
] as const;

export type ContentBlockIssueCode = (typeof CONTENT_BLOCK_ISSUE_CODES)[number];

export interface ContentBlockReadLimits {
  maxBlocks: number;
  maxTextChars: number;
  maxFieldChars: number;
  maxUrlChars: number;
}

export interface ReadContentBlocksOptions {
  /** Reject content-block keys capture would otherwise ignore. */
  closedKeys?: boolean;
  /**
   * Keep an attachment URL only when it already equals `attachmentUrl`.
   * Capture leaves this off and stores the credential-stripped URL.
   */
  requireCanonicalAttachmentUrl?: boolean;
  limits?: ContentBlockReadLimits;
}

export function validateCaptureSnapshot(input: unknown): ValidateCaptureSnapshotResult {
  try {
    return validateUntrustedSnapshot(input);
  } catch {
    // Throwing getters, proxies, or iterators on untrusted input are a shape failure.
    return { ok: false, code: 'invalid-snapshot', issues: ['invalid-shape'] };
  }
}

function validateUntrustedSnapshot(input: unknown): ValidateCaptureSnapshotResult {
  if (!isRecord(input)) {
    return { ok: false, code: 'invalid-snapshot', issues: ['invalid-shape'] };
  }

  const issues: SnapshotIssueCode[] = [];
  const provider = readProvider(input.sourceProvider, issues);
  const sourceConversationId = readConversationId(provider, input.sourceConversationId, issues);
  const capturedAt = readCapturedAt(input.capturedAt, issues);
  const adapterId = readRequiredText(input.adapterId, 'missing-adapter-id', issues);
  const adapterVersion = readRequiredText(input.adapterVersion, 'missing-adapter-version', issues);
  const fingerprint = readContentFingerprint(provider, input.contentFingerprint, issues);
  const sourceUrl = readSourceUrl(
    provider,
    sourceConversationId,
    input.sourceUrl,
    fingerprint,
    issues,
  );
  const sourceTitle = readSourceTitle(input.sourceTitle, issues);
  const sourceMetadata = readSourceMetadata(input.sourceMetadata, issues);
  const adapterWarnings = readWarnings(input.warnings, issues);
  const timestampWarnings: CaptureWarning[] = [];
  const sourceCreatedAt = readConversationTime(input.sourceCreatedAt, timestampWarnings);
  const sourceUpdatedAt = readConversationTime(input.sourceUpdatedAt, timestampWarnings);
  const messages = readMessages(input.messages, issues, timestampWarnings);

  if (
    issues.length > 0 ||
    !provider ||
    !capturedAt ||
    !adapterId ||
    !adapterVersion ||
    !sourceUrl.ok ||
    !messages
  ) {
    return { ok: false, code: 'invalid-snapshot', issues: uniqueIssues(issues) };
  }

  const sourceKey = sourceKeyFor({
    sourceProvider: provider,
    ...(sourceConversationId !== undefined ? { sourceConversationId } : {}),
    ...(sourceUrl.url !== undefined ? { canonicalUrl: sourceUrl.url } : {}),
    ...(fingerprint.ok && fingerprint.fingerprint !== undefined
      ? { contentFingerprint: fingerprint.fingerprint }
      : {}),
  });
  if (!sourceKey) {
    const fallback: SnapshotIssueCode =
      provider === 'other'
        ? fingerprint.ok && fingerprint.fingerprint !== undefined
          ? 'invalid-source-url'
          : 'uncanonicalizable-url'
        : 'missing-conversation-id';
    return {
      ok: false,
      code: 'invalid-snapshot',
      issues: uniqueIssues([...issues, fallback]),
    };
  }

  const warnings = [...adapterWarnings, ...timestampWarnings];
  const snapshot: ValidatedCaptureSnapshot = {
    sourceProvider: provider,
    sourceKey,
    messages,
    capturedAt,
    adapterId,
    adapterVersion,
    warnings,
  };
  if (sourceUrl.url !== undefined) snapshot.sourceUrl = sourceUrl.url;
  if (sourceConversationId !== undefined) snapshot.sourceConversationId = sourceConversationId;
  if (sourceTitle !== undefined) snapshot.sourceTitle = sourceTitle;
  if (sourceCreatedAt !== undefined) snapshot.sourceCreatedAt = sourceCreatedAt;
  if (sourceUpdatedAt !== undefined) snapshot.sourceUpdatedAt = sourceUpdatedAt;
  if (sourceMetadata !== undefined) snapshot.sourceMetadata = sourceMetadata;
  return { ok: true, snapshot, warnings: timestampWarnings };
}

function readProvider(value: unknown, issues: SnapshotIssueCode[]): SourceProvider | undefined {
  if (isSourceProvider(value)) {
    return value;
  }
  issues.push('invalid-provider');
  return undefined;
}

function readConversationId(
  provider: SourceProvider | undefined,
  value: unknown,
  issues: SnapshotIssueCode[],
): string | undefined {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (provider !== undefined && provider !== 'other' && trimmed.length === 0) {
    issues.push('missing-conversation-id');
    return undefined;
  }
  if (trimmed.length > MAX_FIELD_CHARS) {
    issues.push('field-too-long');
    return undefined;
  }
  return trimmed.length > 0 ? trimmed : undefined;
}

function readCapturedAt(value: unknown, issues: SnapshotIssueCode[]): string | undefined {
  if (typeof value !== 'string' || value.length === 0) {
    issues.push('missing-captured-at');
    return undefined;
  }
  if (!isUtcTimestamp(value)) {
    issues.push('invalid-captured-at');
    return undefined;
  }
  return value;
}

function readRequiredText(
  value: unknown,
  issue: 'missing-adapter-id' | 'missing-adapter-version',
  issues: SnapshotIssueCode[],
): string | undefined {
  if (typeof value !== 'string' || value.trim().length === 0) {
    issues.push(issue);
    return undefined;
  }
  const trimmed = value.trim();
  if (trimmed.length > MAX_FIELD_CHARS) {
    issues.push('field-too-long');
    return undefined;
  }
  return trimmed;
}

function readContentFingerprint(
  provider: SourceProvider | undefined,
  value: unknown,
  issues: SnapshotIssueCode[],
): { ok: true; fingerprint?: string } | { ok: false } {
  if (value === undefined) return { ok: true };
  if (provider === 'other' && typeof value === 'string' && MARKDOWN_FINGERPRINT.test(value)) {
    return { ok: true, fingerprint: value };
  }
  issues.push('invalid-content-fingerprint');
  return { ok: false };
}

function readSourceUrl(
  provider: SourceProvider | undefined,
  conversationId: string | undefined,
  value: unknown,
  fingerprint: { ok: true; fingerprint?: string } | { ok: false },
  issues: SnapshotIssueCode[],
): { ok: true; url?: string } | { ok: false } {
  if (value === undefined && provider === 'chatgpt' && conversationId !== undefined) {
    return { ok: true };
  }
  if (
    value === undefined &&
    provider === 'other' &&
    fingerprint.ok &&
    fingerprint.fingerprint !== undefined
  ) {
    return { ok: true };
  }
  if (value === undefined && provider === 'other' && !fingerprint.ok) {
    return { ok: false };
  }
  if (typeof value !== 'string') {
    issues.push('invalid-source-url');
    if (provider === 'other') issues.push('uncanonicalizable-url');
    return { ok: false };
  }
  if (value.length > MAX_URL_CHARS) {
    issues.push('field-too-long');
    return { ok: false };
  }
  const canonical = canonicalUrl(value);
  if (!canonical) {
    issues.push('invalid-source-url');
    if (provider === 'other') issues.push('uncanonicalizable-url');
    return { ok: false };
  }
  if (canonical.length > MAX_URL_CHARS) {
    issues.push('field-too-long');
    return { ok: false };
  }
  return { ok: true, url: canonical };
}

function readConversationTime(value: unknown, warnings: CaptureWarning[]): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value === 'string' && isUtcTimestamp(value)) return value;
  warnings.push({
    code: 'invalid-source-timestamp',
    message: 'Dropped an unparseable source timestamp.',
  });
  return undefined;
}

function readSourceTitle(value: unknown, issues: SnapshotIssueCode[]): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'string') {
    issues.push('invalid-source-title');
    return undefined;
  }
  if (value.length > MAX_FIELD_CHARS) {
    issues.push('field-too-long');
    return undefined;
  }
  return value.trim().length > 0 ? value : undefined;
}

function readWarnings(value: unknown, issues: SnapshotIssueCode[]): CaptureWarning[] {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value) || value.length > MAX_WARNINGS) {
    issues.push('invalid-warnings');
    return [];
  }
  const warnings: CaptureWarning[] = [];
  for (const warning of value) {
    if (
      !isRecord(warning) ||
      typeof warning.code !== 'string' ||
      typeof warning.message !== 'string'
    ) {
      continue;
    }
    if (warning.code.length > MAX_FIELD_CHARS || warning.message.length > MAX_FIELD_CHARS) {
      issues.push('invalid-warnings');
      return [];
    }
    warnings.push({ code: warning.code, message: warning.message });
  }
  return warnings;
}

function readMessages(
  value: unknown,
  issues: SnapshotIssueCode[],
  timestampWarnings: CaptureWarning[],
): CaptureSnapshotMessage[] | undefined {
  if (!Array.isArray(value)) {
    issues.push('missing-messages');
    return undefined;
  }
  if (value.length === 0) {
    issues.push('empty-messages');
    return undefined;
  }
  if (value.length > MAX_CAPTURE_MESSAGES) {
    issues.push('too-many-messages');
    return undefined;
  }

  const messages: CaptureSnapshotMessage[] = [];
  for (const entry of value) {
    const message = readMessage(entry, issues, timestampWarnings);
    if (message) messages.push(message);
  }
  return messages;
}

function readMessage(
  value: unknown,
  issues: SnapshotIssueCode[],
  timestampWarnings: CaptureWarning[],
): CaptureSnapshotMessage | undefined {
  if (!isRecord(value)) {
    issues.push('invalid-message');
    return undefined;
  }
  readMetadataSize(value.sourceMetadata, issues);

  let role: MessageRole | undefined;
  if (isMessageRole(value.role)) {
    role = value.role;
  } else {
    issues.push('invalid-role');
  }

  const content = readBlocks(value.content, issues);
  if (!role || !content) {
    return undefined;
  }

  const message: CaptureSnapshotMessage = { role, content };
  if (typeof value.sourceMessageId === 'string' && value.sourceMessageId.trim().length > 0) {
    const sourceMessageId = value.sourceMessageId.trim();
    if (sourceMessageId.length > MAX_FIELD_CHARS) {
      issues.push('field-too-long');
      return undefined;
    }
    message.sourceMessageId = sourceMessageId;
  } else if (value.sourceMessageId !== undefined && typeof value.sourceMessageId !== 'string') {
    issues.push('invalid-message');
  }

  if (value.sourceCreatedAt !== undefined) {
    if (typeof value.sourceCreatedAt === 'string' && isUtcTimestamp(value.sourceCreatedAt)) {
      message.sourceCreatedAt = value.sourceCreatedAt;
    } else {
      timestampWarnings.push({
        code: 'invalid-source-timestamp',
        message: 'Dropped an unparseable source timestamp.',
      });
    }
  }

  if (value.isPartial === true) {
    message.isPartial = true;
  } else if (value.isPartial !== undefined && value.isPartial !== false) {
    issues.push('invalid-message');
  }
  return message;
}

const DEFAULT_BLOCK_LIMITS: ContentBlockReadLimits = {
  maxBlocks: MAX_BLOCKS_PER_MESSAGE,
  maxTextChars: MAX_TEXT_CHARS,
  maxFieldChars: MAX_FIELD_CHARS,
  maxUrlChars: MAX_URL_CHARS,
};

const BLOCK_FIELDS: Readonly<Record<ContentBlock['type'], readonly string[]>> = {
  text: ['type', 'text'],
  code: ['type', 'text', 'language'],
  math: ['type', 'text', 'displayMode'],
  'attachment-ref': ['type', 'label', 'kind', 'url', 'mediaType', 'sha256'],
  unsupported: ['type', 'label', 'text'],
};

function readBlocks(value: unknown, issues: SnapshotIssueCode[]): ContentBlock[] | undefined {
  return readContentBlocks(value, (code) => {
    reportSnapshotBlock(code, issues);
  });
}

function reportSnapshotBlock(code: ContentBlockIssueCode, issues: SnapshotIssueCode[]): void {
  switch (code) {
    case 'missing-blocks':
    case 'too-many-blocks':
    case 'unknown-block-type':
    case 'invalid-block':
    case 'text-too-long':
    case 'field-too-long':
      issues.push(code);
      return;
    case 'unknown-field':
      return;
  }
}

export function readContentBlocks(
  value: unknown,
  report: (code: ContentBlockIssueCode) => void,
  options?: ReadContentBlocksOptions,
): ContentBlock[] | undefined {
  const limits = options?.limits ?? DEFAULT_BLOCK_LIMITS;
  const closedKeys = options?.closedKeys === true;
  const requireCanonicalAttachmentUrl = options?.requireCanonicalAttachmentUrl === true;
  if (!Array.isArray(value) || value.length === 0) {
    report('missing-blocks');
    return undefined;
  }
  if (value.length > limits.maxBlocks) {
    report('too-many-blocks');
    return undefined;
  }
  const blocks: ContentBlock[] = [];
  for (const entry of value) {
    const block = readBlock(entry, report, limits, closedKeys, requireCanonicalAttachmentUrl);
    if (block) blocks.push(block);
  }
  return blocks.length === value.length ? blocks : undefined;
}

function readBlock(
  value: unknown,
  report: (code: ContentBlockIssueCode) => void,
  limits: ContentBlockReadLimits,
  closedKeys: boolean,
  requireCanonicalAttachmentUrl: boolean,
): ContentBlock | undefined {
  if (!isRecord(value) || typeof value.type !== 'string') {
    report('unknown-block-type');
    return undefined;
  }
  if (closedKeys) {
    reportDisallowedBlockKeys(value, report);
  }
  switch (value.type) {
    case 'text':
      return readTextLike(value, report, limits, 'text');
    case 'code':
      return readCodeBlock(value, report, limits, requireCanonicalAttachmentUrl);
    case 'math':
      return readMathBlock(value, report, limits);
    case 'attachment-ref':
      return readAttachmentBlock(value, report, limits, requireCanonicalAttachmentUrl);
    case 'unsupported':
      return readUnsupportedBlock(value, report, limits, requireCanonicalAttachmentUrl);
    default:
      report('unknown-block-type');
      return undefined;
  }
}

function reportDisallowedBlockKeys(
  value: Record<string, unknown>,
  report: (code: ContentBlockIssueCode) => void,
): void {
  if (typeof value.type !== 'string' || !isBlockType(value.type)) return;
  const allowed = BLOCK_FIELDS[value.type];
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) report('unknown-field');
  }
}

function isBlockType(type: string): type is ContentBlock['type'] {
  return Object.hasOwn(BLOCK_FIELDS, type);
}

function readTextLike(
  value: Record<string, unknown>,
  report: (code: ContentBlockIssueCode) => void,
  limits: ContentBlockReadLimits,
  type: 'text',
): ContentBlock | undefined {
  if (typeof value.text !== 'string') {
    report('invalid-block');
    return undefined;
  }
  if (value.text.length > limits.maxTextChars) {
    report('text-too-long');
    return undefined;
  }
  return { type, text: value.text };
}

function readCodeBlock(
  value: Record<string, unknown>,
  report: (code: ContentBlockIssueCode) => void,
  limits: ContentBlockReadLimits,
  requireCanonicalAttachmentUrl: boolean,
): ContentBlock | undefined {
  if (typeof value.text !== 'string') {
    report('invalid-block');
    return undefined;
  }
  if (value.text.length > limits.maxTextChars) {
    report('text-too-long');
    return undefined;
  }
  const block: ContentBlock = { type: 'code', text: value.text };
  if (
    !assignOptionalString(
      block,
      'language',
      value.language,
      report,
      limits,
      requireCanonicalAttachmentUrl,
    )
  ) {
    return undefined;
  }
  return block;
}

function readMathBlock(
  value: Record<string, unknown>,
  report: (code: ContentBlockIssueCode) => void,
  limits: ContentBlockReadLimits,
): ContentBlock | undefined {
  if (typeof value.text !== 'string') {
    report('invalid-block');
    return undefined;
  }
  if (value.text.length > limits.maxTextChars) {
    report('text-too-long');
    return undefined;
  }
  const block: ContentBlock = { type: 'math', text: value.text };
  if (value.displayMode !== undefined) {
    if (value.displayMode !== 'inline' && value.displayMode !== 'block') {
      report('invalid-block');
      return undefined;
    }
    block.displayMode = value.displayMode;
  }
  return block;
}

function readAttachmentBlock(
  value: Record<string, unknown>,
  report: (code: ContentBlockIssueCode) => void,
  limits: ContentBlockReadLimits,
  requireCanonicalAttachmentUrl: boolean,
): ContentBlock | undefined {
  if (typeof value.label !== 'string') {
    report('invalid-block');
    return undefined;
  }
  if (value.label.length > limits.maxTextChars) {
    report('text-too-long');
    return undefined;
  }
  const block: ContentBlock = { type: 'attachment-ref', label: value.label };
  if (
    !assignOptionalString(block, 'url', value.url, report, limits, requireCanonicalAttachmentUrl)
  ) {
    return undefined;
  }
  if (
    !assignOptionalString(
      block,
      'mediaType',
      value.mediaType,
      report,
      limits,
      requireCanonicalAttachmentUrl,
    )
  ) {
    return undefined;
  }
  if (!assignAttachmentKind(block, value.kind, report)) return undefined;
  if (!assignAttachmentSha256(block, value.sha256, report)) return undefined;
  return block;
}

const SHA256_HEX = /^[0-9a-f]{64}$/u;
const ATTACHMENT_KIND_SET = new Set<string>(ATTACHMENT_KINDS);

function assignAttachmentKind(
  block: Extract<ContentBlock, { type: 'attachment-ref' }>,
  value: unknown,
  report: (code: ContentBlockIssueCode) => void,
): boolean {
  if (value === undefined) return true;
  if (typeof value !== 'string' || !isAttachmentKind(value)) {
    report('invalid-block');
    return false;
  }
  block.kind = value;
  return true;
}

function assignAttachmentSha256(
  block: Extract<ContentBlock, { type: 'attachment-ref' }>,
  value: unknown,
  report: (code: ContentBlockIssueCode) => void,
): boolean {
  if (value === undefined) return true;
  if (typeof value !== 'string' || !SHA256_HEX.test(value)) {
    report('invalid-block');
    return false;
  }
  block.sha256 = value;
  return true;
}

function isAttachmentKind(value: string): value is AttachmentKind {
  return ATTACHMENT_KIND_SET.has(value);
}

function readUnsupportedBlock(
  value: Record<string, unknown>,
  report: (code: ContentBlockIssueCode) => void,
  limits: ContentBlockReadLimits,
  requireCanonicalAttachmentUrl: boolean,
): ContentBlock | undefined {
  if (typeof value.label !== 'string') {
    report('invalid-block');
    return undefined;
  }
  if (value.label.length > limits.maxTextChars) {
    report('text-too-long');
    return undefined;
  }
  const block: ContentBlock = { type: 'unsupported', label: value.label };
  if (
    !assignOptionalString(block, 'text', value.text, report, limits, requireCanonicalAttachmentUrl)
  ) {
    return undefined;
  }
  return block;
}

type OptionalBlockField = 'url' | 'mediaType' | 'text' | 'language';

function optionalBlockLimit(
  key: OptionalBlockField,
  limits: ContentBlockReadLimits,
): { max: number; issue: 'text-too-long' | 'field-too-long' } {
  switch (key) {
    case 'url':
      return { max: limits.maxUrlChars, issue: 'field-too-long' };
    case 'mediaType':
    case 'language':
      return { max: limits.maxFieldChars, issue: 'field-too-long' };
    case 'text':
      return { max: limits.maxTextChars, issue: 'text-too-long' };
  }
}

function assignOptionalString(
  block: ContentBlock,
  key: OptionalBlockField,
  value: unknown,
  report: (code: ContentBlockIssueCode) => void,
  limits: ContentBlockReadLimits,
  requireCanonicalAttachmentUrl: boolean,
): boolean {
  if (value === undefined) {
    return true;
  }
  if (typeof value !== 'string') {
    report('invalid-block');
    return false;
  }
  const limit = optionalBlockLimit(key, limits);
  if (value.length > limit.max) {
    report(limit.issue);
    return false;
  }
  if (key === 'url' && block.type === 'attachment-ref') {
    const url = attachmentUrl(value, limits.maxUrlChars);
    if (url === undefined || (requireCanonicalAttachmentUrl && url !== value)) {
      report('invalid-block');
      return false;
    }
    block.url = url;
  }
  if (key === 'mediaType' && block.type === 'attachment-ref') block.mediaType = value;
  if (key === 'text' && block.type === 'unsupported') block.text = value;
  if (key === 'language' && block.type === 'code') block.language = value;
  return true;
}

/** http(s) URL with credentials removed. Hash, query, and trailing slash stay. */
export function attachmentUrl(value: string, maxChars = MAX_URL_CHARS): string | undefined {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return undefined;
  }
  url.username = '';
  url.password = '';
  const serialized = url.toString();
  return serialized.length > maxChars ? undefined : serialized;
}

function readSourceMetadata(
  value: unknown,
  issues: SnapshotIssueCode[],
): Record<string, unknown> | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value)) {
    issues.push('invalid-source-metadata');
    return undefined;
  }
  const serialized = serializedMetadata(value, issues);
  if (serialized === undefined) return undefined;
  try {
    const parsed: unknown = JSON.parse(serialized);
    if (!isRecord(parsed)) {
      issues.push('invalid-source-metadata');
      return undefined;
    }
    return parsed;
  } catch {
    issues.push('source-metadata-too-large');
    return undefined;
  }
}

function readMetadataSize(value: unknown, issues: SnapshotIssueCode[]): void {
  if (value === undefined) return;
  serializedMetadata(value, issues);
}

function serializedMetadata(value: unknown, issues: SnapshotIssueCode[]): string | undefined {
  let serialized: string;
  try {
    const json = JSON.stringify(value);
    if (typeof json !== 'string') {
      issues.push('source-metadata-too-large');
      return undefined;
    }
    serialized = json;
  } catch {
    issues.push('source-metadata-too-large');
    return undefined;
  }
  if (serialized.length > MAX_SOURCE_METADATA_CHARS) {
    issues.push('source-metadata-too-large');
    return undefined;
  }
  return serialized;
}

function uniqueIssues(issues: SnapshotIssueCode[]): SnapshotIssueCode[] {
  return [...new Set(issues)];
}

function isMessageRole(value: unknown): value is MessageRole {
  return typeof value === 'string' && MESSAGE_ROLES.has(value);
}

export function isUtcTimestamp(value: string): boolean {
  return UTC_MILLIS.test(value) && new Date(value).toISOString() === value;
}

function isSourceProvider(value: unknown): value is SourceProvider {
  return SOURCE_PROVIDERS.some((provider) => provider === value);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
