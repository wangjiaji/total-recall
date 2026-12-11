import type { CaptureSnapshot } from '../domain/snapshot.ts';
import type { PreparedCapture } from './attachment-transport.ts';
import {
  createAutoCaptureSession,
  type AutoCaptureClock,
  type AutoExtractResult,
  type AutoSendResult,
} from './auto-session.ts';
import type { TranscriptProbe } from './transcript-probe.ts';

export interface AutoCaptureRuntime {
  sendMessage(message: unknown): Promise<unknown>;
  onMessage: {
    addListener(listener: (message: unknown) => void): void;
    removeListener(listener: (message: unknown) => void): void;
  };
}

interface NavigateEvents {
  addEventListener(type: 'navigatesuccess', listener: () => void): void;
  removeEventListener(type: 'navigatesuccess', listener: () => void): void;
}

interface AutoCaptureSlot {
  stop(): void;
}

export function timeoutClock(): AutoCaptureClock {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    set(callback, delayMs) {
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(callback, delayMs);
    },
    clear() {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
    },
  };
}

export function installAutoCapture(input: {
  key: string;
  probe: TranscriptProbe;
  document: Document;
  href: () => string;
  extract: () => AutoExtractResult;
  /** Reads attachment bytes before the snapshot leaves the page. */
  prepare?: (snapshot: CaptureSnapshot) => Promise<PreparedCapture>;
  runtime: AutoCaptureRuntime;
  clock?: AutoCaptureClock;
  navigation?: NavigateEvents;
}): void {
  const slot = globalThis as Record<string, unknown>;
  const previous = slot[input.key];
  if (isSlot(previous)) previous.stop();

  const view = input.document.defaultView;
  const navigation = input.navigation ?? readNavigation(view);
  const clock = input.clock ?? timeoutClock();
  let documentObserver: MutationObserver | undefined;
  let rootObserver: MutationObserver | undefined;
  let rootNode: Element | null = null;
  let retired = false;
  let watching = false;
  let watchGeneration = 0;

  const session = createAutoCaptureSession({
    probe: input.probe,
    document: input.document,
    href: input.href,
    clock,
    extract: () => input.extract(),
    send: async (snapshot) => {
      const prepared =
        input.prepare === undefined
          ? { snapshot, attachments: [] as PreparedCapture['attachments'] }
          : await input.prepare(snapshot);
      const message: Record<string, unknown> = {
        type: 'capture/auto',
        snapshot: prepared.snapshot,
      };
      if (prepared.attachments.length > 0) message.attachments = prepared.attachments;
      const reply = await input.runtime.sendMessage(message);
      return normalizeSendResult(reply);
    },
    onStop: disconnectObservers,
  });

  const onUrl = (): void => {
    session.urlChanged();
    if (watching) retarget();
  };
  const onWatchChanged = (message: unknown): void => {
    if (!isWatchChanged(message)) return;
    void refresh();
  };

  function disconnectObservers(): void {
    watching = false;
    documentObserver?.disconnect();
    documentObserver = undefined;
    rootObserver?.disconnect();
    rootObserver = undefined;
    rootNode = null;
  }

  function observeInit(): MutationObserverInit {
    const init: MutationObserverInit = { childList: true, subtree: true, characterData: true };
    if (input.probe.attributes.length > 0) {
      init.attributes = true;
      init.attributeFilter = [...input.probe.attributes];
    }
    return init;
  }

  function attach(found: Element, notify: boolean): void {
    rootObserver?.disconnect();
    rootObserver = undefined;
    rootNode = found;
    const observer = new MutationObserver((records) => {
      if (!records.some((record) => !input.probe.inComposer(record.target))) return;
      session.mutated();
    });
    rootObserver = observer;
    observer.observe(found, observeInit());
    if (notify) session.rootAttached();
  }

  function currentRoot(): Element | null {
    const found = input.probe.findRoot(input.document);
    if (found === null || !found.isConnected) return null;
    return found;
  }

  function retarget(): void {
    const found = currentRoot();
    if (found === rootNode) return;
    rootObserver?.disconnect();
    rootObserver = undefined;
    rootNode = null;
    if (found !== null) attach(found, true);
  }

  function begin(): void {
    disconnectObservers();
    watching = true;
    const observer = new MutationObserver(() => {
      if (rootNode !== null && rootNode.isConnected) return;
      if (rootNode !== null) {
        rootObserver?.disconnect();
        rootObserver = undefined;
        rootNode = null;
      }
      const found = currentRoot();
      if (found === null) return;
      attach(found, true);
    });
    documentObserver = observer;
    observer.observe(input.document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-chatgpt-conversation-selection-target'],
    });
    const existing = input.probe.findRoot(input.document);
    if (existing !== null && existing.isConnected) attach(existing, false);
    session.start();
  }

  async function refresh(): Promise<void> {
    const generation = ++watchGeneration;
    let reply: unknown;
    try {
      reply = await input.runtime.sendMessage({ type: 'capture/watch' });
    } catch {
      if (retired || generation !== watchGeneration) return;
      session.stop();
      return;
    }
    if (retired || generation !== watchGeneration) return;
    if (!isAutoOn(reply)) {
      session.stop();
      return;
    }
    begin();
  }

  function stop(): void {
    retired = true;
    watchGeneration += 1;
    view?.removeEventListener('popstate', onUrl);
    view?.removeEventListener('hashchange', onUrl);
    navigation?.removeEventListener('navigatesuccess', onUrl);
    input.runtime.onMessage.removeListener(onWatchChanged);
    session.stop();
  }

  view?.addEventListener('popstate', onUrl);
  view?.addEventListener('hashchange', onUrl);
  navigation?.addEventListener('navigatesuccess', onUrl);
  input.runtime.onMessage.addListener(onWatchChanged);
  slot[input.key] = { stop } satisfies AutoCaptureSlot;
  void refresh();
}

function isSlot(value: unknown): value is AutoCaptureSlot {
  return (
    typeof value === 'object' &&
    value !== null &&
    'stop' in value &&
    typeof value.stop === 'function'
  );
}

function isWatchChanged(message: unknown): boolean {
  return (
    typeof message === 'object' &&
    message !== null &&
    'type' in message &&
    message.type === 'capture/watch-changed'
  );
}

function isAutoOn(reply: unknown): boolean {
  return (
    typeof reply === 'object' &&
    reply !== null &&
    'autoCapture' in reply &&
    reply.autoCapture === true
  );
}

export function normalizeSendResult(reply: unknown): AutoSendResult {
  if (typeof reply !== 'object' || reply === null) {
    return { ok: false, outcome: 'persistence-failed' };
  }
  if (
    'ok' in reply &&
    reply.ok === true &&
    'outcome' in reply &&
    reply.outcome === 'captured' &&
    'write' in reply &&
    (reply.write === 'created' || reply.write === 'updated' || reply.write === 'unchanged')
  ) {
    return { ok: true, write: reply.write };
  }
  if (
    !('ok' in reply) ||
    reply.ok !== false ||
    !('outcome' in reply) ||
    typeof reply.outcome !== 'string'
  ) {
    return { ok: false, outcome: 'persistence-failed' };
  }
  switch (reply.outcome) {
    case 'diverged':
    case 'invalid-snapshot':
    case 'stale-snapshot':
    case 'persistence-failed':
    case 'not-enabled':
    case 'permission-missing':
    case 'in-trash':
      return { ok: false, outcome: reply.outcome };
    default:
      return { ok: false, outcome: 'persistence-failed' };
  }
}

function readNavigation(view: Window | null): NavigateEvents | undefined {
  if (view === null) return undefined;
  // DOM types include `navigation`. Older browsers omit the property.
  const candidate: unknown = (view as { navigation?: unknown }).navigation;
  if (!isNavigateEvents(candidate)) return undefined;
  return candidate;
}

function isNavigateEvents(value: unknown): value is NavigateEvents {
  if (typeof value !== 'object' || value === null) return false;
  if (!('addEventListener' in value) || !('removeEventListener' in value)) return false;
  return (
    typeof value.addEventListener === 'function' && typeof value.removeEventListener === 'function'
  );
}
