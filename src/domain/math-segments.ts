import { MAX_COMPOSER_PREVIEW_CHARS } from './limits.ts';

export type MathDisplayMode = 'inline' | 'block';

export interface TextMathSegment {
  kind: 'text';
  source: string;
  start: number;
  end: number;
}

export interface DelimitedMathSegment {
  kind: 'math';
  source: string;
  body: string;
  start: number;
  end: number;
  displayMode: MathDisplayMode;
}

export type MathSegment = TextMathSegment | DelimitedMathSegment;

interface Opener {
  token: string;
  closer: string;
  displayMode: MathDisplayMode;
}

const OPENERS: readonly Opener[] = [
  { token: '$$', closer: '$$', displayMode: 'block' },
  { token: '\\[', closer: '\\]', displayMode: 'block' },
  { token: '\\(', closer: '\\)', displayMode: 'inline' },
];

export interface SplitMathOptions {
  /** Also split Pandoc-style `$...$`. Default is off, so `$` stays text. */
  singleDollar?: boolean;
}

/**
 * Splits `input` on `\(...\)`, `\[...\]`, and `$$...$$`.
 * Single `$` is text unless `singleDollar` is set. A delimiter whose preceding
 * backslash count is odd is text. An unclosed delimiter or an empty body stays text.
 * Each segment's `source` is an exact slice, so joining them reproduces `input`.
 * With `singleDollar`, `$$` is still matched first. A single `$` opens only when
 * the next character is not whitespace, closes only when the previous character
 * is not whitespace and the next character is not a digit, and cannot span a newline.
 */
export function splitMathSegments(input: string, options: SplitMathOptions = {}): MathSegment[] {
  const singleDollar = options.singleDollar === true;
  const segments: MathSegment[] = [];
  let textStart = 0;
  let index = 0;
  while (index < input.length) {
    const opener = matchOpener(input, index, singleDollar);
    if (opener === undefined) {
      index += 1;
      continue;
    }
    const closeAt =
      opener.closer === '$'
        ? findSingleDollarCloser(input, opener.contentStart)
        : findCloser(input, opener.contentStart, opener.closer);
    if (closeAt === undefined || closeAt === opener.contentStart) {
      index += 1;
      continue;
    }
    if (index > textStart) {
      segments.push(textSegment(input, textStart, index));
    }
    const end = closeAt + opener.closer.length;
    segments.push({
      kind: 'math',
      source: input.slice(index, end),
      body: input.slice(opener.contentStart, closeAt),
      start: index,
      end,
      displayMode: opener.displayMode,
    });
    textStart = end;
    index = end;
  }
  if (textStart < input.length || segments.length === 0) {
    segments.push(textSegment(input, textStart, input.length));
  }
  return segments;
}

/**
 * Display mode of math that is still open before the caret, or `'text'` when
 * every opener is closed. A single `$` uses the splitter's Pandoc rules. An
 * unescaped `$` or `$$` immediately before the caret counts as open, because
 * the splitter rejects it only when nothing follows yet. An unclosed `$`
 * followed by a digit stays text, matching currency such as `$5`.
 * Input longer than the preview cap is text.
 */
export function mathContextAt(textBeforeCaret: string): 'text' | MathDisplayMode {
  if (textBeforeCaret.length > MAX_COMPOSER_PREVIEW_CHARS) return 'text';
  let index = 0;
  while (index < textBeforeCaret.length) {
    const opener = matchOpener(textBeforeCaret, index, true);
    if (opener === undefined) {
      if (isTrailingUnescapedDollar(textBeforeCaret, index)) return 'inline';
      index += 1;
      continue;
    }
    const closeAt =
      opener.closer === '$'
        ? findSingleDollarCloser(textBeforeCaret, opener.contentStart)
        : findCloser(textBeforeCaret, opener.contentStart, opener.closer);
    if (closeAt !== undefined) {
      // An empty closer (`$$$$`, `\(\)`, `\[\]`) is text, same as the splitter.
      // Step past the whole pair. Advancing one character re-reads the closer
      // as a new opener and reports the caret as still inside math.
      index = closeAt + opener.closer.length;
      continue;
    }
    if (opener.closer === '$') {
      if (
        hasLineBreak(textBeforeCaret, opener.contentStart) ||
        isDigit(textBeforeCaret[index + 1] ?? '')
      ) {
        index += 1;
        continue;
      }
      return 'inline';
    }
    return opener.displayMode;
  }
  return 'text';
}

function isTrailingUnescapedDollar(input: string, index: number): boolean {
  return (
    index === input.length - 1 &&
    input[index] === '$' &&
    precedingBackslashes(input, index) % 2 === 0
  );
}

function hasLineBreak(input: string, from: number): boolean {
  for (let index = from; index < input.length; index += 1) {
    const char = input[index];
    if (char === '\n' || char === '\r') return true;
  }
  return false;
}

function textSegment(input: string, start: number, end: number): TextMathSegment {
  return { kind: 'text', source: input.slice(start, end), start, end };
}

function matchOpener(
  input: string,
  index: number,
  singleDollar: boolean,
): { contentStart: number; closer: string; displayMode: MathDisplayMode } | undefined {
  if (precedingBackslashes(input, index) % 2 === 1) return undefined;
  for (const opener of OPENERS) {
    if (!input.startsWith(opener.token, index)) continue;
    return {
      contentStart: index + opener.token.length,
      closer: opener.closer,
      displayMode: opener.displayMode,
    };
  }
  if (!singleDollar || input[index] !== '$') return undefined;
  const next = input[index + 1];
  if (next === undefined || next === '$' || isWhitespace(next)) return undefined;
  return { contentStart: index + 1, closer: '$', displayMode: 'inline' };
}

function findSingleDollarCloser(input: string, from: number): number | undefined {
  for (let index = from; index < input.length; index += 1) {
    const char = input[index];
    if (char === '\n' || char === '\r') return undefined;
    if (char !== '$') continue;
    if (precedingBackslashes(input, index) % 2 === 1) continue;
    const previous = input[index - 1];
    if (previous === undefined || isWhitespace(previous)) continue;
    const next = input[index + 1];
    if (next !== undefined && isDigit(next)) continue;
    return index;
  }
  return undefined;
}

function isWhitespace(char: string): boolean {
  return /\s/u.test(char);
}

function isDigit(char: string): boolean {
  return char >= '0' && char <= '9';
}

function findCloser(input: string, from: number, closer: string): number | undefined {
  for (let index = from; index < input.length; index += 1) {
    if (!input.startsWith(closer, index)) continue;
    if (precedingBackslashes(input, index) % 2 === 1) continue;
    return index;
  }
  return undefined;
}

function precedingBackslashes(input: string, index: number): number {
  let count = 0;
  let cursor = index - 1;
  while (cursor >= 0 && input[cursor] === '\\') {
    count += 1;
    cursor -= 1;
  }
  return count;
}
