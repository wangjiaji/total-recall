import { describe, expect, it } from 'vitest';
import { snippetForQuery } from '../../../src/search/snippet.ts';

describe('search snippets', () => {
  it('keeps original casing and adds an ellipsis only on a cut side', () => {
    expect(snippetForQuery('See CAFÉ today', 'café')).toBe('See CAFÉ today');
    const snippet = snippetForQuery(`${'a'.repeat(100)} Target ${'b'.repeat(100)}`, 'Target');
    expect(snippet.startsWith('…')).toBe(true);
    expect(snippet.endsWith('…')).toBe(true);
    const inner = snippet.slice(1, -1);
    expect(inner.indexOf('Target')).toBe(80);
    expect(inner.length - inner.indexOf('Target') - 'Target'.length).toBe(80);
    expect(snippetForQuery('Target and more text', 'Target').startsWith('…')).toBe(false);
  });

  it('leaves markup as text and slices expanded characters from the original string', () => {
    const markup = '<img onerror=alert(1)>';
    expect(snippetForQuery(markup, 'onerror')).toBe(markup);
    const ligature = `${'a'.repeat(90)} ﬁ ${'b'.repeat(90)}`;
    const ligatureSnippet = snippetForQuery(ligature, 'fi');
    expect(ligatureSnippet).toContain('ﬁ');
    expect(ligatureSnippet.includes('fi')).toBe(false);
    const dotted = `${'a'.repeat(90)} İ ${'b'.repeat(90)}`;
    expect(snippetForQuery(dotted, 'İ')).toContain('İ');
  });

  it('does not split an emoji at the cut edge', () => {
    const emoji = '😀';
    const source = `yy${emoji}${'a'.repeat(78)} Target`;
    const snippet = snippetForQuery(source, 'Target');
    expect(snippet.startsWith('…')).toBe(true);
    expect(snippet).toContain(emoji);
    expect(snippet.includes('y')).toBe(false);
    expect(hasLoneSurrogate(snippet)).toBe(false);
  });

  it('anchors an unquoted query on the earliest whole token and a phrase on the first valid boundary', () => {
    const unquoted = `whole ${'b'.repeat(100)} hole ${'c'.repeat(200)} hole`;
    const unquotedSnippet = snippetForQuery(unquoted, 'hole');
    expect(unquotedSnippet).toContain('hole');
    expect(unquotedSnippet).toContain('b');
    expect(unquotedSnippet).not.toContain('whole');
    expect(unquotedSnippet.includes('c'.repeat(90))).toBe(false);

    const phrase = `whole ${'a'.repeat(200)} hole`;
    const phraseSnippet = snippetForQuery(phrase, '"hole"');
    expect(phraseSnippet).toContain('hole');
    expect(phraseSnippet).not.toContain('whole');
  });
});

function hasLoneSurrogate(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      index += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}
