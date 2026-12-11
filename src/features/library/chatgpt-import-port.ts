import { openArchiveDatabase } from '../../db/database.ts';
import {
  planChatGptImport,
  runChatGptImport,
  type ChatGptImportPort,
} from '../../importers/chatgpt-import.ts';
import { yieldToMain } from '../../platform/yield-to-main.ts';

export function createChatGptImportPort(): ChatGptImportPort {
  return {
    plan: (parsed) => planChatGptImport(openArchiveDatabase(), parsed, { yieldNow: yieldToMain }),
    run: (planned, options) =>
      runChatGptImport(openArchiveDatabase(), planned, {
        now: () => new Date().toISOString(),
        signal: options.signal,
        replaceAmbiguous: options.replaceAmbiguous,
        yieldNow: yieldToMain,
        onProgress: options.onProgress,
      }),
  };
}
