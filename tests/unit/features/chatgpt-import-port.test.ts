import { describe, expect, it, vi } from 'vitest';
import { createChatGptImportPort } from '../../../src/features/library/chatgpt-import-port.ts';
import type { ChatGptExportParseResult } from '../../../src/importers/chatgpt-export.ts';
import type { ChatGptImportPlan } from '../../../src/importers/chatgpt-import.ts';
import { yieldToMain } from '../../../src/platform/yield-to-main.ts';

type PlanChatGptImport =
  typeof import('../../../src/importers/chatgpt-import.ts').planChatGptImport;
type RunChatGptImport = typeof import('../../../src/importers/chatgpt-import.ts').runChatGptImport;

const planChatGptImport = vi.hoisted(() =>
  vi.fn<PlanChatGptImport>(() => Promise.resolve(emptyPlan())),
);
const runChatGptImport = vi.hoisted(() =>
  vi.fn<RunChatGptImport>(() => Promise.resolve({ status: 'completed', saved: 0, total: 0 })),
);
const database = vi.hoisted(() => ({ opened: true }));

vi.mock('../../../src/db/database.ts', () => ({
  openArchiveDatabase: () => database,
}));

vi.mock('../../../src/importers/chatgpt-import.ts', () => ({
  planChatGptImport,
  runChatGptImport,
}));

function emptyPlan(): ChatGptImportPlan {
  return {
    valid: true,
    conversations: [],
    skipped: [],
    warnings: [],
    warningsTruncated: false,
    parseErrors: [],
  };
}

describe('createChatGptImportPort', () => {
  it('passes yieldToMain into plan and run', async () => {
    const parsed: ChatGptExportParseResult = {
      valid: true,
      conversations: [],
      skipped: [],
      warnings: [],
      warningsTruncated: false,
      parseErrors: [],
    };
    const planned = emptyPlan();
    const port = createChatGptImportPort();
    await port.plan(parsed);
    expect(planChatGptImport).toHaveBeenCalledWith(database, parsed, { yieldNow: yieldToMain });

    const signal = new AbortController().signal;
    const onProgress = vi.fn();
    await port.run(planned, { signal, replaceAmbiguous: false, onProgress });
    expect(runChatGptImport).toHaveBeenCalledOnce();
    const call = runChatGptImport.mock.calls[0];
    if (call === undefined) throw new Error('missing run');
    const options = call[2];
    expect(options.signal).toBe(signal);
    expect(options.replaceAmbiguous).toBe(false);
    expect(options.yieldNow).toBe(yieldToMain);
    expect(options.onProgress).toBe(onProgress);
    expect(options.now()).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });
});
