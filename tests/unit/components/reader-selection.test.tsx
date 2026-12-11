// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { MessageList } from '../../../src/components/library/MessageBlocks.tsx';
import {
  messageSourceText,
  snapshotReaderSelection,
} from '../../../src/components/library/reader-selection.ts';
import { messagePlainText } from '../../../src/domain/message-plain-text.ts';
import type { LibraryMessageView } from '../../../src/features/library/library-sections.ts';

const message: LibraryMessageView = {
  id: 'message-1',
  sequence: 0,
  role: 'assistant',
  isPartial: false,
  content: [
    { type: 'text', text: 'Hello' },
    { type: 'code', text: 'dot q', language: 'latex' },
    { type: 'unsupported', label: 'Widget', text: 'body' },
  ],
};

describe('snapshotReaderSelection', () => {
  it('slices one message and ignores the code language', () => {
    const { container } = render(<MessageList messages={[message]} />);
    const list = container.querySelector('ol');
    if (!(list instanceof HTMLElement)) throw new Error('expected the message list');
    const blocks = [...list.querySelectorAll('[data-block-text]')];
    const hello = blocks[0]?.firstChild;
    if (!(hello instanceof Text)) throw new Error('expected the text node');
    const range = document.createRange();
    range.setStart(hello, 1);
    range.setEnd(hello, 4);
    const selection = document.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);

    expect(snapshotReaderSelection(list)).toEqual({
      mode: 'excerpt',
      exactText: 'ell',
      messageId: 'message-1',
      startOffset: 1,
      endOffset: 4,
    });
    expect(blocks.map((block) => block.textContent).join('\n')).toBe(
      messagePlainText(message.content),
    );
    expect(blocks.map((block) => block.textContent)).toEqual(['Hello', 'dot q', 'Widgetbody']);
  });

  it('counts earlier blocks and the newline when a selection crosses blocks', () => {
    const { container } = render(<MessageList messages={[message]} />);
    const list = messageList(container);
    const blocks = [...list.querySelectorAll('[data-block-text]')];
    const hello = textNode(blocks[0]);
    const code = textNode(blocks[1]);
    select(hello, 2, code, 3);

    const plain = messagePlainText(message.content);
    expect(snapshotReaderSelection(list)).toEqual({
      mode: 'excerpt',
      exactText: plain.slice(2, 9),
      messageId: 'message-1',
      startOffset: 2,
      endOffset: 9,
    });
    expect(plain.slice(2, 9)).toBe('llo\ndot');
  });

  it('counts the unsupported label before its text', () => {
    const { container } = render(<MessageList messages={[message]} />);
    const list = messageList(container);
    const blocks = [...list.querySelectorAll('[data-block-text]')];
    const unsupported = blocks[2];
    if (!unsupported) throw new Error('expected the unsupported block');
    const walker = document.createTreeWalker(unsupported, NodeFilter.SHOW_TEXT);
    walker.nextNode();
    const body = walker.nextNode();
    if (!(body instanceof Text)) throw new Error('expected the body text');
    select(body, 1, body, 4);

    const plain = messagePlainText(message.content);
    const start = 'Hello\ndot q\nWidget'.length + 1;
    expect(snapshotReaderSelection(list)).toEqual({
      mode: 'excerpt',
      exactText: plain.slice(start, start + 3),
      messageId: 'message-1',
      startOffset: start,
      endOffset: start + 3,
    });
  });

  it('drops offsets when the selection crosses messages or ends on an element', () => {
    const other: LibraryMessageView = {
      id: 'message-2',
      sequence: 1,
      role: 'user',
      isPartial: false,
      content: [{ type: 'text', text: 'Other' }],
    };
    const { container } = render(<MessageList messages={[message, other]} />);
    const list = messageList(container);
    const first = textNode(list.querySelectorAll('[data-block-text]')[0]);
    const secondMessage = list.querySelector('#library-message-message-2');
    const second = textNode(secondMessage?.querySelector('[data-block-text]'));
    select(first, 0, second, 5);
    const crossed = snapshotReaderSelection(list);
    expect(crossed).toEqual({
      mode: 'excerpt',
      exactText: document.getSelection()?.toString(),
    });
    expect(crossed).not.toHaveProperty('messageId');

    const block = list.querySelector('[data-block-text]');
    if (!(block instanceof HTMLElement)) throw new Error('expected a block');
    const range = document.createRange();
    range.setStart(first, 0);
    range.setEnd(block, block.childNodes.length);
    const selection = document.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    const boundary = snapshotReaderSelection(list);
    expect(boundary).toEqual({ mode: 'excerpt', exactText: selection?.toString() });
    expect(boundary).not.toHaveProperty('messageId');
    expect(boundary?.exactText.length).toBeGreaterThan(0);
  });

  it('keeps excerpt offsets on stored math source and snaps an endpoint inside rendered math', () => {
    const mathMessage: LibraryMessageView = {
      id: 'math-message',
      sequence: 0,
      role: 'assistant',
      isPartial: false,
      content: [
        { type: 'text', text: 'See' },
        { type: 'math', text: 'x^2', displayMode: 'inline' },
        { type: 'text', text: 'end' },
      ],
    };
    const { container } = render(<MessageList messages={[mathMessage]} />);
    const list = messageList(container);
    const item = list.querySelector('#library-message-math-message');
    if (!(item instanceof HTMLElement)) throw new Error('expected the message');
    const plain = messagePlainText(mathMessage.content);
    expect(messageSourceText(item)).toBe(plain);
    expect(plain).toBe('See\nx^2\nend');

    const blocks = [...item.querySelectorAll('[data-block-text]')];
    const see = textNode(blocks[0]);
    const glyph = textNode(blocks[1]);
    select(see, 1, glyph, glyph.length);

    expect(snapshotReaderSelection(list)).toEqual({
      mode: 'excerpt',
      exactText: 'ee\nx^2',
      messageId: 'math-message',
      startOffset: 1,
      endOffset: 'See\nx^2'.length,
    });
    expect(blocks[1]?.querySelector('math')).not.toBeNull();
    expect(blocks[1]?.textContent).not.toBe('x^2');
  });

  it('saves the math source when the range covers the math host or the gap beside it', () => {
    const mathMessage = inlineMathMessage();
    const { container } = render(<MessageList messages={[mathMessage]} />);
    const list = messageList(container);
    const item = messageItem(list, 'math-message');
    const blocks = [...item.querySelectorAll('[data-block-text]')];
    const see = textNode(blocks[0]);
    const host = blocks[1];
    const end = textNode(blocks[2]);
    if (!(host instanceof HTMLElement)) throw new Error('expected the math host');
    const gapBefore = gapAfter(blocks[0]);
    const gapAfterMath = gapAfter(host);
    const plain = messagePlainText(mathMessage.content);

    selectNodes(host, 0, host, host.childNodes.length);
    expect(snapshotReaderSelection(list)).toEqual({
      mode: 'excerpt',
      exactText: 'x^2',
      messageId: 'math-message',
      startOffset: 'See\n'.length,
      endOffset: 'See\nx^2'.length,
    });

    selectNodes(see, 1, host, host.childNodes.length);
    expect(snapshotReaderSelection(list)).toEqual({
      mode: 'excerpt',
      exactText: 'ee\nx^2',
      messageId: 'math-message',
      startOffset: 1,
      endOffset: 'See\nx^2'.length,
    });

    selectNodes(see, 0, gapAfterMath, gapAfterMath.length);
    expect(snapshotReaderSelection(list)).toEqual({
      mode: 'excerpt',
      exactText: 'See\nx^2',
      messageId: 'math-message',
      startOffset: 0,
      endOffset: 'See\nx^2'.length,
    });

    selectNodes(gapBefore, gapBefore.length, end, end.length);
    expect(snapshotReaderSelection(list)).toEqual({
      mode: 'excerpt',
      exactText: 'x^2\nend',
      messageId: 'math-message',
      startOffset: 'See\n'.length,
      endOffset: plain.length,
    });

    const paragraph = host.parentElement;
    if (!(paragraph instanceof HTMLElement)) throw new Error('expected the paragraph');
    const afterHost = [...paragraph.childNodes].indexOf(host) + 1;
    selectNodes(see, 0, paragraph, afterHost);
    expect(snapshotReaderSelection(list)).toEqual({
      mode: 'excerpt',
      exactText: 'See\nx^2',
      messageId: 'math-message',
      startOffset: 0,
      endOffset: 'See\nx^2'.length,
    });

    selectNodes(paragraph, 0, paragraph, paragraph.childNodes.length);
    expect(snapshotReaderSelection(list)).toEqual({
      mode: 'excerpt',
      exactText: 'See\nx^2\nend',
      messageId: 'math-message',
      startOffset: 0,
      endOffset: plain.length,
    });

    selectNodes(paragraph, 0, paragraph, afterHost + 1);
    expect(snapshotReaderSelection(list)).toEqual({
      mode: 'excerpt',
      exactText: 'See\nx^2',
      messageId: 'math-message',
      startOffset: 0,
      endOffset: 'See\nx^2'.length,
    });
  });

  it('snaps a selection that starts inside math and one that stays inside the fallback source', () => {
    const mathMessage = inlineMathMessage();
    const { container } = render(<MessageList messages={[mathMessage]} />);
    const list = messageList(container);
    const item = messageItem(list, 'math-message');
    const blocks = [...item.querySelectorAll('[data-block-text]')];
    const glyph = textNode(blocks[1]);
    const end = textNode(blocks[2]);
    select(glyph, 0, end, 2);
    expect(snapshotReaderSelection(list)).toEqual({
      mode: 'excerpt',
      exactText: 'x^2\nen',
      messageId: 'math-message',
      startOffset: 'See\n'.length,
      endOffset: 'See\nx^2\nen'.length,
    });

    select(glyph, 0, glyph, glyph.length);
    expect(snapshotReaderSelection(list)?.exactText).toBe('x^2');

    const broken: LibraryMessageView = {
      id: 'broken-math',
      sequence: 0,
      role: 'assistant',
      isPartial: false,
      content: [
        { type: 'text', text: 'See' },
        { type: 'math', text: '\\frac', displayMode: 'inline' },
      ],
    };
    const brokenView = render(<MessageList messages={[broken]} />);
    const brokenList = messageList(brokenView.container);
    const brokenItem = messageItem(brokenList, 'broken-math');
    const brokenBlocks = [...brokenItem.querySelectorAll('[data-block-text]')];
    const brokenHost = brokenBlocks[1];
    if (!(brokenHost instanceof HTMLElement)) throw new Error('expected the fallback host');
    expect(brokenHost.querySelector('math')).toBeNull();
    expect(brokenHost.querySelector('[data-math-state="unrendered"]')).not.toBeNull();
    const source = textNode(brokenHost);
    select(source, 1, source, 4);
    expect(snapshotReaderSelection(brokenList)).toEqual({
      mode: 'excerpt',
      exactText: '\\frac',
      messageId: 'broken-math',
      startOffset: 'See\n'.length,
      endOffset: 'See\n\\frac'.length,
    });
    selectNodes(brokenHost, 0, brokenHost, brokenHost.childNodes.length);
    expect(snapshotReaderSelection(brokenList)?.exactText).toBe('\\frac');
    expect(snapshotReaderSelection(brokenList)).toHaveProperty('startOffset');
  });

  it('snaps both ends when one text block contains two math hosts', () => {
    const delimited: LibraryMessageView = {
      id: 'delimited',
      sequence: 0,
      role: 'assistant',
      isPartial: false,
      content: [{ type: 'text', text: 'a \\(x\\) b \\(y\\) c' }],
    };
    const { container } = render(<MessageList messages={[delimited]} />);
    const list = messageList(container);
    const item = messageItem(list, 'delimited');
    const hosts = [...item.querySelectorAll('[data-math-source]')];
    const first = textNode(hosts[0]);
    const second = textNode(hosts[1]);
    select(first, 0, second, second.length);
    expect(snapshotReaderSelection(list)).toEqual({
      mode: 'excerpt',
      exactText: '\\(x\\) b \\(y\\)',
      messageId: 'delimited',
      startOffset: 2,
      endOffset: 'a \\(x\\) b \\(y\\)'.length,
    });

    const block = item.querySelector('[data-block-text]');
    const firstHost = hosts[0];
    if (!(block instanceof HTMLElement) || !(firstHost instanceof HTMLElement)) {
      throw new Error('expected the delimited block');
    }
    const afterFirst = [...block.childNodes].indexOf(firstHost) + 1;
    selectNodes(block, 0, block, afterFirst);
    expect(snapshotReaderSelection(list)).toEqual({
      mode: 'excerpt',
      exactText: 'a \\(x\\)',
      messageId: 'delimited',
      startOffset: 0,
      endOffset: 'a \\(x\\)'.length,
    });
    expect(snapshotReaderSelection(list)?.exactText).not.toBe(document.getSelection()?.toString());
  });
});

function messageList(container: HTMLElement): HTMLElement {
  const list = container.querySelector('ol');
  if (!(list instanceof HTMLElement)) throw new Error('expected the message list');
  return list;
}

function textNode(block: Element | null | undefined): Text {
  if (!block) throw new Error('expected a block');
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  const node = walker.nextNode();
  if (!(node instanceof Text)) throw new Error('expected a text node');
  return node;
}

function select(start: Node, startOffset: number, end: Node, endOffset: number): void {
  selectNodes(start, startOffset, end, endOffset);
}

function selectNodes(start: Node, startOffset: number, end: Node, endOffset: number): void {
  const range = document.createRange();
  range.setStart(start, startOffset);
  range.setEnd(end, endOffset);
  const selection = document.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

function inlineMathMessage(): LibraryMessageView {
  return {
    id: 'math-message',
    sequence: 0,
    role: 'assistant',
    isPartial: false,
    content: [
      { type: 'text', text: 'See' },
      { type: 'math', text: 'x^2', displayMode: 'inline' },
      { type: 'text', text: 'end' },
    ],
  };
}

function messageItem(list: ParentNode, id: string): HTMLElement {
  const item = list.querySelector(`#library-message-${id}`);
  if (!(item instanceof HTMLElement)) throw new Error('expected the message');
  return item;
}

function gapAfter(block: Element | undefined): Text {
  const gap = block?.nextSibling;
  if (!(gap instanceof Text) || gap.textContent !== ' ') {
    throw new Error('expected the joining space');
  }
  return gap;
}
