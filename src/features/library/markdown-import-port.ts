import { openArchiveDatabase } from '../../db/database.ts';
import { runMarkdownImport, type MarkdownImportPort } from '../../importers/markdown-import.ts';
import { yieldToMain } from '../../platform/yield-to-main.ts';

export function createMarkdownImportPort(): MarkdownImportPort {
  return {
    run: (preview, options) =>
      runMarkdownImport(openArchiveDatabase(), preview, {
        now: () => new Date().toISOString(),
        signal: options.signal,
        yieldNow: yieldToMain,
        onProgress: options.onProgress,
      }),
  };
}
