import { canonicalUrl } from '../domain/source-key.ts';
import {
  MAX_ARCHIVE_BYTES,
  MAX_ARCHIVE_CONVERSATIONS,
  MAX_ARCHIVE_MESSAGES,
  MAX_BLOCKS_PER_MESSAGE,
  MAX_CAPTURE_MESSAGES,
  MAX_FIELD_CHARS,
  MAX_SOURCE_METADATA_CHARS,
  MAX_TEXT_CHARS,
  MAX_URL_CHARS,
  MAX_WARNINGS,
} from '../domain/limits.ts';
import {
  isRecord,
  isUtcTimestamp,
  validateCaptureSnapshot,
  type CaptureWarning,
  type SnapshotIssueCode,
  type ValidatedCaptureSnapshot,
} from '../domain/snapshot.ts';
import type { ContentBlock, MessageRole } from '../domain/types.ts';

export interface ChatGptExportLimits {
  maxArchiveBytes: number;
  maxConversations: number;
  maxMessages: number;
  maxCaptureMessages: number;
  maxBlocksPerMessage: number;
  maxTextChars: number;
  maxFieldChars: number;
  maxSourceMetadataChars: number;
  maxWarnings: number;
  maxUrlChars: number;
}

export const DEFAULT_CHATGPT_EXPORT_LIMITS: ChatGptExportLimits = {
  maxArchiveBytes: MAX_ARCHIVE_BYTES,
  maxConversations: MAX_ARCHIVE_CONVERSATIONS,
  maxMessages: MAX_ARCHIVE_MESSAGES,
  maxCaptureMessages: MAX_CAPTURE_MESSAGES,
  maxBlocksPerMessage: MAX_BLOCKS_PER_MESSAGE,
  maxTextChars: MAX_TEXT_CHARS,
  maxFieldChars: MAX_FIELD_CHARS,
  maxSourceMetadataChars: MAX_SOURCE_METADATA_CHARS,
  maxWarnings: MAX_WARNINGS,
  maxUrlChars: MAX_URL_CHARS,
};

export type ChatGptParseIssueCode = 'invalid-json' | 'not-an-array' | 'empty-file' | 'too-large';

export interface ChatGptParseIssue {
  code: ChatGptParseIssueCode;
  message: string;
}

export interface ChatGptSkippedRecord {
  recordIndex: number;
  code: string;
  issues?: SnapshotIssueCode[];
  title?: string;
}

export interface ChatGptParsedConversation {
  recordIndex: number;
  snapshot: ValidatedCaptureSnapshot;
  warnings: CaptureWarning[];
}

export interface ChatGptExportParseResult {
  valid: boolean;
  conversations: ChatGptParsedConversation[];
  skipped: ChatGptSkippedRecord[];
  warnings: CaptureWarning[];
  warningsTruncated: boolean;
  parseErrors: ChatGptParseIssue[];
}

export interface ParseChatGptExportOptions {
  now: () => string;
  limits?: Partial<ChatGptExportLimits>;
  yieldNow?: () => Promise<void>;
}

const PARSE_ISSUE_TEXT: Record<ChatGptParseIssueCode, string> = {
  'invalid-json': 'The file is not valid JSON.',
  'not-an-array': 'The file is not a list of conversations.',
  'empty-file': 'The file has no conversations.',
  'too-large': 'The file is larger than the archive limit.',
};

const FILE_CAP_TEXT = {
  'conversation-cap':
    'Later conversations were skipped because the file is over the conversation limit.',
  'message-cap': 'Later conversations were skipped because the file is over the message limit.',
} as const;

const POINTER_LABELS: Readonly<Record<string, string>> = {
  image_asset_pointer: 'Image',
  audio_asset_pointer: 'Audio',
  video_container_asset_pointer: 'Video',
};

const CONTEXT_ROLES = new Set(['user_editable_context', 'model_editable_context']);

type FileCapCode = keyof typeof FILE_CAP_TEXT;

interface WarningCounts {
  context: number;
  hidden: number;
  unsupportedContent: number;
  unknownRole: number;
  empty: number;
  unsupportedPart: number;
  attachment: number;
  invalidTime: number;
}

interface BuiltConversation {
  snapshot: Record<string, unknown>;
  warnings: CaptureWarning[];
  sourceId: string;
  messageCount: number;
  title?: string;
}

type BuildResult =
  { ok: true; built: BuiltConversation } | { ok: false; code: string; title?: string };

export async function parseChatGptExport(
  text: string,
  options: ParseChatGptExportOptions,
): Promise<ChatGptExportParseResult> {
  const limits = { ...DEFAULT_CHATGPT_EXPORT_LIMITS, ...options.limits };
  const yieldNow = options.yieldNow ?? (async () => {});
  if (utf8Size(text) > limits.maxArchiveBytes) {
    return invalidFile('too-large');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return invalidFile('invalid-json');
  }
  if (!Array.isArray(parsed)) return invalidFile('not-an-array');
  if (parsed.length === 0) return invalidFile('empty-file');

  const capturedAt = options.now();
  const conversations: ChatGptParsedConversation[] = [];
  const skipped: ChatGptSkippedRecord[] = [];
  const warnings: CaptureWarning[] = [];
  let warningsTruncated = false;
  let messageTotal = 0;
  let capCode: FileCapCode | undefined;
  const seen = new Set<string>();

  for (let recordIndex = 0; recordIndex < parsed.length; recordIndex += 1) {
    const outcome = convertRecord(parsed[recordIndex], {
      capturedAt,
      limits,
      seen,
      capCode,
      keptConversations: conversations.length,
      messageTotal,
    });
    if (outcome.warning !== undefined && warnings.length < limits.maxWarnings) {
      warnings.push(outcome.warning);
    } else if (outcome.warning !== undefined) {
      warningsTruncated = true;
    }
    if (outcome.capCode !== undefined) capCode = outcome.capCode;
    if (outcome.truncated) warningsTruncated = true;
    if (outcome.kept) {
      seen.add(outcome.kept.snapshot.sourceConversationId ?? '');
      messageTotal += outcome.kept.snapshot.messages.length;
      conversations.push({
        recordIndex,
        snapshot: outcome.kept.snapshot,
        warnings: outcome.kept.warnings,
      });
    } else if (outcome.skip !== undefined) {
      skipped.push({ recordIndex, ...outcome.skip });
    }
    await yieldNow();
  }

  return {
    valid: true,
    conversations,
    skipped,
    warnings,
    warningsTruncated,
    parseErrors: [],
  };
}

function invalidFile(code: ChatGptParseIssueCode): ChatGptExportParseResult {
  return {
    valid: false,
    conversations: [],
    skipped: [],
    warnings: [],
    warningsTruncated: false,
    parseErrors: [{ code, message: PARSE_ISSUE_TEXT[code] }],
  };
}

function utf8Size(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

interface ConvertInput {
  capturedAt: string;
  limits: ChatGptExportLimits;
  seen: Set<string>;
  capCode: FileCapCode | undefined;
  keptConversations: number;
  messageTotal: number;
}

interface ConvertOutcome {
  kept?: { snapshot: ValidatedCaptureSnapshot; warnings: CaptureWarning[] };
  skip?: { code: string; issues?: SnapshotIssueCode[]; title?: string };
  warning?: CaptureWarning;
  capCode?: FileCapCode;
  truncated?: boolean;
}

function convertRecord(value: unknown, input: ConvertInput): ConvertOutcome {
  if (!isRecord(value)) return { skip: { code: 'invalid-conversation' } };
  const title = readTitle(value.title, input.limits.maxFieldChars);
  const identity = readIdentity(value);
  const sourceId = identity.id;
  if (sourceId === undefined) {
    return { skip: title === undefined ? { code: 'missing-id' } : { code: 'missing-id', title } };
  }
  if (input.seen.has(sourceId)) {
    return {
      skip:
        title === undefined
          ? { code: 'duplicate-source-id' }
          : { code: 'duplicate-source-id', title },
    };
  }
  if (input.capCode !== undefined) {
    return {
      skip: title === undefined ? { code: input.capCode } : { code: input.capCode, title },
    };
  }

  const built = buildConversation(
    value,
    { id: sourceId, mismatch: identity.mismatch },
    title,
    input.capturedAt,
    input.limits,
  );
  if (!built.ok) {
    return {
      skip:
        built.title === undefined ? { code: built.code } : { code: built.code, title: built.title },
    };
  }

  const cap = fileCap(input, built.built.messageCount);
  if (cap !== undefined) {
    return {
      capCode: cap,
      warning: { code: cap, message: FILE_CAP_TEXT[cap] },
      skip:
        built.built.title === undefined ? { code: cap } : { code: cap, title: built.built.title },
    };
  }

  const capped = capList(built.built.warnings, input.limits.maxWarnings);
  const validated = validateCaptureSnapshot({ ...built.built.snapshot, warnings: capped.warnings });
  if (!validated.ok) {
    return {
      skip: {
        code: 'invalid-snapshot',
        issues: validated.issues,
        ...(built.built.title !== undefined ? { title: built.built.title } : {}),
      },
      ...(capped.truncated ? { truncated: true } : {}),
    };
  }
  return {
    kept: { snapshot: validated.snapshot, warnings: validated.snapshot.warnings },
    ...(capped.truncated ? { truncated: true } : {}),
  };
}

function fileCap(input: ConvertInput, messageCount: number): FileCapCode | undefined {
  if (input.keptConversations >= input.limits.maxConversations) return 'conversation-cap';
  if (input.messageTotal + messageCount > input.limits.maxMessages) return 'message-cap';
  return undefined;
}

function readIdentity(record: Record<string, unknown>): { id?: string; mismatch: boolean } {
  const conversationId = nonEmpty(record.conversation_id);
  const id = nonEmpty(record.id);
  if (conversationId !== undefined && id !== undefined && conversationId !== id) {
    return { id: conversationId, mismatch: true };
  }
  if (conversationId !== undefined) return { id: conversationId, mismatch: false };
  if (id !== undefined) return { id, mismatch: false };
  return { mismatch: false };
}

function readTitle(value: unknown, maxFieldChars: number): string | undefined {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > maxFieldChars) {
    return undefined;
  }
  return value;
}

function buildConversation(
  record: Record<string, unknown>,
  identity: { id: string; mismatch: boolean },
  title: string | undefined,
  capturedAt: string,
  limits: ChatGptExportLimits,
): BuildResult {
  const titleWarning =
    typeof record.title === 'string' && record.title.length > limits.maxFieldChars;
  const walked = walkChain(record.mapping, record.current_node);
  if (!walked.ok) {
    return title === undefined
      ? { ok: false, code: walked.code }
      : { ok: false, code: walked.code, title };
  }

  const counts: WarningCounts = {
    context: 0,
    hidden: 0,
    unsupportedContent: 0,
    unknownRole: 0,
    empty: 0,
    unsupportedPart: 0,
    attachment: 0,
    invalidTime: 0,
  };
  const messages: Record<string, unknown>[] = [];
  for (const node of walked.chain) {
    const mapped = mapNode(node, counts, limits);
    if (mapped.kind === 'reject') {
      return title === undefined
        ? { ok: false, code: mapped.code }
        : { ok: false, code: mapped.code, title };
    }
    if (mapped.kind === 'message') messages.push(mapped.message);
  }
  if (messages.length === 0) {
    return title === undefined
      ? { ok: false, code: 'empty-messages' }
      : { ok: false, code: 'empty-messages', title };
  }
  if (messages.length > limits.maxCaptureMessages) {
    return title === undefined
      ? { ok: false, code: 'too-many-messages' }
      : { ok: false, code: 'too-many-messages', title };
  }

  const sourceUpdatedAt = readSourceFreshness(record, counts);
  const sourceCreatedAt = unixSeconds(record.create_time);
  if (record.create_time !== undefined && sourceCreatedAt === undefined) counts.invalidTime += 1;
  const metadata = readExportMetadata(record, limits);
  const warnings = aggregatedWarnings(
    record,
    identity.mismatch,
    titleWarning,
    walked.offChain,
    counts,
  );
  const snapshot: Record<string, unknown> = {
    sourceProvider: 'chatgpt',
    sourceConversationId: identity.id,
    messages,
    capturedAt,
    adapterId: 'chatgpt-export',
    adapterVersion: '1',
    warnings,
  };
  const sourceUrl = exportSourceUrl(identity.id, record, limits.maxUrlChars);
  if (!sourceUrl.ok) {
    return title === undefined
      ? { ok: false, code: 'invalid-conversation' }
      : { ok: false, code: 'invalid-conversation', title };
  }
  if (sourceUrl.url !== undefined) snapshot.sourceUrl = sourceUrl.url;
  if (title !== undefined) snapshot.sourceTitle = title;
  if (sourceCreatedAt !== undefined) snapshot.sourceCreatedAt = sourceCreatedAt;
  if (sourceUpdatedAt !== undefined) snapshot.sourceUpdatedAt = sourceUpdatedAt;
  if (metadata !== undefined) snapshot.sourceMetadata = metadata;
  return {
    ok: true,
    built: {
      snapshot,
      warnings,
      sourceId: identity.id,
      messageCount: messages.length,
      ...(title !== undefined ? { title } : {}),
    },
  };
}

function readSourceFreshness(
  record: Record<string, unknown>,
  counts: WarningCounts,
): string | undefined {
  if (record.update_time !== undefined) {
    const updated = unixSeconds(record.update_time);
    if (updated !== undefined) return updated;
    counts.invalidTime += 1;
  }
  return unixSeconds(record.create_time);
}

function exportSourceUrl(
  sourceId: string,
  record: Record<string, unknown>,
  maxUrlChars: number,
): { ok: true; url?: string } | { ok: false } {
  if (
    nonEmpty(record.gizmo_id) !== undefined ||
    nonEmpty(record.conversation_template_id) !== undefined
  ) {
    return { ok: true };
  }
  let encoded: string;
  try {
    encoded = encodeURIComponent(sourceId);
  } catch (error) {
    if (error instanceof URIError) return { ok: false };
    throw error;
  }
  const canonical = canonicalUrl(`https://chatgpt.com/c/${encoded}`);
  if (canonical === undefined || canonical.length > maxUrlChars) return { ok: true };
  return { ok: true, url: canonical };
}

function readExportMetadata(
  record: Record<string, unknown>,
  limits: ChatGptExportLimits,
): Record<string, unknown> | undefined {
  const metadata: Record<string, unknown> = {};
  const model = bounded(record.default_model_slug, limits.maxFieldChars);
  const gizmoId = bounded(record.gizmo_id, limits.maxFieldChars);
  const templateId = bounded(record.conversation_template_id, limits.maxFieldChars);
  if (model !== undefined) metadata.model = model;
  if (gizmoId !== undefined) metadata.gizmoId = gizmoId;
  if (templateId !== undefined) metadata.templateId = templateId;
  if (Object.keys(metadata).length === 0) return undefined;
  const serialized = JSON.stringify(metadata);
  if (serialized.length > limits.maxSourceMetadataChars) return undefined;
  return metadata;
}

interface WalkNode {
  id: string;
  node: Record<string, unknown>;
}

type WalkResult =
  | { ok: true; chain: WalkNode[]; offChain: number }
  | { ok: false; code: 'missing-current-node' | 'broken-parent' | 'cycle' };

function walkChain(mapping: unknown, currentNode: unknown): WalkResult {
  if (!isRecord(mapping)) return { ok: false, code: 'broken-parent' };
  if (typeof currentNode !== 'string' || currentNode.length === 0) {
    return { ok: false, code: 'missing-current-node' };
  }
  const chain: WalkNode[] = [];
  const seen = new Set<string>();
  let id = currentNode;
  for (;;) {
    if (seen.has(id)) return { ok: false, code: 'cycle' };
    seen.add(id);
    const node = mapping[id];
    if (!isRecord(node)) return { ok: false, code: 'broken-parent' };
    chain.push({ id, node });
    const parent: unknown = node.parent;
    if (parent === null || parent === undefined) break;
    if (typeof parent !== 'string' || !Object.hasOwn(mapping, parent)) {
      return { ok: false, code: 'broken-parent' };
    }
    id = parent;
  }
  chain.reverse();
  let offChain = 0;
  for (const key of Object.keys(mapping)) {
    if (!seen.has(key)) offChain += 1;
  }
  return { ok: true, chain, offChain };
}

type NodeMap =
  | { kind: 'message'; message: Record<string, unknown> }
  | { kind: 'skip' }
  | { kind: 'reject'; code: 'too-many-blocks' | 'text-too-long' };

function mapNode(entry: WalkNode, counts: WarningCounts, limits: ChatGptExportLimits): NodeMap {
  const message = entry.node.message;
  if (message === null || message === undefined) return { kind: 'skip' };
  if (!isRecord(message)) {
    counts.unsupportedContent += 1;
    return { kind: 'skip' };
  }
  if (isHidden(message)) {
    counts.hidden += 1;
    return { kind: 'skip' };
  }
  const role = authorRole(message);
  if (role !== undefined && CONTEXT_ROLES.has(role)) {
    counts.context += 1;
    return { kind: 'skip' };
  }
  const content = mapContent(message.content, counts, limits);
  if (content.kind === 'reject') return content;
  if (content.kind === 'context') {
    counts.context += 1;
    return { kind: 'skip' };
  }
  if (content.kind === 'unsupported') {
    counts.unsupportedContent += 1;
    return { kind: 'skip' };
  }
  if (content.blocks.length === 0) {
    counts.empty += 1;
    return { kind: 'skip' };
  }
  const snapshotRole = passthroughRole(role);
  if (snapshotRole.unknown) counts.unknownRole += 1;
  const snapshot: Record<string, unknown> = { role: snapshotRole.role, content: content.blocks };
  const sourceMessageId = nonEmpty(message.id) ?? entry.id;
  if (sourceMessageId.length <= limits.maxFieldChars) snapshot.sourceMessageId = sourceMessageId;
  const createdAt = unixSeconds(message.create_time);
  if (message.create_time !== undefined && createdAt === undefined) counts.invalidTime += 1;
  if (createdAt !== undefined) snapshot.sourceCreatedAt = createdAt;
  if (message.status === 'in_progress') snapshot.isPartial = true;
  return { kind: 'message', message: snapshot };
}

function isHidden(message: Record<string, unknown>): boolean {
  const metadata = message.metadata;
  return isRecord(metadata) && metadata.is_visually_hidden_from_conversation === true;
}

function authorRole(message: Record<string, unknown>): string | undefined {
  if (!isRecord(message.author)) return undefined;
  return typeof message.author.role === 'string' ? message.author.role : undefined;
}

function passthroughRole(role: string | undefined): { role: MessageRole; unknown: boolean } {
  if (
    role === 'system' ||
    role === 'developer' ||
    role === 'user' ||
    role === 'assistant' ||
    role === 'tool'
  ) {
    return { role, unknown: false };
  }
  return { role: 'unknown', unknown: true };
}

type ContentMap =
  | { kind: 'blocks'; blocks: ContentBlock[] }
  | { kind: 'context' }
  | { kind: 'unsupported' }
  | { kind: 'reject'; code: 'too-many-blocks' | 'text-too-long' };

function mapContent(
  value: unknown,
  counts: WarningCounts,
  limits: ChatGptExportLimits,
): ContentMap {
  if (!isRecord(value) || typeof value.content_type !== 'string') return { kind: 'unsupported' };
  const contentType = value.content_type;
  if (CONTEXT_ROLES.has(contentType)) return { kind: 'context' };
  const pointer = pointerBlock(contentType);
  if (pointer !== undefined) {
    counts.attachment += 1;
    return { kind: 'blocks', blocks: [pointer] };
  }
  if (contentType === 'text' || contentType === 'multimodal_text') {
    return mapParts(value.parts, counts, limits);
  }
  if (contentType === 'code') return mapCode(value, limits);
  if (contentType === 'execution_output') return mapPlainText(value.text, limits);
  if (contentType === 'reasoning_recap') return mapPlainText(value.content, limits);
  return { kind: 'unsupported' };
}

function mapParts(value: unknown, counts: WarningCounts, limits: ChatGptExportLimits): ContentMap {
  if (!Array.isArray(value)) return { kind: 'blocks', blocks: [] };
  const blocks: ContentBlock[] = [];
  for (const part of value) {
    if (typeof part === 'string') {
      if (part.length === 0) continue;
      if (part.length > limits.maxTextChars) return { kind: 'reject', code: 'text-too-long' };
      blocks.push({ type: 'text', text: part });
    } else if (isRecord(part) && typeof part.content_type === 'string') {
      const pointer = pointerBlock(part.content_type);
      if (pointer === undefined) {
        counts.unsupportedPart += 1;
        continue;
      }
      counts.attachment += 1;
      blocks.push(pointer);
    } else {
      counts.unsupportedPart += 1;
      continue;
    }
    if (blocks.length > limits.maxBlocksPerMessage)
      return { kind: 'reject', code: 'too-many-blocks' };
  }
  return { kind: 'blocks', blocks };
}

function mapCode(value: Record<string, unknown>, limits: ChatGptExportLimits): ContentMap {
  if (typeof value.text !== 'string' || value.text.length === 0)
    return { kind: 'blocks', blocks: [] };
  if (value.text.length > limits.maxTextChars) return { kind: 'reject', code: 'text-too-long' };
  const block: ContentBlock = { type: 'code', text: value.text };
  if (
    typeof value.language === 'string' &&
    value.language.length > 0 &&
    value.language !== 'unknown' &&
    value.language.length <= limits.maxFieldChars
  ) {
    block.language = value.language;
  }
  return { kind: 'blocks', blocks: [block] };
}

function mapPlainText(value: unknown, limits: ChatGptExportLimits): ContentMap {
  if (typeof value !== 'string' || value.length === 0) return { kind: 'blocks', blocks: [] };
  if (value.length > limits.maxTextChars) return { kind: 'reject', code: 'text-too-long' };
  return { kind: 'blocks', blocks: [{ type: 'text', text: value }] };
}

function pointerBlock(contentType: string): ContentBlock | undefined {
  const label = POINTER_LABELS[contentType];
  if (label === undefined) return undefined;
  return { type: 'attachment-ref', label };
}

function aggregatedWarnings(
  record: Record<string, unknown>,
  mismatch: boolean,
  titleTooLong: boolean,
  offChain: number,
  counts: WarningCounts,
): CaptureWarning[] {
  const warnings: CaptureWarning[] = [];
  if (mismatch) {
    warnings.push({
      code: 'id-mismatch',
      message: 'conversation_id and id differ; conversation_id was kept.',
    });
  }
  if (record.is_archived === true) {
    warnings.push({
      code: 'archive-flag-ignored',
      message: 'The export archive flag was not applied.',
    });
  }
  if (titleTooLong) {
    warnings.push({
      code: 'title-too-long',
      message: 'The title was omitted because it is too long.',
    });
  }
  pushCount(
    warnings,
    'inactive-branch-skipped',
    offChain,
    'Skipped',
    'inactive branch node',
    'inactive branch nodes',
  );
  pushCount(
    warnings,
    'context-skipped',
    counts.context,
    'Skipped',
    'context message',
    'context messages',
  );
  pushCount(
    warnings,
    'hidden-message',
    counts.hidden,
    'Skipped',
    'hidden message',
    'hidden messages',
  );
  pushCount(
    warnings,
    'unsupported-content',
    counts.unsupportedContent,
    'Skipped',
    'unsupported message',
    'unsupported messages',
  );
  pushCount(
    warnings,
    'unknown-role',
    counts.unknownRole,
    'Stored',
    'message',
    'messages',
    ' with an unknown role',
  );
  pushCount(warnings, 'empty-message', counts.empty, 'Dropped', 'empty message', 'empty messages');
  pushCount(
    warnings,
    'unsupported-part',
    counts.unsupportedPart,
    'Skipped',
    'unsupported part',
    'unsupported parts',
  );
  pushCount(
    warnings,
    'attachment-omitted',
    counts.attachment,
    'Omitted',
    'attachment',
    'attachments',
  );
  pushCount(
    warnings,
    'invalid-source-timestamp',
    counts.invalidTime,
    'Dropped',
    'unparseable source timestamp',
    'unparseable source timestamps',
  );
  return warnings;
}

function pushCount(
  warnings: CaptureWarning[],
  code: string,
  count: number,
  verb: string,
  singular: string,
  plural: string,
  suffix = '',
): void {
  if (count <= 0) return;
  const noun = count === 1 ? singular : plural;
  warnings.push({ code, message: `${verb} ${String(count)} ${noun}${suffix}.` });
}

function capList(
  warnings: CaptureWarning[],
  max: number,
): { warnings: CaptureWarning[]; truncated: boolean } {
  if (warnings.length <= max) return { warnings, truncated: false };
  return { warnings: warnings.slice(0, max), truncated: true };
}

function unixSeconds(value: unknown): string | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  try {
    const iso = new Date(value * 1000).toISOString();
    return isUtcTimestamp(iso) ? iso : undefined;
  } catch {
    return undefined;
  }
}

function nonEmpty(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function bounded(value: unknown, maxFieldChars: number): string | undefined {
  const text = nonEmpty(value);
  if (text === undefined || text.length > maxFieldChars) return undefined;
  return text;
}
