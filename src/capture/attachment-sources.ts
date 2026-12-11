import type { CaptureWarning } from '../domain/snapshot.ts';
import type { AttachmentKind, ContentBlock } from '../domain/types.ts';

/**
 * Where the content script can read bytes. Kept off the snapshot so a signed
 * URL, blob URL, or data URL is never stored or sent to the background.
 */
export interface AttachmentByteSource {
  messageIndex: number;
  blockIndex: number;
  readUrl: string;
}

const READ_URLS = new WeakMap<object, string>();
const SOURCES = new WeakMap<object, readonly AttachmentByteSource[]>();

export const ATTACHMENT_WARNING_TEXT = {
  'attachment-unavailable': 'Attachment bytes were not stored.',
  'attachment-too-large': 'An attachment was larger than the capture limit.',
  'attachment-type-not-allowed': 'An attachment used a file type that is not stored.',
  'sha256-mismatch': 'An attachment did not match its checksum.',
} as const;

export type AttachmentWarningCode = keyof typeof ATTACHMENT_WARNING_TEXT;

export function attachmentWarning(code: AttachmentWarningCode): CaptureWarning {
  return { code, message: ATTACHMENT_WARNING_TEXT[code] };
}

export function attachmentReference(input: {
  label: string;
  kind: AttachmentKind;
  storedUrl?: string | undefined;
  readUrl?: string | undefined;
}): ContentBlock {
  const block: ContentBlock = {
    type: 'attachment-ref',
    label: input.label,
    kind: input.kind,
    ...(input.storedUrl !== undefined ? { url: input.storedUrl } : {}),
  };
  if (input.readUrl !== undefined) READ_URLS.set(block, input.readUrl);
  return block;
}

/** http(s), blob, or data URL the page already displayed. Userinfo is dropped. */
export function attachmentReadUrl(raw: string | null): string | undefined {
  if (raw === null) return undefined;
  const value = raw.trim();
  if (value.length === 0) return undefined;
  if (value.startsWith('blob:') || value.startsWith('data:')) return value;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
  if (url.username !== '' || url.password !== '') return undefined;
  return url.href;
}

export function blockHasReadUrl(block: object): boolean {
  return READ_URLS.has(block);
}

export function collectAttachmentSources(snapshot: {
  messages: readonly { content: readonly ContentBlock[] }[];
}): readonly AttachmentByteSource[] {
  const sources: AttachmentByteSource[] = [];
  snapshot.messages.forEach((message, messageIndex) => {
    message.content.forEach((block, blockIndex) => {
      const readUrl = READ_URLS.get(block);
      if (readUrl !== undefined) sources.push({ messageIndex, blockIndex, readUrl });
    });
  });
  SOURCES.set(snapshot, sources);
  return sources;
}

export function attachmentSourcesOf(snapshot: object): readonly AttachmentByteSource[] {
  return SOURCES.get(snapshot) ?? [];
}

export function snapshotMissesAttachmentBytes(snapshot: {
  messages: readonly { content: readonly ContentBlock[] }[];
}): boolean {
  return snapshot.messages.some((message) =>
    message.content.some((block) => block.type === 'attachment-ref' && !READ_URLS.has(block)),
  );
}

/** Records byte sources and warns once when a reference has nothing to read. */
export function finishAttachmentSnapshot<
  T extends {
    messages: readonly { content: readonly ContentBlock[] }[];
    warnings: CaptureWarning[];
  },
>(snapshot: T): T {
  if (
    snapshotMissesAttachmentBytes(snapshot) &&
    !snapshot.warnings.some((warning) => warning.code === 'attachment-unavailable')
  ) {
    snapshot.warnings.push(attachmentWarning('attachment-unavailable'));
  }
  collectAttachmentSources(snapshot);
  return snapshot;
}
