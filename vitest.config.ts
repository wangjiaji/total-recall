import { defineConfig } from 'vitest/config';
import { WxtVitest } from 'wxt/testing/vitest-plugin';

export default defineConfig({
  plugins: [WxtVitest()],
  test: {
    include: ['tests/**/*.test.{ts,tsx}'],
    environment: 'node',
    restoreMocks: true,
    setupFiles: [
      'tests/setup/indexeddb.ts',
      'tests/setup/testing-library.ts',
      'tests/setup/temml-dom.ts',
    ],
  },
});
