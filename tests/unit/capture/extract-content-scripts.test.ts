// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createChatGptAdapter } from '../../../src/capture/adapters/chatgpt.ts';
import { createClaudeAdapter } from '../../../src/capture/adapters/claude.ts';
import { createGeminiAdapter } from '../../../src/capture/adapters/gemini.ts';
import type { CaptureFailure } from '../../../src/capture/adapters/stub.ts';
import { extractChatGptPage } from '../../../src/capture/extract-chatgpt.ts';
import { extractClaudePage } from '../../../src/capture/extract-claude.ts';
import { extractGeminiPage } from '../../../src/capture/extract-gemini.ts';
import { installExtractListener } from '../../../src/capture/extract-listener.ts';
import type { CaptureSnapshot } from '../../../src/domain/snapshot.ts';

const fixedNow = '2026-11-02T00:00:00.000Z';

function load(provider: 'chatgpt' | 'claude' | 'gemini'): Document {
  const html = readFileSync(join(process.cwd(), 'tests/fixtures', provider, 'thread.html'), 'utf8');
  return new DOMParser().parseFromString(html, 'text/html');
}

describe('provider extract replies', () => {
  it('returns the ChatGPT adapter snapshot and no other provider adapter', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(fixedNow));
    const document = load('chatgpt');
    const href = 'https://chatgpt.com/c/abc';
    const direct = createChatGptAdapter().extract(document, new URL(href));

    expect(extractChatGptPage(document, href)).toEqual({ ok: true, snapshot: direct });
    expect(source('src/capture/extract-chatgpt.ts')).toContain('adapters/chatgpt');
    expect(source('src/capture/extract-chatgpt.ts')).not.toContain('adapters/claude');
    expect(source('src/capture/extract-chatgpt.ts')).not.toContain('adapters/gemini');
    expect(source('entrypoints/chatgpt.content.ts')).not.toContain('adapters/claude');
    expect(source('entrypoints/chatgpt.content.ts')).not.toContain('adapters/gemini');
    vi.useRealTimers();
  });

  it('returns the Claude adapter snapshot from its own module', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(fixedNow));
    const document = load('claude');
    const href = 'https://claude.ai/chat/abc';
    const direct = createClaudeAdapter().extract(document, new URL(href));

    expect(extractClaudePage(document, href)).toEqual({ ok: true, snapshot: direct });
    expect(source('src/capture/extract-claude.ts')).not.toContain('adapters/chatgpt');
    expect(source('src/capture/extract-claude.ts')).not.toContain('adapters/gemini');
    expect(source('entrypoints/claude.content.ts')).not.toContain('adapters/chatgpt');
    expect(source('entrypoints/claude.content.ts')).not.toContain('adapters/gemini');
    vi.useRealTimers();
  });

  it('returns the Gemini adapter snapshot from its own module', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(fixedNow));
    const document = load('gemini');
    const href = 'https://gemini.google.com/app/abc';
    const direct = createGeminiAdapter().extract(document, new URL(href));

    expect(extractGeminiPage(document, href)).toEqual({ ok: true, snapshot: direct });
    expect(source('src/capture/extract-gemini.ts')).not.toContain('adapters/chatgpt');
    expect(source('src/capture/extract-gemini.ts')).not.toContain('adapters/claude');
    expect(source('entrypoints/gemini.content.ts')).not.toContain('adapters/chatgpt');
    expect(source('entrypoints/gemini.content.ts')).not.toContain('adapters/claude');
    vi.useRealTimers();
  });

  it('passes adapter failure codes through and rejects a non-provider URL', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(fixedNow));
    const blank = document.implementation.createHTMLDocument('blank');
    const href = 'https://chatgpt.com/c/abc';
    const direct = createChatGptAdapter().extract(blank, new URL(href));

    expect(isFailure(direct)).toBe(true);
    if (!isFailure(direct)) return;
    expect(extractChatGptPage(blank, href)).toEqual({ ok: false, code: direct.code });
    expect(extractChatGptPage(blank, 'https://example.com/c/abc')).toEqual({
      ok: false,
      code: 'adapter-unavailable',
    });
    vi.useRealTimers();
  });
});

describe('runtime content script entrypoints', () => {
  it('uses the shared match constants and skips the page postMessage', () => {
    const entrypoints = [
      ['entrypoints/chatgpt.content.ts', 'CHATGPT_MATCHES'],
      ['entrypoints/claude.content.ts', 'CLAUDE_MATCHES'],
      ['entrypoints/gemini.content.ts', 'GEMINI_MATCHES'],
    ] as const;
    for (const [file, matches] of entrypoints) {
      const text = source(file);
      expect(text).toContain(matches);
      expect(text).toContain('noScriptStartedPostMessage: true');
      expect(text).toContain("registration: 'runtime'");
      expect(text).not.toMatch(/https:\/\//u);
    }
  });
});

describe('extract listener', () => {
  it('replaces the stored listener and answers only its own extract message', () => {
    const key = 'totalRecallTestExtractListener';
    const added: Array<
      (
        message: unknown,
        sender: { id?: string },
        sendResponse: (response: unknown) => void,
      ) => true | undefined
    > = [];
    const removed: unknown[] = [];
    const runtime = {
      id: 'ext',
      onMessage: {
        addListener(listener: (typeof added)[number]) {
          added.push(listener);
        },
        removeListener(listener: (typeof added)[number]) {
          removed.push(listener);
        },
      },
    };
    const extract = vi.fn(() => ({ ok: true as const, snapshot: { messages: [] } }));

    installExtractListener({ key, runtime, extract });
    expect(removed).toEqual([]);
    expect(added).toHaveLength(1);

    installExtractListener({ key, runtime, extract });
    expect(removed).toEqual([added[0]]);
    expect(added).toHaveLength(2);

    const current = added[1];
    if (!current) throw new Error('missing listener');
    const sendResponse = vi.fn();
    expect(current({ type: 'capture/status' }, { id: 'ext' }, sendResponse)).toBeUndefined();
    expect(current({ type: 'capture/extract' }, { id: 'other' }, sendResponse)).toBeUndefined();
    expect(extract).not.toHaveBeenCalled();
    expect(current({ type: 'capture/extract' }, { id: 'ext' }, sendResponse)).toBe(true);
    expect(sendResponse).toHaveBeenCalledWith({ ok: true, snapshot: { messages: [] } });
    const slot = globalThis as Record<string, unknown>;
    slot[key] = undefined;
  });
});

function source(path: string): string {
  return readFileSync(join(process.cwd(), path), 'utf8');
}

function isFailure(result: CaptureSnapshot | CaptureFailure): result is CaptureFailure {
  return 'code' in result;
}
