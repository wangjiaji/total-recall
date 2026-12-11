import { describe, expect, it, vi } from 'vitest';
import { bytesToBase64 } from '../../../src/capture/attachment-reader.ts';
import {
  handleImageBytesMessage,
  type ImageBytesPorts,
  type ImageBytesSender,
} from '../../../src/capture/handle-image-bytes.ts';
import { createTestDatabase } from '../../integration/helpers.ts';
import type { ArchiveDatabase } from '../../../src/db/database.ts';
import { MAX_ATTACHMENT_BYTES } from '../../../src/domain/limits.ts';
import { DEFAULT_MATH_PREVIEW_LAYOUT } from '../../../src/domain/types.ts';

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const IMAGE = 'https://lh3.googleusercontent.com/fixture.png';

function sender(overrides: Partial<ImageBytesSender> = {}): ImageBytesSender {
  return {
    id: 'ext',
    frameId: 0,
    url: 'https://gemini.google.com/app/fixture',
    tab: { id: 4 },
    ...overrides,
  };
}

async function enableGemini(db: ArchiveDatabase, enabled = true): Promise<void> {
  await db.settings.put({
    id: 'app',
    settingsVersion: 5,
    mathPreviewStyle: { fontSizePx: 16, glass: false, toolbar: true },
    mathPreviewLayout: { ...DEFAULT_MATH_PREVIEW_LAYOUT },
    providers: {
      chatgpt: { enabled: false, autoCapture: false, mathPreview: false },
      claude: { enabled: false, autoCapture: false, mathPreview: false },
      gemini: { enabled, autoCapture: false, mathPreview: false },
      deepseek: { enabled: false, autoCapture: false, mathPreview: false },
    },
    updatedAt: '2026-12-05T00:00:00.000Z',
  });
}

function ports(
  db: ArchiveDatabase,
  fetch: NonNullable<ImageBytesPorts['fetch']>,
  overrides: Partial<Omit<ImageBytesPorts, 'db' | 'fetch'>> = {},
): ImageBytesPorts {
  return {
    ownExtensionId: 'ext',
    hasPermission: () => Promise.resolve(true),
    hasImagePermission: () => Promise.resolve(true),
    db,
    fetch,
    timeoutMs: 20,
    ...overrides,
  };
}

function message(
  url = IMAGE,
  room: number = png.byteLength,
): { type: string; url: string; room: number } {
  return { type: 'capture/image-bytes', url, room };
}

describe('handleImageBytesMessage', () => {
  it('fetches an allowlisted image once and returns the body', async () => {
    const db = createTestDatabase();
    await enableGemini(db);
    const fetch = vi.fn((_url: RequestInfo | URL, init?: RequestInit) => {
      expect(init).toMatchObject({
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
      });
      return Promise.resolve(new Response(png, { headers: { 'content-type': 'image/png' } }));
    });
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => undefined);

    const reply = await handleImageBytesMessage(message(), sender(), ports(db, fetch));

    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith(IMAGE, expect.any(Object));
    expect(reply).toEqual({ ok: true, mediaType: 'image/png', dataBase64: bytesToBase64(png) });
    expect(JSON.stringify(reply)).not.toContain('lh3.googleusercontent.com');
    expect(log).not.toHaveBeenCalled();
    expect(info).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    expect(debug).not.toHaveBeenCalled();
    log.mockRestore();
    info.mockRestore();
    warn.mockRestore();
    error.mockRestore();
    debug.mockRestore();
  });

  it('does not fetch unless the sender, permission, host, and room all pass', async () => {
    const db = createTestDatabase();
    await enableGemini(db);
    const fetch = vi.fn();
    const ready = ports(db, fetch);
    const cases: Array<{ body: unknown; from: ImageBytesSender; gate?: Partial<ImageBytesPorts> }> =
      [
        { body: message('https://cdn.example/fixture.png'), from: sender() },
        { body: message('http://lh3.googleusercontent.com/fixture.png'), from: sender() },
        { body: message('https://lh3.googleusercontent.com:8443/fixture.png'), from: sender() },
        {
          body: message('https://user:pass@lh3.googleusercontent.com/fixture.png'),
          from: sender(),
        },
        { body: message('https://lh4.googleusercontent.com/fixture.png'), from: sender() },
        { body: message('https://lh3.googleusercontent.com.evil.com/fixture.png'), from: sender() },
        { body: message(), from: sender({ id: undefined }) },
        { body: message(), from: sender({ id: 'other' }) },
        { body: message(), from: sender({ frameId: 1 }) },
        { body: message(), from: sender({ url: 'https://chatgpt.com/c/1' }) },
        { body: message(), from: sender({ tab: undefined }) },
        { body: { type: 'capture/image-bytes', url: IMAGE }, from: sender() },
        { body: message(IMAGE, 0), from: sender() },
        { body: message(IMAGE, 1.5), from: sender() },
        { body: message(), from: sender(), gate: { hasPermission: () => Promise.resolve(false) } },
        {
          body: message(),
          from: sender(),
          gate: { hasImagePermission: () => Promise.resolve(false) },
        },
      ];
    for (const item of cases) {
      const reply = await handleImageBytesMessage(
        item.body,
        item.from,
        item.gate === undefined ? ready : ports(db, fetch, item.gate),
      );
      expect(reply).toBeUndefined();
    }

    await enableGemini(db, false);
    expect(await handleImageBytesMessage(message(), sender(), ports(db, fetch))).toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('reports a body over room, a disallowed type, and a failed fetch', async () => {
    const db = createTestDatabase();
    await enableGemini(db);
    let bigCancelled = false;
    const fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/big.png')) {
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(png);
          },
          cancel() {
            bigCancelled = true;
          },
        });
        return Promise.resolve(
          new Response(stream, { headers: { 'content-type': 'image/png', 'content-length': '8' } }),
        );
      }
      if (url.endsWith('/page.html')) {
        return Promise.resolve(
          new Response('<html></html>', { headers: { 'content-type': 'text/html' } }),
        );
      }
      if (url.endsWith('/icon.svg')) {
        return Promise.resolve(
          new Response('<svg></svg>', { headers: { 'content-type': 'image/svg+xml' } }),
        );
      }
      if (url.endsWith('/slow.png')) {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('The operation was aborted.', 'AbortError'));
          });
        });
      }
      return Promise.reject(new TypeError('network'));
    });
    const gate = ports(db, fetch);

    expect(
      await handleImageBytesMessage(
        message(IMAGE.replace('fixture.png', 'big.png'), 4),
        sender(),
        gate,
      ),
    ).toEqual({ ok: false, code: 'attachment-too-large' });
    expect(bigCancelled).toBe(true);
    expect(fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    expect(
      await handleImageBytesMessage(
        message(IMAGE.replace('fixture.png', 'page.html'), 1024),
        sender(),
        gate,
      ),
    ).toEqual({ ok: false, code: 'attachment-type-not-allowed' });
    expect(
      await handleImageBytesMessage(
        message(IMAGE.replace('fixture.png', 'icon.svg'), 1024),
        sender(),
        gate,
      ),
    ).toEqual({ ok: false, code: 'attachment-type-not-allowed' });
    expect(
      await handleImageBytesMessage(
        message(IMAGE.replace('fixture.png', 'slow.png'), 1024),
        sender(),
        gate,
      ),
    ).toEqual({ ok: false, code: 'attachment-unavailable' });
    expect(
      await handleImageBytesMessage(
        message(IMAGE.replace('fixture.png', 'down.png'), 1024),
        sender(),
        gate,
      ),
    ).toEqual({ ok: false, code: 'attachment-unavailable' });
    expect(MAX_ATTACHMENT_BYTES).toBeGreaterThan(4);

    const clamped = vi.fn(() =>
      Promise.resolve(
        new Response(png, {
          headers: {
            'content-type': 'image/png',
            'content-length': String(MAX_ATTACHMENT_BYTES + 1),
          },
        }),
      ),
    );
    expect(
      await handleImageBytesMessage(
        message(IMAGE, MAX_ATTACHMENT_BYTES + 100),
        sender(),
        ports(db, clamped),
      ),
    ).toEqual({ ok: false, code: 'attachment-too-large' });
  });
});
