import { describe, expect, it } from 'vitest';
import { detectProviderPage } from '../../../src/capture/provider-page.ts';
import {
  CHATGPT_MATCHES,
  CLAUDE_MATCHES,
  GEMINI_MATCHES,
  OPTIONAL_HOST_PERMISSIONS,
  PROVIDER_BY_HOSTNAME,
  PROVIDER_HOST_SCRIPTS,
  stripProviderHostPermissions,
  type HostPermissionManifest,
} from '../../../src/capture/provider-hosts.ts';

describe('provider host table', () => {
  it('gives every detected hostname one https pattern and nothing else', () => {
    const patterns = new Set<string>();
    for (const script of PROVIDER_HOST_SCRIPTS) {
      expect(script.matches).toHaveLength(script.hostnames.length);
      for (const hostname of script.hostnames) {
        const pattern = `https://${hostname}/*`;
        expect(script.matches).toContain(pattern);
        expect(detectProviderPage(`https://${hostname}/c/1`)).toEqual({
          page: 'provider',
          provider: script.provider,
        });
        patterns.add(pattern);
      }
    }

    expect(patterns.size).toBe(6);
    expect([...OPTIONAL_HOST_PERMISSIONS].sort()).toEqual(
      [...patterns, 'https://lh3.googleusercontent.com/*'].sort(),
    );
    expect(PROVIDER_BY_HOSTNAME['lh3.googleusercontent.com']).toBeUndefined();
    expect(GEMINI_MATCHES).not.toContain('https://lh3.googleusercontent.com/*');
    expect(CHATGPT_MATCHES).toEqual([
      'https://chatgpt.com/*',
      'https://www.chatgpt.com/*',
      'https://chat.openai.com/*',
    ]);
    expect(CLAUDE_MATCHES).toEqual(['https://claude.ai/*', 'https://www.claude.ai/*']);
    expect(GEMINI_MATCHES).toEqual(['https://gemini.google.com/*']);
  });

  it('removes the six capture patterns and the Gemini image host from host_permissions', () => {
    const onlyProviders: HostPermissionManifest = {
      host_permissions: [...OPTIONAL_HOST_PERMISSIONS],
      optional_host_permissions: [...OPTIONAL_HOST_PERMISSIONS],
      optional_permissions: ['scripting'],
    };
    stripProviderHostPermissions(onlyProviders);
    expect(onlyProviders.host_permissions).toBeUndefined();
    expect(onlyProviders.optional_host_permissions).toEqual([...OPTIONAL_HOST_PERMISSIONS]);
    expect(onlyProviders.optional_permissions).toEqual(['scripting']);

    const withExtra: HostPermissionManifest = {
      host_permissions: [...OPTIONAL_HOST_PERMISSIONS, 'https://example.com/*'],
      optional_host_permissions: ['https://keep.example/*'],
      optional_permissions: ['scripting'],
    };
    stripProviderHostPermissions(withExtra);
    expect(withExtra.host_permissions).toEqual(['https://example.com/*']);
    expect(withExtra.optional_host_permissions).toEqual(['https://keep.example/*']);
    expect(withExtra.optional_permissions).toEqual(['scripting']);

    const imageHost: HostPermissionManifest = {
      host_permissions: ['https://lh3.googleusercontent.com/*', 'https://example.com/*'],
    };
    stripProviderHostPermissions(imageHost);
    expect(imageHost.host_permissions).toEqual(['https://example.com/*']);
  });
});
