import { browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
import { createAutoCaptureListener } from '../src/capture/auto-capture-listener.ts';
import { createImageBytesListener } from '../src/capture/handle-image-bytes.ts';
import { createMathPreviewListener } from '../src/capture/handle-math-preview.ts';
import { createCaptureListener } from '../src/capture/capture-listener.ts';
import type { CapturePorts } from '../src/capture/handle-capture.ts';
import {
  contentScriptInjection,
  createScriptSync,
  deliverWatchChanged,
  openTabQuery,
} from '../src/capture/script-sync.ts';
import { openArchiveDatabase, type ArchiveDatabase } from '../src/db/database.ts';
import { createRepositories } from '../src/db/repositories.ts';
import { readTabUrl } from '../src/platform/active-tab.ts';
import {
  containsProviderPermission,
  providerImagePermissionQuery,
} from '../src/platform/provider-permissions.ts';

export default defineBackground(() => {
  let database: ArchiveDatabase | undefined;
  const openDatabase = (): ArchiveDatabase => {
    database ??= openArchiveDatabase();
    return database;
  };

  const broadcastWatchChanged = async (): Promise<void> => {
    const tabs = await browser.tabs.query({});
    await deliverWatchChanged(
      tabs.map((tab) => ({ id: tab.id })),
      (tabId) => browser.tabs.sendMessage(tabId, { type: 'capture/watch-changed' }, { frameId: 0 }),
    );
  };

  const scriptSync = createScriptSync({
    extensionId: browser.runtime.id,
    extensionOrigin: browser.runtime.getURL('/'),
    containsScripting: () => browser.permissions.contains({ permissions: ['scripting'] }),
    containsProvider: (provider) =>
      containsProviderPermission(
        {
          contains: (query) => browser.permissions.contains(query),
        },
        provider,
      ),
    readFlags: async () => {
      const settings = await createRepositories(openDatabase()).settings.get();
      return {
        enabled: {
          chatgpt: settings.providers.chatgpt.enabled,
          claude: settings.providers.claude.enabled,
          gemini: settings.providers.gemini.enabled,
        },
        mathPreview: {
          chatgpt: settings.providers.chatgpt.mathPreview,
          claude: settings.providers.claude.mathPreview,
          gemini: settings.providers.gemini.mathPreview,
        },
      };
    },
    getRegisteredIds: async () => {
      const scripts = await browser.scripting.getRegisteredContentScripts();
      return scripts.flatMap((script) => (script.id.length > 0 ? [script.id] : []));
    },
    unregister: (ids) => browser.scripting.unregisterContentScripts({ ids }),
    register: (scripts) => browser.scripting.registerContentScripts(scripts),
    queryTabs: async (patterns) => {
      const tabs = await browser.tabs.query(openTabQuery(patterns));
      return tabs.map((tab) => (typeof tab.id === 'number' ? { id: tab.id } : {}));
    },
    executeScript: async (tabId, file) => {
      const injection = contentScriptInjection(tabId, file);
      await browser.scripting.executeScript({
        target: injection.target,
        world: injection.world,
        // WXT types this array as its generated public-path union, which only
        // lists files known at prepare time. Chrome still receives the relative path.
        files: [file as '/background.js'],
      });
    },
    broadcastWatchChanged,
  });

  void scriptSync.sync(false);
  browser.permissions.onRemoved.addListener(() => {
    void scriptSync.onPermissionRemoved();
  });
  browser.permissions.onAdded.addListener(() => {
    void scriptSync.onPermissionAdded();
  });
  browser.runtime.onInstalled.addListener(() => {
    void scriptSync.onInstalled();
  });
  browser.runtime.onMessage.addListener((message, sender, sendResponse) =>
    scriptSync.handleMessage(message, sender, sendResponse),
  );

  browser.runtime.onMessage.addListener(
    createMathPreviewListener(() => ({
      ownExtensionId: browser.runtime.id,
      hasPermission: (provider) => containsProviderPermission(browser.permissions, provider),
      broadcastWatchChanged,
      db: openDatabase(),
    })),
  );

  browser.runtime.onMessage.addListener(
    createAutoCaptureListener(() => ({
      ownExtensionId: browser.runtime.id,
      hasPermission: (provider) => containsProviderPermission(browser.permissions, provider),
      db: openDatabase(),
    })),
  );

  browser.runtime.onMessage.addListener(
    createImageBytesListener(() => ({
      ownExtensionId: browser.runtime.id,
      hasPermission: (provider) => containsProviderPermission(browser.permissions, provider),
      hasImagePermission: () => {
        const query = providerImagePermissionQuery('gemini');
        if (query === undefined) return Promise.resolve(true);
        return browser.permissions.contains(query);
      },
      db: openDatabase(),
    })),
  );

  browser.runtime.onMessage.addListener(
    createCaptureListener((): CapturePorts => {
      return {
        ownExtensionId: browser.runtime.id,
        extensionOrigin: browser.runtime.getURL('/'),
        readTab: (tabId) => readTabUrl(browser.tabs, tabId),
        extract: (tabId) =>
          browser.tabs.sendMessage(tabId, { type: 'capture/extract' }, { frameId: 0 }),
        hasPermission: (provider) => containsProviderPermission(browser.permissions, provider),
        db: openDatabase(),
      };
    }),
  );
});
