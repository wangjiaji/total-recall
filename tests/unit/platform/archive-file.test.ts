import { describe, expect, it } from 'vitest';
import {
  checkArchiveFile,
  checkZipFile,
  downloadFileName,
} from '../../../src/platform/archive-file.ts';

describe('checkArchiveFile', () => {
  it('accepts a json name with an empty or json MIME at the size cap', () => {
    for (const type of ['', 'application/json', 'text/json', 'application/json;charset=utf-8']) {
      expect(checkArchiveFile({ name: 'archive.JSON', type, size: 8 }, 8)).toEqual({ ok: true });
    }
  });

  it('rejects a non-json extension, a plain MIME, and a file over the cap', () => {
    expect(checkArchiveFile({ name: 'notes.md', type: 'application/json', size: 8 }, 8)).toEqual({
      ok: false,
      message: 'Choose a .json archive.',
    });
    expect(checkArchiveFile({ name: 'archive.json', type: 'text/plain', size: 8 }, 8)).toEqual({
      ok: false,
      message: 'Choose a .json archive.',
    });
    expect(
      checkArchiveFile({ name: 'archive.json', type: 'application/json', size: 9 }, 8),
    ).toEqual({
      ok: false,
      message: 'The file is larger than the archive limit.',
    });
  });
});

describe('checkZipFile', () => {
  it('accepts a zip name with an empty or zip MIME at the size cap', () => {
    for (const type of [
      '',
      'application/zip',
      'application/x-zip-compressed',
      'application/zip;charset=utf-8',
    ]) {
      expect(checkZipFile({ name: 'archive.ZIP', type, size: 8 }, 8)).toEqual({ ok: true });
    }
  });

  it('rejects a non-zip extension, a plain MIME, and a file over the cap', () => {
    expect(checkZipFile({ name: 'archive.json', type: 'application/zip', size: 8 }, 8)).toEqual({
      ok: false,
      message: 'Choose a .zip archive.',
    });
    expect(checkZipFile({ name: 'archive.zip', type: 'text/plain', size: 8 }, 8)).toEqual({
      ok: false,
      message: 'Choose a .zip archive.',
    });
    expect(checkZipFile({ name: 'archive.zip', type: 'application/zip', size: 9 }, 8)).toEqual({
      ok: false,
      message: 'The file is larger than the archive limit.',
    });
  });
});

describe('downloadFileName', () => {
  it('keeps a single path segment with the right extension', () => {
    expect(downloadFileName('total-recall-archive.json', '.json')).toBe(
      'total-recall-archive.json',
    );
    expect(downloadFileName('notes.md', '.md')).toBe('notes.md');
    expect(downloadFileName('total-recall-archive.zip', '.zip')).toBe('total-recall-archive.zip');
  });

  it('rejects a blank name, an empty stem, a path, a control character, or the wrong extension', () => {
    for (const name of [
      '',
      '   ',
      '.json',
      '.',
      '..',
      'a/b.json',
      'a\\b.json',
      'notes.md',
      'a\n.json',
    ]) {
      expect(downloadFileName(name, '.json')).toBeUndefined();
    }
  });
});
