import { describe, expect, it, vi } from 'vitest';
import {
  createMathPreviewListener,
  handleMathPreviewMessage,
  type MathPreviewPorts,
  type MathPreviewSender,
} from '../../../src/capture/handle-math-preview.ts';
import { createTestDatabase } from '../../integration/helpers.ts';
import type { ArchiveDatabase } from '../../../src/db/database.ts';
import {
  DEFAULT_MATH_PREVIEW_LAYOUT,
  type MathPreviewLayout,
  type MathPreviewStyle,
} from '../../../src/domain/types.ts';

const t1 = '2026-10-24T08:23:00.000Z';

function sender(overrides: Partial<MathPreviewSender> = {}): MathPreviewSender {
  return {
    id: 'ext',
    frameId: 0,
    url: 'https://chatgpt.com/c/conv-1',
    ...overrides,
  };
}

async function writeSettings(
  db: ArchiveDatabase,
  chatgpt: { enabled: boolean; mathPreview: boolean },
  style: Partial<MathPreviewStyle> = {},
  layout: MathPreviewLayout = { ...DEFAULT_MATH_PREVIEW_LAYOUT },
): Promise<void> {
  await db.settings.put({
    id: 'app',
    settingsVersion: 5,
    mathPreviewStyle: { fontSizePx: 16, glass: false, toolbar: true, ...style },
    mathPreviewLayout: layout,
    providers: {
      chatgpt: { enabled: chatgpt.enabled, autoCapture: false, mathPreview: chatgpt.mathPreview },
      claude: { enabled: false, autoCapture: false, mathPreview: true },
      gemini: { enabled: true, autoCapture: false, mathPreview: false },
      deepseek: { enabled: false, autoCapture: false, mathPreview: true },
    },
    updatedAt: t1,
  });
}

function ports(
  db: ArchiveDatabase,
  overrides: Partial<Omit<MathPreviewPorts, 'db'>> = {},
): MathPreviewPorts {
  return {
    ownExtensionId: 'ext',
    hasPermission: () => Promise.resolve(true),
    broadcastWatchChanged: () => Promise.resolve(),
    db,
    ...overrides,
  };
}

describe('handleMathPreviewMessage', () => {
  it('answers false for a bad sender, a disabled provider, a missing flag, and a missing grant', async () => {
    const db = createTestDatabase();
    await writeSettings(db, { enabled: true, mathPreview: true });
    const message = { type: 'preview/watch' };

    await expect(
      handleMathPreviewMessage(message, sender({ id: 'other' }), ports(db)),
    ).resolves.toEqual({ mathPreview: false });
    await expect(
      handleMathPreviewMessage(message, sender({ frameId: 1 }), ports(db)),
    ).resolves.toEqual({ mathPreview: false });
    await expect(
      handleMathPreviewMessage(message, sender({ url: 'https://example.com/c/1' }), ports(db)),
    ).resolves.toEqual({ mathPreview: false });

    await writeSettings(db, { enabled: false, mathPreview: true });
    await expect(handleMathPreviewMessage(message, sender(), ports(db))).resolves.toEqual({
      mathPreview: false,
    });

    await writeSettings(db, { enabled: true, mathPreview: false });
    await expect(handleMathPreviewMessage(message, sender(), ports(db))).resolves.toEqual({
      mathPreview: false,
    });

    await writeSettings(db, { enabled: true, mathPreview: true });
    await expect(
      handleMathPreviewMessage(
        message,
        sender(),
        ports(db, { hasPermission: () => Promise.resolve(false) }),
      ),
    ).resolves.toEqual({ mathPreview: false });
  });

  it('answers false when settings cannot be read and true when every gate passes', async () => {
    const db = createTestDatabase();
    const layout: MathPreviewLayout = {
      dock: 'right',
      minimized: true,
      sideWidthPx: 400,
      bottomHeightPx: 200,
      floatWidthPx: 480,
      floatHeightPx: 320,
    };
    await writeSettings(
      db,
      { enabled: true, mathPreview: true },
      { fontSizePx: 20, glass: true },
      layout,
    );
    const message = { type: 'preview/watch' };

    await expect(handleMathPreviewMessage(message, sender(), ports(db))).resolves.toEqual({
      mathPreview: true,
      style: { fontSizePx: 20, glass: true, toolbar: true },
      layout,
    });

    db.close();
    await expect(handleMathPreviewMessage(message, sender(), ports(db))).resolves.toEqual({
      mathPreview: false,
    });
  });

  it('ignores messages that are not preview/watch', async () => {
    const db = createTestDatabase();
    await expect(
      handleMathPreviewMessage({ type: 'capture/watch' }, sender(), ports(db)),
    ).resolves.toBeUndefined();
  });
});

describe('createMathPreviewListener', () => {
  it('answers false when the port lookup throws', async () => {
    const sendResponse = vi.fn();
    const listener = createMathPreviewListener(() => {
      throw new Error('settings');
    });

    expect(listener({ type: 'preview/watch' }, sender(), sendResponse)).toBe(true);
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(sendResponse).toHaveBeenCalledWith({ mathPreview: false });
  });

  it('leaves other messages for the other listeners', () => {
    const sendResponse = vi.fn();
    const listener = createMathPreviewListener(() => {
      throw new Error('unused');
    });
    expect(listener({ type: 'capture/watch' }, sender(), sendResponse)).toBeUndefined();
    expect(sendResponse).not.toHaveBeenCalled();
  });

  it('keeps preview/style open and answers false when the port lookup throws', async () => {
    const sendResponse = vi.fn();
    const listener = createMathPreviewListener(() => {
      throw new Error('settings');
    });
    expect(listener({ type: 'preview/style', glass: true }, sender(), sendResponse)).toBe(true);
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(sendResponse).toHaveBeenCalledWith({ ok: false });
  });

  it('keeps preview/layout open and answers false when the port lookup throws', async () => {
    const sendResponse = vi.fn();
    const listener = createMathPreviewListener(() => {
      throw new Error('settings');
    });
    expect(listener({ type: 'preview/layout', dock: 'left' }, sender(), sendResponse)).toBe(true);
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(sendResponse).toHaveBeenCalledWith({ ok: false });
  });
});

describe('preview/style', () => {
  it('rejects a bad sender, a closed preview, a bad patch, and a missing grant without writing', async () => {
    const db = createTestDatabase();
    await writeSettings(db, { enabled: true, mathPreview: true }, { fontSizePx: 18, glass: false });
    const before = await db.settings.get('app');
    const broadcastWatchChanged = vi.fn(() => Promise.resolve());
    const gate = ports(db, { broadcastWatchChanged });

    const rejected = [
      handleMathPreviewMessage(
        { type: 'preview/style', fontSizePx: 20 },
        sender({ id: 'other' }),
        gate,
      ),
      handleMathPreviewMessage(
        { type: 'preview/style', fontSizePx: 20 },
        sender({ frameId: 2 }),
        gate,
      ),
      handleMathPreviewMessage(
        { type: 'preview/style', fontSizePx: 20 },
        sender({ url: 'https://example.com/c/1' }),
        gate,
      ),
      handleMathPreviewMessage({ type: 'preview/style' }, sender(), gate),
      handleMathPreviewMessage(
        { type: 'preview/style', fontSizePx: 20, note: 'x' },
        sender(),
        gate,
      ),
      handleMathPreviewMessage({ type: 'preview/style', fontSizePx: '20' }, sender(), gate),
      handleMathPreviewMessage({ type: 'preview/style', fontSizePx: Number.NaN }, sender(), gate),
      handleMathPreviewMessage(
        { type: 'preview/style', fontSizePx: Number.POSITIVE_INFINITY },
        sender(),
        gate,
      ),
      handleMathPreviewMessage({ type: 'preview/style', glass: 'yes' }, sender(), gate),
    ];
    for (const reply of rejected) {
      await expect(reply).resolves.toEqual({ ok: false });
    }
    expect(broadcastWatchChanged).not.toHaveBeenCalled();
    expect(await db.settings.get('app')).toEqual(before);

    await writeSettings(
      db,
      { enabled: true, mathPreview: false },
      { fontSizePx: 18, glass: false },
    );
    const previewOff = await db.settings.get('app');
    await expect(
      handleMathPreviewMessage({ type: 'preview/style', glass: true }, sender(), gate),
    ).resolves.toEqual({ ok: false });
    expect(await db.settings.get('app')).toEqual(previewOff);

    await writeSettings(db, { enabled: true, mathPreview: true }, { fontSizePx: 18, glass: false });
    await expect(
      handleMathPreviewMessage(
        { type: 'preview/style', glass: true },
        sender(),
        ports(db, {
          broadcastWatchChanged,
          hasPermission: () => Promise.resolve(false),
        }),
      ),
    ).resolves.toEqual({ ok: false });
    expect(broadcastWatchChanged).not.toHaveBeenCalled();
    expect((await db.settings.get('app'))?.mathPreviewStyle).toEqual({
      fontSizePx: 18,
      glass: false,
      toolbar: true,
    });
  });

  it('stores the clamped style and still succeeds when the broadcast throws', async () => {
    const db = createTestDatabase();
    await writeSettings(db, { enabled: true, mathPreview: true });
    const broadcastWatchChanged = vi.fn(() => Promise.resolve());
    await expect(
      handleMathPreviewMessage(
        { type: 'preview/style', fontSizePx: 13 },
        sender(),
        ports(db, { broadcastWatchChanged }),
      ),
    ).resolves.toEqual({ ok: true, style: { fontSizePx: 14, glass: false, toolbar: true } });
    expect(broadcastWatchChanged).toHaveBeenCalledTimes(1);
    expect((await db.settings.get('app'))?.mathPreviewStyle).toEqual({
      fontSizePx: 14,
      glass: false,
      toolbar: true,
    });
    expect((await db.settings.get('app'))?.providers.chatgpt.mathPreview).toBe(true);

    broadcastWatchChanged.mockRejectedValueOnce(new Error('tabs'));
    await expect(
      handleMathPreviewMessage(
        { type: 'preview/style', glass: true },
        sender(),
        ports(db, { broadcastWatchChanged }),
      ),
    ).resolves.toEqual({ ok: true, style: { fontSizePx: 14, glass: true, toolbar: true } });
    expect((await db.settings.get('app'))?.mathPreviewStyle).toEqual({
      fontSizePx: 14,
      glass: true,
      toolbar: true,
    });
  });

  it('accepts toolbar alone or with the other keys, and rejects a non-boolean toolbar', async () => {
    const db = createTestDatabase();
    await writeSettings(db, { enabled: true, mathPreview: true }, { fontSizePx: 18, glass: true });
    const broadcastWatchChanged = vi.fn(() => Promise.resolve());
    const gate = ports(db, { broadcastWatchChanged });

    await expect(
      handleMathPreviewMessage({ type: 'preview/style', toolbar: false }, sender(), gate),
    ).resolves.toEqual({ ok: true, style: { fontSizePx: 18, glass: true, toolbar: false } });
    expect(broadcastWatchChanged).toHaveBeenCalledTimes(1);

    await expect(
      handleMathPreviewMessage(
        { type: 'preview/style', fontSizePx: 13, glass: false, toolbar: true },
        sender(),
        gate,
      ),
    ).resolves.toEqual({ ok: true, style: { fontSizePx: 14, glass: false, toolbar: true } });

    const before = await db.settings.get('app');
    await expect(
      handleMathPreviewMessage({ type: 'preview/style', toolbar: 'yes' }, sender(), gate),
    ).resolves.toEqual({ ok: false });
    await expect(
      handleMathPreviewMessage({ type: 'preview/style' }, sender(), gate),
    ).resolves.toEqual({
      ok: false,
    });
    expect(broadcastWatchChanged).toHaveBeenCalledTimes(2);
    expect(await db.settings.get('app')).toEqual(before);
  });
});

describe('preview/layout', () => {
  it('rejects every style gate, unknown keys, wrong types, and text without writing', async () => {
    const db = createTestDatabase();
    const layout: MathPreviewLayout = {
      dock: 'bottom',
      minimized: false,
      sideWidthPx: 360,
      bottomHeightPx: 240,
      floatWidthPx: null,
      floatHeightPx: null,
    };
    await writeSettings(
      db,
      { enabled: true, mathPreview: true },
      { fontSizePx: 18, glass: true },
      layout,
    );
    const before = await db.settings.get('app');
    const broadcastWatchChanged = vi.fn(() => Promise.resolve());
    const gate = ports(db, { broadcastWatchChanged });

    const rejected = [
      handleMathPreviewMessage(
        { type: 'preview/layout', dock: 'left' },
        sender({ id: 'other' }),
        gate,
      ),
      handleMathPreviewMessage(
        { type: 'preview/layout', dock: 'left' },
        sender({ frameId: 2 }),
        gate,
      ),
      handleMathPreviewMessage(
        { type: 'preview/layout', dock: 'left' },
        sender({ url: 'https://example.com/c/1' }),
        gate,
      ),
      handleMathPreviewMessage({ type: 'preview/layout' }, sender(), gate),
      handleMathPreviewMessage(
        { type: 'preview/layout', dock: 'left', text: '$x$' },
        sender(),
        gate,
      ),
      handleMathPreviewMessage(
        { type: 'preview/layout', dock: 'left', composer: 'secret' },
        sender(),
        gate,
      ),
      handleMathPreviewMessage({ type: 'preview/layout', dock: 'top' }, sender(), gate),
      handleMathPreviewMessage({ type: 'preview/layout', minimized: 'yes' }, sender(), gate),
      handleMathPreviewMessage({ type: 'preview/layout', sideWidthPx: '360' }, sender(), gate),
      handleMathPreviewMessage({ type: 'preview/layout', sideWidthPx: Number.NaN }, sender(), gate),
      handleMathPreviewMessage(
        { type: 'preview/layout', bottomHeightPx: Number.POSITIVE_INFINITY },
        sender(),
        gate,
      ),
      handleMathPreviewMessage({ type: 'preview/layout', floatWidthPx: 400 }, sender(), gate),
      handleMathPreviewMessage(
        { type: 'preview/layout', floatWidthPx: 400, floatHeightPx: null },
        sender(),
        gate,
      ),
      handleMathPreviewMessage(
        { type: 'preview/layout', floatWidthPx: '400', floatHeightPx: 200 },
        sender(),
        gate,
      ),
    ];
    for (const reply of rejected) {
      await expect(reply).resolves.toEqual({ ok: false });
    }
    expect(broadcastWatchChanged).not.toHaveBeenCalled();
    expect(await db.settings.get('app')).toEqual(before);

    await writeSettings(
      db,
      { enabled: true, mathPreview: false },
      { fontSizePx: 18, glass: true },
      layout,
    );
    const previewOff = await db.settings.get('app');
    await expect(
      handleMathPreviewMessage({ type: 'preview/layout', dock: 'left' }, sender(), gate),
    ).resolves.toEqual({ ok: false });
    expect(await db.settings.get('app')).toEqual(previewOff);

    await writeSettings(
      db,
      { enabled: true, mathPreview: true },
      { fontSizePx: 18, glass: true },
      layout,
    );
    await expect(
      handleMathPreviewMessage(
        { type: 'preview/layout', dock: 'left' },
        sender(),
        ports(db, {
          broadcastWatchChanged,
          hasPermission: () => Promise.resolve(false),
        }),
      ),
    ).resolves.toEqual({ ok: false });
    expect(broadcastWatchChanged).not.toHaveBeenCalled();
    expect((await db.settings.get('app'))?.mathPreviewLayout).toEqual(layout);
  });

  it('stores the clamped layout, broadcasts once, and still succeeds when the broadcast throws', async () => {
    const db = createTestDatabase();
    await writeSettings(db, { enabled: true, mathPreview: true }, { fontSizePx: 18, glass: true });
    const broadcastWatchChanged = vi.fn(() => Promise.resolve());
    await expect(
      handleMathPreviewMessage(
        { type: 'preview/layout', dock: 'left', sideWidthPx: 100.4 },
        sender(),
        ports(db, { broadcastWatchChanged }),
      ),
    ).resolves.toEqual({
      ok: true,
      layout: {
        dock: 'left',
        minimized: false,
        sideWidthPx: 240,
        bottomHeightPx: 240,
        floatWidthPx: null,
        floatHeightPx: null,
      },
    });
    expect(broadcastWatchChanged).toHaveBeenCalledTimes(1);
    expect((await db.settings.get('app'))?.mathPreviewStyle).toEqual({
      fontSizePx: 18,
      glass: true,
      toolbar: true,
    });
    expect((await db.settings.get('app'))?.providers.chatgpt.mathPreview).toBe(true);

    broadcastWatchChanged.mockRejectedValueOnce(new Error('tabs'));
    await expect(
      handleMathPreviewMessage(
        { type: 'preview/layout', floatWidthPx: null, floatHeightPx: null, minimized: true },
        sender(),
        ports(db, { broadcastWatchChanged }),
      ),
    ).resolves.toEqual({
      ok: true,
      layout: {
        dock: 'left',
        minimized: true,
        sideWidthPx: 240,
        bottomHeightPx: 240,
        floatWidthPx: null,
        floatHeightPx: null,
      },
    });
  });
});
