import { describe, expect, it } from 'vitest';
import { normalizeConversationTitle } from '../../../src/domain/conversation-title.ts';

describe('normalizeConversationTitle', () => {
  it('trims surrounding whitespace', () => {
    expect(normalizeConversationTitle('  My title  ')).toEqual({ ok: true, title: 'My title' });
  });

  it('stores a blank edit as an empty title', () => {
    expect(normalizeConversationTitle('')).toEqual({ ok: true, title: '' });
    expect(normalizeConversationTitle(' \n\t ')).toEqual({ ok: true, title: '' });
  });

  it('accepts a title at the field limit', () => {
    const title = 'a'.repeat(2048);
    expect(normalizeConversationTitle(title)).toEqual({ ok: true, title });
  });

  it('applies the length limit after trimming', () => {
    const title = 'a'.repeat(2048);
    expect(normalizeConversationTitle(` ${title} `)).toEqual({ ok: true, title });
  });

  it('rejects a title longer than the field limit', () => {
    expect(normalizeConversationTitle('a'.repeat(2049))).toEqual({
      ok: false,
      code: 'title-too-long',
    });
  });

  it('keeps internal spaces', () => {
    expect(normalizeConversationTitle('A  B')).toEqual({ ok: true, title: 'A  B' });
  });
});
