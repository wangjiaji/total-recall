import { describe, expect, it } from 'vitest';
import {
  MAX_ARCHIVE_ATTACHMENT_BYTES,
  MAX_ARCHIVE_ATTACHMENTS,
  MAX_ARCHIVE_BYTES,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENT_MANIFEST_BYTES,
} from '../../../src/domain/limits.ts';
import {
  attachmentFilesMatchManifest,
  attachmentZipPath,
  packArchiveZip,
  unpackArchiveZip,
} from '../../../src/importers/zip-package.ts';

const CONVERSATION_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const SHA = 'ab'.repeat(32);
const OTHER_SHA = 'cd'.repeat(32);
const FILE_PATH = `attachments/${CONVERSATION_ID}/${SHA}`;

interface HandZipEntry {
  name: string;
  data: Uint8Array;
  compression?: number;
  compressedSize?: number;
  originalSize?: number;
  headerOffset?: number;
}

function textBytes(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}

function handZip(entries: readonly HandZipEntry[], totalEntries?: number): Uint8Array {
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = textBytes(entry.name);
    const compression = entry.compression ?? 0;
    const compressedSize = entry.compressedSize ?? entry.data.length;
    const originalSize = entry.originalSize ?? compressedSize;
    const local = new Uint8Array(30 + name.length + entry.data.length);
    const view = new DataView(local.buffer);
    view.setUint32(0, 0x04034b50, true);
    view.setUint16(4, 20, true);
    view.setUint16(8, compression, true);
    view.setUint32(18, compressedSize, true);
    view.setUint32(22, originalSize, true);
    view.setUint16(26, name.length, true);
    local.set(name, 30);
    local.set(entry.data, 30 + name.length);
    locals.push(local);

    const central = new Uint8Array(46 + name.length);
    const centralView = new DataView(central.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint16(10, compression, true);
    centralView.setUint32(20, compressedSize, true);
    centralView.setUint32(24, originalSize, true);
    centralView.setUint16(28, name.length, true);
    centralView.setUint32(42, entry.headerOffset ?? offset, true);
    central.set(name, 46);
    centrals.push(central);
    offset += local.length;
  }
  const directorySize = centrals.reduce((sum, part) => sum + part.length, 0);
  const footer = new Uint8Array(22);
  const footerView = new DataView(footer.buffer);
  footerView.setUint32(0, 0x06054b50, true);
  const count = totalEntries ?? entries.length;
  footerView.setUint16(8, count, true);
  footerView.setUint16(10, count, true);
  footerView.setUint32(12, directorySize, true);
  footerView.setUint32(16, offset, true);
  return concat([...locals, ...centrals, footer]);
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let cursor = 0;
  for (const part of parts) {
    out.set(part, cursor);
    cursor += part.length;
  }
  return out;
}

function stored(name: string, data: Uint8Array | string): HandZipEntry {
  const bytes = typeof data === 'string' ? textBytes(data) : data;
  return { name, data: bytes };
}

function packageEntries(extra: readonly HandZipEntry[] = []): HandZipEntry[] {
  return [
    stored('archive.json', '{"format":1}'),
    stored('attachments.json', '{"attachments":[]}'),
    ...extra,
  ];
}

function compressionOf(zip: Uint8Array, name: string): number {
  const encoded = textBytes(name);
  for (let index = 0; index <= zip.length - encoded.length; index += 1) {
    let matches = true;
    for (let offset = 0; offset < encoded.length; offset += 1) {
      if (zip[index + offset] !== encoded[offset]) {
        matches = false;
        break;
      }
    }
    if (!matches || index < 30) continue;
    return new DataView(zip.buffer, zip.byteOffset + index - 22, 2).getUint16(0, true);
  }
  throw new Error(`Missing ${name}`);
}

describe('packArchiveZip', () => {
  it('deflates the json files and stores attachment bytes', () => {
    const archiveJson = textBytes('{"archive":true}');
    const attachmentsJson = textBytes('{"attachments":[]}');
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const zip = packArchiveZip({
      archiveJson,
      attachmentsJson,
      files: [{ conversationId: CONVERSATION_ID, sha256: SHA, bytes }],
    });

    expect(compressionOf(zip, 'archive.json')).toBe(8);
    expect(compressionOf(zip, 'attachments.json')).toBe(8);
    expect(compressionOf(zip, FILE_PATH)).toBe(0);
    const unpacked = unpackArchiveZip(zip);
    expect(unpacked.ok).toBe(true);
    if (!unpacked.ok) return;
    expect(unpacked.files['archive.json']).toEqual(archiveJson);
    expect(unpacked.files['attachments.json']).toEqual(attachmentsJson);
    expect(unpacked.files[FILE_PATH]).toEqual(bytes);
  });
});

describe('attachmentFilesMatchManifest', () => {
  it('requires one file per manifest entry and no extra file', () => {
    const entry = { conversationId: CONVERSATION_ID, sha256: SHA };
    const names = ['archive.json', 'attachments.json', attachmentZipPath(CONVERSATION_ID, SHA)];
    expect(attachmentFilesMatchManifest(names, [entry])).toBe(true);
    expect(
      attachmentFilesMatchManifest(
        [...names, attachmentZipPath(CONVERSATION_ID, OTHER_SHA)],
        [entry],
      ),
    ).toBe(false);
    expect(attachmentFilesMatchManifest(['archive.json', 'attachments.json'], [entry])).toBe(false);
  });
});

describe('unpackArchiveZip', () => {
  it('rejects a malformed zip', () => {
    expect(unpackArchiveZip(textBytes('not a zip')).ok).toBe(false);
    expect(unpackArchiveZip(new Uint8Array()).ok).toBe(false);
  });

  it('rejects a duplicate name', () => {
    const zip = handZip([
      stored('archive.json', '{}'),
      stored('archive.json', '{}'),
      stored('attachments.json', '{}'),
    ]);
    expect(unpackArchiveZip(zip)).toEqual({ ok: false, code: 'invalid-zip' });
  });

  it('rejects a path outside the two json names and attachments/<uuid>/<sha256>', () => {
    for (const name of [
      '../secret',
      '/archive.json',
      'attachments\\secret',
      'attachments/',
      `attachments/./${SHA}`,
      `attachments/../${SHA}`,
      `attachments/${CONVERSATION_ID}/../${SHA}`,
      'notes.txt',
    ]) {
      const zip = handZip([...packageEntries(), stored(name, 'x')]);
      expect(unpackArchiveZip(zip), name).toEqual({ ok: false, code: 'invalid-zip' });
    }
  });

  it('rejects a package missing archive.json or attachments.json', () => {
    expect(unpackArchiveZip(handZip([stored('attachments.json', '{}')]))).toEqual({
      ok: false,
      code: 'invalid-zip',
    });
    expect(unpackArchiveZip(handZip([stored('archive.json', '{}')]))).toEqual({
      ok: false,
      code: 'invalid-zip',
    });
  });

  it('rejects a compression method other than stored or deflate', () => {
    const zip = handZip([
      stored('archive.json', '{}'),
      { ...stored('attachments.json', '{}'), compression: 12 },
    ]);
    expect(unpackArchiveZip(zip)).toEqual({ ok: false, code: 'invalid-zip' });
  });

  it('rejects a stored entry whose compressed size differs from its original size', () => {
    const zip = handZip([
      stored('archive.json', '{}'),
      { ...stored('attachments.json', '{}'), compressedSize: 1, originalSize: 2 },
    ]);
    expect(unpackArchiveZip(zip)).toEqual({ ok: false, code: 'invalid-zip' });
  });

  it('rejects a declared size over that entry cap', () => {
    const archive = handZip([
      {
        ...stored('archive.json', '{}'),
        compressedSize: MAX_ARCHIVE_BYTES + 1,
        originalSize: MAX_ARCHIVE_BYTES + 1,
      },
      stored('attachments.json', '{}'),
    ]);
    const manifest = handZip([
      stored('archive.json', '{}'),
      {
        ...stored('attachments.json', '{}'),
        compressedSize: MAX_ATTACHMENT_MANIFEST_BYTES + 1,
        originalSize: MAX_ATTACHMENT_MANIFEST_BYTES + 1,
      },
    ]);
    const file = handZip([
      ...packageEntries(),
      {
        ...stored(FILE_PATH, 'x'),
        compressedSize: MAX_ATTACHMENT_BYTES + 1,
        originalSize: MAX_ATTACHMENT_BYTES + 1,
      },
    ]);
    expect(unpackArchiveZip(archive)).toEqual({ ok: false, code: 'invalid-zip' });
    expect(unpackArchiveZip(manifest)).toEqual({ ok: false, code: 'invalid-zip' });
    expect(unpackArchiveZip(file)).toEqual({ ok: false, code: 'invalid-zip' });
  });

  it('rejects attachment files whose declared sizes sum past 512 MiB', () => {
    const perFile = MAX_ATTACHMENT_BYTES;
    const count = Math.floor(MAX_ARCHIVE_ATTACHMENT_BYTES / perFile) + 1;
    const files = Array.from({ length: count }, (_, index) => {
      const sha = index.toString(16).padStart(64, '0');
      return {
        ...stored(attachmentZipPath(CONVERSATION_ID, sha), 'x'),
        compressedSize: perFile,
        originalSize: perFile,
      };
    });
    expect(unpackArchiveZip(handZip([...packageEntries(), ...files]))).toEqual({
      ok: false,
      code: 'invalid-zip',
    });
  });

  it('rejects an empty deflate that claims a non-zero original size', () => {
    const zip = handZip([
      ...packageEntries(),
      {
        name: FILE_PATH,
        data: new Uint8Array(),
        compression: 8,
        compressedSize: 0,
        originalSize: 4,
      },
    ]);
    expect(unpackArchiveZip(zip)).toEqual({ ok: false, code: 'invalid-zip' });
  });

  it('rejects a deflate whose local header is past the end of the file', () => {
    const zip = handZip([
      ...packageEntries(),
      {
        name: FILE_PATH,
        data: new Uint8Array([1, 2, 3, 4, 5]),
        compression: 8,
        compressedSize: 5,
        originalSize: 4,
        headerOffset: 0xfffffff0,
      },
    ]);
    expect(unpackArchiveZip(zip)).toEqual({ ok: false, code: 'invalid-zip' });
  });

  it('rejects a short deflate entry after inflate', () => {
    const deflate = new Uint8Array([0x01, 0x02, 0x00, 0xfd, 0xff, 0x68, 0x69]);
    const zip = handZip([
      ...packageEntries(),
      {
        name: FILE_PATH,
        data: deflate,
        compression: 8,
        compressedSize: deflate.length,
        originalSize: 4,
      },
    ]);
    expect(unpackArchiveZip(zip)).toEqual({ ok: false, code: 'invalid-zip' });
  });

  it('throws from the pass-1 filter once the entry count passes the cap', () => {
    const cap = MAX_ARCHIVE_ATTACHMENTS + 2;
    const entries = Array.from({ length: cap + 1 }, (_, index) =>
      stored(`file-${String(index)}`, 'x'),
    );
    expect(cap).toBe(2_002);
    expect(unpackArchiveZip(handZip(entries))).toEqual({ ok: false, code: 'invalid-zip' });

    const started = Date.now();
    const claimed = handZip64(packageEntries(), 5_000_000);
    expect(unpackArchiveZip(claimed)).toEqual({ ok: false, code: 'invalid-zip' });
    expect(Date.now() - started).toBeLessThan(1_000);
  });
});

function handZip64(entries: readonly HandZipEntry[], claimedEntries: number): Uint8Array {
  const zip = handZip(entries);
  const eocdAt = zip.length - 22;
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const directoryOffset = view.getUint32(eocdAt + 16, true);
  const zip64 = new Uint8Array(56);
  const zip64View = new DataView(zip64.buffer);
  zip64View.setUint32(0, 0x06064b50, true);
  zip64View.setUint32(4, 44, true);
  zip64View.setUint32(32, claimedEntries, true);
  zip64View.setUint32(48, directoryOffset, true);
  const locator = new Uint8Array(20);
  const locatorView = new DataView(locator.buffer);
  locatorView.setUint32(0, 0x07064b50, true);
  locatorView.setUint32(8, eocdAt, true);
  const eocd = zip.subarray(eocdAt);
  return concat([zip.subarray(0, eocdAt), zip64, locator, eocd]);
}
