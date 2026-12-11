// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { MessageList } from '../../../src/components/library/MessageBlocks.tsx';
import styles from '../../../src/components/library/library.module.css';
import type { LibraryMessageView } from '../../../src/features/library/library-sections.ts';

const hostile =
  '<img src=x onerror=alert(1)> <script>alert(1)</script> [click](javascript:alert(1))';
const longText = 'a'.repeat(20_000);

const messages: readonly LibraryMessageView[] = [
  {
    id: 'system',
    sequence: 0,
    role: 'system',
    isPartial: false,
    content: [{ type: 'text', text: 'system note' }],
  },
  {
    id: 'developer',
    sequence: 1,
    role: 'developer',
    isPartial: false,
    content: [],
  },
  {
    id: 'user',
    sequence: 2,
    role: 'user',
    isPartial: true,
    content: [{ type: 'text', text: hostile }],
  },
  {
    id: 'assistant',
    sequence: 3,
    role: 'assistant',
    isPartial: false,
    content: [
      { type: 'code', language: 'html', text: '<script>alert(1)</script>' },
      { type: 'math', text: '$$E = mc^2$$', displayMode: 'block' },
      { type: 'math', text: '\\( \\alpha \\)', displayMode: 'inline' },
      { type: 'text', text: 'é 🙂' },
    ],
  },
  {
    id: 'tool',
    sequence: 4,
    role: 'tool',
    isPartial: false,
    content: [
      { type: 'attachment-ref', label: 'notes', url: 'https://example.com/file#page=2' },
      { type: 'attachment-ref', label: 'bad', url: 'javascript:alert(1)' },
      { type: 'unsupported', label: 'Widget', text: '<b>nope</b>' },
    ],
  },
  {
    id: 'unknown',
    sequence: 5,
    role: 'unknown',
    isPartial: false,
    content: [{ type: 'text', text: longText }],
  },
];

describe('MessageList', () => {
  it('renders ordered roles and blocks as text, with one safe attachment link', () => {
    const { container } = render(<MessageList messages={messages} />);
    const list = container.querySelector('ol');
    const items = [...(list?.querySelectorAll(':scope > li') ?? [])];

    expect(items.map((item) => item.textContent)).toEqual([
      expect.stringContaining('System'),
      expect.stringContaining('Developer'),
      expect.stringContaining('User'),
      expect.stringContaining('Assistant'),
      expect.stringContaining('Tool'),
      expect.stringContaining('Unknown'),
    ]);
    expect(container.textContent).toContain(hostile);
    expect(container.textContent).toContain('$$E = mc^2$$');
    expect(container.textContent).toContain('\\( \\alpha \\)');
    expect(container.textContent).toContain('é 🙂');
    expect(container.querySelectorAll('script, iframe, img, object, embed, b')).toHaveLength(0);
    expect(container.innerHTML).not.toContain('<script');
    expect(container.innerHTML).not.toContain('<img');

    const anchors = [...container.querySelectorAll('a')];
    expect(anchors).toHaveLength(1);
    expect(anchors[0]?.getAttribute('href')).toBe('https://example.com/file#page=2');
    expect(anchors[0]?.getAttribute('target')).toBe('_blank');
    expect(anchors[0]?.getAttribute('rel')).toBe('noopener noreferrer');
    expect(anchors[0]?.textContent).toBe('notes');
    expect(anchors[0]?.textContent).not.toContain('bad');
    expect(container.textContent).toContain('bad');

    for (const element of container.querySelectorAll('*')) {
      for (const name of ['href', 'src', 'srcdoc']) {
        expect(element.getAttribute(name) ?? '').not.toContain('javascript:');
      }
    }

    const code = container.querySelector('pre > code');
    expect(code?.textContent).toBe('<script>alert(1)</script>');
    expect(code?.className ?? '').not.toContain('html');
    expect(code?.parentElement?.className ?? '').not.toContain('html');
    expect(items[3]?.textContent).toContain('html');
    expect(items[2]?.textContent).toContain('Incomplete');
    expect(items[1]?.textContent).toContain('Empty message.');
    expect(textNodeLengths(container).includes(20_000)).toBe(true);
  });

  it('renders an allowlisted image from a local blob and downloads other files', () => {
    const png = new Blob([Uint8Array.from([1, 2, 3, 4])], { type: 'image/png' });
    const svg = new Blob(
      ['<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'],
      {
        type: 'image/svg+xml',
      },
    );
    const hash = 'ab'.repeat(32);
    const svgHash = 'cd'.repeat(32);
    const { container, unmount } = render(
      <MessageList
        messages={[
          {
            id: 'images',
            sequence: 0,
            role: 'user',
            isPartial: false,
            content: [
              {
                type: 'attachment-ref',
                kind: 'image',
                label: 'fixture.png',
                sha256: hash,
                mediaType: 'image/png',
              },
              {
                type: 'attachment-ref',
                kind: 'file',
                label: 'diagram.svg',
                sha256: svgHash,
                mediaType: 'image/svg+xml',
              },
              {
                type: 'attachment-ref',
                kind: 'file',
                label: 'missing.txt',
                sha256: 'ef'.repeat(32),
              },
            ],
          },
        ]}
        attachments={{
          [hash]: { mediaType: 'image/png', byteSize: 4, data: png },
          [svgHash]: { mediaType: 'image/svg+xml', byteSize: svg.size, data: svg },
        }}
      />,
    );

    const image = container.querySelector('img');
    expect(image?.getAttribute('alt')).toBe('fixture.png');
    expect(image?.getAttribute('src')?.startsWith('blob:')).toBe(true);
    expect(container.querySelector('svg, script')).toBeNull();
    expect(container.textContent).toContain('diagram.svg');
    expect(container.textContent).toContain('bytes');
    expect(container.querySelector('button')?.textContent).toBe('Download');
    expect(container.textContent).toContain('missing.txt');
    expect(container.querySelectorAll('img')).toHaveLength(1);
    unmount();
  });

  it('renders a math block as MathML and keeps inline math in one paragraph', () => {
    const { container } = render(
      <MessageList
        messages={[
          {
            id: 'math',
            sequence: 0,
            role: 'assistant',
            isPartial: false,
            content: [
              { type: 'text', text: 'See' },
              { type: 'math', text: 'x^2', displayMode: 'inline' },
              { type: 'text', text: 'end' },
              { type: 'text', text: 'Next' },
              { type: 'math', text: 'x^2+y^2', displayMode: 'block' },
              { type: 'math', text: 'z^2' },
            ],
          },
        ]}
      />,
    );
    const item = container.querySelector('li');
    const hosted = [...(item?.querySelectorAll('[data-block-text]') ?? [])];
    expect(hosted[0]?.parentElement).toBe(hosted[1]?.parentElement);
    expect(hosted[1]?.parentElement).toBe(hosted[2]?.parentElement);
    expect(hosted[2]?.parentElement?.tagName).toBe('P');
    expect(hosted[1]?.querySelector('math')).not.toBeNull();
    expect(hosted[3]?.tagName).toBe('P');
    expect(hosted[3]).not.toBe(hosted[2]?.parentElement);
    expect(hosted[4]?.querySelector('math')?.getAttribute('display')).toBe('block');
    expect(hosted[5]?.querySelector('math')?.getAttribute('display')).toBe('block');
    expect(container.querySelector('pre')).toBeNull();
    expect(directText(hosted[0]?.parentElement)).toEqual([' ', ' ']);
    for (const node of hosted[0]?.parentElement?.childNodes ?? []) {
      if (node.nodeType === Node.TEXT_NODE) {
        expect(node.parentElement?.hasAttribute('data-block-text')).toBe(false);
      }
    }
  });

  it('does not add a joining space when the stored text already has one or is punctuation', () => {
    const { container } = render(
      <MessageList
        messages={[
          {
            id: 'spaced',
            sequence: 0,
            role: 'assistant',
            isPartial: false,
            content: [
              { type: 'text', text: 'See' },
              { type: 'math', text: 'x', displayMode: 'inline' },
              { type: 'text', text: '.' },
              { type: 'text', text: ' and ' },
              { type: 'math', text: 'E=mc^2', displayMode: 'inline' },
              { type: 'text', text: '.' },
              { type: 'text', text: '(' },
              { type: 'math', text: 'x', displayMode: 'inline' },
              { type: 'text', text: ')' },
            ],
          },
        ]}
      />,
    );
    const paragraphs = [...container.querySelectorAll('p')].filter((paragraph) =>
      paragraph.querySelector('[data-math-source]'),
    );
    expect(paragraphs).toHaveLength(3);
    expect(directText(paragraphs[0])).toEqual([' ']);
    expect(directText(paragraphs[1])).toEqual([]);
    expect(paragraphs[1]?.textContent).toContain(' and ');
    expect(paragraphs[1]?.textContent).not.toContain('  ');
    expect(directText(paragraphs[2])).toEqual([]);
  });

  it('renders delimiters inside a text block without a div in the paragraph', () => {
    const { container } = render(
      <MessageList
        messages={[
          {
            id: 'delimiters',
            sequence: 0,
            role: 'assistant',
            isPartial: false,
            content: [
              { type: 'text', text: 'See \\(x\\) end' },
              { type: 'text', text: 'Block \\[y\\] here' },
              { type: 'code', text: '\\(x\\)' },
            ],
          },
        ]}
      />,
    );
    const blocks = [...container.querySelectorAll('[data-block-text]')];
    const inline = blocks[0];
    expect(inline?.tagName).toBe('P');
    expect(inline?.querySelector('[data-math-source]')?.getAttribute('data-math-source')).toBe(
      '\\(x\\)',
    );
    expect(inline?.querySelector('math')).not.toBeNull();
    expect(inline?.querySelector('div')).toBeNull();
    const display = blocks[1];
    expect(display?.tagName).toBe('P');
    expect(display?.querySelector('div')).toBeNull();
    expect(display?.querySelector('math')?.getAttribute('display')).toBe('block');
    expect(display?.querySelector('[data-math-source]')?.tagName).toBe('SPAN');
    const code = blocks[2];
    expect(code?.querySelector('math')).toBeNull();
    expect(code?.textContent).toBe('\\(x\\)');
  });

  it('renders dollar delimiters inside a text block as a span', () => {
    const { container } = render(
      <MessageList
        messages={[
          {
            id: 'dollars',
            sequence: 0,
            role: 'assistant',
            isPartial: false,
            content: [{ type: 'text', text: 'a $$b$$ c' }],
          },
        ]}
      />,
    );
    const paragraph = container.querySelector('[data-block-text]');
    const host = paragraph?.querySelector('[data-math-source]');
    expect(paragraph?.tagName).toBe('P');
    expect(paragraph?.querySelector('div')).toBeNull();
    expect(host?.tagName).toBe('SPAN');
    expect(host?.getAttribute('data-math-source')).toBe('$$b$$');
    expect(host?.querySelector('math')?.getAttribute('display')).toBe('block');
  });

  it('lets display math inside a paragraph group escape the inline flow span', () => {
    const { container } = render(
      <MessageList
        messages={[
          {
            id: 'flow-display',
            sequence: 0,
            role: 'assistant',
            isPartial: false,
            content: [
              { type: 'text', text: 'See \\[y\\]' },
              { type: 'math', text: 'z', displayMode: 'inline' },
            ],
          },
        ]}
      />,
    );
    const flow = container.querySelector('span[data-block-text]');
    const display = flow?.querySelector('[data-math-source]');
    const flowClass = styles.flowBlock;
    const mathClass = styles.mathBlock;
    if (flowClass === undefined || mathClass === undefined) {
      throw new Error('expected the math flow classes');
    }
    expect(flow?.classList.contains(flowClass)).toBe(true);
    expect(display?.tagName).toBe('SPAN');
    expect(display?.classList.contains(mathClass)).toBe(true);
    expect(flow?.querySelector('div')).toBeNull();
  });

  it('does not create a script element from TeX that contains a script tag', () => {
    const hostileMath = '<script>alert(1)</script>';
    const { container } = render(
      <MessageList
        messages={[
          {
            id: 'hostile-math',
            sequence: 0,
            role: 'assistant',
            isPartial: false,
            content: [{ type: 'math', text: hostileMath, displayMode: 'inline' }],
          },
        ]}
      />,
    );
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('[data-math-source]')?.getAttribute('data-math-source')).toBe(
      hostileMath,
    );
  });
});

function directText(element: Element | null | undefined): string[] {
  if (!element) return [];
  return [...element.childNodes]
    .filter((node) => node.nodeType === Node.TEXT_NODE)
    .map((node) => node.textContent ?? '');
}

function textNodeLengths(node: Node): number[] {
  if (node.nodeType === Node.TEXT_NODE) {
    return [node.textContent?.length ?? 0];
  }
  return [...node.childNodes].flatMap((child) => textNodeLengths(child));
}
