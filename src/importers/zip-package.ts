import { unzipSync, zipSync, type UnzipFileInfo } from 'fflate';
import {
  MAX_ARCHIVE_ATTACHMENT_BYTES,
  MAX_ARCHIVE_ATTACHMENTS,
  MAX_ARCHIVE_BYTES,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENT_MANIFEST_BYTES,
} from '../domain/limits.ts';

/** `archive.json`, `attachments.json`, and one file per attachment row. */
export const MAX_ZIP_ENTRIES = MAX_ARCHIVE_ATTACHMENTS + 2;

const CANONICAL_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const SHA256_HEX = /^[0-9a-f]{64}$/u;

export interface PackedAttachmentFile {
  conversationId: string;
  sha256: string;
  bytes: Uint8Array;
}

export interface PackedArchiveZip {
  archiveJson: Uint8Array;
  attachmentsJson: Uint8Array;
  files: readonly PackedAttachmentFile[];
}

export type UnpackZipResult =
  { ok: true; files: Record<string, Uint8Array> } | { ok: false; code: 'invalid-zip' };

interface ListedZipEntry {
  name: string;
  size: number;
  originalSize: number;
  compression: number;
}

const INVALID_ZIP: UnpackZipResult = { ok: false, code: 'invalid-zip' };

export function attachmentZipPath(conversationId: string, sha256: string): string {
  return `attachments/${conversationId}/${sha256}`;
}

/** Every manifest row has one file, and every file has one row. */
export function attachmentFilesMatchManifest(
  names: readonly string[],
  entries: readonly { conversationId: string; sha256: string }[],
): boolean {
  const expected = new Set(
    entries.map((entry) => attachmentZipPath(entry.conversationId, entry.sha256)),
  );
  const actual = names.filter((name) => name !== 'archive.json' && name !== 'attachments.json');
  if (actual.length !== expected.size) return false;
  return actual.every((name) => expected.has(name));
}

/** Deflates the two JSON files and stores each attachment file uncompressed. */
export function packArchiveZip(input: PackedArchiveZip): Uint8Array {
  const files = [...input.files].sort(compareAttachmentFiles);
  const entries: Record<string, [Uint8Array, { level: 0 | 6 }]> = {
    'archive.json': [input.archiveJson, { level: 6 }],
    'attachments.json': [input.attachmentsJson, { level: 6 }],
  };
  for (const file of files) {
    entries[attachmentZipPath(file.conversationId, file.sha256)] = [file.bytes, { level: 0 }];
  }
  return zipSync(entries);
}

/**
 * Lists every entry without inflating it, rejects a package that fails a gate,
 * then inflates. A short inflate is rejected. An empty deflate input is
 * rejected first: fflate returns the preallocated buffer unchanged, so the
 * length check would not see it. An overlong inflate is truncated by fflate,
 * so the hash check stays outside this function.
 */
export function unpackArchiveZip(bytes: Uint8Array): UnpackZipResult {
  let listed: ListedZipEntry[];
  try {
    listed = listZipEntries(bytes);
  } catch {
    return INVALID_ZIP;
  }
  if (!gatesPass(listed)) return INVALID_ZIP;
  if (!deflatePayloadsInside(bytes)) return INVALID_ZIP;
  let inflated: Record<string, Uint8Array>;
  try {
    inflated = unzipSync(bytes, { filter: () => true });
  } catch {
    return INVALID_ZIP;
  }
  const files: Record<string, Uint8Array> = {};
  for (const entry of listed) {
    const data = inflated[entry.name];
    if (data === undefined || data.byteLength !== entry.originalSize) return INVALID_ZIP;
    files[entry.name] = data;
  }
  if (Object.keys(files).length !== listed.length) return INVALID_ZIP;
  return { ok: true, files };
}

function listZipEntries(bytes: Uint8Array): ListedZipEntry[] {
  const listed: ListedZipEntry[] = [];
  unzipSync(bytes, {
    filter(file: UnzipFileInfo): boolean {
      listed.push({
        name: file.name,
        size: file.size,
        originalSize: file.originalSize,
        compression: file.compression,
      });
      if (listed.length > MAX_ZIP_ENTRIES) {
        throw new Error('zip entry cap');
      }
      return false;
    },
  });
  return listed;
}

function gatesPass(entries: readonly ListedZipEntry[]): boolean {
  const names = new Set<string>();
  let attachmentBytes = 0;
  for (const entry of entries) {
    if (names.has(entry.name)) return false;
    names.add(entry.name);
    if (!allowedZipName(entry.name)) return false;
    if (entry.compression !== 0 && entry.compression !== 8) return false;
    if (!safeSize(entry.size) || !safeSize(entry.originalSize)) return false;
    if (entry.compression === 0 && entry.size !== entry.originalSize) return false;
    // fflate returns the preallocated output unchanged when the deflate input
    // is empty, so a zero compressed size would look like a full buffer.
    if (entry.compression === 8 && entry.size === 0 && entry.originalSize !== 0) return false;
    if (entry.originalSize > capFor(entry.name)) return false;
    if (entry.name !== 'archive.json' && entry.name !== 'attachments.json') {
      attachmentBytes += entry.originalSize;
      if (attachmentBytes > MAX_ARCHIVE_ATTACHMENT_BYTES) return false;
    }
  }
  return names.has('archive.json') && names.has('attachments.json');
}

/** A deflate whose compressed bytes are not in the file inflates as zeros. */
function deflatePayloadsInside(data: Uint8Array): boolean {
  try {
    const located = locateCentralDirectory(data);
    if (located === undefined || located.count > MAX_ZIP_ENTRIES) return false;
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    let offset = located.offset;
    for (let index = 0; index < located.count; index += 1) {
      if (offset < 0 || offset + 46 > data.length) return false;
      if (view.getUint32(offset, true) !== 0x02014b50) return false;
      const compression = view.getUint16(offset + 10, true);
      const compressedSize = view.getUint32(offset + 20, true);
      const nameLength = view.getUint16(offset + 28, true);
      const extraLength = view.getUint16(offset + 30, true);
      const commentLength = view.getUint16(offset + 32, true);
      const localOffset = view.getUint32(offset + 42, true);
      const extraStart = offset + 46 + nameLength;
      const next = extraStart + extraLength + commentLength;
      if (extraStart > data.length || next > data.length) return false;
      if (compression === 8 && !payloadInside(view, data.length, localOffset, compressedSize)) {
        return false;
      }
      offset = next;
    }
    return true;
  } catch {
    return false;
  }
}

function locateCentralDirectory(data: Uint8Array): { count: number; offset: number } | undefined {
  if (data.length < 22) return undefined;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let end = data.length - 22;
  for (; view.getUint32(end, true) !== 0x06054b50; end -= 1) {
    if (end === 0 || data.length - end > 65558) return undefined;
  }
  let count = view.getUint16(end + 8, true);
  let offset = view.getUint32(end + 16, true);
  if (end >= 20 && view.getUint32(end - 20, true) === 0x07064b50) {
    const zip64Offset = view.getUint32(end - 12, true);
    if (!safeSize(zip64Offset) || zip64Offset + 56 > data.length) return undefined;
    if (view.getUint32(zip64Offset, true) !== 0x06064b50) return undefined;
    const offsetHigh = view.getUint32(zip64Offset + 52, true);
    count = view.getUint32(zip64Offset + 32, true);
    offset = view.getUint32(zip64Offset + 48, true);
    if (offsetHigh !== 0 || !safeSize(count) || !safeSize(offset)) return undefined;
  }
  return { count, offset };
}

function payloadInside(
  view: DataView,
  length: number,
  localOffset: number,
  compressedSize: number,
): boolean {
  if (!safeSize(localOffset) || !safeSize(compressedSize)) return false;
  if (localOffset + 30 > length) return false;
  if (view.getUint32(localOffset, true) !== 0x04034b50) return false;
  const nameLength = view.getUint16(localOffset + 26, true);
  const extraLength = view.getUint16(localOffset + 28, true);
  const start = localOffset + 30 + nameLength + extraLength;
  if (start > length || compressedSize > length - start) return false;
  return true;
}

function allowedZipName(name: string): boolean {
  if (name === 'archive.json' || name === 'attachments.json') return true;
  const parts = name.split('/');
  if (parts.length !== 3 || parts[0] !== 'attachments') return false;
  const conversationId = parts[1] ?? '';
  const sha256 = parts[2] ?? '';
  return CANONICAL_UUID.test(conversationId) && SHA256_HEX.test(sha256);
}

function capFor(name: string): number {
  if (name === 'archive.json') return MAX_ARCHIVE_BYTES;
  if (name === 'attachments.json') return MAX_ATTACHMENT_MANIFEST_BYTES;
  return MAX_ATTACHMENT_BYTES;
}

function safeSize(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

function compareAttachmentFiles(left: PackedAttachmentFile, right: PackedAttachmentFile): number {
  if (left.conversationId < right.conversationId) return -1;
  if (left.conversationId > right.conversationId) return 1;
  if (left.sha256 < right.sha256) return -1;
  if (left.sha256 > right.sha256) return 1;
  return 0;
}
