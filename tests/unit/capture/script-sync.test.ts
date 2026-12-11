import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { CaptureProvider } from '../../../src/capture/provider-hosts.ts';
import {
  contentScriptInjection,
  createScriptSync,
  deliverWatchChanged,
  openTabQuery,
  type ScriptSyncPorts,
} from '../../../src/capture/script-sync.ts';

const extensionSender = { id: 'ext', url: 'chrome-extension://ext/library.html' };

function flags(
  enabled: Partial<Record<CaptureProvider, boolean>> = {},
): Record<CaptureProvider, boolean> {
  return { chatgpt: false, claude: false, gemini: false, ...enabled };
}

function flagMaps(
  enabled: Partial<Record<CaptureProvider, boolean>> = {},
  mathPreview: Partial<Record<CaptureProvider, boolean>> = {},
): { enabled: Record<CaptureProvider, boolean>; mathPreview: Record<CaptureProvider, boolean> } {
  return { enabled: flags(enabled), mathPreview: flags(mathPreview) };
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function ports(overrides: Partial<ScriptSyncPorts> = {}): ScriptSyncPorts {
  return {
    extensionId: 'ext',
    extensionOrigin: 'chrome-extension://ext/',
    containsScripting: () => Promise.resolve(true),
    containsProvider: () => Promise.resolve(true),
    readFlags: () => Promise.resolve(flagMaps({ chatgpt: true })),
    getRegisteredIds: () => Promise.resolve([]),
    unregister: () => Promise.resolve(),
    register: () => Promise.resolve(),
    queryTabs: () => Promise.resolve([]),
    executeScript: () => Promise.resolve(),
    broadcastWatchChanged: () => Promise.resolve(),
    ...overrides,
  };
}

async function flush(): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

describe('script sync', () => {
  it('targets the top frame and open matching tabs', () => {
    expect(contentScriptInjection(4, 'content-scripts/chatgpt.js')).toEqual({
      target: { tabId: 4, frameIds: [0] },
      files: ['content-scripts/chatgpt.js'],
      world: 'ISOLATED',
    });
    expect(openTabQuery(['https://chatgpt.com/*'])).toEqual({
      url: ['https://chatgpt.com/*'],
      discarded: false,
    });
  });

  it('ignores capture messages and content-script senders', () => {
    const send = vi.fn();
    const sync = createScriptSync(ports());

    expect(
      sync.handleMessage({ type: 'capture/status', tabId: 1 }, extensionSender, send),
    ).toBeUndefined();
    expect(
      sync.handleMessage(
        { type: 'consent/sync' },
        { id: 'ext', url: 'https://chatgpt.com/c/1', tab: { id: 3 } },
        send,
      ),
    ).toBeUndefined();
    expect(send).not.toHaveBeenCalled();
  });

  it('does not call the scripting API when the scripting permission is absent', async () => {
    const getRegisteredIds = vi.fn(() => Promise.resolve(['total-recall-chatgpt']));
    const send = vi.fn();
    const sync = createScriptSync(
      ports({ containsScripting: () => Promise.resolve(false), getRegisteredIds }),
    );

    expect(sync.handleMessage({ type: 'consent/sync', tabId: 9 }, extensionSender, send)).toBe(
      true,
    );
    await flush();

    expect(send).toHaveBeenCalledWith({ ok: true });
    expect(getRegisteredIds).not.toHaveBeenCalled();
  });

  it('replies only after a sync queued during the first one settles', async () => {
    const first = deferred<boolean>();
    const second = deferred<string[]>();
    let containsCalls = 0;
    const executeScript = vi.fn(() => Promise.resolve());
    const sync = createScriptSync(
      ports({
        containsScripting: () => {
          containsCalls += 1;
          return containsCalls === 1 ? first.promise : Promise.resolve(true);
        },
        getRegisteredIds: () => (containsCalls < 2 ? Promise.resolve([]) : second.promise),
        queryTabs: () => Promise.resolve([{ id: 4 }]),
        executeScript,
      }),
    );
    const replies: unknown[] = [];

    expect(
      sync.handleMessage({ type: 'consent/sync', tabId: 99 }, extensionSender, (response) => {
        replies.push(response);
      }),
    ).toBe(true);
    await flush();
    const added = sync.onPermissionAdded();
    expect(replies).toEqual([]);

    first.resolve(true);
    await flush();
    expect(replies).toEqual([]);

    second.resolve(['total-recall-chatgpt']);
    await added;
    await flush();

    expect(replies).toEqual([{ ok: true }]);
    expect(executeScript).toHaveBeenCalledTimes(1);
    expect(executeScript).toHaveBeenCalledWith(4, 'content-scripts/chatgpt.js');
  });

  it('syncs when permission is added and does not write settings', async () => {
    const readFlags = vi.fn(() => Promise.resolve(flagMaps({ chatgpt: true })));
    const register = vi.fn(() => Promise.resolve());
    const sync = createScriptSync(
      ports({
        readFlags,
        register,
        getRegisteredIds: () => Promise.resolve([]),
      }),
    );

    await sync.onPermissionAdded();

    expect(readFlags).toHaveBeenCalledTimes(1);
    expect(register).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(register.mock.calls)).not.toContain('setProviderEnabled');
  });

  it('does not inject on a later worker start when the script is already registered', async () => {
    const executeScript = vi.fn(() => Promise.resolve());
    const register = vi.fn(() => Promise.resolve());
    const sync = createScriptSync(
      ports({
        getRegisteredIds: () => Promise.resolve(['total-recall-chatgpt']),
        executeScript,
        register,
      }),
    );

    await expect(sync.sync(false)).resolves.toBe(true);

    expect(register).not.toHaveBeenCalled();
    expect(executeScript).not.toHaveBeenCalled();
  });

  it('injects matching tabs on install even when the script is already registered', async () => {
    const executeScript = vi.fn(() => Promise.resolve());
    const queryTabs = vi.fn(() => Promise.resolve([{ id: 7 }, {}]));
    const sync = createScriptSync(
      ports({
        getRegisteredIds: () => Promise.resolve(['total-recall-chatgpt']),
        containsProvider: (provider) => Promise.resolve(provider === 'chatgpt'),
        queryTabs,
        executeScript,
      }),
    );

    await expect(sync.onInstalled()).resolves.toBe(true);

    expect(queryTabs).toHaveBeenCalledWith([
      'https://chatgpt.com/*',
      'https://www.chatgpt.com/*',
      'https://chat.openai.com/*',
    ]);
    expect(executeScript).toHaveBeenCalledTimes(1);
    expect(executeScript).toHaveBeenCalledWith(7, 'content-scripts/chatgpt.js');
  });

  it('stays successful when every open-tab injection throws', async () => {
    const send = vi.fn();
    const sync = createScriptSync(
      ports({
        queryTabs: () => Promise.resolve([{ id: 1 }, { id: 2 }]),
        executeScript: () => Promise.reject(new Error('tab closed')),
      }),
    );

    sync.handleMessage({ type: 'consent/sync' }, extensionSender, send);
    await flush();

    expect(send).toHaveBeenCalledWith({ ok: true });
  });

  it('replies ok true to each overlapping consent sync', async () => {
    const gate = deferred<boolean>();
    let containsCalls = 0;
    const sync = createScriptSync(
      ports({
        containsScripting: () => {
          containsCalls += 1;
          return containsCalls === 1 ? gate.promise : Promise.resolve(true);
        },
      }),
    );
    const first: unknown[] = [];
    const second: unknown[] = [];

    sync.handleMessage({ type: 'consent/sync' }, extensionSender, (response) => {
      first.push(response);
    });
    await flush();
    sync.handleMessage({ type: 'consent/sync' }, extensionSender, (response) => {
      second.push(response);
    });
    gate.resolve(true);
    await flush();

    expect(first).toEqual([{ ok: true }]);
    expect(second).toEqual([{ ok: true }]);
  });

  it('replies ok false when a sync queued during the message fails', async () => {
    const gate = deferred<boolean>();
    let containsCalls = 0;
    const sync = createScriptSync(
      ports({
        containsScripting: () => {
          containsCalls += 1;
          if (containsCalls === 1) return gate.promise;
          return Promise.reject(new Error('contains failed'));
        },
      }),
    );
    const replies: unknown[] = [];

    sync.handleMessage({ type: 'consent/sync' }, extensionSender, (response) => {
      replies.push(response);
    });
    await flush();
    const added = sync.onPermissionAdded();
    gate.resolve(true);
    await added;
    await flush();

    expect(replies).toEqual([{ ok: false }]);
  });

  it('replies ok false when registration throws', async () => {
    const send = vi.fn();
    const executeScript = vi.fn(() => Promise.resolve());
    const sync = createScriptSync(
      ports({
        register: () => Promise.reject(new Error('duplicate')),
        executeScript,
      }),
    );

    sync.handleMessage({ type: 'consent/sync' }, extensionSender, send);
    await flush();

    expect(send).toHaveBeenCalledWith({ ok: false });
    expect(executeScript).not.toHaveBeenCalled();
  });

  it('rejects a content-script sender for capture/watch-sync', () => {
    const broadcastWatchChanged = vi.fn(() => Promise.resolve());
    const send = vi.fn();
    const sync = createScriptSync(ports({ broadcastWatchChanged }));

    expect(
      sync.handleMessage(
        { type: 'capture/watch-sync' },
        { id: 'ext', url: 'https://chatgpt.com/c/1', tab: { id: 3 } },
        send,
      ),
    ).toBeUndefined();
    expect(send).not.toHaveBeenCalled();
    expect(broadcastWatchChanged).not.toHaveBeenCalled();
  });

  it('broadcasts after capture/watch-sync from an extension page', async () => {
    const broadcastWatchChanged = vi.fn(() => Promise.resolve());
    const send = vi.fn();
    const sync = createScriptSync(ports({ broadcastWatchChanged }));

    expect(sync.handleMessage({ type: 'capture/watch-sync' }, extensionSender, send)).toBe(true);
    await flush();

    expect(broadcastWatchChanged).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({ ok: true });
  });

  it('broadcasts watch-changed when registration throws after unregister', async () => {
    const broadcastWatchChanged = vi.fn(() => Promise.resolve());
    const unregister = vi.fn(() => Promise.resolve());
    const sync = createScriptSync(
      ports({
        readFlags: () => Promise.resolve(flagMaps({ chatgpt: true })),
        containsProvider: () => Promise.resolve(true),
        getRegisteredIds: () => Promise.resolve(['total-recall-claude']),
        unregister,
        register: () => Promise.reject(new Error('duplicate')),
        broadcastWatchChanged,
      }),
    );

    await expect(sync.sync(false)).resolves.toBe(false);

    expect(unregister).toHaveBeenCalledWith(['total-recall-claude']);
    expect(broadcastWatchChanged).toHaveBeenCalledTimes(1);
  });

  it('broadcasts watch-changed after a disable sync that injects nothing', async () => {
    const broadcastWatchChanged = vi.fn(() => Promise.resolve());
    const executeScript = vi.fn(() => Promise.resolve());
    const unregister = vi.fn(() => Promise.resolve());
    const sync = createScriptSync(
      ports({
        readFlags: () => Promise.resolve(flagMaps()),
        getRegisteredIds: () => Promise.resolve(['total-recall-chatgpt']),
        unregister,
        executeScript,
        broadcastWatchChanged,
      }),
    );

    await expect(sync.sync(false)).resolves.toBe(true);

    expect(unregister).toHaveBeenCalledWith(['total-recall-chatgpt']);
    expect(executeScript).not.toHaveBeenCalled();
    expect(broadcastWatchChanged).toHaveBeenCalledTimes(1);
  });

  it('broadcasts watch-changed when a host grant is removed', async () => {
    const broadcastWatchChanged = vi.fn(() => Promise.resolve());
    const queryTabs = vi.fn(() => Promise.resolve([{ id: 4 }]));
    const sync = createScriptSync(
      ports({
        readFlags: () => Promise.resolve(flagMaps({ chatgpt: true })),
        containsProvider: () => Promise.resolve(false),
        getRegisteredIds: () => Promise.resolve(['total-recall-chatgpt']),
        queryTabs,
        broadcastWatchChanged,
      }),
    );

    await expect(sync.onPermissionRemoved()).resolves.toBe(true);

    expect(queryTabs).not.toHaveBeenCalled();
    expect(broadcastWatchChanged).toHaveBeenCalledTimes(1);
  });

  it('broadcasts capture/watch-sync after the consent sync already queued', async () => {
    const gate = deferred<boolean>();
    let containsCalls = 0;
    const calls: string[] = [];
    const sync = createScriptSync(
      ports({
        containsScripting: () => {
          containsCalls += 1;
          if (containsCalls === 1) return gate.promise;
          return Promise.resolve(true);
        },
        getRegisteredIds: () => {
          calls.push('registered');
          return Promise.resolve(['total-recall-chatgpt']);
        },
        broadcastWatchChanged: () => {
          calls.push('broadcast');
          return Promise.resolve();
        },
      }),
    );
    const consentReplies: unknown[] = [];
    const watchReplies: unknown[] = [];

    sync.handleMessage({ type: 'consent/sync' }, extensionSender, (response) => {
      consentReplies.push(response);
    });
    await flush();
    sync.handleMessage({ type: 'capture/watch-sync' }, extensionSender, (response) => {
      watchReplies.push(response);
    });
    await flush();
    expect(calls).toEqual([]);
    expect(watchReplies).toEqual([]);

    gate.resolve(true);
    await flush();

    expect(consentReplies).toEqual([{ ok: true }]);
    expect(watchReplies).toEqual([{ ok: true }]);
    expect(calls.indexOf('registered')).toBeGreaterThanOrEqual(0);
    expect(calls.indexOf('registered')).toBeLessThan(calls.indexOf('broadcast'));
    expect(calls.filter((call) => call === 'broadcast')).toHaveLength(2);
  });

  it('sends watch-changed to every tab id and ignores a tab that rejects', async () => {
    const send = vi.fn((tabId: number) =>
      tabId === 5 ? Promise.reject(new Error('no listener')) : Promise.resolve(),
    );

    await deliverWatchChanged([{ id: 4 }, {}, { id: 5 }], send);

    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenNthCalledWith(1, 4);
    expect(send).toHaveBeenNthCalledWith(2, 5);
  });
});

describe('background script sync wiring', () => {
  it('syncs from the worker, permission changes, and install without writing settings', () => {
    const source = readFileSync(join(process.cwd(), 'entrypoints/background.ts'), 'utf8');
    expect(source).toContain('void scriptSync.sync(false)');
    expect(source).toContain('scriptSync.onPermissionRemoved()');
    expect(source).toContain('scriptSync.onPermissionAdded()');
    expect(source).toContain('scriptSync.onInstalled()');
    expect(source).toContain('containsProviderPermission');
    expect(source).not.toContain('setProviderEnabled');
    expect(source).toContain('browser.tabs.query({})');
    expect(source).toContain("type: 'capture/watch-changed'");
    expect(source).toContain('deliverWatchChanged');
    expect(source).toContain('frameId: 0');
    expect(source).toContain('createMathPreviewListener');
    expect(source).toContain('mathPreview:');
  });

  it('injects the math preview file into open provider tabs when math preview is on', async () => {
    const executeScript = vi.fn(() => Promise.resolve());
    const queryTabs = vi.fn(() => Promise.resolve([{ id: 8 }]));
    const sync = createScriptSync(
      ports({
        readFlags: () => Promise.resolve(flagMaps({ chatgpt: true }, { chatgpt: true })),
        getRegisteredIds: () => Promise.resolve(['total-recall-chatgpt']),
        queryTabs,
        executeScript,
      }),
    );

    await expect(sync.sync(false)).resolves.toBe(true);

    expect(queryTabs).toHaveBeenCalledWith([
      'https://chatgpt.com/*',
      'https://www.chatgpt.com/*',
      'https://chat.openai.com/*',
    ]);
    expect(executeScript).toHaveBeenCalledTimes(1);
    expect(executeScript).toHaveBeenCalledWith(8, 'content-scripts/math-preview.js');
  });
});
