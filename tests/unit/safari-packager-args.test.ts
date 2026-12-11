import { describe, expect, it } from 'vitest';
import { OPTIONAL_HOST_PERMISSIONS } from '../../src/capture/provider-hosts.ts';
import { manifestProblems, packagerInvocation } from '../../scripts/safari-packager-args.ts';

const OUT = '/repo/.output';
const EXT = `${OUT}/safari-mv3`;
const PROJECT = `${OUT}/safari-macos`;

function builtManifest(): Record<string, unknown> {
  return {
    manifest_version: 3,
    permissions: ['activeTab'],
    optional_permissions: ['scripting'],
    optional_host_permissions: [...OPTIONAL_HOST_PERMISSIONS],
    background: { service_worker: 'background.js' },
  };
}

describe('packagerInvocation', () => {
  it('builds macOS-only packager args that do not start with the binary', () => {
    const invocation = packagerInvocation('/x/safari-web-extension-packager', OUT, EXT, PROJECT);
    expect(invocation.binary).toBe('/x/safari-web-extension-packager');
    expect(invocation.args).toEqual([
      '--app-name',
      'Total Recall',
      '--bundle-identifier',
      'dev.totalrecall.Total-Recall',
      '--swift',
      '--macos-only',
      '--copy-resources',
      '--no-open',
      '--no-prompt',
      '--force',
      '--project-location',
      PROJECT,
      EXT,
    ]);
    expect(invocation.args[0]).not.toBe(invocation.binary);
  });

  it.each([OUT, EXT, '/repo/safari-macos', `${PROJECT}/nested`, `${OUT}/../safari-macos`])(
    'refuses --force on %s',
    (location) => {
      expect(() => packagerInvocation('/x/p', OUT, EXT, location)).toThrow(/safari-macos/);
    },
  );

  it('refuses an extension directory other than safari-mv3', () => {
    expect(() => packagerInvocation('/x/p', OUT, `${OUT}/chrome-mv3`, PROJECT)).toThrow(
      /safari-mv3/,
    );
  });
});

describe('manifestProblems', () => {
  it('accepts the built MV3 permission contract', () => {
    const manifest = builtManifest();
    expect(manifestProblems(manifest)).toEqual([]);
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

  it('names install-time host access and static content scripts', () => {
    const manifest = {
      ...builtManifest(),
      host_permissions: ['https://chatgpt.com/*'],
      content_scripts: [{ matches: ['https://chatgpt.com/*'], js: ['x.js'] }],
    };
    expect(manifestProblems(manifest)).toEqual(['host_permissions', 'content_scripts']);
  });

  it('names MV2, extra permissions, changed hosts, and a missing service worker', () => {
    const manifest = {
      ...builtManifest(),
      manifest_version: 2,
      permissions: ['activeTab', 'tabs'],
      optional_host_permissions: [],
      background: { scripts: ['background.js'] },
    };
    expect(manifestProblems(manifest)).toEqual([
      'manifest_version',
      'permissions',
      'optional_host_permissions',
      'background.service_worker',
    ]);
  });

  it('rejects a non-object manifest', () => {
    expect(manifestProblems(null)).toEqual(['manifest']);
  });
});
