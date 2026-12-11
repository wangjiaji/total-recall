import { CAPTURE_PROVIDERS, type CaptureProvider } from './provider-hosts.ts';
import {
  planScriptSync,
  type ContentScriptRegistration,
  type ProviderFlagMap,
} from './script-registration.ts';

export interface ScriptSyncSender {
  id?: string | undefined;
  url?: string | undefined;
  tab?: { id?: number | undefined } | undefined;
}

export interface ScriptSyncPorts {
  extensionId: string;
  extensionOrigin: string;
  containsScripting(): Promise<boolean>;
  containsProvider(provider: CaptureProvider): Promise<boolean>;
  readFlags(): Promise<{ enabled: ProviderFlagMap; mathPreview: ProviderFlagMap }>;
  getRegisteredIds(): Promise<string[]>;
  unregister(ids: string[]): Promise<void>;
  register(scripts: ContentScriptRegistration[]): Promise<void>;
  queryTabs(patterns: readonly string[]): Promise<Array<{ id?: number | undefined }>>;
  executeScript(tabId: number, file: string): Promise<void>;
  broadcastWatchChanged(): Promise<void>;
}

export interface ScriptSyncController {
  sync(injectAll: boolean): Promise<boolean>;
  onPermissionAdded(): Promise<boolean>;
  onPermissionRemoved(): Promise<boolean>;
  onInstalled(): Promise<boolean>;
  handleMessage(
    message: unknown,
    sender: ScriptSyncSender,
    sendResponse: (response: unknown) => void,
  ): true | undefined;
}

export function contentScriptInjection(
  tabId: number,
  file: string,
): {
  target: { tabId: number; frameIds: [0] };
  files: [string];
  world: 'ISOLATED';
} {
  return { target: { tabId, frameIds: [0] }, files: [file], world: 'ISOLATED' };
}

export function openTabQuery(patterns: readonly string[]): { url: string[]; discarded: false } {
  return { url: [...patterns], discarded: false };
}

export async function deliverWatchChanged(
  tabs: readonly { id?: number | undefined }[],
  send: (tabId: number) => Promise<unknown>,
): Promise<void> {
  for (const tab of tabs) {
    if (typeof tab.id !== 'number') continue;
    try {
      await send(tab.id);
    } catch {
      // Tabs with no content-script listener reject. The next capture/watch still asks.
    }
  }
}

export function createScriptSync(ports: ScriptSyncPorts): ScriptSyncController {
  let tail: Promise<boolean> = Promise.resolve(true);
  const results: Promise<boolean>[] = [];

  function enqueue(task: () => Promise<boolean>): { promise: Promise<boolean>; ticket: number } {
    const ticket = results.length;
    const promise = tail.then(async () => {
      try {
        return await task();
      } catch {
        return false;
      }
    });
    results.push(promise);
    tail = promise;
    return { promise, ticket };
  }

  async function waitForIdle(ticket: number): Promise<boolean> {
    let ok = true;
    for (let cursor = ticket; cursor < results.length; cursor += 1) {
      const settled = await results[cursor];
      if (!settled) ok = false;
    }
    return ok;
  }

  function sync(injectAll: boolean): Promise<boolean> {
    return enqueue(() => syncOnce(ports, injectAll)).promise;
  }

  return {
    sync,
    onPermissionAdded: () => sync(false),
    onPermissionRemoved: () => sync(false),
    onInstalled: () => sync(true),
    handleMessage(message, sender, sendResponse) {
      if (isExtensionPageMessage(message, sender, ports, 'capture/watch-sync')) {
        const queued = enqueue(() => publishWatch(ports));
        void queued.promise.then(
          (ok) => {
            sendResponse({ ok });
          },
          () => {
            sendResponse({ ok: false });
          },
        );
        return true;
      }
      if (!isExtensionPageMessage(message, sender, ports, 'consent/sync')) return undefined;
      const queued = enqueue(() => syncOnce(ports, false));
      void waitForIdle(queued.ticket).then(
        (ok) => {
          sendResponse({ ok });
        },
        () => {
          sendResponse({ ok: false });
        },
      );
      return true;
    },
  };
}

async function syncOnce(ports: ScriptSyncPorts, injectAll: boolean): Promise<boolean> {
  let scripting: boolean;
  try {
    scripting = await ports.containsScripting();
  } catch {
    return false;
  }
  if (!scripting) return publishWatch(ports);

  let flags: { enabled: ProviderFlagMap; mathPreview: ProviderFlagMap };
  try {
    flags = await ports.readFlags();
  } catch {
    return false;
  }
  const { enabled, mathPreview } = flags;

  const granted: ProviderFlagMap = { chatgpt: false, claude: false, gemini: false };
  for (const provider of CAPTURE_PROVIDERS) {
    if (!enabled[provider]) continue;
    try {
      granted[provider] = await ports.containsProvider(provider);
    } catch {
      return false;
    }
  }

  let registeredIds: string[];
  try {
    registeredIds = await ports.getRegisteredIds();
  } catch {
    return false;
  }

  const plan = planScriptSync({ enabled, mathPreview, granted, registeredIds, injectAll });
  try {
    if (plan.unregisterIds.length > 0) await ports.unregister(plan.unregisterIds);
    if (plan.register.length > 0) await ports.register(plan.register);
  } catch {
    await publishWatch(ports);
    return false;
  }

  for (const script of plan.inject) {
    let tabs: Array<{ id?: number | undefined }>;
    try {
      tabs = await ports.queryTabs(script.matches);
    } catch {
      continue;
    }
    for (const tab of tabs) {
      if (typeof tab.id !== 'number') continue;
      try {
        await ports.executeScript(tab.id, script.file);
      } catch {
        // The tab can be closing or showing an error page. Registration still covers its next load.
      }
    }
  }
  return publishWatch(ports);
}

async function publishWatch(ports: ScriptSyncPorts): Promise<boolean> {
  try {
    await ports.broadcastWatchChanged();
    return true;
  } catch {
    return false;
  }
}

function isExtensionPageMessage(
  message: unknown,
  sender: ScriptSyncSender,
  ports: ScriptSyncPorts,
  type: 'consent/sync' | 'capture/watch-sync',
): boolean {
  if (typeof message !== 'object' || message === null || !('type' in message)) return false;
  return (
    message.type === type &&
    sender.id === ports.extensionId &&
    typeof sender.url === 'string' &&
    sender.url.startsWith(ports.extensionOrigin)
  );
}
