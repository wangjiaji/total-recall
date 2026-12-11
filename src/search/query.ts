import { foldSearchText } from './fold.ts';

const EDGE_PUNCTUATION = new Set([',', '.', ';', ':', '!', '?', '(', ')', '[', ']', '"', "'"]);
const LETTER_RUN = /[\p{L}\p{N}]+/gu;
const ONLY_ALNUM = /^[\p{L}\p{N}]+$/u;

export type ParsedSearchQuery =
  | { readonly kind: 'empty' }
  | { readonly kind: 'unquoted'; readonly tokens: readonly string[] }
  | { readonly kind: 'phrase'; readonly phrase: string; readonly tokens: readonly string[] };

interface TokenSpan {
  readonly token: string;
  readonly start: number;
  readonly end: number;
}

export function searchTokenize(text: string): string[] {
  return searchTokens(foldSearchText(text));
}

export function searchTokens(foldedText: string): string[] {
  const tokens: string[] = [];
  const seen = new Set<string>();
  for (const span of tokenSpans(foldedText)) {
    if (seen.has(span.token)) continue;
    seen.add(span.token);
    tokens.push(span.token);
  }
  return tokens;
}

export function parseSearchQuery(raw: string): ParsedSearchQuery {
  const trimmed = raw.trim();
  if (trimmed.length > 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    const phrase = foldSearchText(trimmed.slice(1, -1));
    const tokens = searchTokens(phrase);
    if (tokens.length === 0) return { kind: 'empty' };
    return { kind: 'phrase', phrase, tokens };
  }
  const tokens = searchTokenize(trimmed);
  if (tokens.length === 0) return { kind: 'empty' };
  return { kind: 'unquoted', tokens };
}

export function sourceMatches(source: string, parsed: ParsedSearchQuery): boolean {
  if (parsed.kind === 'empty') return false;
  if (parsed.kind === 'unquoted') {
    const tokens = new Set(searchTokenize(source));
    return parsed.tokens.every((token) => tokens.has(token));
  }
  return phraseOccurs(foldSearchText(source), parsed.phrase);
}

export function foldedTokenSpans(foldedText: string): readonly TokenSpan[] {
  return tokenSpans(foldedText);
}

export function phraseSpan(
  foldedSource: string,
  foldedPhrase: string,
): { start: number; end: number } | undefined {
  if (foldedPhrase.length === 0) return undefined;
  const startIsAlnum = isAlnumAt(foldedPhrase, 0);
  const phraseEnd = previousIndex(foldedPhrase, foldedPhrase.length);
  const endIsAlnum = phraseEnd !== undefined && isAlnumAt(foldedPhrase, phraseEnd);
  let from = 0;
  while (from <= foldedSource.length) {
    const at = foldedSource.indexOf(foldedPhrase, from);
    if (at < 0) return undefined;
    const left = previousIndex(foldedSource, at);
    const leftOk = !startIsAlnum || !isAlnumAt(foldedSource, left ?? -1);
    const rightOk = !endIsAlnum || !isAlnumAt(foldedSource, at + foldedPhrase.length);
    if (leftOk && rightOk) return { start: at, end: at + foldedPhrase.length };
    from = at + 1;
  }
  return undefined;
}

function phraseOccurs(foldedSource: string, foldedPhrase: string): boolean {
  return phraseSpan(foldedSource, foldedPhrase) !== undefined;
}

function tokenSpans(foldedText: string): TokenSpan[] {
  const spans: TokenSpan[] = [];
  let index = 0;
  while (index <= foldedText.length) {
    const space = foldedText.indexOf(' ', index);
    const chunkEnd = space === -1 ? foldedText.length : space;
    const chunk = foldedText.slice(index, chunkEnd);
    const stripped = stripEdges(chunk);
    if (stripped.text.length > 0) {
      const start = index + stripped.lead;
      spans.push({ token: stripped.text, start, end: start + stripped.text.length });
      if (!ONLY_ALNUM.test(stripped.text)) {
        for (const match of stripped.text.matchAll(LETTER_RUN)) {
          const run = match[0];
          const runStart = start + match.index;
          spans.push({ token: run, start: runStart, end: runStart + run.length });
        }
      }
    }
    if (space === -1) break;
    index = space + 1;
  }
  return spans;
}

function stripEdges(chunk: string): { text: string; lead: number } {
  let start = 0;
  let end = chunk.length;
  while (start < end && isEdge(chunk[start] ?? '')) start += 1;
  while (end > start && isEdge(chunk[end - 1] ?? '')) end -= 1;
  return { text: chunk.slice(start, end), lead: start };
}

function isEdge(char: string): boolean {
  return EDGE_PUNCTUATION.has(char);
}

function isAlnumAt(text: string, index: number): boolean {
  if (index < 0 || index >= text.length) return false;
  const codePoint = text.codePointAt(index);
  if (codePoint === undefined) return false;
  return /[\p{L}\p{N}]/u.test(String.fromCodePoint(codePoint));
}

function previousIndex(text: string, index: number): number | undefined {
  if (index <= 0) return undefined;
  let previous = index - 1;
  const code = text.charCodeAt(previous);
  if (code >= 0xdc00 && code <= 0xdfff && previous > 0) {
    const high = text.charCodeAt(previous - 1);
    if (high >= 0xd800 && high <= 0xdbff) previous -= 1;
  }
  return previous;
}
