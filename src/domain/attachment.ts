import {
  ATTACHMENT_MEDIA_TYPES,
  MAX_ATTACHMENT_BYTES,
  MAX_CAPTURE_ATTACHMENT_BYTES,
  type AttachmentMediaType,
} from './limits.ts';

const ATTACHMENT_MEDIA_TYPE_SET = new Set<string>(ATTACHMENT_MEDIA_TYPES);

export type AttachmentPayloadIssue =
  'attachment-too-large' | 'attachment-type-not-allowed' | 'sha256-mismatch';

export function isAttachmentMediaType(value: string): value is AttachmentMediaType {
  return ATTACHMENT_MEDIA_TYPE_SET.has(value);
}

/**
 * Checks stored-byte limits and that `sha256` is the SHA-256 of `bytes`.
 * `captureBytes` includes this attachment.
 */
/** Lowercase hex SHA-256. Copies `bytes` so a SharedArrayBuffer view can be hashed. */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest('SHA-256', copy);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function attachmentPayloadIssue(input: {
  mediaType: string;
  bytes: Uint8Array;
  sha256: string;
  captureBytes: number;
}): Promise<AttachmentPayloadIssue | undefined> {
  if (!isAttachmentMediaType(input.mediaType)) return 'attachment-type-not-allowed';
  if (
    input.bytes.byteLength > MAX_ATTACHMENT_BYTES ||
    input.captureBytes > MAX_CAPTURE_ATTACHMENT_BYTES
  ) {
    return 'attachment-too-large';
  }
  const actual = await sha256Hex(input.bytes);
  if (actual !== input.sha256) return 'sha256-mismatch';
  return undefined;
}
