import { describe, expect, it, vi } from 'vitest';
import type { ArchiveDatabase } from '../../src/db/database.ts';
import { createRepositories } from '../../src/db/repositories.ts';
import { validateCaptureSnapshot } from '../../src/domain/snapshot.ts';
import {
  handleCaptureMessage,
  type CapturePorts,
  type CaptureSender,
} from '../../src/capture/handle-capture.ts';
import { upsertCaptureSnapshot } from '../../src/capture/upsert-snapshot.ts';
import { DEFAULT_MATH_PREVIEW_LAYOUT } from '../../src/domain/types.ts';
import { createTestDatabase } from './helpers.ts';

const OWN_ID = 'ext-id';
const ORIGIN = 'chrome-extension://ext-id/';
const t1 = '2026-10-24T08:23:00.000Z';
const t2 = '2026-10-24T09:00:00.000Z';
const t0 = '2026-10-24T07:00:00.000Z';

function extensionSender(overrides: Partial<CaptureSender> = {}): CaptureSender {
  return { id: OWN_ID, url: `${ORIGIN}popup.html`, ...overrides };
}

function ports(
  db: ArchiveDatabase,
  overrides: Partial<Omit<CapturePorts, 'db'>> = {},
): CapturePorts {
  return {
    ownExtensionId: OWN_ID,
    extensionOrigin: ORIGIN,
    readTab: () => Promise.resolve({ url: 'https://chatgpt.com/c/1' }),
    extract: () => Promise.reject(new Error('extract should not run')),
    hasPermission: () => Promise.resolve(false),
    db,
    ...overrides,
  };
}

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

async function enableChatgpt(db: ArchiveDatabase, autoCapture = false): Promise<void> {
  await db.settings.put({
    id: 'app',
    settingsVersion: 5,
    mathPreviewStyle: { fontSizePx: 16, glass: false, toolbar: true },
    mathPreviewLayout: { ...DEFAULT_MATH_PREVIEW_LAYOUT },
    providers: {
      chatgpt: { enabled: true, autoCapture, mathPreview: false },
      claude: { enabled: false, autoCapture: false, mathPreview: false },
      gemini: { enabled: false, autoCapture: false, mathPreview: false },
      deepseek: { enabled: false, autoCapture: false, mathPreview: false },
    },
    updatedAt: t1,
  });
}

async function readyPorts(
  db: ArchiveDatabase,
  overrides: Partial<Omit<CapturePorts, 'db'>> = {},
): Promise<CapturePorts> {
  await enableChatgpt(db, false);
  return ports(db, { hasPermission: () => Promise.resolve(true), ...overrides });
}

describe('handleCaptureMessage', () => {
  it('reports no-tab without reading settings or extracting when the tab is missing', async () => {
    const reads = [
      () => Promise.resolve(undefined),
      () => Promise.resolve({}),
      () => Promise.reject(new Error('tab secret')),
    ];

    for (const readTab of reads) {
      const db = createTestDatabase();
      const extract = vi.fn();
      const gate = ports(db, { readTab, extract });

      const status = await handleCaptureMessage(
        { type: 'capture/status', tabId: 1 },
        extensionSender(),
        gate,
      );
      const captured = await handleCaptureMessage(
        { type: 'capture/now', tabId: 1 },
        extensionSender(),
        gate,
      );

      expect(status).toEqual({ page: 'no-tab' });
      expect(captured).toEqual({ ok: false, outcome: 'no-tab' });
      expect(extract).not.toHaveBeenCalled();
      expect(await db.settings.get('app')).toBeUndefined();
      expect(JSON.stringify({ status, captured })).not.toContain('tab secret');
    }
  });

  it('reports an unknown host before reading settings or extracting', async () => {
    const db = createTestDatabase();
    const extract = vi.fn();
    const gate = ports(db, {
      readTab: () => Promise.resolve({ url: 'https://chat.deepseek.com/a/1' }),
      extract,
    });

    const status = await handleCaptureMessage(
      { type: 'capture/status', tabId: 1 },
      extensionSender(),
      gate,
    );
    const captured = await handleCaptureMessage(
      { type: 'capture/now', tabId: 1 },
      extensionSender(),
      gate,
    );

    expect(status).toEqual({ page: 'unsupported' });
    expect(captured).toEqual({ ok: false, outcome: 'unsupported-page' });
    expect(extract).not.toHaveBeenCalled();
    expect(await db.settings.get('app')).toBeUndefined();
  });

  it('stops a disabled provider and a missing permission before extract', async () => {
    const disabledDb = createTestDatabase();
    const disabledExtract = vi.fn();
    const hasPermission = vi.fn(() => Promise.resolve(true));
    const disabled = await handleCaptureMessage(
      { type: 'capture/now', tabId: 1 },
      extensionSender(),
      ports(disabledDb, { extract: disabledExtract, hasPermission }),
    );

    expect(disabled).toEqual({ ok: false, outcome: 'not-enabled', provider: 'chatgpt' });
    expect(disabledExtract).not.toHaveBeenCalled();
    expect(hasPermission).not.toHaveBeenCalled();
    expect(await disabledDb.conversations.count()).toBe(0);

    const permissionDb = createTestDatabase();
    await enableChatgpt(permissionDb);
    const permissionExtract = vi.fn();
    const missing = await handleCaptureMessage(
      { type: 'capture/now', tabId: 1 },
      extensionSender(),
      ports(permissionDb, {
        extract: permissionExtract,
        hasPermission: () => Promise.resolve(false),
      }),
    );

    expect(missing).toEqual({ ok: false, outcome: 'permission-missing', provider: 'chatgpt' });
    expect(permissionExtract).not.toHaveBeenCalled();
    expect(await permissionDb.conversations.count()).toBe(0);
    expect(await permissionDb.messages.count()).toBe(0);
  });

  it('hides a thrown permission check', async () => {
    const db = createTestDatabase();
    await enableChatgpt(db);
    const gate = ports(db, {
      hasPermission: () => Promise.reject(new Error('permission secret')),
    });

    const status = await handleCaptureMessage(
      { type: 'capture/status', tabId: 1 },
      extensionSender(),
      gate,
    );
    const captured = await handleCaptureMessage(
      { type: 'capture/now', tabId: 1 },
      extensionSender(),
      gate,
    );

    expect(status).toEqual({ page: 'check-failed' });
    expect(captured).toEqual({ ok: false, outcome: 'persistence-failed' });
    expect(JSON.stringify({ status, captured })).not.toContain('permission secret');
  });

  it('reports ready for manual capture when auto-capture is off and permission is granted', async () => {
    const db = createTestDatabase();
    const extract = vi.fn(() => Promise.resolve({ ok: false, code: 'no-conversation' }));
    const gate = await readyPorts(db, { extract });

    const status = await handleCaptureMessage(
      { type: 'capture/status', tabId: 1 },
      extensionSender(),
      gate,
    );

    expect(status).toEqual({ page: 'provider', provider: 'chatgpt', access: 'ready' });
    expect(extract).not.toHaveBeenCalled();

    await handleCaptureMessage({ type: 'capture/now', tabId: 1 }, extensionSender(), gate);
    expect(extract).toHaveBeenCalledTimes(1);
  });

  it('maps a thrown extract to adapter-unavailable and writes nothing', async () => {
    const db = createTestDatabase();
    const result = await handleCaptureMessage(
      { type: 'capture/now', tabId: 1 },
      extensionSender(),
      await readyPorts(db, {
        extract: () => Promise.reject(new Error('extract secret')),
      }),
    );

    expect(result).toEqual({ ok: false, outcome: 'adapter-unavailable', provider: 'chatgpt' });
    expect(JSON.stringify(result)).not.toContain('extract secret');
    expect(await db.conversations.count()).toBe(0);
  });

  it('returns extract failures without validation or upsert', async () => {
    for (const code of ['no-conversation', 'layout-changed'] as const) {
      const db = createTestDatabase();
      const upsert = vi.fn();
      const result = await handleCaptureMessage(
        { type: 'capture/now', tabId: 1 },
        extensionSender(),
        await readyPorts(db, {
          extract: () => Promise.resolve({ ok: false, code }),
          upsert,
        }),
      );

      expect(result).toEqual({ ok: false, outcome: code });
      expect(upsert).not.toHaveBeenCalled();
      expect(await db.conversations.count()).toBe(0);
    }
  });

  it('captures a same-host snapshot only after upsert commits it', async () => {
    const db = createTestDatabase();
    const input = snapshot({
      warnings: [{ code: 'note', message: 'warning secret' }],
    });
    const result = await handleCaptureMessage(
      { type: 'capture/now', tabId: 1 },
      extensionSender(),
      await readyPorts(db, {
        readTab: () => Promise.resolve({ url: 'https://chatgpt.com/c/1' }),
        extract: () => Promise.resolve({ ok: true, snapshot: input }),
      }),
    );

    expect(result).toMatchObject({ ok: true, outcome: 'captured', write: 'created' });
    expect(result).not.toHaveProperty('warnings');
    expect(JSON.stringify(result)).not.toContain('warning secret');
    if (!('conversationId' in result) || result.outcome !== 'captured') {
      throw new Error('expected a captured result');
    }
    const row = await createRepositories(db).conversations.findBySourceKey('chatgpt:id:conv-1');
    expect(row?.id).toBe(result.conversationId);
    expect(row?.lastCaptureStatus).toBe('ok');

    const repeated = await handleCaptureMessage(
      { type: 'capture/now', tabId: 1 },
      extensionSender(),
      await readyPorts(db, {
        extract: () => Promise.resolve({ ok: true, snapshot: input }),
      }),
    );
    expect(repeated).toMatchObject({
      ok: true,
      outcome: 'captured',
      write: 'unchanged',
      conversationId: result.conversationId,
    });
    expect(await db.conversations.count()).toBe(1);
  });

  it('rejects a snapshot from a different provider or host without writing', async () => {
    const cases: Array<{ tabUrl: string; body: Record<string, unknown> }> = [
      {
        tabUrl: 'https://chatgpt.com/c/1',
        body: snapshot({ sourceProvider: 'claude' }),
      },
      {
        tabUrl: 'https://www.chatgpt.com/c/1',
        body: snapshot({ sourceUrl: 'https://chatgpt.com/c/1' }),
      },
      {
        tabUrl: 'https://chatgpt.com/c/1',
        body: snapshot({ sourceUrl: 'http://chatgpt.com/c/1' }),
      },
    ];

    for (const item of cases) {
      const db = createTestDatabase();
      const upsert = vi.fn();
      const result = await handleCaptureMessage(
        { type: 'capture/now', tabId: 1 },
        extensionSender(),
        await readyPorts(db, {
          readTab: () => Promise.resolve({ url: item.tabUrl }),
          extract: () => Promise.resolve({ ok: true, snapshot: item.body }),
          upsert,
        }),
      );

      expect(result).toEqual({ ok: false, outcome: 'invalid-snapshot' });
      expect(result).not.toHaveProperty('issues');
      expect(upsert).not.toHaveBeenCalled();
      expect(await db.conversations.count()).toBe(0);
    }
  });

  it('upserts a same-host https URL when only the path and tracking query differ', async () => {
    const db = createTestDatabase();
    const input = snapshot({ sourceUrl: 'https://chatgpt.com/c/other?utm_source=ads' });
    const seen: unknown[] = [];
    const result = await handleCaptureMessage(
      { type: 'capture/now', tabId: 1 },
      extensionSender(),
      await readyPorts(db, {
        readTab: () => Promise.resolve({ url: 'https://chatgpt.com/c/1' }),
        extract: () => Promise.resolve({ ok: true, snapshot: input }),
        upsert: async (database, body) => {
          seen.push(body);
          return upsertCaptureSnapshot(database, body);
        },
      }),
    );

    expect(seen).toEqual([input]);
    expect(result).toMatchObject({ ok: true, outcome: 'captured', write: 'created' });
    expect(await db.conversations.count()).toBe(1);
  });

  it('returns shape issues and skips upsert when the snapshot is invalid', async () => {
    const db = createTestDatabase();
    const input = { messages: [] };
    const upsert = vi.fn();
    const validated = validateCaptureSnapshot(input);
    if (validated.ok) throw new Error('expected an invalid snapshot');

    const result = await handleCaptureMessage(
      { type: 'capture/now', tabId: 1 },
      extensionSender(),
      await readyPorts(db, {
        extract: () => Promise.resolve({ ok: true, snapshot: input }),
        upsert,
      }),
    );

    expect(result).toEqual({ ok: false, outcome: 'invalid-snapshot', issues: validated.issues });
    expect(upsert).not.toHaveBeenCalled();
    expect(await db.conversations.count()).toBe(0);
  });

  it('records divergence without rewriting message rows', async () => {
    const db = createTestDatabase();
    const created = await handleCaptureMessage(
      { type: 'capture/now', tabId: 1 },
      extensionSender(),
      await readyPorts(db, {
        extract: () => Promise.resolve({ ok: true, snapshot: snapshot() }),
      }),
    );
    if (!('conversationId' in created) || created.outcome !== 'captured') {
      throw new Error('expected the first capture to commit');
    }
    const before = await db.messages.toArray();

    const diverged = await handleCaptureMessage(
      { type: 'capture/now', tabId: 1 },
      extensionSender(),
      await readyPorts(db, {
        extract: () =>
          Promise.resolve({
            ok: true,
            snapshot: snapshot({
              capturedAt: t2,
              sourceTitle: 'Provider renamed',
              adapterVersion: '2',
              messages: [
                { role: 'user', content: [text('Hi')] },
                { role: 'assistant', content: [text('goodbye')] },
              ],
            }),
          }),
      }),
    );

    expect(diverged).toEqual({
      ok: false,
      outcome: 'diverged',
      conversationId: created.conversationId,
    });
    const after = await db.messages.toArray();
    expect(after.map((message) => ({ id: message.id, contentHash: message.contentHash }))).toEqual(
      before.map((message) => ({ id: message.id, contentHash: message.contentHash })),
    );
    expect(await createRepositories(db).conversations.get(created.conversationId)).toMatchObject({
      lastCaptureStatus: 'diverged',
    });
  });

  it('maps a thrown upsert to persistence-failed without the rejection text', async () => {
    const db = createTestDatabase();
    await upsertCaptureSnapshot(db, snapshot({ sourceConversationId: 'existing' }));
    const before = await db.conversations.count();
    const result = await handleCaptureMessage(
      { type: 'capture/now', tabId: 1 },
      extensionSender(),
      await readyPorts(db, {
        extract: () =>
          Promise.resolve({ ok: true, snapshot: snapshot({ sourceConversationId: 'new-row' }) }),
        upsert: () => Promise.reject(new Error('disk full secret')),
      }),
    );

    expect(result).toEqual({ ok: false, outcome: 'persistence-failed' });
    expect(JSON.stringify(result)).not.toContain('disk full secret');
    expect(await db.conversations.count()).toBe(before);
  });

  it('rejects a content-script sender, a bad extension id, and inbound extract before reading the tab', async () => {
    const cases: Array<{ message: unknown; sender: CaptureSender }> = [
      {
        message: { type: 'capture/now', tabId: 1 },
        sender: { id: OWN_ID, url: 'https://chatgpt.com/c/1', tab: { id: 2 } },
      },
      {
        message: { type: 'capture/now', tabId: 1 },
        sender: { url: `${ORIGIN}popup.html` },
      },
      {
        message: { type: 'capture/now', tabId: 1 },
        sender: { id: 'other-extension', url: `${ORIGIN}popup.html` },
      },
      {
        message: { type: 'capture/extract' },
        sender: extensionSender(),
      },
    ];

    for (const item of cases) {
      const db = createTestDatabase();
      const readTab = vi.fn(() => Promise.resolve({ url: 'https://chatgpt.com/c/1' }));
      const result = await handleCaptureMessage(item.message, item.sender, ports(db, { readTab }));

      expect(result).toEqual({ ok: false, outcome: 'invalid-message' });
      expect(readTab).not.toHaveBeenCalled();
    }
  });

  it('accepts capture/status from an extension page opened in a tab', async () => {
    const db = createTestDatabase();
    const readTab = vi.fn(() => Promise.resolve({ url: 'https://chatgpt.com/c/1' }));
    const result = await handleCaptureMessage(
      { type: 'capture/status', tabId: 7 },
      { id: OWN_ID, url: `${ORIGIN}popup.html`, tab: { id: 7 } },
      ports(db, { readTab }),
    );

    expect(readTab).toHaveBeenCalledWith(7);
    expect(result).toEqual({ page: 'provider', provider: 'chatgpt', access: 'not-enabled' });
  });

  it('maps a stale upsert to stale-snapshot and leaves stored rows unchanged', async () => {
    const db = createTestDatabase();
    const created = await handleCaptureMessage(
      { type: 'capture/now', tabId: 1 },
      extensionSender(),
      await readyPorts(db, {
        extract: () => Promise.resolve({ ok: true, snapshot: snapshot() }),
      }),
    );
    if (!('outcome' in created) || created.outcome !== 'captured') {
      throw new Error('expected a stored conversation');
    }
    const before = await db.messages.toArray();

    const stale = await handleCaptureMessage(
      { type: 'capture/now', tabId: 1 },
      extensionSender(),
      await readyPorts(db, {
        extract: () =>
          Promise.resolve({
            ok: true,
            snapshot: snapshot({
              capturedAt: t0,
              messages: [
                { role: 'user', content: [text('Hi')] },
                { role: 'assistant', content: [text('a brand new answer')] },
              ],
            }),
          }),
      }),
    );

    expect(stale).toEqual({ ok: false, outcome: 'stale-snapshot' });
    expect(await db.messages.toArray()).toEqual(before);
  });
});
