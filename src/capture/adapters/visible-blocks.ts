import type { ContentBlock } from '../../domain/types.ts';

const TEXT_NODE = 3;
const BLOCK_TAGS = new Set([
  'article',
  'blockquote',
  'div',
  'figcaption',
  'footer',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'li',
  'ol',
  'p',
  'pre',
  'section',
  'table',
  'tr',
  'ul',
]);
const IGNORED_TAGS = new Set(['noscript', 'script', 'style', 'template']);
const CELL_TAGS = new Set(['td', 'th']);
const WHITESPACE = /[\t\n\f\r ]+/gu;

/** `'skip'` drops the subtree, a block replaces it, `undefined` walks into it. */
export type ClassifyElement = (element: Element) => 'skip' | ContentBlock | undefined;

/** Text blocks from the child nodes of `root`. Shadow trees below it are not read. */
export function visibleBlocks(root: ParentNode, classify: ClassifyElement): ContentBlock[] {
  const blocks: ContentBlock[] = [];
  let lines: string[] = [];
  let line = '';

  const flush = (): void => {
    const text = [...lines, line]
      .map((part) => part.replace(WHITESPACE, ' ').trim())
      .filter((part) => part.length > 0)
      .join('\n');
    if (text.length > 0) blocks.push({ type: 'text', text });
    lines = [];
    line = '';
  };

  const visit = (node: Node): void => {
    if (node.nodeType === TEXT_NODE) {
      line += node.nodeValue ?? '';
      return;
    }
    if (!(node instanceof Element) || IGNORED_TAGS.has(node.localName)) return;
    const classified = classify(node);
    if (classified === 'skip') return;
    if (classified !== undefined) {
      flush();
      blocks.push(classified);
      return;
    }
    if (node.hasAttribute('hidden') || node.getAttribute('aria-hidden') === 'true') return;
    if (node.localName === 'br') {
      lines.push(line);
      line = '';
      return;
    }
    const isBlock = BLOCK_TAGS.has(node.localName);
    if (isBlock) flush();
    if (CELL_TAGS.has(node.localName)) line += ' ';
    for (const child of node.childNodes) visit(child);
    if (isBlock) flush();
  };

  for (const child of root.childNodes) visit(child);
  flush();
  return blocks;
}
