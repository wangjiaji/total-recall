import { describe, expect, it } from 'vitest';
import {
  mathContextAt,
  splitMathSegments,
  type MathSegment,
} from '../../../src/domain/math-segments.ts';
import { MAX_COMPOSER_PREVIEW_CHARS } from '../../../src/domain/limits.ts';

function roundTrip(input: string): MathSegment[] {
  const segments = splitMathSegments(input);
  expect(segments.map((segment) => segment.source).join('')).toBe(input);
  for (const segment of segments) {
    expect(input.slice(segment.start, segment.end)).toBe(segment.source);
  }
  return segments;
}

describe('splitMathSegments', () => {
  it('splits inline, bracket, and dollar delimiters', () => {
    expect(roundTrip(String.raw`See \(x\) end`)).toEqual([
      { kind: 'text', source: 'See ', start: 0, end: 4 },
      {
        kind: 'math',
        source: String.raw`\(x\)`,
        body: 'x',
        start: 4,
        end: 9,
        displayMode: 'inline',
      },
      { kind: 'text', source: ' end', start: 9, end: 13 },
    ]);
    expect(roundTrip(String.raw`pre \[y\] post`)).toEqual([
      { kind: 'text', source: 'pre ', start: 0, end: 4 },
      {
        kind: 'math',
        source: String.raw`\[y\]`,
        body: 'y',
        start: 4,
        end: 9,
        displayMode: 'block',
      },
      { kind: 'text', source: ' post', start: 9, end: 14 },
    ]);
    expect(roundTrip('a $$b$$ c')).toEqual([
      { kind: 'text', source: 'a ', start: 0, end: 2 },
      { kind: 'math', source: '$$b$$', body: 'b', start: 2, end: 7, displayMode: 'block' },
      { kind: 'text', source: ' c', start: 7, end: 9 },
    ]);
  });

  it('keeps a delimiter after an odd number of backslashes as text', () => {
    const input = String.raw`\\(x\\)`;
    expect(roundTrip(input)).toEqual([
      { kind: 'text', source: input, start: 0, end: input.length },
    ]);
    const dollars = String.raw`\$$x$$`;
    expect(roundTrip(dollars)).toEqual([
      { kind: 'text', source: dollars, start: 0, end: dollars.length },
    ]);
  });

  it('keeps an odd-backslash closer and a bracket delimiter literal or open', () => {
    const closer = String.raw`\(x\\)`;
    expect(roundTrip(closer)).toEqual([
      { kind: 'text', source: closer, start: 0, end: closer.length },
    ]);
    const brackets = String.raw`\\[y\\]`;
    expect(roundTrip(brackets)).toEqual([
      { kind: 'text', source: brackets, start: 0, end: brackets.length },
    ]);
    const opened = String.raw`\\\[y\\\]`;
    expect(roundTrip(opened)).toEqual([
      { kind: 'text', source: '\\\\', start: 0, end: 2 },
      {
        kind: 'math',
        source: String.raw`\[y\\\]`,
        body: String.raw`y\\`,
        start: 2,
        end: opened.length,
        displayMode: 'block',
      },
    ]);
  });

  it('opens a delimiter after an even number of backslashes', () => {
    const input = String.raw`\\\(x\\\)`;
    expect(roundTrip(input)).toEqual([
      { kind: 'text', source: '\\\\', start: 0, end: 2 },
      {
        kind: 'math',
        source: String.raw`\(x\\\)`,
        body: String.raw`x\\`,
        start: 2,
        end: input.length,
        displayMode: 'inline',
      },
    ]);
    const dollars = String.raw`\\$$x$$`;
    expect(roundTrip(dollars)).toEqual([
      { kind: 'text', source: '\\\\', start: 0, end: 2 },
      {
        kind: 'math',
        source: '$$x$$',
        body: 'x',
        start: 2,
        end: dollars.length,
        displayMode: 'block',
      },
    ]);
  });

  it('keeps unclosed delimiters and empty bodies as text', () => {
    for (const input of [String.raw`\(x`, '$$x$', String.raw`\(\)`, '$$$$', String.raw`\[\]`]) {
      expect(roundTrip(input)).toEqual([
        { kind: 'text', source: input, start: 0, end: input.length },
      ]);
    }
    const mixed = String.raw`\(no \[y\]`;
    expect(roundTrip(mixed)).toEqual([
      { kind: 'text', source: String.raw`\(no `, start: 0, end: 5 },
      {
        kind: 'math',
        source: String.raw`\[y\]`,
        body: 'y',
        start: 5,
        end: mixed.length,
        displayMode: 'block',
      },
    ]);
  });

  it('does not treat a single dollar or a currency amount as math', () => {
    for (const input of ['$x$', '$100 and $20', 'price is $3.50']) {
      expect(roundTrip(input)).toEqual([
        { kind: 'text', source: input, start: 0, end: input.length },
      ]);
    }
  });

  it('keeps nested delimiters inside the outer segment and splits adjacent ones', () => {
    const nested = String.raw`\[\(a\)\]`;
    expect(roundTrip(nested)).toEqual([
      {
        kind: 'math',
        source: nested,
        body: String.raw`\(a\)`,
        start: 0,
        end: nested.length,
        displayMode: 'block',
      },
    ]);
    const adjacent = String.raw`\(a\)\(b\)`;
    expect(roundTrip(adjacent)).toEqual([
      {
        kind: 'math',
        source: String.raw`\(a\)`,
        body: 'a',
        start: 0,
        end: 5,
        displayMode: 'inline',
      },
      {
        kind: 'math',
        source: String.raw`\(b\)`,
        body: 'b',
        start: 5,
        end: adjacent.length,
        displayMode: 'inline',
      },
    ]);
  });
});

describe('splitMathSegments singleDollar', () => {
  function roundTripSingle(input: string): MathSegment[] {
    const segments = splitMathSegments(input, { singleDollar: true });
    expect(segments.map((segment) => segment.source).join('')).toBe(input);
    for (const segment of segments) {
      expect(input.slice(segment.start, segment.end)).toBe(segment.source);
    }
    return segments;
  }

  it('renders the request examples and keeps display dollars ahead of inline dollars', () => {
    const inline = String.raw`$\frac{1}{2}mv^2$`;
    expect(roundTripSingle(inline)).toEqual([
      {
        kind: 'math',
        source: inline,
        body: String.raw`\frac{1}{2}mv^2`,
        start: 0,
        end: inline.length,
        displayMode: 'inline',
      },
    ]);
    const display = String.raw`$$\int_0^\infty e^{-x^2}\,dx = \frac{\sqrt{\pi}}{2}$$`;
    expect(roundTripSingle(display)).toEqual(splitMathSegments(display));
    expect(roundTripSingle(display)[0]).toMatchObject({
      kind: 'math',
      displayMode: 'block',
      body: String.raw`\int_0^\infty e^{-x^2}\,dx = \frac{\sqrt{\pi}}{2}`,
    });
  });

  it('keeps currency, spaced dollars, escaped dollars, and a newline as text', () => {
    for (const input of ['$5 and $10', '$ x $', String.raw`\$`, '$a\nb$']) {
      expect(roundTripSingle(input)).toEqual([
        { kind: 'text', source: input, start: 0, end: input.length },
      ]);
      expect(splitMathSegments(input)).toEqual(roundTripSingle(input));
    }
  });

  it('leaves the default splitter unchanged for the single-dollar examples', () => {
    const inline = String.raw`$\frac{1}{2}mv^2$`;
    expect(splitMathSegments(inline)).toEqual([
      { kind: 'text', source: inline, start: 0, end: inline.length },
    ]);
    const display = String.raw`$$\int_0^\infty e^{-x^2}\,dx = \frac{\sqrt{\pi}}{2}$$`;
    expect(splitMathSegments(display, { singleDollar: true })).toEqual(splitMathSegments(display));
  });
});

describe('mathContextAt', () => {
  it('returns text for plain text', () => {
    expect(mathContextAt('hello world')).toBe('text');
    expect(mathContextAt('')).toBe('text');
  });

  it('returns the display mode of an unclosed opener', () => {
    expect(mathContextAt('$x')).toBe('inline');
    expect(mathContextAt(String.raw`\(`)).toBe('inline');
    expect(mathContextAt('$$')).toBe('block');
    expect(mathContextAt(String.raw`\[`)).toBe('block');
  });

  it('returns text when every span is closed', () => {
    expect(mathContextAt('$x$')).toBe('text');
    expect(mathContextAt(String.raw`\(x\)`)).toBe('text');
    expect(mathContextAt('$$x$$')).toBe('text');
    expect(mathContextAt(String.raw`\[x\]`)).toBe('text');
    expect(mathContextAt('before $x$ after')).toBe('text');
  });

  it('returns block for a multi-line open dollar block', () => {
    expect(mathContextAt('$$\nx')).toBe('block');
  });

  it('does not let a dollar on the previous line open inline math', () => {
    expect(mathContextAt('$\nnext')).toBe('text');
    expect(mathContextAt('$x\nstill text')).toBe('text');
  });

  it('returns text for an escaped dollar', () => {
    expect(mathContextAt(String.raw`\$`)).toBe('text');
    expect(mathContextAt(String.raw`\$x`)).toBe('text');
  });

  it('counts a trailing lone dollar or dollar pair as open', () => {
    expect(mathContextAt('$')).toBe('inline');
    expect(mathContextAt('see $')).toBe('inline');
    expect(mathContextAt('$$')).toBe('block');
    expect(mathContextAt('$$$')).toBe('block');
    expect(mathContextAt('see $$')).toBe('block');
    expect(mathContextAt('$$ hello')).toBe('block');
  });

  it('treats an empty delimiter pair as text', () => {
    expect(mathContextAt('$$$$')).toBe('text');
    expect(mathContextAt('$$$$ hello')).toBe('text');
    expect(mathContextAt(String.raw`\(\)`)).toBe('text');
    expect(mathContextAt(String.raw`\[\]`)).toBe('text');
  });

  it('returns text for currency', () => {
    expect(mathContextAt('costs $5 and')).toBe('text');
    expect(mathContextAt('$5 and $10')).toBe('text');
  });

  it('returns text when the input is longer than the preview cap', () => {
    expect(mathContextAt('$x'.padEnd(MAX_COMPOSER_PREVIEW_CHARS + 1, ' '))).toBe('text');
  });
});
