export interface ExcerptSnapshot {
  mode: 'message' | 'excerpt';
  exactText: string;
  messageId?: string;
  startOffset?: number;
  endOffset?: number;
}

const MESSAGE_PREFIX = 'library-message-';

interface Marks {
  start: number;
  end: number;
}

/** Reads the current selection inside the message list. Reliable offsets use block text, not `Selection.toString()`. */
export function snapshotReaderSelection(list: HTMLElement): ExcerptSnapshot | null {
  const selection = document.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  if (!list.contains(range.startContainer) || !list.contains(range.endContainer)) return null;
  const visible = selection.toString();
  if (visible.length === 0) return null;
  const reliable = reliableExcerpt(range);
  if (reliable) return reliable;
  return { mode: 'excerpt', exactText: visible };
}

/** Stored block text for a rendered message, including math source instead of glyphs. */
export function messageSourceText(message: ParentNode): string {
  return blockElements(message)
    .map((block) => readBlockSource(block))
    .join('\n');
}

function reliableExcerpt(range: Range): ExcerptSnapshot | null {
  const startMessage = messageElement(range.startContainer);
  const endMessage = messageElement(range.endContainer);
  if (!startMessage || startMessage !== endMessage) return null;

  const blocks = blockElements(startMessage);
  const marks: Marks = { start: -1, end: -1 };
  const spans: Array<{ start: number; end: number }> = [];
  let plain = '';
  blocks.forEach((block, index) => {
    if (index > 0) plain += '\n';
    const start = plain.length;
    plain += readBlockSource(block, plain.length, range, marks);
    spans.push({ start, end: plain.length });
  });
  placeBoundaryMark(marks, 'start', range.startContainer, range.startOffset, blocks, spans);
  placeBoundaryMark(marks, 'end', range.endContainer, range.endOffset, blocks, spans);
  if (marks.start < 0 || marks.end < marks.start || marks.end > plain.length) return null;
  const messageId = startMessage.id.startsWith(MESSAGE_PREFIX)
    ? startMessage.id.slice(MESSAGE_PREFIX.length)
    : '';
  if (messageId.length === 0) return null;
  return {
    mode: 'excerpt',
    exactText: plain.slice(marks.start, marks.end),
    messageId,
    startOffset: marks.start,
    endOffset: marks.end,
  };
}

function blockElements(root: ParentNode): Element[] {
  return [...root.querySelectorAll('[data-block-text]')];
}

/**
 * A `[data-math-source]` subtree contributes that attribute once.
 * Descendants are skipped so MathML glyph text is not stored.
 * A selection endpoint inside the host snaps to the host boundary.
 */
function readBlockSource(block: Element, base = 0, range?: Range, marks?: Marks): string {
  let local = '';
  const visit = (node: Node): void => {
    if (node instanceof Element && node.hasAttribute('data-math-source')) {
      const source = node.getAttribute('data-math-source') ?? '';
      const hostStart = base + local.length;
      local += source;
      const hostEnd = base + local.length;
      if (range && marks) {
        assignMathMark(
          marks,
          'start',
          mathEdge(node, range.startContainer, range.startOffset, 'start'),
          hostStart,
          hostEnd,
        );
        assignMathMark(
          marks,
          'end',
          mathEdge(node, range.endContainer, range.endOffset, 'end'),
          hostStart,
          hostEnd,
        );
      }
      return;
    }
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent ?? '';
      if (range && marks && node === range.startContainer) {
        marks.start = base + local.length + range.startOffset;
      }
      if (range && marks && node === range.endContainer) {
        marks.end = base + local.length + range.endOffset;
      }
      local += text;
      return;
    }
    if (node instanceof Element) {
      for (const child of node.childNodes) visit(child);
    }
  };
  visit(block);
  return local;
}

function assignMathMark(
  marks: Marks,
  which: 'start' | 'end',
  edge: 'before' | 'after' | null,
  hostStart: number,
  hostEnd: number,
): void {
  if (edge === null) return;
  const offset = edge === 'before' ? hostStart : hostEnd;
  if (which === 'start') marks.start = offset;
  else marks.end = offset;
}

/**
 * A descendant snaps outward. A child index on the host itself is a boundary:
 * `0` is the start, `childNodes.length` is the end, and an interior index snaps
 * the same way.
 */
function mathEdge(
  host: Element,
  container: Node,
  offset: number,
  which: 'start' | 'end',
): 'before' | 'after' | null {
  if (container === host) {
    if (offset <= 0) return 'before';
    if (offset >= host.childNodes.length) return 'after';
    return which === 'start' ? 'before' : 'after';
  }
  if (host.contains(container)) return which === 'start' ? 'before' : 'after';
  return null;
}

/**
 * Joining spaces sit outside `[data-block-text]`. An endpoint there, or on the
 * parent at a math host's edge, maps to the stored block boundary. A plain
 * text block's element boundary stays unresolved so it keeps the `toString` path.
 */
function placeBoundaryMark(
  marks: Marks,
  which: 'start' | 'end',
  container: Node,
  offset: number,
  blocks: readonly Element[],
  spans: readonly { start: number; end: number }[],
): void {
  if ((which === 'start' ? marks.start : marks.end) >= 0) return;
  const position = boundaryPosition(container, offset, which, blocks, spans);
  if (position === null) return;
  if (which === 'start') marks.start = position;
  else marks.end = position;
}

function boundaryPosition(
  container: Node,
  offset: number,
  which: 'start' | 'end',
  blocks: readonly Element[],
  spans: readonly { start: number; end: number }[],
): number | null {
  if (container instanceof Text) return gapPosition(container, which, blocks, spans);
  if (!(container instanceof Element) || container.querySelector('[data-math-source]') === null) {
    return null;
  }
  if (container.hasAttribute('data-block-text') && !container.hasAttribute('data-math-source')) {
    const index = blocks.indexOf(container);
    const base = spans[index]?.start;
    if (base === undefined) return null;
    return base + sourceOffsetWithin(container, offset);
  }
  if (offset <= 0) return edgeOf(container, blocks, spans, 'start');
  if (offset >= container.childNodes.length) return edgeOf(container, blocks, spans, 'end');
  const before = nearestElement(container, offset, 'before');
  const after = nearestElement(container, offset, 'after');
  const beforeIndex = blockIndex(before, blocks);
  const afterIndex = blockIndex(after, blocks);
  if (beforeIndex >= 0 && blocks[beforeIndex]?.hasAttribute('data-math-source') === true) {
    return spans[beforeIndex]?.end ?? null;
  }
  if (afterIndex >= 0 && blocks[afterIndex]?.hasAttribute('data-math-source') === true) {
    return spans[afterIndex]?.start ?? null;
  }
  if (which === 'end' && beforeIndex >= 0) return spans[beforeIndex]?.end ?? null;
  if (which === 'start' && afterIndex >= 0) return spans[afterIndex]?.start ?? null;
  if (beforeIndex >= 0) return spans[beforeIndex]?.end ?? null;
  if (afterIndex >= 0) return spans[afterIndex]?.start ?? null;
  return null;
}

function edgeOf(
  container: Element,
  blocks: readonly Element[],
  spans: readonly { start: number; end: number }[],
  edge: 'start' | 'end',
): number | null {
  let chosen = -1;
  for (let index = 0; index < blocks.length; index += 1) {
    const block = blocks[index];
    if (block === undefined || !container.contains(block)) continue;
    if (edge === 'start') return spans[index]?.start ?? null;
    chosen = index;
  }
  return chosen < 0 ? null : (spans[chosen]?.end ?? null);
}

function nearestElement(
  container: Element,
  offset: number,
  direction: 'before' | 'after',
): Element | null {
  const step = direction === 'before' ? -1 : 1;
  for (
    let index = direction === 'before' ? offset - 1 : offset;
    index >= 0 && index < container.childNodes.length;
    index += step
  ) {
    const child = container.childNodes[index];
    if (child instanceof Text && child.textContent.trim() === '') continue;
    return child instanceof Element ? child : null;
  }
  return null;
}

function sourceOffsetWithin(block: Element, offset: number): number {
  let count = 0;
  const end = Math.min(offset, block.childNodes.length);
  for (let index = 0; index < end; index += 1) {
    count += storedLength(block.childNodes[index]);
  }
  return count;
}

function storedLength(node: Node | undefined): number {
  if (node === undefined) return 0;
  if (node instanceof Element && node.hasAttribute('data-math-source')) {
    return node.getAttribute('data-math-source')?.length ?? 0;
  }
  if (node.nodeType === Node.TEXT_NODE) return node.textContent?.length ?? 0;
  if (node instanceof Element) {
    let count = 0;
    for (const child of node.childNodes) count += storedLength(child);
    return count;
  }
  return 0;
}

function gapPosition(
  node: Text,
  which: 'start' | 'end',
  blocks: readonly Element[],
  spans: readonly { start: number; end: number }[],
): number | null {
  if (node.textContent.trim() !== '') return null;
  if (node.parentElement?.closest('[data-block-text]')) return null;
  const previous = siblingBlock(node, 'previous', blocks);
  const next = siblingBlock(node, 'next', blocks);
  if (previous < 0 && next < 0) return null;
  if (which === 'end') {
    if (previous >= 0) return spans[previous]?.end ?? null;
    return spans[next]?.start ?? null;
  }
  if (next >= 0) return spans[next]?.start ?? null;
  return spans[previous]?.end ?? null;
}

function siblingBlock(
  node: Text,
  direction: 'previous' | 'next',
  blocks: readonly Element[],
): number {
  let cursor: Node | null = direction === 'previous' ? node.previousSibling : node.nextSibling;
  while (cursor !== null) {
    const index = blockIndex(cursor, blocks);
    if (index >= 0) return index;
    if (cursor.nodeType === Node.TEXT_NODE && (cursor.textContent ?? '').trim() === '') {
      cursor = direction === 'previous' ? cursor.previousSibling : cursor.nextSibling;
      continue;
    }
    break;
  }
  return -1;
}

function blockIndex(node: Node | null | undefined, blocks: readonly Element[]): number {
  if (!(node instanceof Element)) return -1;
  return blocks.indexOf(node);
}

function messageElement(node: Node): HTMLElement | null {
  const element = node instanceof Element ? node : node.parentElement;
  const message = element?.closest('li[id^="library-message-"]');
  return message instanceof HTMLElement ? message : null;
}
