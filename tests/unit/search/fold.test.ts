import { describe, expect, it } from 'vitest';
import {
  foldAsciiWithMap,
  foldGraphemeWithMap,
  foldSearchText,
  foldWithMap,
} from '../../../src/search/fold.ts';

describe('foldSearchText', () => {
  it('folds case, compatibility characters, and combining marks the same way', () => {
    expect(foldSearchText('CAFÉ')).toBe(foldSearchText('café'));
    expect(foldWithMap('ﬁ').folded).toBe('fi');
    expect(foldWithMap('İ').folded).toBe('İ'.normalize('NFKC').toLowerCase());
    expect(foldSearchText('e\u0301')).toBe(foldSearchText('é'));
    expect(foldSearchText('a \t\n  b')).toBe('a b');
    expect(foldSearchText('  a  ')).toBe(' a ');
  });

  it('maps every folded index back into the original string', () => {
    for (const sample of ['CAFÉ', 'café', 'ﬁ', 'İ', 'e\u0301', 'a  \n\t b', 'plain ASCII', '']) {
      const mapped = foldWithMap(sample);
      expect(mapped.toOriginal).toHaveLength(mapped.folded.length + 1);
      expect(mapped.toOriginal[mapped.folded.length]).toBe(sample.length);
      for (let index = 0; index < mapped.folded.length; index += 1) {
        const origin = mapped.toOriginal[index];
        expect(origin).toBeGreaterThanOrEqual(0);
        expect(origin).toBeLessThan(sample.length);
      }
    }
    expect(foldWithMap('ﬁ').toOriginal).toEqual([0, 0, 1]);
    expect(foldWithMap('e\u0301').toOriginal).toEqual([0, 2]);
  });

  it('uses the same map on the ASCII fast path and the grapheme path', () => {
    for (const sample of ['Hello \r\n World', 'CAFÉ'.replace('É', 'E'), '', '  A\tB  ', 'T^*M']) {
      expect(foldAsciiWithMap(sample)).toEqual(foldGraphemeWithMap(sample));
    }
    expect(foldSearchText('Hello')).toBe(foldWithMap('Hello').folded);
  });
});
