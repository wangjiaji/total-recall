import { describe, expect, it } from 'vitest';
import { createRepositories } from '../../src/db/repositories.ts';
import { MAX_TEXT_CHARS } from '../../src/domain/limits.ts';
import { exportArchiveJson } from '../../src/importers/json-archive.ts';
import { runMarkdownImport } from '../../src/importers/markdown-import.ts';
import {
  previewMarkdownTranscript,
  type MarkdownTranscriptPreview,
} from '../../src/importers/markdown-transcript.ts';
import { createTestDatabase } from './helpers.ts';

const CONFIRM = '2026-11-13T02:00:00.000Z';
const LATER = '2026-11-13T03:00:00.000Z';

function previewOf(text: string): MarkdownTranscriptPreview {
  return previewMarkdownTranscript(text);
}

describe('runMarkdownImport', () => {
  it('leaves a trashed transcript unchanged', async () => {
    const db = createTestDatabase();
    const preview = previewOf('# Notes\n\n## You\n\nHello\n');
    await runMarkdownImport(db, preview, {
      now: () => CONFIRM,
      signal: new AbortController().signal,
    });
    const stored = (await db.conversations.toArray())[0];
    if (stored === undefined) throw new Error('missing imported chat');
    await createRepositories(db).conversations.trash(stored.id, LATER);
    const before = await db.conversations.get(stored.id);
    const messagesBefore = await db.messages.toArray();

    const again = await runMarkdownImport(db, preview, {
      now: () => LATER,
      signal: new AbortController().signal,
    });
    expect(again).toMatchObject({ status: 'completed', saved: 0, total: 1 });
    expect(await db.conversations.get(stored.id)).toEqual(before);
    expect(await db.messages.toArray()).toEqual(messagesBefore);
    if (again.jobId === undefined) throw new Error('missing import job');
    expect((await db.importJobs.get(again.jobId))?.errors).toEqual([
      {
        code: 'trashed',
        summary: 'A conversation in Trash was left unchanged.',
        recordIndex: 0,
      },
    ]);
  });

  it('saves a transcript in import mode and exports the archive', async () => {
    const db = createTestDatabase();
    const preview = previewOf('Intro\n\n# Notes\n\n## You\n\nHello\n');
    const result = await runMarkdownImport(db, preview, {
      now: () => CONFIRM,
      signal: new AbortController().signal,
    });

    expect(result).toMatchObject({ status: 'completed', saved: 1, total: 1 });
    const conversation = (await db.conversations.toArray())[0];
    expect(conversation).toMatchObject({
      captureMode: 'import',
      adapterId: 'markdown-transcript',
      title: 'Notes',
      firstCapturedAt: CONFIRM,
      sourceKey: `other:markdown:${conversation?.contentHash ?? ''}`,
    });
    expect(conversation).not.toHaveProperty('sourceUrl');
    const messages = await db.messages.toArray();
    expect(messages.map((message) => message.sourceMessageId)).toEqual(['0']);
    const job = (await db.importJobs.toArray())[0];
    expect(job).toMatchObject({
      sourceLabel: 'Markdown transcript',
      sourceFormat: 'markdown-transcript',
      status: 'completed',
      counts: {
        conversations: 1,
        messages: 1,
        skipped: 0,
        warnings: preview.warnings.filter((warning) => warning.conversationIndex === 0).length,
      },
    });

    await db.conversations.update(conversation?.id ?? '', { title: 'Edited' });
    const again = await runMarkdownImport(db, preview, {
      now: () => LATER,
      signal: new AbortController().signal,
    });
    expect(again).toMatchObject({ status: 'completed', saved: 1, total: 1 });
    expect(await db.conversations.count()).toBe(1);
    expect((await db.conversations.toArray())[0]?.title).toBe('Edited');

    const exported = await exportArchiveJson(db, { exportedAt: LATER, appVersion: '0.0.1' });
    expect(exported.status).toBe('exported');
  });

  it('keeps one row when the same transcript appears twice in one file', async () => {
    const db = createTestDatabase();
    const preview = previewOf('# Notes\n\n## You\n\nHello\n');
    const duplicated: MarkdownTranscriptPreview = {
      ...preview,
      conversations: [...preview.conversations, ...preview.conversations],
    };

    const result = await runMarkdownImport(db, duplicated, {
      now: () => CONFIRM,
      signal: new AbortController().signal,
    });

    expect(result).toMatchObject({ status: 'completed', saved: 1, total: 2 });
    expect(await db.conversations.count()).toBe(1);
    const job = (await db.importJobs.toArray())[0];
    expect(job?.counts).toMatchObject({ conversations: 1, skipped: 1, messages: 1 });
    expect(job?.errors).toEqual([
      {
        code: 'duplicate-transcript',
        summary: 'A repeated transcript was skipped.',
        recordIndex: 1,
      },
    ]);
  });

  it('records rollup-mismatch and leaves the stored row unchanged', async () => {
    const db = createTestDatabase();
    const preview = previewOf('# Notes\n\n## You\n\nHello\n');
    await runMarkdownImport(db, preview, {
      now: () => CONFIRM,
      signal: new AbortController().signal,
    });
    const stored = (await db.conversations.toArray())[0];
    if (stored === undefined) throw new Error('expected a conversation');
    await db.conversations.put({ ...stored, contentHash: 'fnv1a64:0000000000000001' });
    const conversations = await db.conversations.toArray();
    const messages = await db.messages.toArray();

    const result = await runMarkdownImport(db, preview, {
      now: () => LATER,
      signal: new AbortController().signal,
    });

    expect(result).toMatchObject({ status: 'completed', saved: 0, total: 1 });
    expect(await db.conversations.toArray()).toEqual(conversations);
    expect(await db.messages.toArray()).toEqual(messages);
    const job = (await db.importJobs.toArray()).find((item) =>
      item.errors?.some((error) => error.code === 'rollup-mismatch'),
    );
    expect(job?.counts).toMatchObject({ conversations: 0, messages: 0, skipped: 1 });
    expect(job?.errors?.[0]).toMatchObject({ code: 'rollup-mismatch', recordIndex: 0 });
    expect(job?.errors?.[0]?.summary).not.toContain('Hello');
  });

  it('keeps the first conversation when a later one fails validation', async () => {
    const db = createTestDatabase();
    const preview = previewOf('# Notes\n\n## You\n\nHello\n');
    const first = preview.conversations[0];
    if (first === undefined) throw new Error('expected a conversation');
    const invalid: MarkdownTranscriptPreview = {
      ...preview,
      conversations: [
        first,
        {
          title: 'Broken',
          messages: [
            {
              role: 'user',
              content: [{ type: 'text', text: 'x'.repeat(MAX_TEXT_CHARS + 1) }],
            },
          ],
        },
      ],
    };

    const result = await runMarkdownImport(db, invalid, {
      now: () => CONFIRM,
      signal: new AbortController().signal,
    });

    expect(result).toMatchObject({ status: 'completed', saved: 1, total: 2 });
    expect(await db.conversations.count()).toBe(1);
    expect((await db.conversations.toArray())[0]?.title).toBe('Notes');
    expect((await db.importJobs.toArray())[0]?.errors).toEqual([
      {
        code: 'invalid-snapshot',
        summary: 'A conversation was skipped because it did not validate.',
        recordIndex: 1,
      },
    ]);
  });

  it('cancels after the conversations already saved', async () => {
    const db = createTestDatabase();
    const first = previewOf('# One\n\n## You\n\nAlpha\n');
    const second = previewOf('# Two\n\n## You\n\nBeta\n');
    const preview: MarkdownTranscriptPreview = {
      ...first,
      conversations: [...first.conversations, ...second.conversations],
    };
    const controller = new AbortController();

    const result = await runMarkdownImport(db, preview, {
      now: () => CONFIRM,
      signal: controller.signal,
      onProgress: (saved) => {
        if (saved === 1) controller.abort();
      },
    });

    expect(result).toMatchObject({ status: 'cancelled', saved: 1, total: 2 });
    expect(await db.conversations.count()).toBe(1);
    expect((await db.importJobs.toArray())[0]?.status).toBe('cancelled');
  });

  it('writes nothing when the preview is invalid', async () => {
    const db = createTestDatabase();
    const result = await runMarkdownImport(db, previewOf('no roles here\n'), {
      now: () => CONFIRM,
      signal: new AbortController().signal,
    });

    expect(result).toEqual({ status: 'failed', saved: 0, total: 0 });
    expect(await db.conversations.count()).toBe(0);
    expect(await db.importJobs.count()).toBe(0);
  });
});
