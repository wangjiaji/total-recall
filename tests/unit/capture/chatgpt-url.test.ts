import { describe, expect, it } from 'vitest';
import { chatGptConversationId, isChatGptUrl } from '../../../src/capture/adapters/chatgpt.ts';
import { MAX_FIELD_CHARS } from '../../../src/domain/limits.ts';

const id = (href: string) => chatGptConversationId(new URL(href));

describe('isChatGptUrl', () => {
  it.each([
    ['https://chatgpt.com', true],
    ['https://www.chatgpt.com/c/1?q=1', true],
    ['https://chat.openai.com/c/1', true],
    ['https://user:pass@chatgpt.com/c/1', true],
    ['http://chatgpt.com', false],
    ['https://chatgpt.com@evil.example', false],
    ['https://cdn.chatgpt.com/c/1', false],
    ['https://claude.ai/chat/1', false],
  ])('%s is %s', (href, expected) => {
    expect(isChatGptUrl(new URL(href))).toBe(expected);
  });
});

describe('chatGptConversationId', () => {
  it('reads one decoded /c/ segment', () => {
    expect(id('https://chatgpt.com/c/abc')).toBe('abc');
    expect(id('https://chatgpt.com/c/abc/')).toBe('abc');
    expect(id('https://chatgpt.com/c/abc?model=fixture#frag')).toBe('abc');
    expect(id('https://chatgpt.com/c/fixture%252Did')).toBe('fixture%2Did');
  });

  it.each([
    '/',
    '/c',
    '/c/',
    '/c/%20',
    '/c/%',
    '/c/abc//',
    '/c/abc/extra',
    '/share/abc',
    '/g/g-fixture/c/abc',
  ])('%s has no id', (path) => {
    expect(id(`https://chatgpt.com${path}`)).toBeUndefined();
  });

  it('rejects an id longer than the snapshot field limit', () => {
    expect(id(`https://chatgpt.com/c/${'a'.repeat(MAX_FIELD_CHARS + 1)}`)).toBeUndefined();
  });
});
