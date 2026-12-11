import { describe, expect, it, vi } from 'vitest';
import {
  containsProviderPermission,
  providerImagePermissionQuery,
  providerPermissionQuery,
  requestProviderImagePermission,
  requestProviderPermission,
} from '../../../src/platform/provider-permissions.ts';

const CHATGPT_ORIGINS = [
  'https://chatgpt.com/*',
  'https://www.chatgpt.com/*',
  'https://chat.openai.com/*',
];

describe('provider permissions', () => {
  it('asks for scripting and only that provider’s origins', async () => {
    const contains = vi.fn<
      (query: { permissions: string[]; origins: string[] }) => Promise<boolean>
    >(() => Promise.resolve(true));
    const request = vi.fn<
      (query: { permissions: string[]; origins: string[] }) => Promise<boolean>
    >(() => Promise.resolve(true));
    const api = { contains, request };

    await expect(containsProviderPermission(api, 'chatgpt')).resolves.toBe(true);
    await expect(requestProviderPermission(api, 'chatgpt')).resolves.toBe(true);
    await containsProviderPermission(api, 'claude');
    await requestProviderPermission(api, 'gemini');

    expect(contains).toHaveBeenNthCalledWith(1, {
      permissions: ['scripting'],
      origins: CHATGPT_ORIGINS,
    });
    expect(request).toHaveBeenNthCalledWith(1, {
      permissions: ['scripting'],
      origins: CHATGPT_ORIGINS,
    });
    expect(contains).toHaveBeenNthCalledWith(2, {
      permissions: ['scripting'],
      origins: ['https://claude.ai/*', 'https://www.claude.ai/*'],
    });
    expect(request).toHaveBeenNthCalledWith(2, {
      permissions: ['scripting'],
      origins: ['https://gemini.google.com/*', 'https://lh3.googleusercontent.com/*'],
    });
    expect(JSON.stringify(contains.mock.calls[0]?.[0])).not.toMatch(/claude|gemini/u);
    expect(JSON.stringify(contains.mock.calls[1]?.[0])).not.toMatch(/chatgpt|openai|gemini/u);
    expect(JSON.stringify(request.mock.calls[1]?.[0])).not.toMatch(/chatgpt|openai|claude/u);
  });

  it('keeps capture checks on the script origin and requests the image host with Gemini', async () => {
    expect(providerPermissionQuery('gemini').origins).toEqual(['https://gemini.google.com/*']);
    expect(providerImagePermissionQuery('gemini')).toEqual({
      origins: ['https://lh3.googleusercontent.com/*'],
    });
    expect(providerImagePermissionQuery('chatgpt')).toBeUndefined();
    expect(providerImagePermissionQuery('claude')).toBeUndefined();

    const request = vi.fn<(query: { origins: string[] }) => Promise<boolean>>(() =>
      Promise.resolve(true),
    );
    await expect(requestProviderPermission({ request }, 'gemini')).resolves.toBe(true);
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith({
      permissions: ['scripting'],
      origins: ['https://gemini.google.com/*', 'https://lh3.googleusercontent.com/*'],
    });

    request.mockClear();
    await expect(requestProviderImagePermission({ request }, 'gemini')).resolves.toBe(true);
    expect(request).toHaveBeenCalledWith({
      origins: ['https://lh3.googleusercontent.com/*'],
    });
    expect(JSON.stringify(request.mock.calls[0]?.[0])).not.toContain('gemini.google.com');
    expect(JSON.stringify(request.mock.calls[0]?.[0])).not.toContain('scripting');

    request.mockClear();
    await expect(requestProviderImagePermission({ request }, 'chatgpt')).resolves.toBe(true);
    expect(request).not.toHaveBeenCalled();
  });
});
