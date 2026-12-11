// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { visibleBlocks } from '../../../src/capture/adapters/visible-blocks.ts';

function body(html: string): HTMLElement {
  return new DOMParser().parseFromString(`<!doctype html><body>${html}</body>`, 'text/html').body;
}
const walk = (html: string) => visibleBlocks(body(html), () => undefined);
const text = (value: string) => ({ type: 'text', text: value });

describe('visibleBlocks', () => {
  it('joins inline text and splits paragraphs, ignoring pretty-print whitespace', () => {
    expect(
      walk(`
        <p>Hello <em>there</em></p>
        <p>Second   paragraph</p>
      `),
    ).toEqual([text('Hello there'), text('Second paragraph')]);
  });

  it('keeps the space between inline siblings', () => {
    expect(walk('<p><strong>alpha</strong> <em>beta</em></p>')).toEqual([text('alpha beta')]);
  });

  it('keeps document order around a nested block', () => {
    expect(walk('<div>before<p>inside</p>after</div>')).toEqual([
      text('before'),
      text('inside'),
      text('after'),
    ]);
  });

  it('turns br into a newline and separates table cells', () => {
    expect(walk('<p>one<br>two</p>')).toEqual([text('one\ntwo')]);
    expect(walk('<table><tr><td>a</td><td>b</td></tr><tr><td>c</td></tr></table>')).toEqual([
      text('a b'),
      text('c'),
    ]);
    expect(walk('<table><tr><th>a</th><th>b</th></tr></table>')).toEqual([text('a b')]);
  });

  it('ignores script, style, noscript, template, and hidden subtrees', () => {
    const root = body(
      '<p>kept</p><script>SCRIPT DECOY</script><style>.x{}</style>' +
        '<noscript>NOSCRIPT DECOY</noscript><template>TEMPLATE DECOY</template>' +
        '<div hidden>HIDDEN BRANCH</div><div aria-hidden="true">HIDDEN BRANCH</div>',
    );
    const blocks = visibleBlocks(root, (element) =>
      element.localName === 'template' ? { type: 'math', text: 'TEMPLATE CLAIMED' } : undefined,
    );
    expect(blocks).toEqual([text('kept')]);
    expect(JSON.stringify(blocks)).not.toContain('NOSCRIPT DECOY');
    expect(JSON.stringify(blocks)).not.toContain('TEMPLATE CLAIMED');
  });

  it('lets classify skip or replace a subtree before the hidden check', () => {
    const root = body(
      '<p>a</p><div data-x="skip">COPY CONTROL</div>' +
        '<div data-x="math" aria-hidden="true">glyphs</div><p>b</p>',
    );
    const blocks = visibleBlocks(root, (element) => {
      const kind = element.getAttribute('data-x');
      if (kind === 'skip') return 'skip';
      if (kind === 'math') return { type: 'math', text: 'x^2' };
      return undefined;
    });
    expect(blocks).toEqual([text('a'), { type: 'math', text: 'x^2' }, text('b')]);
  });

  it('reads only the tree it is given', () => {
    const root = body('<div id="host"><p>light</p></div>');
    const host = root.querySelector('#host');
    if (!host) throw new Error('fixture host missing');
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = '<p>shadow</p>';
    expect(visibleBlocks(root, () => undefined)).toEqual([text('light')]);
    expect(visibleBlocks(shadow, () => undefined)).toEqual([text('shadow')]);
  });
});
