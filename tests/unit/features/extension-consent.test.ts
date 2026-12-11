import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDefaultSettings } from '../../../src/domain/types.ts';
import { openArchiveDatabase } from '../../../src/db/database.ts';

const { contains, request, sendMessage } = vi.hoisted(() => ({
  contains: vi.fn<(query: { origins?: string[] }) => Promise<boolean>>(() =>
    Promise.resolve(false),
  ),
  request: vi.fn<(query: { origins?: string[] }) => Promise<boolean>>(() => Promise.resolve(true)),
  sendMessage: vi.fn<(message: unknown) => Promise<{ ok: boolean }>>(() =>
    Promise.resolve({ ok: true }),
  ),
}));

vi.mock('wxt/browser', () => ({
  browser: {
    permissions: {
      contains: (query: { origins?: string[] }) => contains(query),
      request: (query: { origins?: string[] }) => request(query),
    },
    runtime: {
      sendMessage: (message: unknown) => sendMessage(message),
      id: 'ext',
      getURL: (path: string) => `chrome-extension://ext${path}`,
    },
  },
}));

describe('loadProviderConsent', () => {
  afterEach(async () => {
    contains.mockReset();
    request.mockReset();
    request.mockResolvedValue(true);
    sendMessage.mockReset();
    const database = openArchiveDatabase();
    if (database.isOpen()) await database.delete();
  });

  it('returns enabled, granted, and the stored autoCapture value', async () => {
    const { loadProviderConsent } =
      await import('../../../src/features/settings/extension-consent.ts');
    const database = openArchiveDatabase();
    const settings = createDefaultSettings('2026-11-10T00:00:00.000Z');
    settings.providers.chatgpt = { enabled: true, autoCapture: false, mathPreview: true };
    settings.providers.claude = { enabled: false, autoCapture: true, mathPreview: false };
    settings.providers.gemini = { enabled: true, autoCapture: true, mathPreview: false };
    await database.settings.put(settings);
    contains.mockImplementation((query: { origins?: string[] }) => {
      const origin = query.origins?.[0] ?? '';
      return Promise.resolve(
        origin.includes('chatgpt.com') ||
          origin.includes('gemini.google.com') ||
          origin.includes('lh3.googleusercontent.com'),
      );
    });

    await expect(loadProviderConsent()).resolves.toEqual({
      enabled: { chatgpt: true, claude: false, gemini: true },
      granted: { chatgpt: true, claude: false, gemini: true },
      imagesGranted: { chatgpt: true, claude: true, gemini: true },
      autoCapture: { chatgpt: false, claude: true, gemini: true },
      mathPreview: { chatgpt: true, claude: false, gemini: false },
      previewStyle: { fontSizePx: 16, glass: false, toolbar: true },
    });

    contains.mockImplementation((query: { origins?: string[] }) => {
      const origin = query.origins?.[0] ?? '';
      return Promise.resolve(origin.includes('gemini.google.com'));
    });
    const split = await loadProviderConsent();
    expect(split.granted.gemini).toBe(true);
    expect(split.imagesGranted).toEqual({ chatgpt: true, claude: true, gemini: false });
  });

  it('requests only the Gemini image origin', async () => {
    const { allowProviderImages } =
      await import('../../../src/features/settings/extension-consent.ts');

    await expect(allowProviderImages('gemini')).resolves.toBe(true);
    expect(request).toHaveBeenCalledWith({ origins: ['https://lh3.googleusercontent.com/*'] });
  });
});
