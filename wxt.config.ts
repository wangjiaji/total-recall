import { defineConfig } from 'wxt';
import { escapeNonCharacters, hasNonCharacter } from './src/build/escape-noncharacters.ts';
import {
  OPTIONAL_HOST_PERMISSIONS,
  stripProviderHostPermissions,
  type HostPermissionManifest,
} from './src/capture/provider-hosts.ts';

export function onManifestGenerated(
  wxt: { config: { command: string } },
  manifest: HostPermissionManifest,
): void {
  if (wxt.config.command !== 'build') return;
  stripProviderHostPermissions(manifest);
}

/** Chrome rejects a content script that contains a raw Unicode noncharacter. */
function escapeContentScriptNonCharacters(): {
  name: string;
  generateBundle: (
    options: unknown,
    bundle: Record<string, { type: string; fileName?: string; code?: string }>,
  ) => void;
} {
  return {
    name: 'escape-content-script-noncharacters',
    generateBundle(_options, bundle) {
      for (const item of Object.values(bundle)) {
        if (item.type !== 'chunk' || item.code === undefined) continue;
        if (!item.fileName?.includes('content-scripts/')) continue;
        if (!hasNonCharacter(item.code)) continue;
        item.code = escapeNonCharacters(item.code);
      }
    },
  };
}

/**
 * The preview content script inlines Temml's CSS. Drop the font-face rule and
 * the comment that names the font file. On a provider page that relative URL
 * would be requested from the provider's origin.
 */
function stripTemmlInlineFont(): {
  name: string;
  enforce: 'pre';
  transform: (code: string, id: string) => { code: string; map: null } | null;
} {
  return {
    name: 'strip-temml-inline-font',
    enforce: 'pre',
    transform(code, id) {
      if (!id.includes('Temml-Local.css') || !id.includes('inline')) return null;
      const withoutFace = code.replace(/@font-face\s*\{[^}]*\}/gu, '');
      const withoutComment = withoutFace.replace(/\/\*[\s\S]*?\*\//gu, (block) =>
        block.includes('woff2') ? '' : block,
      );
      return { code: withoutComment, map: null };
    },
  };
}

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  imports: false,
  vite: () => ({
    plugins: [stripTemmlInlineFont(), escapeContentScriptNonCharacters()],
  }),
  targetBrowsers: ['chrome', 'safari'],
  // WXT defaults Safari to MV2, which has no `optional_host_permissions`.
  // The per-provider opt-in model in docs/08_SECURITY_PRIVACY.md needs MV3 everywhere.
  manifestVersion: 3,
  manifest: {
    name: 'Total Recall',
    description: 'Local-first archive for AI conversations.',
    permissions: ['activeTab'],
    optional_permissions: ['scripting'],
    optional_host_permissions: [...OPTIONAL_HOST_PERMISSIONS],
  },
  hooks: {
    'build:manifestGenerated': (wxt, manifest) => {
      onManifestGenerated(wxt, manifest);
    },
  },
});
