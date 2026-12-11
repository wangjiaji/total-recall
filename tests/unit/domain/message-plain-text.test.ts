import { describe, expect, it } from 'vitest';
import { normalizedText } from '../../../src/domain/content-hash.ts';
import { messagePlainText } from '../../../src/domain/message-plain-text.ts';
import type { ContentBlock } from '../../../src/domain/types.ts';

describe('messagePlainText', () => {
  it('joins text, code, math, and attachment segments with a newline', () => {
    const blocks: ContentBlock[] = [
      { type: 'text', text: 'See' },
      { type: 'code', text: 'dot q', language: 'latex' },
      { type: 'math', text: '\\dot{q}', displayMode: 'inline' },
      { type: 'attachment-ref', label: 'notes.pdf', url: 'https://example.com/notes.pdf' },
    ];

    expect(messagePlainText(blocks)).toBe('See\ndot q\n\\dot{q}\nnotes.pdf');
  });

  it('puts an unsupported label immediately before its text', () => {
    const blocks: ContentBlock[] = [{ type: 'unsupported', label: 'Widget', text: 'body' }];

    expect(messagePlainText(blocks)).toBe('Widgetbody');
    expect(messagePlainText(blocks)).not.toBe(normalizedText(blocks));
  });

  it('uses only the label when an unsupported block has no text', () => {
    expect(messagePlainText([{ type: 'unsupported', label: 'Widget' }])).toBe('Widget');
  });

  it('returns an empty string for no blocks', () => {
    expect(messagePlainText([])).toBe('');
  });
});
