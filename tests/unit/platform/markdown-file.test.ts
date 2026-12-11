import { describe, expect, it } from 'vitest';
import { checkMarkdownFile } from '../../../src/platform/markdown-file.ts';

const maxArchiveBytes = 4;

describe('checkMarkdownFile', () => {
  it('accepts markdown names with an empty or text MIME at the size cap', () => {
    const names = ['notes.md', 'notes.MD', 'Notes.markdown'];
    const types = ['', 'text/plain', 'text/markdown', 'text/x-markdown'];

    for (const name of names) {
      for (const type of types) {
        expect(checkMarkdownFile({ name, type, size: maxArchiveBytes }, maxArchiveBytes)).toEqual({
          ok: true,
        });
      }
    }
  });

  it('rejects a non-markdown extension, an unexpected MIME, and a file over the cap', () => {
    expect(
      checkMarkdownFile(
        { name: 'notes.txt', type: 'text/plain', size: maxArchiveBytes },
        maxArchiveBytes,
      ),
    ).toEqual({
      ok: false,
      message: 'Choose a .md or .markdown file.',
    });
    expect(
      checkMarkdownFile(
        { name: 'notes.md', type: 'application/octet-stream', size: maxArchiveBytes },
        maxArchiveBytes,
      ),
    ).toEqual({
      ok: false,
      message: 'Choose a .md or .markdown file.',
    });
    expect(
      checkMarkdownFile({ name: 'notes.md', type: 'text/markdown', size: 5 }, maxArchiveBytes),
    ).toEqual({
      ok: false,
      message: 'The file is larger than the archive limit.',
    });
  });
});
