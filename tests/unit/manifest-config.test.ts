import { describe, expect, it } from 'vitest';
import { OPTIONAL_HOST_PERMISSIONS } from '../../src/capture/provider-hosts.ts';
import config, { onManifestGenerated } from '../../wxt.config.ts';

describe('extension manifest config', () => {
  const manifest = config.manifest;

  it('is a static object so permissions can be audited', () => {
    expect(typeof manifest).toBe('object');
    expect(manifest).not.toBeInstanceOf(Promise);
  });

  it('targets MV3 for every browser so optional host permissions are available', () => {
    expect(config.manifestVersion).toBe(3);
  });

  it('requests no host access or static content scripts at install time', () => {
    if (typeof manifest !== 'object' || manifest instanceof Promise) {
      throw new Error('manifest must be a static object');
    }
    expect(manifest.permissions).toEqual(['activeTab']);
    expect(manifest.optional_permissions).toEqual(['scripting']);
    expect(manifest.host_permissions).toBeUndefined();
    expect(manifest.content_scripts).toBeUndefined();
    expect(manifest.optional_host_permissions).toEqual([...OPTIONAL_HOST_PERMISSIONS]);
    expect(manifest.optional_host_permissions).toEqual(
      expect.arrayContaining([
        'https://chatgpt.com/*',
        'https://www.chatgpt.com/*',
        'https://chat.openai.com/*',
        'https://claude.ai/*',
        'https://www.claude.ai/*',
        'https://gemini.google.com/*',
        'https://lh3.googleusercontent.com/*',
      ]),
    );
  });

  it('strips provider host_permissions only for a production build', () => {
    const built = manifestFixture();
    onManifestGenerated({ config: { command: 'build' } }, built);
    expect(built.host_permissions).toBeUndefined();
    expect(built.optional_host_permissions).toEqual([...OPTIONAL_HOST_PERMISSIONS]);
    expect(built.optional_permissions).toEqual(['scripting']);

    const served = manifestFixture();
    served.host_permissions = ['https://example.com/*', ...OPTIONAL_HOST_PERMISSIONS];
    onManifestGenerated({ config: { command: 'serve' } }, served);
    expect(served.host_permissions).toEqual([
      'https://example.com/*',
      ...OPTIONAL_HOST_PERMISSIONS,
    ]);
    expect(served.optional_host_permissions).toEqual([...OPTIONAL_HOST_PERMISSIONS]);
    expect(served.optional_permissions).toEqual(['scripting']);

    const unrelated = manifestFixture();
    unrelated.host_permissions = [...OPTIONAL_HOST_PERMISSIONS, 'https://example.com/*'];
    onManifestGenerated({ config: { command: 'build' } }, unrelated);
    expect(unrelated.host_permissions).toEqual(['https://example.com/*']);
    expect(unrelated.optional_host_permissions).toEqual([...OPTIONAL_HOST_PERMISSIONS]);
    expect(unrelated.optional_permissions).toEqual(['scripting']);
  });
});

function manifestFixture(): {
  host_permissions?: string[];
  optional_host_permissions: string[];
  optional_permissions: string[];
} {
  return {
    host_permissions: [...OPTIONAL_HOST_PERMISSIONS],
    optional_host_permissions: [...OPTIONAL_HOST_PERMISSIONS],
    optional_permissions: ['scripting'],
  };
}
