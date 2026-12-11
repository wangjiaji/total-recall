import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { attachmentPayloadIssue } from '../../../src/domain/attachment.ts';
import { MAX_ATTACHMENT_BYTES, MAX_CAPTURE_ATTACHMENT_BYTES } from '../../../src/domain/limits.ts';

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

const png = new Uint8Array([1, 2, 3, 4]);

describe('attachmentPayloadIssue', () => {
  it('accepts an allowlisted payload whose sha256 matches the bytes', async () => {
    expect(
      await attachmentPayloadIssue({
        mediaType: 'image/png',
        bytes: png,
        sha256: sha256(png),
        captureBytes: png.byteLength,
      }),
    ).toBeUndefined();
  });

  it('rejects a disallowed media type', async () => {
    expect(
      await attachmentPayloadIssue({
        mediaType: 'text/html',
        bytes: png,
        sha256: sha256(png),
        captureBytes: png.byteLength,
      }),
    ).toBe('attachment-type-not-allowed');
  });

  it('rejects an oversized attachment and an oversized capture', async () => {
    const hash = sha256(png);
    expect(
      await attachmentPayloadIssue({
        mediaType: 'application/pdf',
        bytes: png,
        sha256: hash,
        captureBytes: MAX_CAPTURE_ATTACHMENT_BYTES + 1,
      }),
    ).toBe('attachment-too-large');
    const oversized = new Uint8Array(MAX_ATTACHMENT_BYTES + 1);
    expect(
      await attachmentPayloadIssue({
        mediaType: 'image/png',
        bytes: oversized,
        sha256: sha256(oversized),
        captureBytes: oversized.byteLength,
      }),
    ).toBe('attachment-too-large');
  });

  it('rejects a sha256 that does not match the bytes', async () => {
    expect(
      await attachmentPayloadIssue({
        mediaType: 'image/webp',
        bytes: png,
        sha256: 'a'.repeat(64),
        captureBytes: png.byteLength,
      }),
    ).toBe('sha256-mismatch');
  });
});
