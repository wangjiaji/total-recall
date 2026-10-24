import { defineConfig } from 'wxt';

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  imports: false,
  targetBrowsers: ['chrome', 'safari'],
  // WXT defaults Safari to MV2, which has no `optional_host_permissions`.
  // The per-provider opt-in model in docs/08_SECURITY_PRIVACY.md needs MV3 everywhere.
  manifestVersion: 3,
  manifest: {
    name: 'Total Recall',
    description: 'Local-first archive for AI conversations.',
    permissions: [],
  },
});
