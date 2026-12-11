import { describe, expect, it } from 'vitest';
import { exportMarkdownTranscript } from '../../../src/importers/markdown-export.ts';
import { previewMarkdownTranscript } from '../../../src/importers/markdown-transcript.ts';
import type {
  ContentBlock,
  Conversation,
  Message,
  MessageRole,
} from '../../../src/domain/types.ts';

const capturedAt = '2026-01-01T00:00:00.000Z';

function conversation(id: string, title: string): Conversation {
  return {
    id,
    sourceProvider: 'other',
    sourceKey: `other:markdown:fnv1a64:${id.padStart(16, '0').slice(0, 16)}`,
    title,
    firstCapturedAt: capturedAt,
    lastCapturedAt: capturedAt,
    captureMode: 'import',
    contentHash: 'fnv1a64:0000000000000000',
    messageCount: 0,
    pinned: false,
    archived: true,
    lastCaptureStatus: 'ok',
  };
}

function message(
  conversationId: string,
  sequence: number,
  role: MessageRole,
  content: ContentBlock[],
  createdAt?: string,
): Message {
  return {
    id: `${conversationId}-${String(sequence)}`,
    conversationId,
    sequence,
    role,
    content,
    normalizedText: '',
    contentHash: 'hash',
    ...(createdAt === undefined ? {} : { createdAt }),
  };
}

function roundTrip(conversations: Conversation[], messages: Message[]) {
  const exported = exportMarkdownTranscript({ conversations, messages });
  expect(exported.status).toBe('exported');
  if (exported.status !== 'exported') throw new Error('expected markdown');
  return previewMarkdownTranscript(exported.markdown);
}

function normalized(blocks: readonly ContentBlock[]): ContentBlock[] {
  const merged: ContentBlock[] = [];
  for (const block of blocks) {
    const previous = merged.at(-1);
    if (block.type === 'text') {
      const text = trimEdgeLines(block.text.replaceAll('\r\n', '\n').replaceAll('\r', '\n'));
      if (text === '') continue;
      if (previous?.type === 'text') previous.text = `${previous.text}\n\n${text}`;
      else merged.push({ type: 'text', text });
      continue;
    }
    if (block.type === 'math') {
      merged.push({ ...block, text: block.text.trim() });
      continue;
    }
    merged.push(block);
  }
  return merged;
}

function trimEdgeLines(value: string): string {
  const lines = value.split('\n');
  while (lines.length > 0 && (lines[0]?.trim() ?? '') === '') lines.shift();
  while (lines.length > 0 && (lines.at(-1)?.trim() ?? '') === '') lines.pop();
  return lines.join('\n');
}

describe('exportMarkdownTranscript', () => {
  it('round-trips roles and text, code, and math after normalization', () => {
    const first = conversation('b', 'You');
    const second = conversation('a', 'Assistant\nline');
    const third = conversation('c', '   ');
    const rows = {
      conversations: [first, second, third],
      messages: [
        message('b', 1, 'assistant', [{ type: 'text', text: '## You' }]),
        message('b', 0, 'user', [{ type: 'text', text: '# Next' }], capturedAt),
        message('a', 0, 'user', [
          { type: 'text', text: '\\# Next' },
          { type: 'text', text: '$x$' },
          { type: 'text', text: 'keep \\$' },
          { type: 'text', text: 'code `$` span' },
          { type: 'math', text: 'E=mc^2', displayMode: 'inline' },
          { type: 'code', text: 'const fence = ` ``` `;\n```', language: 'ts' },
          { type: 'math', text: 'a\n$$\nb', displayMode: 'block' },
        ]),
        message('c', 2, 'unknown', [{ type: 'text', text: 'later' }]),
        message('c', 0, 'system', [{ type: 'text', text: 'sys' }]),
        message('c', 1, 'developer', [{ type: 'text', text: 'dev' }]),
      ],
    };
    const exported = exportMarkdownTranscript(rows);
    expect(exported.status).toBe('exported');
    if (exported.status !== 'exported') return;
    const preview = previewMarkdownTranscript(exported.markdown);

    expect(preview.conversations.map((item) => item.title)).toEqual([
      'Assistant line',
      'You',
      'Untitled conversation',
    ]);
    const [assistantLine, you, untitled] = preview.conversations;
    expect(you?.messages.map((item) => item.role)).toEqual(['user', 'assistant']);
    expect(you?.messages[0]?.sourceCreatedAt).toBe(capturedAt);
    expect(you?.messages.map((item) => normalized(item.content))).toEqual([
      [{ type: 'text', text: '# Next' }],
      [{ type: 'text', text: '## You' }],
    ]);
    expect(assistantLine?.messages[0]?.content.map((block) => normalizeBlock(block))).toEqual([
      { type: 'text', text: '\\# Next\n\n$x$\n\nkeep \\$\n\ncode `$` span' },
      { type: 'math', text: 'E=mc^2', displayMode: 'inline' },
      { type: 'code', text: 'const fence = ` ``` `;\n```', language: 'ts' },
      { type: 'math', text: 'a\n$$\nb', displayMode: 'block' },
    ]);
    expect(untitled?.messages.map((item) => item.role)).toEqual(['system', 'developer', 'unknown']);
    expect(exported.counts).toEqual({ conversations: 3, messages: 6 });
  });

  it('keeps a third-party answer that contains # Summary as one conversation', () => {
    const notes = conversation('1', 'Thread');
    const preview = roundTrip(
      [notes],
      [
        message('1', 0, 'user', [{ type: 'text', text: 'Question' }]),
        message('1', 1, 'assistant', [{ type: 'text', text: 'Before\n\n# Summary\n\nAfter' }]),
      ],
    );

    expect(preview.conversations).toHaveLength(1);
    expect(normalized(preview.conversations[0]?.messages[1]?.content ?? [])).toEqual([
      { type: 'text', text: 'Before\n\n# Summary\n\nAfter' },
    ]);
  });

  it('keeps a title whose closing hashes are followed by whitespace', () => {
    const spaced = conversation('1', 'Notes # ');
    const newline = conversation('2', 'Notes #\n');
    const preview = roundTrip(
      [spaced, newline],
      [
        message('1', 0, 'user', [{ type: 'text', text: 'A' }]),
        message('2', 0, 'user', [{ type: 'text', text: 'B' }]),
      ],
    );

    expect(preview.conversations.map((item) => item.title)).toEqual(['Notes #', 'Notes #']);
  });

  it('round-trips a structural line that follows inline math', () => {
    const notes = conversation('1', 'Math');
    const preview = roundTrip(
      [notes],
      [
        message('1', 0, 'user', [
          { type: 'math', text: 'x', displayMode: 'inline' },
          { type: 'text', text: '# Next' },
        ]),
        message('1', 1, 'assistant', [
          { type: 'math', text: 'y', displayMode: 'inline' },
          { type: 'text', text: '```' },
        ]),
      ],
    );

    expect(normalized(preview.conversations[0]?.messages[0]?.content ?? [])).toEqual([
      { type: 'math', text: 'x', displayMode: 'inline' },
      { type: 'text', text: '# Next' },
    ]);
    expect(normalized(preview.conversations[0]?.messages[1]?.content ?? [])).toEqual([
      { type: 'math', text: 'y', displayMode: 'inline' },
      { type: 'text', text: '```' },
    ]);
  });

  it('writes attachment and unsupported blocks as their label', () => {
    const notes = conversation('1', 'Files');
    const exported = exportMarkdownTranscript({
      conversations: [notes],
      messages: [
        message('1', 0, 'user', [
          { type: 'attachment-ref', label: 'diagram', url: 'https://example.invalid/secret' },
          { type: 'unsupported', label: 'widget', text: 'https://example.invalid/other' },
        ]),
      ],
    });

    expect(exported.status).toBe('exported');
    if (exported.status !== 'exported') return;
    expect(exported.markdown).toContain('diagram');
    expect(exported.markdown).toContain('widget');
    expect(exported.markdown).not.toContain('https://');
  });

  it('leaves out chats in Trash', () => {
    const kept = conversation('1', 'Kept');
    const trashed = { ...conversation('2', 'Trashed'), trashedAt: capturedAt };
    const exported = exportMarkdownTranscript({
      conversations: [trashed, kept],
      messages: [
        message('1', 0, 'user', [{ type: 'text', text: 'Stay' }]),
        message('2', 0, 'user', [{ type: 'text', text: 'Gone' }]),
      ],
    });
    expect(exported.status).toBe('exported');
    if (exported.status !== 'exported') return;
    expect(exported.markdown).toContain('Kept');
    expect(exported.markdown).toContain('Stay');
    expect(exported.markdown).not.toContain('Trashed');
    expect(exported.markdown).not.toContain('Gone');
    expect(exported.counts).toEqual({ conversations: 1, messages: 1 });
    expect(exportMarkdownTranscript({ conversations: [trashed], messages: [] })).toEqual({
      status: 'empty',
    });
  });

  it('returns empty when there are no conversations and too-large past the byte cap', () => {
    expect(exportMarkdownTranscript({ conversations: [], messages: [] })).toEqual({
      status: 'empty',
    });
    const huge = conversation('1', 'Big');
    const text = 'x'.repeat(64);
    const exported = exportMarkdownTranscript(
      {
        conversations: [huge],
        messages: [message('1', 0, 'user', [{ type: 'text', text }])],
      },
      { maxArchiveBytes: 8 },
    );
    expect(exported).toEqual({ status: 'too-large' });
  });
});

function normalizeBlock(block: ContentBlock): ContentBlock {
  if (block.type === 'text') {
    return { type: 'text', text: trimEdgeLines(block.text) };
  }
  if (block.type === 'math') return { ...block, text: block.text.trim() };
  return block;
}
