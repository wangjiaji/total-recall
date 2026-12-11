import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createAutoCaptureListener } from '../../../src/capture/auto-capture-listener.ts';
import {
  handleAutoCaptureMessage,
  type AutoCapturePorts,
  type AutoCaptureSender,
} from '../../../src/capture/handle-auto-capture.ts';
import { createCaptureListener } from '../../../src/capture/capture-listener.ts';
import { createTestDatabase } from '../../integration/helpers.ts';
import type { ArchiveDatabase } from '../../../src/db/database.ts';
import { DEFAULT_MATH_PREVIEW_LAYOUT } from '../../../src/domain/types.ts';

const t1 = '2026-10-24T08:23:00.000Z';

function text(value: string): { type: 'text'; text: string } {
  return { type: 'text', text: value };
}

function snapshot(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    sourceProvider: 'chatgpt',
    sourceConversationId: 'conv-1',
    sourceUrl: 'https://chatgpt.com/c/conv-1',
    sourceTitle: 'Draft',
    messages: [
      { role: 'user', content: [text('Hi')] },
      { role: 'assistant', content: [text('hello')] },
    ],
    capturedAt: t1,
    adapterId: 'chatgpt-dom',
    adapterVersion: '1',
    warnings: [],
    ...overrides,
  };
}

function contentSender(overrides: Partial<AutoCaptureSender> = {}): AutoCaptureSender {
  return {
    id: 'ext',
    frameId: 0,
    url: 'https://chatgpt.com/c/conv-1',
    tab: { id: 4 },
    ...overrides,
  };
}

async function settings(
  db: ArchiveDatabase,
  chatgpt: { enabled: boolean; autoCapture: boolean },
): Promise<void> {
  await db.settings.put({
    id: 'app',
    settingsVersion: 5,
    mathPreviewStyle: { fontSizePx: 16, glass: false, toolbar: true },
    mathPreviewLayout: { ...DEFAULT_MATH_PREVIEW_LAYOUT },
    providers: {
      chatgpt: { ...chatgpt, mathPreview: false },
      claude: { enabled: true, autoCapture: true, mathPreview: false },
      gemini: { enabled: false, autoCapture: false, mathPreview: false },
      deepseek: { enabled: false, autoCapture: false, mathPreview: false },
    },
    updatedAt: t1,
  });
}

function ports(
  db: ArchiveDatabase,
  overrides: Partial<Omit<AutoCapturePorts, 'db'>> = {},
): AutoCapturePorts {
  return {
    ownExtensionId: 'ext',
    hasPermission: () => Promise.resolve(true),
    db,
    ...overrides,
  };
}

describe('handleAutoCaptureMessage', () => {
  it('answers capture/watch from sender.url when sender.tab.url is absent', async () => {
    const db = createTestDatabase();
    await settings(db, { enabled: true, autoCapture: true });
    const sender = contentSender({
      url: 'https://chatgpt.com/c/conv-1',
      tab: { id: 4, url: 'https://claude.ai/chat/other' },
    });

    await expect(
      handleAutoCaptureMessage({ type: 'capture/watch' }, sender, ports(db)),
    ).resolves.toEqual({ autoCapture: true });

    await settings(db, { enabled: true, autoCapture: false });
    await expect(
      handleAutoCaptureMessage({ type: 'capture/watch' }, sender, ports(db)),
    ).resolves.toEqual({ autoCapture: false });
  });

  it('rejects an extension page, a subframe, and a foreign host', async () => {
    const db = createTestDatabase();
    await settings(db, { enabled: true, autoCapture: true });
    const gate = ports(db);
    const body = { type: 'capture/auto', snapshot: snapshot() };
    const rejected = [
      contentSender({ url: 'chrome-extension://ext/library.html' }),
      contentSender({ frameId: 1 }),
      contentSender({ url: 'https://example.com/c/conv-1' }),
      contentSender({ id: 'other' }),
    ];

    for (const sender of rejected) {
      await expect(
        handleAutoCaptureMessage({ type: 'capture/watch' }, sender, gate),
      ).resolves.toEqual({
        autoCapture: false,
      });
      await expect(handleAutoCaptureMessage(body, sender, gate)).resolves.toEqual({
        ok: false,
        outcome: 'invalid-message',
      });
    }
    expect(await db.conversations.count()).toBe(0);
  });

  it('rejects a host mismatch, a missing tab id, and a missing host permission', async () => {
    const db = createTestDatabase();
    await settings(db, { enabled: true, autoCapture: true });
    const body = { type: 'capture/auto', snapshot: snapshot() };

    await expect(
      handleAutoCaptureMessage(
        {
          type: 'capture/auto',
          snapshot: snapshot({ sourceUrl: 'https://www.chatgpt.com/c/conv-1' }),
        },
        contentSender(),
        ports(db),
      ),
    ).resolves.toEqual({ ok: false, outcome: 'invalid-snapshot' });
    await expect(
      handleAutoCaptureMessage(body, contentSender({ tab: {} }), ports(db)),
    ).resolves.toEqual({ ok: false, outcome: 'invalid-message' });
    await expect(
      handleAutoCaptureMessage(
        body,
        contentSender(),
        ports(db, { hasPermission: () => Promise.resolve(false) }),
      ),
    ).resolves.toEqual({ ok: false, outcome: 'permission-missing', provider: 'chatgpt' });
    expect(await db.conversations.count()).toBe(0);
  });

  it('writes nothing while auto-capture is off and reports unchanged for the second snapshot', async () => {
    const db = createTestDatabase();
    await settings(db, { enabled: true, autoCapture: false });
    const sender = contentSender();
    const body = { type: 'capture/auto', snapshot: snapshot() };

    await expect(handleAutoCaptureMessage(body, sender, ports(db))).resolves.toEqual({
      ok: false,
      outcome: 'not-enabled',
      provider: 'chatgpt',
    });
    expect(await db.conversations.count()).toBe(0);

    await settings(db, { enabled: true, autoCapture: true });
    const created = await handleAutoCaptureMessage(body, sender, ports(db));
    const again = await handleAutoCaptureMessage(body, sender, ports(db));

    expect(created).toMatchObject({ ok: true, outcome: 'captured', write: 'created' });
    expect(again).toMatchObject({ ok: true, outcome: 'captured', write: 'unchanged' });
    expect(await db.conversations.count()).toBe(1);
  });

  it('does not read sender.tab.url or keep tab ids', () => {
    const source = readFileSync(join(process.cwd(), 'src/capture/handle-auto-capture.ts'), 'utf8');
    const background = readFileSync(join(process.cwd(), 'entrypoints/background.ts'), 'utf8');
    expect(source).not.toContain('tab.url');
    expect(source).not.toContain('tabIds');
    expect(background).toContain('createAutoCaptureListener');
    expect(background).not.toContain('tabIds');
  });
});

describe('createAutoCaptureListener', () => {
  it('leaves capture/status for the other listener', async () => {
    const db = createTestDatabase();
    const sendResponse = vi.fn();
    const listener = createAutoCaptureListener(() => ports(db));

    expect(
      listener({ type: 'capture/status', tabId: 1 }, contentSender(), sendResponse),
    ).toBeUndefined();
    expect(
      createCaptureListener(() => {
        throw new Error('unused');
      })({ type: 'capture/watch' }, { id: 'ext', url: 'https://chatgpt.com/c/1' }, sendResponse),
    ).toBeUndefined();
    await Promise.resolve();
    expect(sendResponse).not.toHaveBeenCalled();
  });
});
