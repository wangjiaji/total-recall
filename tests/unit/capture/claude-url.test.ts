import { describe, expect, it } from 'vitest';
import { claudeConversationId, isClaudeUrl } from '../../../src/capture/adapters/claude.ts';
import { MAX_FIELD_CHARS } from '../../../src/domain/limits.ts';

const id = (href: string) => claudeConversationId(new URL(href));

describe('isClaudeUrl', () => {
  it.each([
    ['https://claude.ai', true],
    ['https://www.claude.ai/?q=1', true],
    ['https://user:pass@claude.ai/', true],
    ['http://claude.ai', false],
    ['https://claude.ai@evil.example', false],
    ['https://chatgpt.com/c/1', false],
  ])('%s is %s', (href, expected) => {
    expect(isClaudeUrl(new URL(href))).toBe(expected);
  });
});

describe('claudeConversationId', () => {
  it('reads one decoded /chat/ segment', () => {
    expect(id('https://claude.ai/chat/abc')).toBe('abc');
    expect(id('https://claude.ai/chat/abc/')).toBe('abc');
    expect(id('https://claude.ai/chat/abc?q=1#frag')).toBe('abc');
    expect(id('https://claude.ai/chat/%2561bc')).toBe('%61bc');
  });

  it.each([
    '/',
    '/chat',
    '/chat/',
    '/chat/abc//',
    '/chat/abc/extra',
    '/chat/%',
    '/chat/%20',
    // Stable draft recorded before the first send. It has no id segment, so the saved matcher already rejects it.
    '/new',
  ])('%s has no id', (path) => {
    expect(id(`https://claude.ai${path}`)).toBeUndefined();
  });

  it('rejects an id longer than the snapshot field limit', () => {
    expect(id(`https://claude.ai/chat/${'a'.repeat(MAX_FIELD_CHARS + 1)}`)).toBeUndefined();
  });
});
