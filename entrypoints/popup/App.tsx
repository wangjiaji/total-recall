import { useCallback } from 'react';
import { browser } from 'wxt/browser';
import type { CaptureRequest } from '../../src/capture/messages.ts';
import { PopupApp } from '../../src/components/popup/PopupApp.tsx';
import { enableCaptureProvider } from '../../src/features/settings/extension-consent.ts';
import { queryActiveTabId as queryActiveTab } from '../../src/platform/active-tab.ts';
import { openLibraryTab } from '../../src/platform/open-library.ts';

export function App({
  queryActiveTabId = defaultQueryActiveTabId,
  sendMessage = defaultSendMessage,
  openLibrary = defaultOpenLibrary,
}: {
  queryActiveTabId?: () => Promise<number | undefined>;
  sendMessage?: (message: CaptureRequest) => Promise<unknown>;
  openLibrary?: () => Promise<void>;
} = {}) {
  const loadStatus = useCallback(async () => {
    const tabId = await queryActiveTabId();
    if (tabId === undefined) return { page: 'no-tab' as const };
    return sendMessage({ type: 'capture/status', tabId });
  }, [queryActiveTabId, sendMessage]);

  const captureNow = useCallback(async () => {
    const tabId = await queryActiveTabId();
    if (tabId === undefined) return { ok: false as const, outcome: 'no-tab' as const };
    return sendMessage({ type: 'capture/now', tabId });
  }, [queryActiveTabId, sendMessage]);

  return (
    <PopupApp
      openLibrary={openLibrary}
      loadStatus={loadStatus}
      captureNow={captureNow}
      enableProvider={enableCaptureProvider}
    />
  );
}

function defaultQueryActiveTabId(): Promise<number | undefined> {
  return queryActiveTab(browser.tabs);
}

function defaultSendMessage(message: CaptureRequest): Promise<unknown> {
  return browser.runtime.sendMessage(message);
}

function defaultOpenLibrary(): Promise<void> {
  return openLibraryTab({
    getURL: (path) => browser.runtime.getURL(path),
    createTab: (url) => browser.tabs.create({ url }),
  });
}
