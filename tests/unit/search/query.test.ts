import { describe, expect, it } from 'vitest';
import { parseSearchQuery, searchTokenize, sourceMatches } from '../../../src/search/query.ts';

describe('search queries', () => {
  it('keeps symbols, splits letter runs, and drops empty or duplicate tokens', () => {
    expect(searchTokenize('\\dot{q}')).toEqual(['\\dot{q}', 'dot', 'q']);
    expect(searchTokenize('Christoffel')).toEqual(['christoffel']);
    expect(searchTokenize('T^*M')).toEqual(['t^*m', 't', 'm']);
    expect(searchTokenize('Hodge star')).toEqual(['hodge', 'star']);
    expect(searchTokenize('Hodge-star')).toEqual(['hodge-star', 'hodge', 'star']);
    expect(searchTokenize('Hello, world!')).toEqual(['hello', 'world']);
    expect(searchTokenize('(Hello)')).toEqual(['hello']);
    expect(searchTokenize('dot dot')).toEqual(['dot']);
    expect(searchTokenize('?!')).toEqual([]);
    expect(searchTokenize('CAFÉ')).toEqual(searchTokenize('café'));
  });

  it('parses an empty query, a phrase, and stray quotes as unquoted tokens', () => {
    expect(parseSearchQuery('')).toEqual({ kind: 'empty' });
    expect(parseSearchQuery('   ')).toEqual({ kind: 'empty' });
    expect(parseSearchQuery('""')).toEqual({ kind: 'empty' });
    expect(parseSearchQuery('?!')).toEqual({ kind: 'empty' });
    expect(parseSearchQuery('foo "bar baz"')).toEqual({
      kind: 'unquoted',
      tokens: ['foo', 'bar', 'baz'],
    });
    expect(parseSearchQuery('"black hole"')).toEqual({
      kind: 'phrase',
      phrase: 'black hole',
      tokens: ['black', 'hole'],
    });
  });

  it('requires a letter or number boundary around a phrase', () => {
    expect(sourceMatches('whole', parseSearchQuery('"hole"'))).toBe(false);
    expect(sourceMatches('\\dot{q}', parseSearchQuery('"dot"'))).toBe(true);
    expect(sourceMatches('black\nhole', parseSearchQuery('"black hole"'))).toBe(true);
    expect(sourceMatches('Hodge', parseSearchQuery('Hodge star'))).toBe(false);
  });
});
