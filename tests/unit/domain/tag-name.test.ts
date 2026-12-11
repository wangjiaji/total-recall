import { describe, expect, it } from 'vitest';
import { normalizeTagName, tagNameForStorage } from '../../../src/domain/tag-name.ts';

describe('normalizeTagName', () => {
  it('trims, collapses internal whitespace, and case-folds', () => {
    expect(normalizeTagName('  Hello   World  ')).toBe('hello world');
  });

  it('NFKC-folds full-width characters before case-folding', () => {
    expect(normalizeTagName('Ｈｅｌｌｏ')).toBe('hello');
  });

  it('rejects whitespace-only names by normalizing them to empty', () => {
    expect(normalizeTagName(' \n\t ')).toBe('');
  });
});

describe('tagNameForStorage', () => {
  it('keeps the display name and stores the normalized key', () => {
    expect(tagNameForStorage('  Hello   World  ')).toEqual({
      ok: true,
      name: '  Hello   World  ',
      normalizedName: 'hello world',
    });
  });

  it('rejects a name that normalizes to empty', () => {
    expect(tagNameForStorage(' \n\t ')).toEqual({ ok: false, code: 'tag-name-empty' });
  });

  it('rejects a display name longer than 2048 characters', () => {
    expect(tagNameForStorage('a'.repeat(2049))).toEqual({ ok: false, code: 'tag-name-too-long' });
  });

  it('accepts a display name of 2048 characters', () => {
    const name = 'a'.repeat(2048);
    expect(tagNameForStorage(name)).toEqual({ ok: true, name, normalizedName: name });
  });

  it('rejects a normalized name that NFKC-expands past 2048 characters', () => {
    expect(tagNameForStorage('ﬁ'.repeat(1025))).toEqual({ ok: false, code: 'tag-name-too-long' });
  });

  it('accepts a ligature whose NFKC form is exactly 2048 characters', () => {
    const name = 'ﬁ'.repeat(1024);
    expect(tagNameForStorage(name)).toEqual({
      ok: true,
      name,
      normalizedName: 'fi'.repeat(1024),
    });
  });
});
