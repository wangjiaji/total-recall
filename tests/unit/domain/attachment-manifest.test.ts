import { describe, expect, it } from 'vitest';
import { validateAttachmentManifest } from '../../../src/domain/attachment-manifest.ts';
import {
  MAX_ARCHIVE_ATTACHMENT_BYTES,
  MAX_ARCHIVE_ATTACHMENTS,
  MAX_ARCHIVE_BYTES,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENT_MANIFEST_BYTES,
  MAX_FIELD_CHARS,
  MAX_ZIP_BYTES,
} from '../../../src/domain/limits.ts';
import { archiveIssueSummary } from '../../../src/importers/archive-restore.ts';

const CONVERSATION_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const OTHER_CONVERSATION_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
const ATTACHMENT_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
const OTHER_ATTACHMENT_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2';
const SHA = 'ab'.repeat(32);
const OTHER_SHA = 'cd'.repeat(32);
const CAPTURED_AT = '2026-10-24T08:23:00.000Z';

function entry(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: ATTACHMENT_ID,
    conversationId: CONVERSATION_ID,
    sha256: SHA,
    mediaType: 'image/png',
    byteSize: 4,
    label: 'plot.png',
    capturedAt: CAPTURED_AT,
    ...overrides,
  };
}

function manifest(attachments: unknown, extra: Record<string, unknown> = {}): unknown {
  return {
    format: 'total-recall-attachments',
    formatVersion: 1,
    attachments,
    ...extra,
  };
}

function conversations(...ids: string[]): ReadonlySet<string> {
  return new Set(ids);
}

describe('zip caps', () => {
  it('caps the package at 2,000 files, 512 MiB of bytes, and an 8 MiB manifest', () => {
    expect(MAX_ARCHIVE_ATTACHMENTS).toBe(2_000);
    expect(MAX_ARCHIVE_ATTACHMENT_BYTES).toBe(512 * 1024 * 1024);
    expect(MAX_ATTACHMENT_MANIFEST_BYTES).toBe(8 * 1024 * 1024);
    expect(MAX_ZIP_BYTES).toBe(
      MAX_ARCHIVE_BYTES +
        MAX_ATTACHMENT_MANIFEST_BYTES +
        MAX_ARCHIVE_ATTACHMENT_BYTES +
        4 * 1024 * 1024,
    );
    expect(MAX_ATTACHMENT_BYTES).toBe(10 * 1024 * 1024);
  });
});

describe('zip issue summaries', () => {
  it('gives each new code its own sentence', () => {
    expect(archiveIssueSummary('invalid-zip')).toBe('The ZIP archive is invalid.');
    expect(archiveIssueSummary('sha256-mismatch')).toBe(
      'An attachment hash does not match its bytes.',
    );
    expect(archiveIssueSummary('attachment-type-not-allowed')).toBe(
      'An attachment type is not allowed.',
    );
    expect(archiveIssueSummary('attachment-too-large')).toBe(
      'An attachment is larger than the limit.',
    );
  });
});

describe('validateAttachmentManifest', () => {
  it('accepts a sidecar whose conversation ids are in the archive', () => {
    const result = validateAttachmentManifest(manifest([entry()]), conversations(CONVERSATION_ID));
    expect(result).toEqual({
      ok: true,
      manifest: {
        format: 'total-recall-attachments',
        formatVersion: 1,
        attachments: [
          {
            id: ATTACHMENT_ID,
            conversationId: CONVERSATION_ID,
            sha256: SHA,
            mediaType: 'image/png',
            byteSize: 4,
            label: 'plot.png',
            capturedAt: CAPTURED_AT,
          },
        ],
      },
    });
  });

  it('rejects an unknown field on the sidecar and on an entry', () => {
    const result = validateAttachmentManifest(
      manifest([entry({ extra: true })], { note: 'nope' }),
      conversations(CONVERSATION_ID),
    );
    expect(result).toEqual({
      ok: false,
      issues: [
        { code: 'unknown-field' },
        { code: 'unknown-field', entity: 'attachments', recordIndex: 0 },
      ],
      issuesTruncated: false,
    });
  });

  it('rejects an id that is not a canonical uuid', () => {
    const result = validateAttachmentManifest(
      manifest([
        entry({ id: 'BBBBBBBB-BBBB-4BBB-8BBB-BBBBBBBBBBB1', conversationId: 'not-a-uuid' }),
      ]),
      conversations(CONVERSATION_ID),
    );
    expect(result).toEqual({
      ok: false,
      issues: [
        { code: 'invalid-id', entity: 'attachments', recordIndex: 0 },
        { code: 'invalid-id', entity: 'attachments', recordIndex: 0 },
      ],
      issuesTruncated: false,
    });
  });

  it('rejects a repeated attachment id', () => {
    const result = validateAttachmentManifest(
      manifest([entry(), entry({ sha256: OTHER_SHA })]),
      conversations(CONVERSATION_ID),
    );
    expect(result).toEqual({
      ok: false,
      issues: [{ code: 'duplicate-id', entity: 'attachments', recordIndex: 1 }],
      issuesTruncated: false,
    });
  });

  it('rejects a repeated conversation and sha256 pair', () => {
    const result = validateAttachmentManifest(
      manifest([entry(), entry({ id: OTHER_ATTACHMENT_ID })]),
      conversations(CONVERSATION_ID),
    );
    expect(result).toEqual({
      ok: false,
      issues: [{ code: 'duplicate-key', entity: 'attachments', recordIndex: 1 }],
      issuesTruncated: false,
    });
  });

  it('rejects a timestamp that is not UTC ISO-8601 with milliseconds', () => {
    const result = validateAttachmentManifest(
      manifest([entry({ capturedAt: '2026-10-24T08:23:00Z' })]),
      conversations(CONVERSATION_ID),
    );
    expect(result).toEqual({
      ok: false,
      issues: [{ code: 'invalid-timestamp', entity: 'attachments', recordIndex: 0 }],
      issuesTruncated: false,
    });
  });

  it('rejects a label longer than the field cap', () => {
    const result = validateAttachmentManifest(
      manifest([entry({ label: 'a'.repeat(MAX_FIELD_CHARS + 1) })]),
      conversations(CONVERSATION_ID),
    );
    expect(result).toEqual({
      ok: false,
      issues: [{ code: 'field-too-long', entity: 'attachments', recordIndex: 0 }],
      issuesTruncated: false,
    });
  });

  it('rejects a byteSize that is not a positive integer inside the file cap', () => {
    const zero = validateAttachmentManifest(
      manifest([entry({ byteSize: 0 })]),
      conversations(CONVERSATION_ID),
    );
    const fraction = validateAttachmentManifest(
      manifest([entry({ byteSize: 1.5 })]),
      conversations(CONVERSATION_ID),
    );
    const over = validateAttachmentManifest(
      manifest([entry({ byteSize: MAX_ATTACHMENT_BYTES + 1 })]),
      conversations(CONVERSATION_ID),
    );
    const atCap = validateAttachmentManifest(
      manifest([entry({ byteSize: MAX_ATTACHMENT_BYTES })]),
      conversations(CONVERSATION_ID),
    );
    expect(zero).toMatchObject({
      ok: false,
      issues: [{ code: 'invalid-field', entity: 'attachments', recordIndex: 0 }],
    });
    expect(fraction).toMatchObject({
      ok: false,
      issues: [{ code: 'invalid-field', entity: 'attachments', recordIndex: 0 }],
    });
    expect(over).toMatchObject({
      ok: false,
      issues: [{ code: 'attachment-too-large', entity: 'attachments', recordIndex: 0 }],
    });
    expect(atCap.ok).toBe(true);
  });

  it('rejects a conversation id that the archive does not contain', () => {
    const result = validateAttachmentManifest(
      manifest([entry({ conversationId: OTHER_CONVERSATION_ID })]),
      conversations(CONVERSATION_ID),
    );
    expect(result).toEqual({
      ok: false,
      issues: [{ code: 'broken-reference', entity: 'attachments', recordIndex: 0 }],
      issuesTruncated: false,
    });
  });

  it('rejects a disallowed media type and more entries than the archive cap', () => {
    const type = validateAttachmentManifest(
      manifest([entry({ mediaType: 'image/tiff' })]),
      conversations(CONVERSATION_ID),
    );
    const tooMany = validateAttachmentManifest(
      manifest(Array.from({ length: MAX_ARCHIVE_ATTACHMENTS + 1 }, () => entry())),
      conversations(CONVERSATION_ID),
    );
    expect(type).toMatchObject({
      ok: false,
      issues: [{ code: 'attachment-type-not-allowed', entity: 'attachments', recordIndex: 0 }],
    });
    expect(tooMany).toMatchObject({
      ok: false,
      issues: expect.arrayContaining([
        { code: 'too-many-records', entity: 'attachments' },
      ]) as unknown,
    });
  });
});
