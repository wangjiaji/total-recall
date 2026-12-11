import { attachmentPayloadIssue } from '../domain/attachment.ts';
import { MAX_ATTACHMENT_BYTES, MAX_WARNINGS } from '../domain/limits.ts';
import type {
  CaptureSnapshot,
  CaptureWarning,
  ValidatedCaptureSnapshot,
} from '../domain/snapshot.ts';
import type { ContentBlock } from '../domain/types.ts';
import {
  attachmentSourcesOf,
  attachmentWarning,
  type AttachmentWarningCode,
} from './attachment-sources.ts';
import {
  base64ToBytes,
  bytesToBase64,
  sessionAttachmentReader,
  type AttachmentReader,
  type AttachmentReadHit,
} from './attachment-reader.ts';
import type { ExtractReply } from './messages.ts';

const MAX_BASE64_CHARS = 4 * Math.ceil(MAX_ATTACHMENT_BYTES / 3);

export interface AttachmentTransport {
  sha256: string;
  mediaType: string;
  label: string;
  byteSize: number;
  dataBase64: string;
}

export interface PreparedAttachment {
  sha256: string;
  mediaType: string;
  byteSize: number;
  label: string;
  data: Blob;
}

export interface PreparedCapture {
  snapshot: CaptureSnapshot;
  attachments: AttachmentTransport[];
}

export async function withAttachmentBytes(
  snapshot: CaptureSnapshot,
  reader: AttachmentReader = sessionAttachmentReader(),
): Promise<PreparedCapture> {
  const sources = attachmentSourcesOf(snapshot);
  if (sources.length === 0) return { snapshot, attachments: [] };
  const read = await reader.read(sources);
  return applyRead(snapshot, read.hits, read.misses);
}

export async function withExtractedAttachments(
  reply: ExtractReply,
  reader?: AttachmentReader,
): Promise<ExtractReply> {
  if (!reply.ok || !isCaptureSnapshot(reply.snapshot)) return reply;
  const prepared = await withAttachmentBytes(reply.snapshot, reader);
  if (prepared.attachments.length === 0) return { ok: true, snapshot: prepared.snapshot };
  return { ok: true, snapshot: prepared.snapshot, attachments: prepared.attachments };
}

/**
 * Recomputes each payload hash and drops a block hash whose bytes are missing
 * or do not match. Returns the blobs the upsert transaction should store.
 */
export async function acceptAttachmentTransports(
  snapshot: ValidatedCaptureSnapshot,
  transports: readonly unknown[] | undefined,
): Promise<{ snapshot: ValidatedCaptureSnapshot; attachments: PreparedAttachment[] }> {
  const accepted = await acceptPayloads(transports);
  const warnings = [...snapshot.warnings];
  const referenced = new Set<string>();
  const labels = new Map<string, string>();
  const messages = snapshot.messages.map((message) => {
    const content = message.content.map((block) => {
      if (block.type !== 'attachment-ref' || block.sha256 === undefined) return block;
      const payload = accepted.byHash.get(block.sha256);
      if (!payload) {
        pushWarning(warnings, accepted.issues.get(block.sha256) ?? 'attachment-unavailable');
        return stripHash(block);
      }
      referenced.add(payload.sha256);
      if (!labels.has(payload.sha256)) labels.set(payload.sha256, block.label);
      if (block.mediaType === payload.mediaType) return block;
      return { ...block, mediaType: payload.mediaType };
    });
    if (content.every((block, index) => block === message.content[index])) return message;
    return { ...message, content };
  });
  const attachments = [...accepted.byHash.values()]
    .filter((payload) => referenced.has(payload.sha256))
    .map((payload) => ({ ...payload, label: labels.get(payload.sha256) ?? payload.label }));
  return {
    snapshot: { ...snapshot, messages, warnings },
    attachments,
  };
}

async function acceptPayloads(transports: readonly unknown[] | undefined): Promise<{
  byHash: Map<string, PreparedAttachment>;
  issues: Map<string, AttachmentWarningCode>;
}> {
  const byHash = new Map<string, PreparedAttachment>();
  const issues = new Map<string, AttachmentWarningCode>();
  if (transports === undefined) return { byHash, issues };
  let used = 0;
  for (const entry of transports) {
    const parsed = parseTransport(entry);
    if (!parsed) continue;
    if (byHash.has(parsed.sha256)) continue;
    if (parsed.dataBase64.length > MAX_BASE64_CHARS) {
      issues.set(parsed.sha256, 'attachment-too-large');
      continue;
    }
    const bytes = base64ToBytes(parsed.dataBase64);
    if (bytes === undefined || bytes.byteLength !== parsed.byteSize) {
      issues.set(parsed.sha256, 'attachment-unavailable');
      continue;
    }
    const next = used + bytes.byteLength;
    const issue = await attachmentPayloadIssue({
      mediaType: parsed.mediaType,
      bytes,
      sha256: parsed.sha256,
      captureBytes: next,
    });
    if (issue !== undefined) {
      issues.set(parsed.sha256, issue);
      continue;
    }
    used = next;
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    byHash.set(parsed.sha256, {
      sha256: parsed.sha256,
      mediaType: parsed.mediaType,
      byteSize: bytes.byteLength,
      label: parsed.label,
      data: new Blob([copy], { type: parsed.mediaType }),
    });
  }
  return { byHash, issues };
}

function parseTransport(value: unknown): AttachmentTransport | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  if (
    !('sha256' in value) ||
    !('mediaType' in value) ||
    !('label' in value) ||
    !('byteSize' in value) ||
    !('dataBase64' in value)
  ) {
    return undefined;
  }
  const { sha256, mediaType, label, byteSize, dataBase64 } = value;
  if (typeof sha256 !== 'string' || typeof mediaType !== 'string' || typeof label !== 'string') {
    return undefined;
  }
  if (
    typeof dataBase64 !== 'string' ||
    typeof byteSize !== 'number' ||
    !Number.isInteger(byteSize)
  ) {
    return undefined;
  }
  if (byteSize < 0) return undefined;
  return { sha256, mediaType, label, byteSize, dataBase64 };
}

function applyRead(
  snapshot: CaptureSnapshot,
  hits: readonly AttachmentReadHit[],
  misses: readonly { messageIndex: number; blockIndex: number; code: AttachmentWarningCode }[],
): PreparedCapture {
  const byIndex = new Map<string, AttachmentReadHit>();
  for (const hit of hits) byIndex.set(`${String(hit.messageIndex)}:${String(hit.blockIndex)}`, hit);
  const missByIndex = new Map<string, AttachmentWarningCode>();
  for (const miss of misses) {
    missByIndex.set(`${String(miss.messageIndex)}:${String(miss.blockIndex)}`, miss.code);
  }
  const warnings = [...snapshot.warnings];
  const attachments: AttachmentTransport[] = [];
  const seen = new Set<string>();
  const messages = snapshot.messages.map((message, messageIndex) => ({
    ...message,
    content: message.content.map((block, blockIndex) => {
      if (block.type !== 'attachment-ref') return block;
      const key = `${String(messageIndex)}:${String(blockIndex)}`;
      const hit = byIndex.get(key);
      if (!hit) {
        const code = missByIndex.get(key);
        if (code !== undefined) pushWarning(warnings, code);
        return block;
      }
      if (!seen.has(hit.sha256)) {
        seen.add(hit.sha256);
        attachments.push({
          sha256: hit.sha256,
          mediaType: hit.mediaType,
          label: block.label,
          byteSize: hit.bytes.byteLength,
          dataBase64: bytesToBase64(hit.bytes),
        });
      }
      return { ...block, mediaType: hit.mediaType, sha256: hit.sha256 };
    }),
  }));
  return { snapshot: { ...snapshot, messages, warnings }, attachments };
}

function stripHash(block: Extract<ContentBlock, { type: 'attachment-ref' }>): ContentBlock {
  const next: ContentBlock = {
    type: 'attachment-ref',
    label: block.label,
    ...(block.kind !== undefined ? { kind: block.kind } : {}),
    ...(block.url !== undefined ? { url: block.url } : {}),
    ...(block.mediaType !== undefined ? { mediaType: block.mediaType } : {}),
  };
  return next;
}

function pushWarning(warnings: CaptureWarning[], code: AttachmentWarningCode): void {
  if (warnings.some((warning) => warning.code === code)) return;
  if (warnings.length >= MAX_WARNINGS) return;
  warnings.push(attachmentWarning(code));
}

function isCaptureSnapshot(value: unknown): value is CaptureSnapshot {
  return (
    typeof value === 'object' &&
    value !== null &&
    'messages' in value &&
    Array.isArray(value.messages) &&
    'warnings' in value &&
    Array.isArray(value.warnings)
  );
}
