import { describe, expect, it, vi } from 'vitest';
import { bytesToBase64, createAttachmentReader } from '../../../src/capture/attachment-reader.ts';
import { sha256Hex } from '../../../src/domain/attachment.ts';

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function source(readUrl: string, messageIndex = 0, blockIndex = 0) {
  return [{ messageIndex, blockIndex, readUrl }];
}

describe('attachment reader', () => {
  it('fetches a displayed url once, without credentials, and reuses the cache', async () => {
    const fetch = vi.fn((_url: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.credentials).toBe('omit');
      return Promise.resolve(new Response(png, { headers: { 'content-type': 'image/png' } }));
    });
    const reader = createAttachmentReader({ fetch });
    const first = await reader.read(source('https://cdn.example/fixture.png'));
    const second = await reader.read(source('https://cdn.example/fixture.png'));

    expect(fetch).toHaveBeenCalledTimes(1);
    expect(first.hits[0]?.mediaType).toBe('image/png');
    expect(first.hits[0]?.sha256).toBe(await sha256Hex(png));
    expect(second.hits[0]?.sha256).toBe(first.hits[0]?.sha256);
    expect(first.misses).toEqual([]);
  });

  it('decodes a data url in the page and sniffs an octet-stream png', async () => {
    const fetch = vi.fn();
    const reader = createAttachmentReader({ fetch });
    const readUrl = `data:application/octet-stream;base64,${bytesToBase64(png)}`;
    const result = await reader.read(source(readUrl));

    expect(fetch).not.toHaveBeenCalled();
    expect(result.hits[0]?.mediaType).toBe('image/png');
    expect(result.hits[0]?.bytes).toEqual(png);
  });

  it('rejects a disallowed media type and does not fetch it again', async () => {
    const fetch = vi.fn(() =>
      Promise.resolve(new Response(png, { headers: { 'content-type': 'text/html' } })),
    );
    const reader = createAttachmentReader({ fetch });
    const readUrl = 'https://cdn.example/page.html';

    expect((await reader.read(source(readUrl))).misses[0]?.code).toBe(
      'attachment-type-not-allowed',
    );
    expect((await reader.read(source(readUrl))).misses[0]?.code).toBe(
      'attachment-type-not-allowed',
    );
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('stops at the byte cap and reports a timeout as unavailable', async () => {
    const fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/slow.png')) {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('The operation was aborted.', 'AbortError'));
          });
        });
      }
      return Promise.resolve(
        new Response(png, {
          headers: { 'content-type': 'image/png', 'content-length': '8' },
        }),
      );
    });
    const capped = createAttachmentReader({ fetch, maxAttachmentBytes: 4 });
    expect((await capped.read(source('https://cdn.example/big.png'))).misses[0]?.code).toBe(
      'attachment-too-large',
    );

    const slow = createAttachmentReader({ fetch, timeoutMs: 20 });
    expect((await slow.read(source('https://cdn.example/slow.png'))).misses[0]?.code).toBe(
      'attachment-unavailable',
    );
  });

  it('rejects a later file once the capture total is full', async () => {
    const fetch = vi.fn(() =>
      Promise.resolve(new Response(png, { headers: { 'content-type': 'image/png' } })),
    );
    const reader = createAttachmentReader({ fetch, maxCaptureBytes: png.byteLength });
    const result = await reader.read([
      { messageIndex: 0, blockIndex: 0, readUrl: 'https://cdn.example/one.png' },
      { messageIndex: 0, blockIndex: 1, readUrl: 'https://cdn.example/two.png' },
    ]);

    expect(result.hits).toHaveLength(1);
    expect(result.misses).toEqual([
      { messageIndex: 0, blockIndex: 1, code: 'attachment-too-large' },
    ]);
  });

  it('uses a remote loader only when it handles the url, then caches and hashes the bytes', async () => {
    const fetch = vi.fn(() =>
      Promise.resolve(new Response(png, { headers: { 'content-type': 'image/png' } })),
    );
    const load = vi.fn(() =>
      Promise.resolve({ ok: true as const, mediaType: 'image/png', bytes: png }),
    );
    const remote = {
      handles: (url: string) => url.startsWith('https://lh3.googleusercontent.com/'),
      load,
    };
    const reader = createAttachmentReader({
      fetch,
      remote,
      maxCaptureBytes: png.byteLength,
    });

    const page = await reader.read(source('https://cdn.example/page.png'));
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(load).not.toHaveBeenCalled();
    expect(page.hits[0]?.sha256).toBe(await sha256Hex(png));

    const first = await reader.read(source('https://lh3.googleusercontent.com/fixture.png'));
    const second = await reader.read(source('https://lh3.googleusercontent.com/fixture.png'));
    const overflow = await reader.read([
      { messageIndex: 0, blockIndex: 0, readUrl: 'https://lh3.googleusercontent.com/fixture.png' },
      { messageIndex: 0, blockIndex: 1, readUrl: 'https://lh3.googleusercontent.com/other.png' },
    ]);

    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith(
      'https://lh3.googleusercontent.com/fixture.png',
      png.byteLength,
    );
    expect(first.hits[0]?.sha256).toBe(await sha256Hex(png));
    expect(second.hits[0]?.bytes).toEqual(png);
    expect(overflow.hits).toHaveLength(1);
    expect(overflow.misses).toEqual([
      { messageIndex: 0, blockIndex: 1, code: 'attachment-too-large' },
    ]);
  });

  it('caches a remote too-large result when the room is the attachment cap', async () => {
    const load = vi.fn(() =>
      Promise.resolve({ ok: false as const, code: 'attachment-too-large' as const }),
    );
    const reader = createAttachmentReader({
      fetch: vi.fn(),
      remote: { handles: () => true, load },
    });
    const readUrl = 'https://lh3.googleusercontent.com/big.png';

    expect((await reader.read(source(readUrl))).misses[0]?.code).toBe('attachment-too-large');
    expect((await reader.read(source(readUrl))).misses[0]?.code).toBe('attachment-too-large');
    expect(load).toHaveBeenCalledTimes(1);
  });
});
