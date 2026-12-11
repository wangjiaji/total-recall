import {
  MAX_ARCHIVE_BYTES,
  MAX_BLOCKS_PER_MESSAGE,
  MAX_CAPTURE_MESSAGES,
  MAX_FIELD_CHARS,
  MAX_TEXT_CHARS,
  MAX_WARNINGS,
} from '../domain/limits.ts';
import { attachmentUrl, isUtcTimestamp } from '../domain/snapshot.ts';
import type { ContentBlock, MessageRole } from '../domain/types.ts';

export interface MarkdownImportLimits {
  maxArchiveBytes: number;
  maxMessages: number;
  maxBlocksPerMessage: number;
  maxTextChars: number;
  maxFieldChars: number;
  maxWarnings: number;
}

export const DEFAULT_MARKDOWN_IMPORT_LIMITS: MarkdownImportLimits = {
  maxArchiveBytes: MAX_ARCHIVE_BYTES,
  maxMessages: MAX_CAPTURE_MESSAGES,
  maxBlocksPerMessage: MAX_BLOCKS_PER_MESSAGE,
  maxTextChars: MAX_TEXT_CHARS,
  maxFieldChars: MAX_FIELD_CHARS,
  maxWarnings: MAX_WARNINGS,
};

export type MarkdownPreviewIssueCode =
  | 'empty-file'
  | 'too-large'
  | 'ambiguous-format'
  | 'preamble'
  | 'unknown-heading'
  | 'empty-message'
  | 'invalid-timestamp'
  | 'unclosed-fence'
  | 'unclosed-math'
  | 'html-kept-as-text'
  | 'attachment-skipped'
  | 'text-truncated'
  | 'title-truncated'
  | 'missing-timestamp'
  | 'too-many-messages'
  | 'too-many-blocks';

export interface MarkdownPreviewIssue {
  code: MarkdownPreviewIssueCode;
  message: string;
  messageIndex?: number;
  conversationIndex?: number;
}

export interface MarkdownPreviewMessage {
  role: MessageRole;
  content: ContentBlock[];
  sourceCreatedAt?: string;
}

export interface MarkdownPreviewConversation {
  title?: string;
  messages: MarkdownPreviewMessage[];
}

export interface MarkdownTranscriptPreview {
  formatId: 'markdown-transcript';
  label: 'Generic Markdown';
  valid: boolean;
  sourceProvider: 'other';
  conversations: MarkdownPreviewConversation[];
  warnings: MarkdownPreviewIssue[];
  warningsTruncated: boolean;
  parseErrors: MarkdownPreviewIssue[];
}

const ISSUE_TEXT = {
  'empty-file': 'The file is empty.',
  'too-large': 'The file is larger than the archive limit.',
  'ambiguous-format': 'No role headings found.',
  preamble: 'Text before the first role heading was not imported.',
  'unknown-heading': 'A heading was not a role and was kept as text.',
  'empty-message': 'An empty role section was skipped.',
  'invalid-timestamp': 'A heading timestamp was omitted.',
  'unclosed-fence': 'A code fence was left open.',
  'unclosed-math': 'A $$ math block was left open.',
  'html-kept-as-text': 'HTML was kept as text.',
  'attachment-skipped': 'An image URL was omitted.',
  'text-truncated': 'Text was shortened to the archive limit.',
  'title-truncated': 'The title was omitted because it is too long.',
  'missing-timestamp': 'No message has a timestamp.',
} as const;

const ROLE_ALIASES: Readonly<Record<string, MessageRole>> = {
  user: 'user',
  human: 'user',
  me: 'user',
  you: 'user',
  prompt: 'user',
  assistant: 'assistant',
  chatgpt: 'assistant',
  gpt: 'assistant',
  claude: 'assistant',
  gemini: 'assistant',
  model: 'assistant',
  ai: 'assistant',
  bot: 'assistant',
  response: 'assistant',
  system: 'system',
  developer: 'developer',
  tool: 'tool',
  function: 'tool',
  unknown: 'unknown',
};

const EM_DASH = ' \u2014 ';
const PIPE = ' | ';
const HTML_TEXT = /<[A-Za-z/]/u;

type FailureCode = 'empty-file' | 'too-large' | 'ambiguous-format';

export interface RoleHeading {
  kind: 'role';
  role: MessageRole;
  invalidTimestamp: boolean;
  sourceCreatedAt?: string;
}

export type HeadingClass = RoleHeading | { kind: 'other' };

interface SectionState {
  role: MessageRole;
  sourceCreatedAt?: string;
  invalidTimestamp: boolean;
  unknown: number;
  hasBody: boolean;
  lines: string[];
  events: SectionEvent[];
}

type SectionEvent =
  | { type: 'lines'; lines: string[] }
  | { type: 'code'; text: string; language?: string; unclosed: boolean }
  | { type: 'math'; text: string; unclosed: boolean };

type Mode =
  | { kind: 'text' }
  | { kind: 'fence'; char: '`' | '~'; length: number; language?: string; lines: string[] }
  | { kind: 'math'; lines: string[] };

interface Chunk {
  block?: ContentBlock;
  warnings: MarkdownPreviewIssue[];
  unclosed?: 'fence' | 'math';
}

type BuiltSection =
  | { kind: 'empty'; warnings: MarkdownPreviewIssue[] }
  | {
      kind: 'message';
      message: MarkdownPreviewMessage;
      warnings: MarkdownPreviewIssue[];
      droppedBlocks: number;
    };

export function previewMarkdownTranscript(
  text: string,
  limits: MarkdownImportLimits = DEFAULT_MARKDOWN_IMPORT_LIMITS,
): MarkdownTranscriptPreview {
  if (utf8Bytes(text) > limits.maxArchiveBytes) return failed('too-large');
  if (text.trim() === '') return failed('empty-file');
  return parseDocument(normalizedLines(text), limits);
}

function failed(code: FailureCode): MarkdownTranscriptPreview {
  return {
    formatId: 'markdown-transcript',
    label: 'Generic Markdown',
    valid: false,
    sourceProvider: 'other',
    conversations: [],
    warnings: [],
    warningsTruncated: false,
    parseErrors: [{ code, message: ISSUE_TEXT[code] }],
  };
}

interface DraftConversation {
  preamble: boolean;
  title?: string;
  titleClaimed: boolean;
  titleTruncated: boolean;
  built: BuiltSection[];
}

function emptyDraft(): DraftConversation {
  return { preamble: false, titleClaimed: false, titleTruncated: false, built: [] };
}

function parseDocument(
  lines: readonly string[],
  limits: MarkdownImportLimits,
): MarkdownTranscriptPreview {
  let roleLevel: number | null = null;
  let section: SectionState | null = null;
  let mode: Mode = { kind: 'text' };
  let draft = emptyDraft();
  const drafts: DraftConversation[] = [];

  function claimTitle(text: string): void {
    draft.titleClaimed = true;
    if (text.length > limits.maxFieldChars) draft.titleTruncated = true;
    else if (text.length > 0) draft.title = text;
  }

  function closeSection(): void {
    if (section === null) return;
    flushLines(section);
    draft.built.push(buildSection(section, limits));
    section = null;
  }

  function absorbText(value: string): void {
    if (section === null) {
      if (value.trim() !== '') draft.preamble = true;
      return;
    }
    if (value.trim() !== '') section.hasBody = true;
    section.lines.push(value);
  }

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    if (mode.kind === 'fence') {
      const marker = fenceMarker(line);
      if (
        marker !== undefined &&
        marker.char === mode.char &&
        marker.length >= mode.length &&
        marker.rest.trim() === ''
      ) {
        if (section !== null) {
          flushLines(section);
          section.events.push(codeEvent(mode.lines, mode.language, false));
        }
        mode = { kind: 'text' };
      } else {
        mode.lines.push(line);
      }
      continue;
    }

    if (mode.kind === 'math') {
      const unescaped = structuralBody(line, 'math');
      if (unescaped !== undefined) {
        mode.lines.push(unescaped);
        continue;
      }
      if (line.trim() === '$$') {
        if (section !== null) {
          flushLines(section);
          section.events.push({
            type: 'math',
            text: mode.lines.join('\n').trim(),
            unclosed: false,
          });
        }
        mode = { kind: 'text' };
      } else {
        mode.lines.push(line);
      }
      continue;
    }

    const unescaped = structuralBody(line, 'text');
    if (unescaped !== undefined) {
      absorbText(unescaped);
      continue;
    }

    if (line.trim() === '$$') {
      if (section === null) draft.preamble = true;
      else {
        flushLines(section);
        section.hasBody = true;
      }
      mode = { kind: 'math', lines: [] };
      continue;
    }

    const opened = fenceMarker(line);
    if (opened !== undefined) {
      if (section === null) draft.preamble = true;
      else {
        flushLines(section);
        section.hasBody = true;
      }
      const language = fenceLanguage(opened.rest);
      mode =
        language === undefined
          ? { kind: 'fence', char: opened.char, length: opened.length, lines: [] }
          : {
              kind: 'fence',
              char: opened.char,
              length: opened.length,
              language,
              lines: [],
            };
      continue;
    }

    const atx = parseAtx(line);
    if (atx !== undefined) {
      const classified = classifyHeading(atx.text);
      const nextLevel = headingRoleLevel(nextNonBlank(lines, index));
      if (
        roleLevel === null &&
        atx.level === 1 &&
        classified.kind === 'role' &&
        nextLevel !== undefined &&
        nextLevel > 1
      ) {
        claimTitle(atx.text);
        continue;
      }
      if (classified.kind === 'role' && (roleLevel === null || atx.level === roleLevel)) {
        closeSection();
        if (roleLevel === null) roleLevel = atx.level;
        section = createSection(classified);
        continue;
      }
      if (atx.level === 1 && roleLevel !== null && nextLevel === roleLevel) {
        closeSection();
        drafts.push(draft);
        draft = emptyDraft();
        claimTitle(atx.text);
        continue;
      }
      if (section === null && atx.level === 1 && !draft.titleClaimed) {
        claimTitle(atx.text);
        continue;
      }
      if (section !== null && roleLevel !== null && atx.level === roleLevel) {
        section.unknown += 1;
      }
    }

    absorbText(line);
  }

  if (mode.kind !== 'text' && section !== null) {
    flushLines(section);
    section.hasBody = true;
    if (mode.kind === 'fence') {
      section.events.push(codeEvent(mode.lines, mode.language, true));
    } else {
      section.events.push({
        type: 'math',
        text: mode.lines.join('\n').trim(),
        unclosed: true,
      });
    }
  }

  closeSection();
  drafts.push(draft);
  if (roleLevel === null) return failed('ambiguous-format');
  return combineDrafts(drafts, limits);
}

function nextNonBlank(lines: readonly string[], index: number): string | undefined {
  for (let cursor = index + 1; cursor < lines.length; cursor += 1) {
    const candidate = lines[cursor];
    if (candidate !== undefined && candidate.trim() !== '') return candidate;
  }
  return undefined;
}

function headingRoleLevel(line: string | undefined): number | undefined {
  if (line === undefined) return undefined;
  const atx = parseAtx(line);
  if (atx === undefined || classifyHeading(atx.text).kind !== 'role') return undefined;
  return atx.level;
}

function structuralBody(line: string, mode: 'text' | 'math'): string | undefined {
  if (!line.startsWith('\\')) return undefined;
  const bare = line.replace(/^\\+/u, '');
  const structural =
    mode === 'math'
      ? bare.trim() === '$$'
      : parseAtx(bare) !== undefined || fenceMarker(bare) !== undefined;
  if (!structural) return undefined;
  return line.slice(1);
}

function createSection(classified: RoleHeading): SectionState {
  return {
    role: classified.role,
    invalidTimestamp: classified.invalidTimestamp,
    unknown: 0,
    hasBody: false,
    lines: [],
    events: [],
    ...(classified.sourceCreatedAt === undefined
      ? {}
      : { sourceCreatedAt: classified.sourceCreatedAt }),
  };
}

function flushLines(current: SectionState): void {
  if (current.lines.length === 0) return;
  current.events.push({ type: 'lines', lines: current.lines });
  current.lines = [];
}

function buildSection(current: SectionState, limits: MarkdownImportLimits): BuiltSection {
  const leading: MarkdownPreviewIssue[] = [];
  if (current.invalidTimestamp) leading.push(plainIssue('invalid-timestamp'));
  if (!current.hasBody) {
    return { kind: 'empty', warnings: [...leading, plainIssue('empty-message')] };
  }
  for (let count = 0; count < current.unknown; count += 1) {
    leading.push(plainIssue('unknown-heading'));
  }
  const materialized = materialize(current.events, limits);
  const warnings = [...leading, ...materialized.warnings];
  if (materialized.unclosed === 'fence') warnings.push(plainIssue('unclosed-fence'));
  if (materialized.unclosed === 'math') warnings.push(plainIssue('unclosed-math'));
  if (materialized.blocks.length === 0) {
    return { kind: 'empty', warnings: [...warnings, plainIssue('empty-message')] };
  }
  return {
    kind: 'message',
    message: previewMessage(current, materialized.blocks),
    warnings,
    droppedBlocks: materialized.droppedBlocks,
  };
}

function previewMessage(current: SectionState, content: ContentBlock[]): MarkdownPreviewMessage {
  if (current.sourceCreatedAt === undefined) return { role: current.role, content };
  return { role: current.role, content, sourceCreatedAt: current.sourceCreatedAt };
}

function materialize(
  events: readonly SectionEvent[],
  limits: MarkdownImportLimits,
): {
  blocks: ContentBlock[];
  warnings: MarkdownPreviewIssue[];
  droppedBlocks: number;
  unclosed?: 'fence' | 'math';
} {
  const chunks: Chunk[] = [];
  for (const event of events) {
    if (event.type === 'lines') chunks.push(...scanLines(event.lines, limits));
    else if (event.type === 'code') chunks.push(codeChunk(event, limits));
    else chunks.push(mathChunk(event.text, 'block', event.unclosed, limits));
  }

  const blocks: ContentBlock[] = [];
  const warnings: MarkdownPreviewIssue[] = [];
  let droppedBlocks = 0;
  let unclosed: 'fence' | 'math' | undefined;
  for (const chunk of chunks) {
    if (blocks.length >= limits.maxBlocksPerMessage) {
      if (chunk.block !== undefined) droppedBlocks += 1;
      continue;
    }
    if (chunk.block !== undefined) blocks.push(chunk.block);
    warnings.push(...chunk.warnings);
    if (chunk.unclosed !== undefined) unclosed = chunk.unclosed;
  }
  return {
    blocks,
    warnings,
    droppedBlocks,
    ...(unclosed === undefined ? {} : { unclosed }),
  };
}

function assemble(
  sections: readonly BuiltSection[],
  options: {
    preamble: boolean;
    titleTruncated: boolean;
    limits: MarkdownImportLimits;
  },
): {
  messages: MarkdownPreviewMessage[];
  perItem: MarkdownPreviewIssue[];
  summaries: MarkdownPreviewIssue[];
} {
  const perItem: MarkdownPreviewIssue[] = [];
  if (options.preamble) perItem.push(plainIssue('preamble'));
  if (options.titleTruncated) perItem.push(plainIssue('title-truncated'));

  const messages: MarkdownPreviewMessage[] = [];
  let droppedMessages = 0;
  let droppedBlocks = 0;
  for (const built of sections) {
    if (built.kind === 'empty') {
      perItem.push(...built.warnings);
      continue;
    }
    if (messages.length >= options.limits.maxMessages) {
      droppedMessages += 1;
      continue;
    }
    const messageIndex = messages.length;
    messages.push(built.message);
    droppedBlocks += built.droppedBlocks;
    for (const warning of built.warnings) {
      perItem.push({ ...warning, messageIndex });
    }
  }

  const summaries: MarkdownPreviewIssue[] = [];
  if (messages.length > 0 && messages.every((message) => message.sourceCreatedAt === undefined)) {
    summaries.push(plainIssue('missing-timestamp'));
  }
  if (droppedMessages > 0) {
    summaries.push({
      code: 'too-many-messages',
      message: `Dropped ${String(droppedMessages)} messages.`,
    });
  }
  if (droppedBlocks > 0) {
    summaries.push({
      code: 'too-many-blocks',
      message: `Dropped ${String(droppedBlocks)} blocks.`,
    });
  }
  return { messages, perItem, summaries };
}

function combineDrafts(
  drafts: readonly DraftConversation[],
  limits: MarkdownImportLimits,
): MarkdownTranscriptPreview {
  const perItem: MarkdownPreviewIssue[] = [];
  const summaries: MarkdownPreviewIssue[] = [];
  const conversations: MarkdownPreviewConversation[] = [];
  for (const draft of drafts) {
    const assembled = assemble(draft.built, {
      preamble: draft.preamble,
      titleTruncated: draft.titleTruncated,
      limits,
    });
    if (assembled.messages.length === 0) {
      perItem.push(...assembled.perItem);
      summaries.push(...assembled.summaries);
      continue;
    }
    const conversationIndex = conversations.length;
    conversations.push(
      draft.title === undefined
        ? { messages: assembled.messages }
        : { title: draft.title, messages: assembled.messages },
    );
    for (const warning of assembled.perItem) perItem.push({ ...warning, conversationIndex });
    for (const warning of assembled.summaries) summaries.push({ ...warning, conversationIndex });
  }
  const capped = capWarnings(perItem, summaries, limits.maxWarnings);
  return {
    formatId: 'markdown-transcript',
    label: 'Generic Markdown',
    valid: conversations.length > 0,
    sourceProvider: 'other',
    conversations,
    warnings: capped.warnings,
    warningsTruncated: capped.warningsTruncated,
    parseErrors: [],
  };
}

function capWarnings(
  perItem: readonly MarkdownPreviewIssue[],
  summaries: readonly MarkdownPreviewIssue[],
  maxWarnings: number,
): { warnings: MarkdownPreviewIssue[]; warningsTruncated: boolean } {
  const perItemBudget = Math.min(perItem.length, Math.max(0, maxWarnings - summaries.length));
  const keptPerItem = perItem.slice(0, perItemBudget);
  const summaryBudget = Math.max(0, maxWarnings - keptPerItem.length);
  const warnings = [...keptPerItem, ...summaries.slice(0, summaryBudget)];
  return {
    warnings,
    warningsTruncated: warnings.length < perItem.length + summaries.length,
  };
}

function scanLines(lines: readonly string[], limits: MarkdownImportLimits): Chunk[] {
  const start = lines.findIndex((line) => line.trim() !== '');
  if (start === -1) return [];
  let end = lines.length;
  while (end > start && (lines[end - 1]?.trim() ?? '') === '') end -= 1;
  return scanInline(lines.slice(start, end).join('\n'), limits);
}

function scanInline(source: string, limits: MarkdownImportLimits): Chunk[] {
  const chunks: Chunk[] = [];
  let text = '';
  const codeRanges: Array<{ start: number; end: number }> = [];
  let skips = 0;

  function appendPlain(value: string): void {
    text += value;
  }

  function appendCode(value: string): void {
    const start = text.length;
    text += value;
    if (value.length > 0) codeRanges.push({ start, end: text.length });
  }

  function clearBuffer(): void {
    text = '';
    codeRanges.length = 0;
  }

  function flush(): void {
    if (text.trim() === '' && skips === 0) {
      clearBuffer();
      return;
    }
    const warnings: MarkdownPreviewIssue[] = [];
    if (htmlOutsideCode(text, codeRanges)) warnings.push(plainIssue('html-kept-as-text'));
    for (let count = 0; count < skips; count += 1) {
      warnings.push(plainIssue('attachment-skipped'));
    }
    let stored = text;
    if (stored.length > limits.maxTextChars) {
      stored = stored.slice(0, limits.maxTextChars);
      warnings.push(plainIssue('text-truncated'));
    }
    clearBuffer();
    skips = 0;
    if (stored.trim() === '') {
      chunks.push({ warnings });
      return;
    }
    chunks.push({ block: { type: 'text', text: stored }, warnings });
  }

  const parts = source.split('\n');
  for (let index = 0; index < parts.length; index += 1) {
    if (index > 0) appendPlain('\n');
    scanLine(parts[index] ?? '');
  }
  flush();
  return chunks;

  function scanLine(line: string): void {
    const ranges = codeSpanRanges(line);
    let cursor = 0;
    for (const range of ranges) {
      scanPlain(line.slice(cursor, range.start));
      appendCode(line.slice(range.start, range.end));
      cursor = range.end;
    }
    scanPlain(line.slice(cursor));
  }

  function scanPlain(plain: string): void {
    let index = 0;
    while (index < plain.length) {
      const image = matchImage(plain, index);
      if (image !== undefined) {
        const url = attachmentUrl(image.url);
        if (url === undefined) {
          appendPlain(image.label);
          skips += 1;
        } else {
          flush();
          chunks.push(attachmentChunk(image.label, url, limits));
        }
        index = image.end;
        continue;
      }
      const current = plain[index];
      if (current === '\\' && plain[index + 1] === '$') {
        appendPlain('$');
        index += 2;
        continue;
      }
      if (current === '$' && plain[index + 1] === '$') {
        appendPlain('$$');
        index += 2;
        continue;
      }
      if (current === '$' && isMathOpen(plain, index)) {
        const closer = plain.indexOf('$', index + 1);
        if (closer !== -1 && isMathCloser(plain, closer)) {
          flush();
          chunks.push(mathChunk(plain.slice(index + 1, closer), 'inline', false, limits));
          index = closer + 1;
          continue;
        }
        if (closer === -1) {
          appendPlain(plain.slice(index));
          break;
        }
        appendPlain(plain.slice(index, closer));
        index = closer;
        continue;
      }
      appendPlain(current ?? '');
      index += 1;
    }
  }
}

function htmlOutsideCode(
  value: string,
  ranges: readonly { start: number; end: number }[],
): boolean {
  const pattern = new RegExp(HTML_TEXT.source, 'gu');
  for (const match of value.matchAll(pattern)) {
    const start = match.index;
    const end = start + match[0].length;
    const insideCode = ranges.some((range) => start < range.end && end > range.start);
    if (!insideCode) return true;
  }
  return false;
}

function attachmentChunk(label: string, url: string, limits: MarkdownImportLimits): Chunk {
  const warnings: MarkdownPreviewIssue[] = [];
  let stored = label;
  if (stored.length > limits.maxTextChars) {
    stored = stored.slice(0, limits.maxTextChars);
    warnings.push(plainIssue('text-truncated'));
  }
  return { block: { type: 'attachment-ref', label: stored, url }, warnings };
}

function codeChunk(
  event: Extract<SectionEvent, { type: 'code' }>,
  limits: MarkdownImportLimits,
): Chunk {
  const warnings: MarkdownPreviewIssue[] = [];
  let text = event.text;
  if (text.length > limits.maxTextChars) {
    text = text.slice(0, limits.maxTextChars);
    warnings.push(plainIssue('text-truncated'));
  }
  const block: ContentBlock =
    event.language === undefined
      ? { type: 'code', text }
      : { type: 'code', text, language: event.language };
  if (event.unclosed) return { block, warnings, unclosed: 'fence' };
  return { block, warnings };
}

function mathChunk(
  body: string,
  displayMode: 'inline' | 'block',
  unclosed: boolean,
  limits: MarkdownImportLimits,
): Chunk {
  const warnings: MarkdownPreviewIssue[] = [];
  let text = body;
  if (text.length > limits.maxTextChars) {
    text = text.slice(0, limits.maxTextChars);
    warnings.push(plainIssue('text-truncated'));
  }
  const chunk: Chunk = { block: { type: 'math', text, displayMode }, warnings };
  if (unclosed) return { ...chunk, unclosed: 'math' };
  return chunk;
}

export function codeSpanRanges(line: string): Array<{ start: number; end: number }> {
  const ranges: Array<{ start: number; end: number }> = [];
  let index = 0;
  while (index < line.length) {
    if (line[index] !== '`') {
      index += 1;
      continue;
    }
    let length = 0;
    while (line[index + length] === '`') length += 1;
    const close = closingRun(line, index + length, length);
    if (close === -1) {
      index += length;
      continue;
    }
    ranges.push({ start: index, end: close + length });
    index = close + length;
  }
  return ranges;
}

function closingRun(line: string, from: number, length: number): number {
  let index = from;
  while (index < line.length) {
    if (line[index] !== '`') {
      index += 1;
      continue;
    }
    let run = 0;
    while (line[index + run] === '`') run += 1;
    if (run === length) return index;
    index += run;
  }
  return -1;
}

function matchImage(
  line: string,
  index: number,
): { label: string; url: string; end: number } | undefined {
  if (!line.startsWith('![', index)) return undefined;
  const labelEnd = line.indexOf(']', index + 2);
  if (labelEnd === -1 || line[labelEnd + 1] !== '(') return undefined;
  const destination = readDestination(line, labelEnd + 2);
  if (destination === undefined) return undefined;
  return { label: line.slice(index + 2, labelEnd), url: destination.url, end: destination.end };
}

function readDestination(line: string, start: number): { url: string; end: number } | undefined {
  if (line[start] === '<') {
    const close = line.indexOf('>', start + 1);
    if (close === -1 || line[close + 1] !== ')') return undefined;
    return { url: line.slice(start + 1, close), end: close + 2 };
  }
  let depth = 1;
  for (let index = start; index < line.length; index += 1) {
    const char = line[index];
    if (char === undefined || /\s/u.test(char)) return undefined;
    if (char === '(') depth += 1;
    else if (char === ')') depth -= 1;
    if (depth === 0) return { url: line.slice(start, index), end: index + 1 };
  }
  return undefined;
}

function isMathOpen(value: string, index: number): boolean {
  if (value[index] !== '$') return false;
  if (index > 0 && value[index - 1] === '\\') return false;
  const next = value[index + 1];
  return next !== undefined && !/\s/u.test(next);
}

function isMathCloser(value: string, index: number): boolean {
  const previous = value[index - 1];
  if (previous === undefined || /\s/u.test(previous)) return false;
  const next = value[index + 1];
  return next === undefined || !/\d/u.test(next);
}

function codeEvent(
  lines: readonly string[],
  language: string | undefined,
  unclosed: boolean,
): Extract<SectionEvent, { type: 'code' }> {
  const text = lines.join('\n');
  if (language === undefined) return { type: 'code', text, unclosed };
  return { type: 'code', text, language, unclosed };
}

export function fenceLanguage(rest: string): string | undefined {
  const token = rest.trim().split(/\s+/u)[0] ?? '';
  if (token.length === 0 || !/^[A-Za-z0-9_+-]+$/u.test(token)) return undefined;
  return token;
}

export function parseAtx(line: string): { level: number; text: string } | undefined {
  const match = /^\s*(#{1,6}) (.*)$/u.exec(line);
  if (match === null) return undefined;
  const hashes = match[1];
  if (hashes === undefined) return undefined;
  const raw = (match[2] ?? '').replace(/[ \t]+#+[ \t]*$/u, '').trim();
  return { level: hashes.length, text: raw };
}

export function classifyHeading(text: string): HeadingClass {
  const direct = ROLE_ALIASES[normalizeLabel(text)];
  if (direct !== undefined) {
    return { kind: 'role', role: direct, invalidTimestamp: false };
  }
  const emAt = text.lastIndexOf(EM_DASH);
  const pipeAt = text.lastIndexOf(PIPE);
  const splitAt = Math.max(emAt, pipeAt);
  if (splitAt === -1) return { kind: 'other' };
  const separatorLength = emAt === splitAt ? EM_DASH.length : PIPE.length;
  const role = ROLE_ALIASES[normalizeLabel(text.slice(0, splitAt))];
  if (role === undefined) return { kind: 'other' };
  const stamp = text.slice(splitAt + separatorLength).trim();
  if (isUtcTimestamp(stamp)) {
    return { kind: 'role', role, invalidTimestamp: false, sourceCreatedAt: stamp };
  }
  return { kind: 'role', role, invalidTimestamp: true };
}

function normalizeLabel(value: string): string {
  let text = value.trim();
  if (text.endsWith(':')) text = text.slice(0, -1);
  return text.trim().toLowerCase();
}

export function fenceMarker(
  line: string,
): { char: '`' | '~'; length: number; rest: string } | undefined {
  const match = /^\s*([`~])/u.exec(line);
  if (match === null) return undefined;
  const char = match[1];
  if (char !== '`' && char !== '~') return undefined;
  const start = match[0].length - 1;
  let length = 0;
  while (line[start + length] === char) length += 1;
  if (length < 3) return undefined;
  return { char, length, rest: line.slice(start + length) };
}

function plainIssue(code: keyof typeof ISSUE_TEXT): MarkdownPreviewIssue {
  return { code, message: ISSUE_TEXT[code] };
}

function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

function normalizedLines(text: string): string[] {
  let body = text.startsWith('\uFEFF') ? text.slice(1) : text;
  body = body.replaceAll('\r\n', '\n').replaceAll('\r', '\n');
  const lines = body.split('\n');
  if (lines.at(-1) === '') lines.pop();
  return lines;
}
