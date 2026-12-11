import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MARKDOWN_IMPORT_LIMITS,
  previewMarkdownTranscript,
} from '../../../src/importers/markdown-transcript.ts';
import type { ContentBlock } from '../../../src/domain/types.ts';
import type {
  MarkdownPreviewIssue,
  MarkdownTranscriptPreview,
} from '../../../src/importers/markdown-transcript.ts';

function fixture(name: string): string {
  return readFileSync(join(process.cwd(), 'tests/fixtures/markdown', name), 'utf8');
}

function limits(
  overrides: Partial<typeof DEFAULT_MARKDOWN_IMPORT_LIMITS> = {},
): typeof DEFAULT_MARKDOWN_IMPORT_LIMITS {
  return { ...DEFAULT_MARKDOWN_IMPORT_LIMITS, ...overrides };
}

const missingTimestamp: MarkdownPreviewIssue = {
  code: 'missing-timestamp',
  message: 'No message has a timestamp.',
  conversationIndex: 0,
};

describe('previewMarkdownTranscript', () => {
  it('parses the valid roles fixture', () => {
    expect(previewMarkdownTranscript(fixture('valid-roles.md'))).toEqual({
      formatId: 'markdown-transcript',
      label: 'Generic Markdown',
      valid: true,
      sourceProvider: 'other',
      conversations: [
        {
          title: 'Orbit notes',
          messages: [
            {
              role: 'user',
              sourceCreatedAt: '2026-01-01T00:00:00.000Z',
              content: [
                { type: 'text', text: 'See ' },
                {
                  type: 'attachment-ref',
                  label: 'diagram',
                  url: 'https://cdn.example/a.png',
                },
                { type: 'text', text: ' and ' },
                { type: 'math', text: 'E=mc^2', displayMode: 'inline' },
                { type: 'text', text: '.' },
              ],
            },
            {
              role: 'assistant',
              content: [
                { type: 'code', text: 'const x = 1;', language: 'ts' },
                { type: 'math', text: 'x^2', displayMode: 'block' },
              ],
            },
          ],
        },
      ],
      warnings: [],
      warningsTruncated: false,
      parseErrors: [],
    } satisfies MarkdownTranscriptPreview);
  });

  it('parses the partial unknown fixture in warning order', () => {
    expect(previewMarkdownTranscript(fixture('partial-unknown.md'))).toEqual({
      formatId: 'markdown-transcript',
      label: 'Generic Markdown',
      valid: true,
      sourceProvider: 'other',
      conversations: [
        {
          title: 'Partial',
          messages: [
            {
              role: 'user',
              content: [
                {
                  type: 'text',
                  text: 'Hello <b>there</b>.\n\n## Notes\n\nKeep this heading.',
                },
              ],
            },
          ],
        },
      ],
      warnings: [
        {
          code: 'preamble',
          message: 'Text before the first role heading was not imported.',
          conversationIndex: 0,
        },
        {
          code: 'invalid-timestamp',
          message: 'A heading timestamp was omitted.',
          messageIndex: 0,
          conversationIndex: 0,
        },
        {
          code: 'unknown-heading',
          message: 'A heading was not a role and was kept as text.',
          messageIndex: 0,
          conversationIndex: 0,
        },
        {
          code: 'html-kept-as-text',
          message: 'HTML was kept as text.',
          messageIndex: 0,
          conversationIndex: 0,
        },
        {
          code: 'empty-message',
          message: 'An empty role section was skipped.',
          conversationIndex: 0,
        },
        {
          code: 'empty-message',
          message: 'An empty role section was skipped.',
          conversationIndex: 0,
        },
        missingTimestamp,
      ],
      warningsTruncated: false,
      parseErrors: [],
    } satisfies MarkdownTranscriptPreview);
  });

  it('rejects the ambiguous fixture without warnings', () => {
    expect(previewMarkdownTranscript(fixture('ambiguous.md'))).toEqual({
      formatId: 'markdown-transcript',
      label: 'Generic Markdown',
      valid: false,
      sourceProvider: 'other',
      conversations: [],
      warnings: [],
      warningsTruncated: false,
      parseErrors: [{ code: 'ambiguous-format', message: 'No role headings found.' }],
    } satisfies MarkdownTranscriptPreview);
  });

  it('keeps an unclosed fence as one assistant code block', () => {
    const preview = previewMarkdownTranscript(fixture('malformed-fence.md'));

    expect(preview).toEqual({
      formatId: 'markdown-transcript',
      label: 'Generic Markdown',
      valid: true,
      sourceProvider: 'other',
      conversations: [
        {
          messages: [
            {
              role: 'assistant',
              content: [
                {
                  type: 'code',
                  text: '## User\n<script>alert(1)</script>',
                  language: 'html',
                },
              ],
            },
          ],
        },
      ],
      warnings: [
        {
          code: 'unclosed-fence',
          message: 'A code fence was left open.',
          messageIndex: 0,
          conversationIndex: 0,
        },
        missingTimestamp,
      ],
      warningsTruncated: false,
      parseErrors: [],
    } satisfies MarkdownTranscriptPreview);
    expect(preview.warnings.some((warning) => warning.code === 'html-kept-as-text')).toBe(false);
    expect(preview.conversations[0]?.messages).toHaveLength(1);
  });

  it('treats whitespace as an empty file', () => {
    expect(previewMarkdownTranscript(' \n\t')).toEqual({
      formatId: 'markdown-transcript',
      label: 'Generic Markdown',
      valid: false,
      sourceProvider: 'other',
      conversations: [],
      warnings: [],
      warningsTruncated: false,
      parseErrors: [{ code: 'empty-file', message: 'The file is empty.' }],
    } satisfies MarkdownTranscriptPreview);
  });

  it('returns too-large before scanning headings', () => {
    expect(
      previewMarkdownTranscript('# T\n\n## You\n\nhi\n', limits({ maxArchiveBytes: 4 })),
    ).toEqual({
      formatId: 'markdown-transcript',
      label: 'Generic Markdown',
      valid: false,
      sourceProvider: 'other',
      conversations: [],
      warnings: [],
      warningsTruncated: false,
      parseErrors: [{ code: 'too-large', message: 'The file is larger than the archive limit.' }],
    } satisfies MarkdownTranscriptPreview);
  });

  it('replaces a rejected image with its alt text', () => {
    expect(previewMarkdownTranscript('## You\n\n![diagram](javascript:alert(1))\n')).toEqual({
      formatId: 'markdown-transcript',
      label: 'Generic Markdown',
      valid: true,
      sourceProvider: 'other',
      conversations: [
        {
          messages: [
            {
              role: 'user',
              content: [{ type: 'text', text: 'diagram' }],
            },
          ],
        },
      ],
      warnings: [
        {
          code: 'attachment-skipped',
          message: 'An image URL was omitted.',
          messageIndex: 0,
          conversationIndex: 0,
        },
        missingTimestamp,
      ],
      warningsTruncated: false,
      parseErrors: [],
    } satisfies MarkdownTranscriptPreview);
  });

  it('accepts a case-folded role alias', () => {
    expect(previewMarkdownTranscript('## YOU\n\nHi\n')).toEqual({
      formatId: 'markdown-transcript',
      label: 'Generic Markdown',
      valid: true,
      sourceProvider: 'other',
      conversations: [
        {
          messages: [{ role: 'user', content: [{ type: 'text', text: 'Hi' }] }],
        },
      ],
      warnings: [missingTimestamp],
      warningsTruncated: false,
      parseErrors: [],
    } satisfies MarkdownTranscriptPreview);
  });

  it('truncates block text to the archive limit', () => {
    expect(previewMarkdownTranscript('## You\n\n123456789\n', limits({ maxTextChars: 5 }))).toEqual(
      {
        formatId: 'markdown-transcript',
        label: 'Generic Markdown',
        valid: true,
        sourceProvider: 'other',
        conversations: [
          {
            messages: [{ role: 'user', content: [{ type: 'text', text: '12345' }] }],
          },
        ],
        warnings: [
          {
            code: 'text-truncated',
            message: 'Text was shortened to the archive limit.',
            messageIndex: 0,
            conversationIndex: 0,
          },
          missingTimestamp,
        ],
        warningsTruncated: false,
        parseErrors: [],
      } satisfies MarkdownTranscriptPreview,
    );
  });

  it('omits a title that is longer than the field limit', () => {
    expect(
      previewMarkdownTranscript('# Abcd\n\n## You\n\nHi\n', limits({ maxFieldChars: 3 })),
    ).toEqual({
      formatId: 'markdown-transcript',
      label: 'Generic Markdown',
      valid: true,
      sourceProvider: 'other',
      conversations: [
        {
          messages: [{ role: 'user', content: [{ type: 'text', text: 'Hi' }] }],
        },
      ],
      warnings: [
        {
          code: 'title-truncated',
          message: 'The title was omitted because it is too long.',
          conversationIndex: 0,
        },
        missingTimestamp,
      ],
      warningsTruncated: false,
      parseErrors: [],
    } satisfies MarkdownTranscriptPreview);
  });

  it('keeps the first message when the message cap is one', () => {
    expect(
      previewMarkdownTranscript(
        '## You\n\none\n\n## Assistant\n\ntwo\n',
        limits({ maxMessages: 1 }),
      ),
    ).toEqual({
      formatId: 'markdown-transcript',
      label: 'Generic Markdown',
      valid: true,
      sourceProvider: 'other',
      conversations: [
        {
          messages: [{ role: 'user', content: [{ type: 'text', text: 'one' }] }],
        },
      ],
      warnings: [
        missingTimestamp,
        { code: 'too-many-messages', message: 'Dropped 1 messages.', conversationIndex: 0 },
      ],
      warningsTruncated: false,
      parseErrors: [],
    } satisfies MarkdownTranscriptPreview);
  });

  it('drops blocks past the block cap without per-block warnings', () => {
    expect(
      previewMarkdownTranscript(
        '## You\n\nhello\n\n```ts\nconst x = 1;\n```\n',
        limits({ maxBlocksPerMessage: 1 }),
      ),
    ).toEqual({
      formatId: 'markdown-transcript',
      label: 'Generic Markdown',
      valid: true,
      sourceProvider: 'other',
      conversations: [
        {
          messages: [{ role: 'user', content: [{ type: 'text', text: 'hello' }] }],
        },
      ],
      warnings: [
        missingTimestamp,
        { code: 'too-many-blocks', message: 'Dropped 1 blocks.', conversationIndex: 0 },
      ],
      warningsTruncated: false,
      parseErrors: [],
    } satisfies MarkdownTranscriptPreview);
  });

  it('keeps only the summary warning when the warning cap is one', () => {
    const preview = previewMarkdownTranscript(
      fixture('partial-unknown.md'),
      limits({ maxWarnings: 1 }),
    );

    expect(preview.warnings).toEqual([missingTimestamp]);
    expect(preview.warningsTruncated).toBe(true);
    expect(preview.valid).toBe(true);
  });

  it('treats CRLF and a leading BOM like the LF fixture', () => {
    const lf = fixture('valid-roles.md');
    const expected = previewMarkdownTranscript(lf);
    const crlf = previewMarkdownTranscript(lf.replaceAll('\n', '\r\n'));
    const bom = previewMarkdownTranscript(`\uFEFF${lf}`);

    expect(crlf).toEqual(expected);
    expect(bom).toEqual(expected);
    expect(blockText(crlf).some((text) => text.includes('\r'))).toBe(false);
    expect(blockText(bom).some((text) => text.includes('\r'))).toBe(false);
  });

  it('keeps a pipe inside a non-role title', () => {
    expect(previewMarkdownTranscript('# Q3 plan | draft\n\n## You\n\nHi\n')).toEqual({
      formatId: 'markdown-transcript',
      label: 'Generic Markdown',
      valid: true,
      sourceProvider: 'other',
      conversations: [
        {
          title: 'Q3 plan | draft',
          messages: [{ role: 'user', content: [{ type: 'text', text: 'Hi' }] }],
        },
      ],
      warnings: [missingTimestamp],
      warningsTruncated: false,
      parseErrors: [],
    } satisfies MarkdownTranscriptPreview);
  });

  it('keeps a non-role pipe heading as text without an invalid timestamp', () => {
    expect(previewMarkdownTranscript('## You\n\nSee:\n\n## Pros | Cons\n\nok\n')).toEqual({
      formatId: 'markdown-transcript',
      label: 'Generic Markdown',
      valid: true,
      sourceProvider: 'other',
      conversations: [
        {
          messages: [
            {
              role: 'user',
              content: [{ type: 'text', text: 'See:\n\n## Pros | Cons\n\nok' }],
            },
          ],
        },
      ],
      warnings: [
        {
          code: 'unknown-heading',
          message: 'A heading was not a role and was kept as text.',
          messageIndex: 0,
          conversationIndex: 0,
        },
        missingTimestamp,
      ],
      warningsTruncated: false,
      parseErrors: [],
    } satisfies MarkdownTranscriptPreview);
  });

  it('keeps lower-level headings inside the assistant message', () => {
    expect(
      previewMarkdownTranscript(
        '## You\n\nq\n\n## Assistant\n\n### Response\n\na\n\n### User\n\nb\n',
      ),
    ).toEqual({
      formatId: 'markdown-transcript',
      label: 'Generic Markdown',
      valid: true,
      sourceProvider: 'other',
      conversations: [
        {
          messages: [
            { role: 'user', content: [{ type: 'text', text: 'q' }] },
            {
              role: 'assistant',
              content: [{ type: 'text', text: '### Response\n\na\n\n### User\n\nb' }],
            },
          ],
        },
      ],
      warnings: [missingTimestamp],
      warningsTruncated: false,
      parseErrors: [],
    } satisfies MarkdownTranscriptPreview);
  });

  it('absorbs later headings into an unclosed math block', () => {
    expect(previewMarkdownTranscript('## You\n\n$$\nx\n\n## Assistant\n\ny\n')).toEqual({
      formatId: 'markdown-transcript',
      label: 'Generic Markdown',
      valid: true,
      sourceProvider: 'other',
      conversations: [
        {
          messages: [
            {
              role: 'user',
              content: [{ type: 'math', text: 'x\n\n## Assistant\n\ny', displayMode: 'block' }],
            },
          ],
        },
      ],
      warnings: [
        {
          code: 'unclosed-math',
          message: 'A $$ math block was left open.',
          messageIndex: 0,
          conversationIndex: 0,
        },
        missingTimestamp,
      ],
      warningsTruncated: false,
      parseErrors: [],
    } satisfies MarkdownTranscriptPreview);
  });

  it('splits inline math without treating prices or code spans as math', () => {
    expect(previewMarkdownTranscript('## You\n\nCost $5 and $10, `$x$`, and $a + b$.\n')).toEqual({
      formatId: 'markdown-transcript',
      label: 'Generic Markdown',
      valid: true,
      sourceProvider: 'other',
      conversations: [
        {
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: 'Cost $5 and $10, `$x$`, and ' },
                { type: 'math', text: 'a + b', displayMode: 'inline' },
                { type: 'text', text: '.' },
              ],
            },
          ],
        },
      ],
      warnings: [missingTimestamp],
      warningsTruncated: false,
      parseErrors: [],
    } satisfies MarkdownTranscriptPreview);
  });

  it('does not warn about an image in a dropped message', () => {
    const preview = previewMarkdownTranscript(
      '## You\n\none\n\n## Assistant\n\n![x](javascript:1)\n',
      limits({ maxMessages: 1 }),
    );

    expect(preview.conversations).toEqual([
      {
        messages: [{ role: 'user', content: [{ type: 'text', text: 'one' }] }],
      },
    ]);
    expect(preview.warnings).toEqual([
      missingTimestamp,
      { code: 'too-many-messages', message: 'Dropped 1 messages.', conversationIndex: 0 },
    ]);
  });

  it('treats Unicode whitespace as indentation for headings and fences', () => {
    const preview = previewMarkdownTranscript(
      '\u00A0## You\n\nHi\n\n\u00A0```ts\nconst x = 1;\n\u00A0```\n',
    );

    expect(preview.valid).toBe(true);
    expect(preview.parseErrors).toEqual([]);
    expect(preview.conversations).toEqual([
      {
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: 'Hi' },
              { type: 'code', text: 'const x = 1;', language: 'ts' },
            ],
          },
        ],
      },
    ]);
    expect(preview.warnings).toEqual([missingTimestamp]);
  });

  it('opens a backtick fence when tildes follow the marker', () => {
    expect(previewMarkdownTranscript('## You\n\n```~lang\nconst x = 1;\n```\n')).toEqual({
      formatId: 'markdown-transcript',
      label: 'Generic Markdown',
      valid: true,
      sourceProvider: 'other',
      conversations: [
        {
          messages: [
            {
              role: 'user',
              content: [{ type: 'code', text: 'const x = 1;' }],
            },
          ],
        },
      ],
      warnings: [missingTimestamp],
      warningsTruncated: false,
      parseErrors: [],
    } satisfies MarkdownTranscriptPreview);
  });

  it('does not warn when an inline code span separates < from a letter', () => {
    const preview = previewMarkdownTranscript('## You\n\n<`x`b>\n');

    expect(preview.conversations).toEqual([
      {
        messages: [
          {
            role: 'user',
            content: [{ type: 'text', text: '<`x`b>' }],
          },
        ],
      },
    ]);
    expect(preview.warnings).toEqual([missingTimestamp]);
  });

  it('does not treat HTML inside an inline code span as HTML text', () => {
    const preview = previewMarkdownTranscript('## You\n\nSee `<div>` now\n');

    expect(preview.conversations).toEqual([
      {
        messages: [
          {
            role: 'user',
            content: [{ type: 'text', text: 'See `<div>` now' }],
          },
        ],
      },
    ]);
    expect(preview.warnings).toEqual([missingTimestamp]);
  });

  it('still warns when HTML sits outside an inline code span', () => {
    const preview = previewMarkdownTranscript('## You\n\nSee <b> and `<div>`\n');

    expect(preview.warnings).toEqual([
      {
        code: 'html-kept-as-text',
        message: 'HTML was kept as text.',
        messageIndex: 0,
        conversationIndex: 0,
      },
      missingTimestamp,
    ]);
  });

  it('keeps a role-shaped H1 as the title when the next heading is a deeper role', () => {
    expect(previewMarkdownTranscript('# You\n\n## Assistant\n\nHi\n').conversations).toEqual([
      {
        title: 'You',
        messages: [{ role: 'assistant', content: [{ type: 'text', text: 'Hi' }] }],
      },
    ]);
    expect(
      previewMarkdownTranscript('# User:\n\n## Assistant\n\nHi\n').conversations[0]?.title,
    ).toBe('User:');
  });

  it('keeps same-level role headings in one conversation', () => {
    const preview = previewMarkdownTranscript('# You\n\n# Assistant\n\nHi\n');

    expect(preview.conversations).toEqual([
      {
        messages: [{ role: 'assistant', content: [{ type: 'text', text: 'Hi' }] }],
      },
    ]);
    expect(preview.warnings).toContainEqual({
      code: 'empty-message',
      message: 'An empty role section was skipped.',
      conversationIndex: 0,
    });
  });

  it('keeps a non-role H1 as the title of one conversation', () => {
    expect(previewMarkdownTranscript('# Notes\n\n# You\n\nHi\n').conversations).toEqual([
      {
        title: 'Notes',
        messages: [{ role: 'user', content: [{ type: 'text', text: 'Hi' }] }],
      },
    ]);
  });

  it('starts a new conversation only when an H1 is followed by a role at the role level', () => {
    const preview = previewMarkdownTranscript(
      'Intro\n\n# Alpha\n\n## You\n\none\n\n# Beta\n\n## Assistant\n\ntwo\n\n## You\n\n# Summary\n\ndetails\n',
    );

    expect(preview.conversations).toEqual([
      {
        title: 'Alpha',
        messages: [{ role: 'user', content: [{ type: 'text', text: 'one' }] }],
      },
      {
        title: 'Beta',
        messages: [
          { role: 'assistant', content: [{ type: 'text', text: 'two' }] },
          { role: 'user', content: [{ type: 'text', text: '# Summary\n\ndetails' }] },
        ],
      },
    ]);
    expect(preview.warnings).toEqual([
      {
        code: 'preamble',
        message: 'Text before the first role heading was not imported.',
        conversationIndex: 0,
      },
      { ...missingTimestamp, conversationIndex: 0 },
      { ...missingTimestamp, conversationIndex: 1 },
    ]);
  });

  it('resets title truncation for each conversation and caps messages per conversation', () => {
    const preview = previewMarkdownTranscript(
      '# AAAA\n\n## You\n\none\n\n## Assistant\n\ntwo\n\n# BBBB\n\n## You\n\nthree\n\n## Assistant\n\nfour\n',
      limits({ maxFieldChars: 3, maxMessages: 1 }),
    );

    expect(preview.conversations).toEqual([
      { messages: [{ role: 'user', content: [{ type: 'text', text: 'one' }] }] },
      { messages: [{ role: 'user', content: [{ type: 'text', text: 'three' }] }] },
    ]);
    expect(preview.warnings).toEqual([
      {
        code: 'title-truncated',
        message: 'The title was omitted because it is too long.',
        conversationIndex: 0,
      },
      {
        code: 'title-truncated',
        message: 'The title was omitted because it is too long.',
        conversationIndex: 1,
      },
      { ...missingTimestamp, conversationIndex: 0 },
      { code: 'too-many-messages', message: 'Dropped 1 messages.', conversationIndex: 0 },
      { ...missingTimestamp, conversationIndex: 1 },
      { code: 'too-many-messages', message: 'Dropped 1 messages.', conversationIndex: 1 },
    ]);
  });

  it('drops a conversation whose sections have no blocks and still accepts the file', () => {
    const preview = previewMarkdownTranscript(
      '## You\n\nkept\n\n# Empty\n\n## Assistant\n\n![](javascript:alert(1))\n',
    );

    expect(preview.valid).toBe(true);
    expect(preview.conversations).toEqual([
      { messages: [{ role: 'user', content: [{ type: 'text', text: 'kept' }] }] },
    ]);
    expect(preview.warnings).toContainEqual({
      code: 'empty-message',
      message: 'An empty role section was skipped.',
    });
  });

  it('reads an Unknown heading as a role and turns \\$ into a dollar', () => {
    expect(previewMarkdownTranscript('## Unknown\n\n\\$x\\$\n').conversations).toEqual([
      {
        messages: [{ role: 'unknown', content: [{ type: 'text', text: '$x$' }] }],
      },
    ]);
  });

  it('caps warnings across the file', () => {
    const preview = previewMarkdownTranscript(
      'Intro\n\n# Alpha\n\n## You\n\none\n\n# Beta\n\n## Assistant\n\ntwo\n',
      limits({ maxWarnings: 1 }),
    );

    expect(preview.warnings).toEqual([{ ...missingTimestamp, conversationIndex: 0 }]);
    expect(preview.warningsTruncated).toBe(true);
  });
});

function blockText(preview: MarkdownTranscriptPreview): string[] {
  const texts: string[] = [];
  for (const conversation of preview.conversations) {
    for (const message of conversation.messages) {
      for (const block of message.content) {
        const text = contentText(block);
        if (text !== undefined) texts.push(text);
      }
    }
  }
  return texts;
}

function contentText(block: ContentBlock): string | undefined {
  switch (block.type) {
    case 'text':
    case 'code':
    case 'math':
      return block.text;
    case 'unsupported':
      return block.text;
    case 'attachment-ref':
      return undefined;
  }
}
