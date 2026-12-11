import { MAX_ARCHIVE_BYTES } from '../domain/limits.ts';
import { isUtcTimestamp } from '../domain/snapshot.ts';
import type { ContentBlock, Conversation, Message, MessageRole } from '../domain/types.ts';
import { codeSpanRanges, fenceMarker, parseAtx } from './markdown-transcript.ts';

const ROLE_LABEL: Readonly<Record<MessageRole, string>> = {
  user: 'You',
  assistant: 'Assistant',
  system: 'System',
  developer: 'Developer',
  tool: 'Tool',
  unknown: 'Unknown',
};

const EM_DASH = ' \u2014 ';

export interface MarkdownExportCounts {
  conversations: number;
  messages: number;
}

export type MarkdownExportResult =
  | { status: 'exported'; markdown: string; counts: MarkdownExportCounts }
  | { status: 'empty' }
  | { status: 'too-large' };

export function exportMarkdownTranscript(
  rows: { conversations: readonly Conversation[]; messages: readonly Message[] },
  options?: { maxArchiveBytes?: number },
): MarkdownExportResult {
  const messagesByConversation = new Map<string, Message[]>();
  for (const message of rows.messages) {
    const list = messagesByConversation.get(message.conversationId) ?? [];
    list.push(message);
    messagesByConversation.set(message.conversationId, list);
  }
  const conversations = [...rows.conversations]
    .filter((conversation) => conversation.trashedAt === undefined)
    .sort((left, right) => compareText(left.id, right.id));
  if (conversations.length === 0) return { status: 'empty' };
  let messageCount = 0;
  const parts = conversations.map((conversation) => {
    const messages = [...(messagesByConversation.get(conversation.id) ?? [])].sort(
      (left, right) => left.sequence - right.sequence,
    );
    messageCount += messages.length;
    return renderConversation(conversation, messages);
  });
  const markdown = `${parts.join('\n\n')}\n`;
  const maxArchiveBytes = options?.maxArchiveBytes ?? MAX_ARCHIVE_BYTES;
  if (new TextEncoder().encode(markdown).byteLength > maxArchiveBytes) {
    return { status: 'too-large' };
  }
  return {
    status: 'exported',
    markdown,
    counts: { conversations: conversations.length, messages: messageCount },
  };
}

function renderConversation(conversation: Conversation, messages: readonly Message[]): string {
  const parts = [renderTitle(conversation.title)];
  for (const message of messages) {
    const body = renderMessage(message);
    parts.push(body === '' ? renderRole(message) : `${renderRole(message)}\n\n${body}`);
  }
  return parts.join('\n\n');
}

function renderTitle(title: string): string {
  const flat = title.replaceAll('\r\n', ' ').replaceAll('\n', ' ').replaceAll('\r', ' ');
  const shown = flat.trim() === '' ? 'Untitled conversation' : flat;
  const safe = /[ \t]+#+[ \t]*$/u.test(shown) ? `${shown} #` : shown;
  return `# ${safe}`;
}

function renderRole(message: Message): string {
  const label = ROLE_LABEL[message.role];
  if (message.createdAt !== undefined && isUtcTimestamp(message.createdAt)) {
    return `## ${label}${EM_DASH}${message.createdAt}`;
  }
  return `## ${label}`;
}

function renderMessage(message: Message): string {
  const parts: string[] = [];
  let paragraph = '';
  let paragraphKind: 'empty' | 'text' | 'math' = 'empty';

  function flushParagraph(): void {
    if (paragraph === '') return;
    parts.push(paragraph);
    paragraph = '';
    paragraphKind = 'empty';
  }

  message.content.forEach((block, index) => {
    if (block.type === 'text') {
      if (paragraphKind === 'math' && textStartsWithStructuralLine(block.text)) flushParagraph();
      const escaped =
        paragraphKind === 'math' ? escapeTextAfterInline(block.text) : escapeTextBlock(block.text);
      if (paragraphKind === 'text') paragraph += `\n\n${escaped}`;
      else paragraph += escaped;
      paragraphKind = 'text';
      return;
    }
    if (
      block.type === 'math' &&
      block.displayMode === 'inline' &&
      canInline(block.text, paragraph, followingChar(message.content, index))
    ) {
      paragraph += `$${block.text}$`;
      paragraphKind = 'math';
      return;
    }
    if (block.type === 'math') {
      flushParagraph();
      parts.push(renderMathBlock(block.text));
      return;
    }
    if (block.type === 'code') {
      flushParagraph();
      parts.push(renderCode(block.text, block.language));
      return;
    }
    flushParagraph();
    parts.push(escapeTextBlock(block.label));
  });
  flushParagraph();
  return parts.join('\n\n');
}

function canInline(text: string, paragraph: string, next: string | undefined): boolean {
  if (text.length === 0 || text.includes('$') || text.includes('\n')) return false;
  if (/^\s/u.test(text) || /\s$/u.test(text)) return false;
  if (paragraph.at(-1) === '\\') return false;
  return next === undefined || !/\d/u.test(next);
}

function followingChar(blocks: readonly ContentBlock[], index: number): string | undefined {
  const next = blocks[index + 1];
  if (next?.type === 'text') return normalizeNewlines(next.text)[0];
  if (next?.type === 'math' && next.displayMode === 'inline') return '$';
  return undefined;
}

function renderMathBlock(text: string): string {
  const body = normalizeNewlines(text)
    .split('\n')
    .map((line) => escapeStructuralLine(line, 'math'))
    .join('\n');
  return `$$\n${body}\n$$`;
}

function renderCode(text: string, language: string | undefined): string {
  const normalized = normalizeNewlines(text);
  let longest = 0;
  for (const line of normalized.split('\n')) {
    for (const run of line.match(/`+/gu) ?? []) longest = Math.max(longest, run.length);
  }
  const fence = '`'.repeat(Math.max(3, longest + 1));
  const info = language !== undefined && /^[A-Za-z0-9_+-]+$/u.test(language) ? language : '';
  return `${fence}${info}\n${normalized}\n${fence}`;
}

function textStartsWithStructuralLine(value: string): boolean {
  const first = normalizeNewlines(value).split('\n')[0] ?? '';
  return escapeStructuralLine(first, 'text') !== first;
}

function escapeTextAfterInline(value: string): string {
  return normalizeNewlines(value)
    .split('\n')
    .map((line, index) =>
      index === 0 ? escapeDollars(line) : escapeDollars(escapeStructuralLine(line, 'text')),
    )
    .join('\n');
}

function escapeTextBlock(value: string): string {
  return normalizeNewlines(value)
    .split('\n')
    .map((line) => escapeDollars(escapeStructuralLine(line, 'text')))
    .join('\n');
}

function escapeStructuralLine(line: string, mode: 'text' | 'math'): string {
  const bare = line.replace(/^\\+/u, '');
  const structural =
    mode === 'math'
      ? bare.trim() === '$$'
      : parseAtx(bare) !== undefined || fenceMarker(bare) !== undefined;
  return structural ? `\\${line}` : line;
}

function escapeDollars(line: string): string {
  const ranges = codeSpanRanges(line);
  let out = '';
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index] ?? '';
    const insideCode = ranges.some((range) => index >= range.start && index < range.end);
    out += char === '$' && !insideCode ? '\\$' : char;
  }
  return out;
}

function normalizeNewlines(value: string): string {
  return value.replaceAll('\r\n', '\n').replaceAll('\r', '\n');
}

function compareText(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}
