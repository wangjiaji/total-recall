import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['.output/', '.wxt/', 'node_modules/', 'coverage/'] },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      globals: { ...globals.browser },
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      'no-console': ['error', { allow: ['warn', 'error'] }],
    },
  },
  {
    files: ['**/*.tsx'],
    plugins: { 'react-hooks': reactHooks },
    rules: reactHooks.configs.recommended.rules,
  },
  {
    files: [
      'entrypoints/popup/**/*.{ts,tsx}',
      'entrypoints/library/**/*.{ts,tsx}',
      'src/components/**/*.{ts,tsx}',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['dexie', 'dexie/*', '@/src/db', '@/src/db/**', '**/db/**'],
              message:
                'UI must not import Dexie or src/db. Read the archive through a use case in src/features.',
            },
            {
              group: ['**/load-library', '**/load-library.ts'],
              message: 'Only entrypoints/library/App.tsx may import the library read mapper.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['entrypoints/library/App.tsx'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['dexie', 'dexie/*', '@/src/db', '@/src/db/**', '**/db/**'],
              message:
                'UI must not import Dexie or src/db. Read the archive through a use case in src/features.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/search/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                'react',
                'react-dom',
                'react/*',
                'wxt',
                'wxt/*',
                '#imports',
                '@wxt-dev/*',
                '@wxt-dev/**',
                'dexie',
                'dexie/*',
                '@/src/db',
                '@/src/db/**',
                '**/db/**',
                '**/features/**',
                '**/components/**',
              ],
              message:
                'Search code must stay independent of React, Dexie, WXT, and UI or feature modules.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/domain/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['react', 'react-*', 'wxt', 'wxt/*', 'dexie', '@/entrypoints/*'],
              message: 'Domain code must stay independent of UI, browser APIs, and storage.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['*.config.{js,ts}'],
    languageOptions: { globals: { ...globals.node } },
  },
  {
    files: ['tests/chrome/**/*.mjs', 'scripts/**/*.mjs'],
    languageOptions: { globals: { ...globals.node } },
  },
  {
    files: ['**/*.{js,mjs}'],
    ...tseslint.configs.disableTypeChecked,
  },
);
