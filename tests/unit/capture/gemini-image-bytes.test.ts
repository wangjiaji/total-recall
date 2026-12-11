import { describe, expect, it, vi } from 'vitest';
import { bytesToBase64 } from '../../../src/capture/attachment-reader.ts';
import { loadGeminiImageBytes } from '../../../src/capture/gemini-image-bytes.ts';

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

describe('loadGeminiImageBytes', () => {
  it('decodes a worker reply and treats a bad reply as unavailable', async () => {
    const send = vi.fn<(message: unknown) => Promise<unknown>>();
    send.mockResolvedValueOnce({
      ok: true,
      mediaType: 'image/png',
      dataBase64: bytesToBase64(png),
    });
    await expect(
      loadGeminiImageBytes(send, 'https://lh3.googleusercontent.com/a.png', 8),
    ).resolves.toEqual({
      ok: true,
      mediaType: 'image/png',
      bytes: png,
    });
    expect(send).toHaveBeenCalledWith({
      type: 'capture/image-bytes',
      url: 'https://lh3.googleusercontent.com/a.png',
      room: 8,
    });

    send.mockResolvedValueOnce({ ok: true, mediaType: 'image/png' });
    await expect(
      loadGeminiImageBytes(send, 'https://lh3.googleusercontent.com/a.png', 8),
    ).resolves.toEqual({
      ok: false,
      code: 'attachment-unavailable',
    });

    send.mockRejectedValueOnce(new Error('closed'));
    await expect(
      loadGeminiImageBytes(send, 'https://lh3.googleusercontent.com/a.png', 8),
    ).resolves.toEqual({
      ok: false,
      code: 'attachment-unavailable',
    });
  });
});
