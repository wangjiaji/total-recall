import { describe, expect, it } from 'vitest';
import { checkChatGptFile } from '../../../src/platform/chatgpt-file.ts';

const maxArchiveBytes = 4;

describe('checkChatGptFile', () => {
  it('accepts a json name with an empty or text MIME at the size cap', () => {
    const types = ['', 'application/json', 'text/json', 'text/plain', 'application/octet-stream'];
    for (const type of types) {
      expect(
        checkChatGptFile(
          { name: 'conversations.json', type, size: maxArchiveBytes },
          maxArchiveBytes,
        ),
      ).toEqual({ ok: true });
    }
    expect(
      checkChatGptFile(
        { name: 'Conversations-000.JSON', type: 'application/json;charset=utf-8', size: 1 },
        maxArchiveBytes,
      ),
    ).toEqual({ ok: true });
  });

  it('rejects a zip, an unexpected MIME, and a file over the cap', () => {
    expect(
      checkChatGptFile({ name: 'export.zip', type: 'application/zip', size: 1 }, maxArchiveBytes),
    ).toEqual({
      ok: false,
      message: 'Choose conversations.json from the ChatGPT export, not the zip.',
    });
    expect(
      checkChatGptFile({ name: 'notes.txt', type: 'text/plain', size: 1 }, maxArchiveBytes),
    ).toEqual({
      ok: false,
      message: 'Choose conversations.json from the ChatGPT export, not the zip.',
    });
    expect(
      checkChatGptFile(
        { name: 'conversations.json', type: 'application/json', size: 5 },
        maxArchiveBytes,
      ),
    ).toEqual({ ok: false, message: 'The file is larger than the archive limit.' });
  });
});
