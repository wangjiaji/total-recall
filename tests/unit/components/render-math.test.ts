// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import temml from 'temml';
import {
  MAX_MATH_SOURCE_CHARS,
  isSafeMathTree,
  renderMathInto,
} from '../../../src/render/render-math.ts';

const MATHML = 'http://www.w3.org/1998/Math/MathML';

function render(tex: string, displayMode: 'inline' | 'block' = 'inline'): HTMLSpanElement {
  const host = document.createElement('span');
  renderMathInto(host, { source: tex, tex, displayMode });
  return host;
}

describe('renderMathInto', () => {
  it('renders inline and display TeX as MathML', () => {
    const inline = render('x^2+y^2', 'inline');
    const inlineMath = inline.querySelector('math');
    expect(inlineMath).not.toBeNull();
    expect(inlineMath?.getAttribute('display')).not.toBe('block');
    expect(inline.querySelector('code')).toBeNull();

    const display = render('\\frac{a}{b}', 'block');
    expect(display.querySelector('math')?.getAttribute('display')).toBe('block');
    expect(display.querySelector('mfrac')).not.toBeNull();
  });

  it('falls back to source for malformed TeX', () => {
    const host = render('\\frac{');
    expect(host.querySelector('math')).toBeNull();
    expect(host.querySelector('code')?.textContent).toBe('\\frac{');
    expect(host.querySelector('code')?.getAttribute('data-math-state')).toBe('unrendered');
  });

  it('falls back for href, trust-gated commands, ref, and maxExpand', () => {
    for (const tex of [
      '\\href{javascript:alert(1)}{x}',
      '\\class{x}{y}',
      '\\id{a}{y}',
      '\\style{color:red}{y}',
      '\\data{a=b}{y}',
      '\\includegraphics{x}',
      '\\ref{a}',
      '\\def\\a{\\a}\\a',
    ]) {
      const host = render(tex);
      expect(host.querySelector('math, a, script, img')).toBeNull();
      expect(host.querySelector('[href]')).toBeNull();
      expect(host.querySelector('code')?.textContent).toBe(tex);
      expect(host.querySelector('code')?.getAttribute('data-math-state')).toBe('unrendered');
    }
  });

  it('clamps an oversized rule with maxSize', () => {
    const host = render('\\rule{100000em}{1em}');
    expect(host.querySelector('mspace')?.getAttribute('width')).toBe('50em');
    expect(host.querySelector('mspace')?.getAttribute('height')).toBe('1em');
  });

  it('renders an align environment as MathML and drops the equation-number span', () => {
    const tex = '\\begin{align} a &= b \\\\ c &= d \\end{align}';
    const host = render(tex, 'block');
    expect(host.querySelector('math')?.getAttribute('display')).toBe('block');
    expect(host.querySelector('mtable')).not.toBeNull();
    expect(host.querySelector('span, a, script')).toBeNull();
  });

  it('does not call Temml when the source exceeds the character cap', () => {
    const spy = vi.spyOn(temml, 'render');
    const tex = 'x'.repeat(MAX_MATH_SOURCE_CHARS + 1);
    const host = render(tex);
    expect(spy).not.toHaveBeenCalled();
    expect(host.querySelector('math')).toBeNull();
    expect(host.querySelector('code')?.textContent).toBe(tex);
    spy.mockRestore();
  });
});

describe('isSafeMathTree', () => {
  it('rejects a non-MathML element, an event handler, and a style url', () => {
    const foreign = document.createElement('div');
    const foreignMath = document.createElementNS(MATHML, 'math');
    foreignMath.append(document.createElement('div'));
    foreign.append(foreignMath);
    expect(isSafeMathTree(foreign)).toBe(false);

    const events = document.createElement('div');
    const eventMath = document.createElementNS(MATHML, 'math');
    const mi = document.createElementNS(MATHML, 'mi');
    mi.setAttribute('onclick', 'alert(1)');
    eventMath.append(mi);
    events.append(eventMath);
    expect(isSafeMathTree(events)).toBe(false);

    const styled = document.createElement('div');
    const styledMath = document.createElementNS(MATHML, 'math');
    const mo = document.createElementNS(MATHML, 'mo');
    mo.setAttribute('style', 'background: url(https://evil.test/x)');
    styledMath.append(mo);
    styled.append(styledMath);
    expect(isSafeMathTree(styled)).toBe(false);
  });
});
