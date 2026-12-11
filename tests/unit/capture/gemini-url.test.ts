import { describe, expect, it } from 'vitest';
import { geminiConversationId, isGeminiUrl } from '../../../src/capture/adapters/gemini.ts';
import { MAX_FIELD_CHARS } from '../../../src/domain/limits.ts';

describe('isGeminiUrl', () => {
  it.each([
    ['https://gemini.google.com', true],
    ['https://gemini.google.com/?q=1', true],
    ['https://user:pass@gemini.google.com/', true],
    ['http://gemini.google.com', false],
    ['https://gemini.google.com@evil.example', false],
    ['https://www.gemini.google.com/', false],
    ['https://bard.google.com/chat/1', false],
    ['https://claude.ai/chat/1', false],
  ])('%s is %s', (href, expected) => {
    expect(isGeminiUrl(new URL(href))).toBe(expected);
  });
});

const id = (href: string) => geminiConversationId(new URL(href));

describe('geminiConversationId', () => {
  it('reads one decoded /app/ segment', () => {
    expect(id('https://gemini.google.com/app/abc')).toBe('abc');
    expect(id('https://gemini.google.com/app/abc/')).toBe('abc');
    expect(id('https://gemini.google.com/app/abc?q=1#frag')).toBe('abc');
    expect(id('https://gemini.google.com/app/%2561bc')).toBe('%61bc');
  });

  it('does not treat an account slot as the conversation id', () => {
    expect(id('https://gemini.google.com/u/0/app/abc')).toBeUndefined();
    expect(id('https://gemini.google.com/u/1/app/abc')).toBeUndefined();
  });

  it.each(['/', '/app', '/app/', '/app/abc//', '/app/abc/extra', '/app/%', '/app/%20', '/gem/abc'])(
    '%s has no id',
    (path) => {
      expect(id(`https://gemini.google.com${path}`)).toBeUndefined();
    },
  );

  it('rejects an id longer than the snapshot field limit', () => {
    expect(id(`https://gemini.google.com/app/${'a'.repeat(MAX_FIELD_CHARS + 1)}`)).toBeUndefined();
  });
});
