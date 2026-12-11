import { foldWithMap } from './fold.ts';
import { foldedTokenSpans, parseSearchQuery, phraseSpan, type ParsedSearchQuery } from './query.ts';

const SNIPPET_RADIUS = 80;
const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

export function searchSnippet(source: string, parsed: ParsedSearchQuery): string {
  if (parsed.kind === 'empty') return '';
  const mapped = foldWithMap(source);
  const anchor =
    parsed.kind === 'phrase'
      ? phraseSpan(mapped.folded, parsed.phrase)
      : earliestToken(mapped.folded, parsed.tokens);
  if (!anchor) return '';
  const [matchStart, matchEnd] = originalSpan(
    source.length,
    mapped.toOriginal,
    anchor.start,
    anchor.end,
  );
  let start = Math.max(0, matchStart - SNIPPET_RADIUS);
  let end = Math.min(source.length, matchEnd + SNIPPET_RADIUS);
  start = snapStart(source, start);
  end = snapEnd(source, end);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < source.length ? '…' : '';
  return prefix + source.slice(start, end) + suffix;
}

export function snippetForQuery(source: string, rawQuery: string): string {
  return searchSnippet(source, parseSearchQuery(rawQuery));
}

function earliestToken(
  folded: string,
  tokens: readonly string[],
): { start: number; end: number } | undefined {
  const wanted = new Set(tokens);
  let best: { start: number; end: number } | undefined;
  for (const span of foldedTokenSpans(folded)) {
    if (!wanted.has(span.token)) continue;
    if (!best || span.start < best.start || (span.start === best.start && span.end > best.end)) {
      best = { start: span.start, end: span.end };
    }
  }
  return best;
}

function originalSpan(
  sourceLength: number,
  toOriginal: readonly number[],
  start: number,
  end: number,
): [number, number] {
  const originalStart = toOriginal[start] ?? 0;
  let cursor = end;
  let originalEnd = toOriginal[cursor] ?? sourceLength;
  while (originalEnd <= originalStart && cursor < toOriginal.length - 1) {
    cursor += 1;
    originalEnd = toOriginal[cursor] ?? sourceLength;
  }
  if (originalEnd < originalStart) originalEnd = sourceLength;
  return [originalStart, originalEnd];
}

function snapStart(text: string, index: number): number {
  const points = boundaries(text);
  let snapped = 0;
  for (const point of points) {
    if (point > index) break;
    snapped = point;
  }
  return snapped;
}

function snapEnd(text: string, index: number): number {
  const points = boundaries(text);
  for (const point of points) {
    if (point >= index) return point;
  }
  return text.length;
}

function boundaries(text: string): number[] {
  const points: number[] = [];
  for (const part of segmenter.segment(text)) points.push(part.index);
  points.push(text.length);
  return points;
}
