import { describe, expect, it } from 'vitest';
import { detectProviderPage } from '../../../src/capture/provider-page.ts';

describe('detectProviderPage', () => {
  it('detects https ChatGPT, Claude, and Gemini hosts', () => {
    expect(detectProviderPage('https://chatgpt.com')).toEqual({
      page: 'provider',
      provider: 'chatgpt',
    });
    expect(detectProviderPage('https://www.chatgpt.com/c/1?q=1')).toEqual({
      page: 'provider',
      provider: 'chatgpt',
    });
    expect(detectProviderPage('https://chat.openai.com/c/1')).toEqual({
      page: 'provider',
      provider: 'chatgpt',
    });
    expect(detectProviderPage('https://claude.ai')).toEqual({
      page: 'provider',
      provider: 'claude',
    });
    expect(detectProviderPage('https://www.claude.ai/chat/1')).toEqual({
      page: 'provider',
      provider: 'claude',
    });
    expect(detectProviderPage('https://gemini.google.com/app')).toEqual({
      page: 'provider',
      provider: 'gemini',
    });
  });

  it('keeps a userinfo URL whose hostname is a known provider', () => {
    expect(detectProviderPage('https://user:pass@chatgpt.com/c/1')).toEqual({
      page: 'provider',
      provider: 'chatgpt',
    });
  });

  it('returns unsupported for http, lookalikes, restricted pages, and non-URLs', () => {
    expect(detectProviderPage('http://chatgpt.com')).toEqual({ page: 'unsupported' });
    expect(detectProviderPage('https://chatgpt.com@evil.example')).toEqual({ page: 'unsupported' });
    expect(detectProviderPage('https://chat.deepseek.com/a/1')).toEqual({ page: 'unsupported' });
    expect(detectProviderPage('https://cdn.chatgpt.com/c/1')).toEqual({ page: 'unsupported' });
    expect(detectProviderPage('chrome://newtab')).toEqual({ page: 'unsupported' });
    expect(detectProviderPage('javascript:alert(1)')).toEqual({ page: 'unsupported' });
    expect(detectProviderPage('not a url')).toEqual({ page: 'unsupported' });
  });

  it('returns unsupported when URL construction throws', () => {
    const throwing = new String('https://chatgpt.com');
    Object.defineProperty(throwing, 'toString', {
      value() {
        throw new Error('url secret');
      },
    });

    expect(detectProviderPage(throwing as unknown as string)).toEqual({ page: 'unsupported' });
  });
});
