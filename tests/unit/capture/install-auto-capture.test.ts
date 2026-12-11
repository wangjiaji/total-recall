// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  AUTO_CAPTURE_DEBOUNCE_MS,
  type AutoCaptureClock,
} from '../../../src/capture/auto-session.ts';
import {
  installAutoCapture,
  normalizeSendResult,
  type AutoCaptureRuntime,
} from '../../../src/capture/install-auto-capture.ts';
import type { TranscriptProbe } from '../../../src/capture/transcript-probe.ts';
import type { CaptureSnapshot } from '../../../src/domain/snapshot.ts';
import { claudeProbe } from '../../../src/capture/adapters/claude.ts';
import { geminiProbe } from '../../../src/capture/adapters/gemini.ts';
import { chatGptProbe } from '../../../src/capture/adapters/chatgpt.ts';

function textSnapshot(text: string): CaptureSnapshot {
  return {
    ...snapshot(),
    messages: [{ role: 'user', content: [{ type: 'text', text }] }],
  };
}

function snapshot(): CaptureSnapshot {
  return {
    sourceProvider: 'claude',
    sourceConversationId: 'abc',
    sourceUrl: 'https://claude.ai/chat/abc',
    messages: [{ role: 'user', content: [{ type: 'text', text: 'Hello' }] }],
    capturedAt: '2026-11-10T00:00:00.000Z',
    adapterId: 'test',
    adapterVersion: '1',
    warnings: [],
  };
}

function manualClock(): AutoCaptureClock & { fire(): void } {
  let callback: (() => void) | undefined;
  return {
    set(next, delayMs) {
      expect(delayMs).toBe(AUTO_CAPTURE_DEBOUNCE_MS);
      callback = next;
    },
    clear() {
      callback = undefined;
    },
    fire() {
      const current = callback;
      callback = undefined;
      current?.();
    },
  };
}

function runtime(options?: {
  autoCapture?: boolean | (() => boolean);
  send?: (message: unknown) => Promise<unknown>;
}): {
  runtime: AutoCaptureRuntime;
  messages: unknown[];
  listeners: Array<(message: unknown) => void>;
} {
  const messages: unknown[] = [];
  const listeners: Array<(message: unknown) => void> = [];
  const enabled = options?.autoCapture ?? true;
  const readEnabled = typeof enabled === 'function' ? enabled : () => enabled;
  return {
    messages,
    listeners,
    runtime: {
      sendMessage: (message) => {
        messages.push(message);
        if (options?.send) return options.send(message);
        if (isRecord(message) && message.type === 'capture/watch') {
          return Promise.resolve({ autoCapture: readEnabled() });
        }
        return Promise.resolve({ ok: true, outcome: 'captured', write: 'created' });
      },
      onMessage: {
        addListener(listener) {
          listeners.push(listener);
        },
        removeListener(listener) {
          const index = listeners.indexOf(listener);
          if (index >= 0) listeners.splice(index, 1);
        },
      },
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

async function flush(): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function observerMethod<K extends 'observe' | 'disconnect'>(name: K): MutationObserver[K] {
  return MutationObserver.prototype[name];
}

function idProbe(): TranscriptProbe {
  return {
    attributes: ['data-id'],
    findRoot: (page) => page.querySelector('[data-root]'),
    inComposer: (target) =>
      (target instanceof Element ? target : target.parentElement)?.closest('[data-composer]') !=
      null,
    identity: (root) => root.getAttribute('data-id'),
    same: (left, right) => left === right,
    gate: (root, href, hold) => {
      if (href.endsWith('/new')) return 'skip';
      const id = root?.getAttribute('data-id') ?? '';
      if (id.length === 0) return 'wait';
      if (hold !== undefined && hold === id) return 'wait';
      return 'ready';
    },
  };
}

describe('installAutoCapture', () => {
  it('keeps an in-trash reply and does not send that transcript again', async () => {
    const clock = manualClock();
    const bridge = runtime({
      send: (message) => {
        if (isRecord(message) && message.type === 'capture/watch') {
          return Promise.resolve({ autoCapture: true });
        }
        return Promise.resolve({ ok: false, outcome: 'in-trash' });
      },
    });
    document.body.innerHTML = '<div data-root data-id="thread">Hello</div>';
    installAutoCapture({
      key: 'test-in-trash',
      probe: idProbe(),
      document,
      href: () => 'https://claude.ai/chat/abc',
      extract: snapshot,
      runtime: bridge.runtime,
      clock,
    });
    await flush();
    clock.fire();
    await flush();
    document.querySelector('[data-root]')?.append('!');
    await flush();
    clock.fire();
    await flush();

    expect(bridge.messages.filter(isAuto)).toHaveLength(1);
    expect(normalizeSendResult({ ok: false, outcome: 'in-trash' })).toEqual({
      ok: false,
      outcome: 'in-trash',
    });
    expect(normalizeSendResult({ ok: true, outcome: 'captured', write: 'unchanged' })).toEqual({
      ok: true,
      write: 'unchanged',
    });
  });

  it('retries when an unknown outcome is treated as persistence-failed', async () => {
    const clock = manualClock();
    const bridge = runtime({
      send: (message) => {
        if (isRecord(message) && message.type === 'capture/watch') {
          return Promise.resolve({ autoCapture: true });
        }
        return Promise.resolve({ ok: false, outcome: 'in-trash-typo' });
      },
    });
    document.body.innerHTML = '<div data-root data-id="thread">Hello</div>';
    installAutoCapture({
      key: 'test-unknown-outcome',
      probe: idProbe(),
      document,
      href: () => 'https://claude.ai/chat/abc',
      extract: snapshot,
      runtime: bridge.runtime,
      clock,
    });
    await flush();
    clock.fire();
    await flush();
    document.querySelector('[data-root]')?.append('!');
    await flush();
    clock.fire();
    await flush();

    expect(bridge.messages.filter(isAuto)).toHaveLength(2);
  });

  afterEach(() => {
    document.body.replaceChildren();
  });

  it('attaches a root inserted under body and sends a populated thread once', async () => {
    const clock = manualClock();
    const bridge = runtime();
    installAutoCapture({
      key: 'test-attach-root',
      probe: idProbe(),
      document,
      href: () => 'https://claude.ai/chat/abc',
      extract: snapshot,
      runtime: bridge.runtime,
      clock,
    });
    await flush();
    const root = document.createElement('div');
    root.setAttribute('data-root', '');
    root.setAttribute('data-id', 'thread');
    root.textContent = 'Hello';
    document.body.append(root);
    await flush();
    clock.fire();
    await flush();

    expect(bridge.messages.filter(isAuto)).toHaveLength(1);
  });

  it('uses subtree on the documentElement watcher and ignores mutations while the root stays connected', async () => {
    const observed: Array<{ target: Node; init: MutationObserverInit }> = [];
    const original = observerMethod('observe');
    MutationObserver.prototype.observe = function (
      this: MutationObserver,
      target: Node,
      init: MutationObserverInit,
    ) {
      observed.push({ target, init });
      original.call(this, target, init);
    };
    const finds: number[] = [];
    const inner = idProbe();
    const probe = {
      ...inner,
      findRoot(page: Document) {
        finds.push(1);
        return inner.findRoot(page);
      },
    };
    const clock = manualClock();
    const bridge = runtime();
    document.body.innerHTML = '<div data-root data-id="thread">Hello</div>';
    try {
      installAutoCapture({
        key: 'test-subtree',
        probe,
        document,
        href: () => 'https://claude.ai/chat/abc',
        extract: snapshot,
        runtime: bridge.runtime,
        clock,
      });
      await flush();
      clock.fire();
      await flush();
      const rootFindCount = finds.length;
      document.body.append(document.createElement('aside'));
      await flush();

      expect(observed.some((call) => call.target === document.documentElement)).toBe(true);
      expect(observed.find((call) => call.target === document.documentElement)?.init).toEqual({
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['data-chatgpt-conversation-selection-target'],
      });
      expect(finds.length).toBe(rootFindCount);
      expect(bridge.messages.filter(isAuto)).toHaveLength(1);
    } finally {
      MutationObserver.prototype.observe = original;
    }
  });

  it('disconnects the old root observer before attaching the replacement and keeps the previous hold', async () => {
    const order: string[] = [];
    const originalObserve = observerMethod('observe');
    const originalDisconnect = observerMethod('disconnect');
    MutationObserver.prototype.observe = function (
      this: MutationObserver,
      target: Node,
      init: MutationObserverInit,
    ) {
      if (target instanceof Element && target.hasAttribute('data-root')) order.push('observe');
      originalObserve.call(this, target, init);
    };
    MutationObserver.prototype.disconnect = function (this: MutationObserver) {
      order.push('disconnect');
      originalDisconnect.call(this);
    };
    let href = 'https://claude.ai/chat/old';
    const clock = manualClock();
    const bridge = runtime();
    document.body.innerHTML = '<div data-root data-id="a">Old</div>';
    try {
      installAutoCapture({
        key: 'test-replace-root',
        probe: idProbe(),
        document,
        href: () => href,
        extract: () =>
          textSnapshot(document.querySelector('[data-root]')?.getAttribute('data-id') ?? ''),
        runtime: bridge.runtime,
        clock,
      });
      await flush();
      clock.fire();
      await flush();
      expect(bridge.messages.filter(isAuto)).toHaveLength(1);

      href = 'https://claude.ai/chat/next';
      const previous = document.querySelector('[data-root]');
      expect(previous).not.toBeNull();
      const next = document.createElement('div');
      next.setAttribute('data-root', '');
      next.setAttribute('data-id', 'b');
      previous?.replaceWith(next);
      await flush();
      clock.fire();
      await flush();

      const replacement = order.lastIndexOf('observe');
      expect(order[replacement - 1]).toBe('disconnect');
      expect(bridge.messages.filter(isAuto)).toHaveLength(2);

      const detached = previous;
      if (detached instanceof Element) detached.append('more');
      await flush();
      clock.fire();
      await flush();
      expect(bridge.messages.filter(isAuto)).toHaveLength(2);
    } finally {
      MutationObserver.prototype.observe = originalObserve;
      MutationObserver.prototype.disconnect = originalDisconnect;
    }
  });

  it('sends a draft-to-conversation change and ignores composer edits', async () => {
    let href = 'https://claude.ai/new';
    const clock = manualClock();
    const bridge = runtime();
    document.body.innerHTML =
      '<div data-root data-id="same">Hello<div data-composer>typing</div></div>';
    installAutoCapture({
      key: 'test-draft',
      probe: idProbe(),
      document,
      href: () => href,
      extract: snapshot,
      runtime: bridge.runtime,
      clock,
    });
    await flush();
    clock.fire();
    await flush();
    expect(bridge.messages.filter(isAuto)).toHaveLength(0);

    const composer = document.querySelector('[data-composer]');
    composer?.append(' more');
    await flush();
    clock.fire();
    await flush();
    expect(bridge.messages.filter(isAuto)).toHaveLength(0);

    href = 'https://claude.ai/chat/abc';
    document.querySelector('[data-root]')?.append(' settled');
    await flush();
    clock.fire();
    await flush();
    expect(bridge.messages.filter(isAuto)).toHaveLength(1);
  });

  it('coalesces transcript mutations, including a text change, into one extract', async () => {
    const clock = manualClock();
    const bridge = runtime();
    document.body.innerHTML =
      '<div class="conversation-container"><user-query><div class="query-content">Hello</div></user-query><input-area-v2><textarea>draft</textarea></input-area-v2></div>';
    let extracts = 0;
    installAutoCapture({
      key: 'test-gemini-debounce',
      probe: geminiProbe,
      document,
      href: () => 'https://gemini.google.com/app/abc',
      extract: () => {
        extracts += 1;
        return snapshot();
      },
      runtime: bridge.runtime,
      clock,
    });
    await flush();
    clock.fire();
    await flush();
    const afterStart = extracts;

    document.querySelector('textarea')?.append('x');
    await flush();
    clock.fire();
    await flush();
    expect(extracts).toBe(afterStart);

    const turn = document.querySelector('.query-content');
    turn?.append(' there');
    const turnText = turn?.firstChild;
    if (turnText instanceof CharacterData) turnText.appendData('!');
    turn?.append(' more');
    await flush();
    clock.fire();
    await flush();
    expect(extracts).toBe(afterStart + 1);
  });

  it('releases ChatGPT when the selection attribute changes and Claude when the turn key changes', async () => {
    const chatClock = manualClock();
    const chatBridge = runtime();
    const chatHref = 'https://chatgpt.com/c/abc';
    document.body.innerHTML =
      '<div data-thread-find-target><div data-chatgpt-search-message-ids="m1"><h4 data-conversation-role="user">User</h4><p>Hello</p></div><div data-chatgpt-selection-conversation-id="other"></div></div>';
    installAutoCapture({
      key: 'test-chatgpt-attribute',
      probe: chatGptProbe,
      document,
      href: () => chatHref,
      extract: () => ({
        ...snapshot(),
        sourceProvider: 'chatgpt',
        sourceUrl: chatHref,
        sourceConversationId: 'abc',
      }),
      runtime: chatBridge.runtime,
      clock: chatClock,
    });
    await flush();
    chatClock.fire();
    await flush();
    expect(chatBridge.messages.filter(isAuto)).toHaveLength(0);

    document
      .querySelector('[data-chatgpt-selection-conversation-id]')
      ?.setAttribute('data-chatgpt-selection-conversation-id', 'abc');
    await flush();
    chatClock.fire();
    await flush();
    expect(chatBridge.messages.filter(isAuto)).toHaveLength(1);

    document.body.replaceChildren();
    const claudeClock = manualClock();
    const claudeBridge = runtime();
    let claudeHref = 'https://claude.ai/chat/old';
    document.body.innerHTML =
      '<div role="feed"><div role="article" data-turn-key="turn-1"><p>Hello</p></div></div>';
    installAutoCapture({
      key: 'test-claude-attribute',
      probe: claudeProbe,
      document,
      href: () => claudeHref,
      extract: () =>
        textSnapshot(
          document.querySelector('[data-turn-key]')?.getAttribute('data-turn-key') ?? '',
        ),
      runtime: claudeBridge.runtime,
      clock: claudeClock,
    });
    await flush();
    claudeClock.fire();
    await flush();
    expect(claudeBridge.messages.filter(isAuto)).toHaveLength(1);

    claudeHref = 'https://claude.ai/chat/next';
    document.querySelector('[data-turn-key]')?.setAttribute('data-turn-key', 'turn-2');
    await flush();
    claudeClock.fire();
    await flush();
    expect(claudeBridge.messages.filter(isAuto)).toHaveLength(2);
  });

  it('disconnects a removed root when nothing replaces it', async () => {
    const OriginalObserver = globalThis.MutationObserver;
    const created: MutationObserver[] = [];
    let rootDisconnected = false;
    globalThis.MutationObserver = class extends OriginalObserver {
      constructor(callback: MutationCallback) {
        super(callback);
        created.push(this);
      }
    };
    const clock = manualClock();
    const bridge = runtime();
    document.body.innerHTML = '<div data-root data-id="a">Old</div>';
    try {
      installAutoCapture({
        key: 'test-detached-root',
        probe: idProbe(),
        document,
        href: () => 'https://claude.ai/chat/abc',
        extract: snapshot,
        runtime: bridge.runtime,
        clock,
      });
      await flush();
      const observed = created[1];
      expect(observed).toBeDefined();
      if (observed === undefined) return;
      const disconnect = observed.disconnect.bind(observed);
      observed.disconnect = () => {
        rootDisconnected = true;
        disconnect();
      };
      document.querySelector('[data-root]')?.remove();
      await flush();
      expect(rootDisconnected).toBe(true);
    } finally {
      globalThis.MutationObserver = OriginalObserver;
    }
  });

  it('does not extract a still-connected ChatGPT thread under the next URL', async () => {
    const listeners: Array<() => void> = [];
    const navigation = {
      addEventListener(_type: 'navigatesuccess', listener: () => void) {
        listeners.push(listener);
      },
      removeEventListener(_type: 'navigatesuccess', listener: () => void) {
        const index = listeners.indexOf(listener);
        if (index >= 0) listeners.splice(index, 1);
      },
    };
    let href = 'https://chatgpt.com/c/old';
    window.location.href = href;
    const clock = manualClock();
    const bridge = runtime();
    document.body.innerHTML =
      '<div data-thread-find-target data-chatgpt-conversation-selection-target="old"><div data-chatgpt-search-message-ids="m1"><h4 data-conversation-role="user">User</h4><p>Old</p></div></div>';
    try {
      installAutoCapture({
        key: 'test-chatgpt-retarget',
        probe: chatGptProbe,
        document,
        href: () => href,
        extract: () =>
          textSnapshot(
            [...document.querySelectorAll('[data-chatgpt-search-message-ids]')]
              .map((node) => node.getAttribute('data-chatgpt-search-message-ids') ?? '')
              .join(','),
          ),
        runtime: bridge.runtime,
        clock,
        navigation,
      });
      await flush();
      clock.fire();
      await flush();
      expect(bridge.messages.filter(isAuto)).toHaveLength(1);

      const stale = document.querySelector('[data-thread-find-target]');
      const live = document.createElement('div');
      live.setAttribute('data-thread-find-target', '');
      live.innerHTML =
        '<div data-chatgpt-search-message-ids="m2"><h4 data-conversation-role="user">User</h4><p>Next</p></div>';
      document.body.append(live);
      href = 'https://chatgpt.com/c/next';
      window.location.href = href;
      for (const listener of [...listeners]) listener();
      const extra = document.createElement('div');
      extra.setAttribute('data-chatgpt-search-message-ids', 'm3');
      extra.innerHTML = '<h4 data-conversation-role="assistant">Assistant</h4><p>More</p>';
      stale?.append(extra);
      await flush();
      clock.fire();
      await flush();
      expect(bridge.messages.filter(isAuto)).toHaveLength(1);

      live.setAttribute('data-chatgpt-conversation-selection-target', 'next');
      await flush();
      clock.fire();
      await flush();
      expect(bridge.messages.filter(isAuto)).toHaveLength(2);
    } finally {
      window.location.href = 'http://localhost:3000/';
    }
  });

  it('stops an attached session so a later mutation does not send', async () => {
    const clock = manualClock();
    const bridge = runtime();
    document.body.innerHTML = '<div data-root data-id="thread">Hello</div>';
    installAutoCapture({
      key: 'test-stop-attached',
      probe: idProbe(),
      document,
      href: () => 'https://claude.ai/chat/abc',
      extract: snapshot,
      runtime: bridge.runtime,
      clock,
    });
    await flush();
    clock.fire();
    await flush();
    expect(bridge.messages.filter(isAuto)).toHaveLength(1);

    // The installer keeps its stopper on globalThis under the session key.
    const slot = (globalThis as unknown as Record<string, { stop?: () => void }>)[
      'test-stop-attached'
    ];
    slot?.stop?.();
    document.querySelector('[data-root]')?.append('x');
    await flush();
    clock.fire();
    await flush();
    expect(bridge.messages.filter(isAuto)).toHaveLength(1);
  });

  it('does not attach another root observer after the session has stopped', async () => {
    const OriginalObserver = globalThis.MutationObserver;
    let created = 0;
    globalThis.MutationObserver = class extends OriginalObserver {
      constructor(callback: MutationCallback) {
        super(callback);
        created += 1;
      }
    };
    const listeners = new Map<string, () => void>();
    let href = 'https://claude.ai/chat/old';
    const clock = manualClock();
    const bridge = runtime();
    document.body.innerHTML = '<div data-root data-id="a">Old</div>';
    try {
      installAutoCapture({
        key: 'test-stop-retarget',
        probe: idProbe(),
        document,
        href: () => href,
        extract: snapshot,
        runtime: bridge.runtime,
        clock,
        navigation: {
          addEventListener: (_type, listener) => {
            listeners.set('navigatesuccess', listener);
          },
          removeEventListener: () => {
            listeners.delete('navigatesuccess');
          },
        },
      });
      await flush();
      const attached = created;
      const slot = (globalThis as unknown as Record<string, { stop?: () => void }>)[
        'test-stop-retarget'
      ];
      slot?.stop?.();
      href = 'https://claude.ai/chat/next';
      const next = document.createElement('div');
      next.setAttribute('data-root', '');
      next.setAttribute('data-id', 'b');
      document.body.append(next);
      listeners.get('navigatesuccess')?.();
      expect(created).toBe(attached);
    } finally {
      globalThis.MutationObserver = OriginalObserver;
    }
  });

  it('stops both observers and restarts from a later watch-changed answer', async () => {
    let enabled = false;
    const clock = manualClock();
    const bridge = runtime({ autoCapture: () => enabled });
    document.body.innerHTML = '<div data-root data-id="thread">Hello</div>';
    installAutoCapture({
      key: 'test-watch-restart',
      probe: idProbe(),
      document,
      href: () => 'https://claude.ai/chat/abc',
      extract: snapshot,
      runtime: bridge.runtime,
      clock,
    });
    await flush();
    document.querySelector('[data-root]')?.append('x');
    clock.fire();
    await flush();
    expect(bridge.messages.filter(isAuto)).toHaveLength(0);

    enabled = true;
    for (const listener of [...bridge.listeners]) listener({ type: 'capture/watch-changed' });
    await flush();
    clock.fire();
    await flush();
    expect(bridge.messages.filter(isAuto)).toHaveLength(1);
  });

  it('stops when watch throws and does not ask again on a later mutation', async () => {
    const clock = manualClock();
    const bridge = runtime({
      send: () => Promise.reject(new Error('Extension context invalidated.')),
    });
    document.body.innerHTML = '<div data-root data-id="thread">Hello</div>';
    installAutoCapture({
      key: 'test-invalidated',
      probe: idProbe(),
      document,
      href: () => 'https://claude.ai/chat/abc',
      extract: snapshot,
      runtime: bridge.runtime,
      clock,
    });
    await flush();
    document.querySelector('[data-root]')?.append('x');
    await flush();
    clock.fire();
    await flush();

    expect(bridge.messages).toHaveLength(1);
  });

  it('replaces the previous session and its watch listener', async () => {
    const clock = manualClock();
    const bridge = runtime();
    document.body.innerHTML = '<div data-root data-id="thread">Hello</div>';
    const input = {
      key: 'test-reinstall',
      probe: idProbe(),
      document,
      href: () => 'https://claude.ai/chat/abc',
      extract: snapshot,
      runtime: bridge.runtime,
      clock,
    };
    installAutoCapture(input);
    await flush();
    installAutoCapture(input);
    await flush();

    expect(bridge.listeners).toHaveLength(1);
    const watches = bridge.messages.filter(isWatch).length;
    for (const listener of [...bridge.listeners]) listener({ type: 'capture/watch-changed' });
    await flush();
    expect(bridge.messages.filter(isWatch)).toHaveLength(watches + 1);
    clock.fire();
    await flush();
    expect(bridge.messages.filter(isAuto)).toHaveLength(1);
  });

  it('cancels the armed timer on navigatesuccess before paint', async () => {
    const clock = manualClock();
    const bridge = runtime();
    const listeners = new Map<string, () => void>();
    let href = 'https://claude.ai/chat/old';
    document.body.innerHTML = '<div data-root data-id="a">Old</div>';
    installAutoCapture({
      key: 'test-navigate',
      probe: idProbe(),
      document,
      href: () => href,
      extract: snapshot,
      runtime: bridge.runtime,
      clock,
      navigation: {
        addEventListener: (_type, listener) => {
          listeners.set('navigatesuccess', listener);
        },
        removeEventListener: () => {
          listeners.delete('navigatesuccess');
        },
      },
    });
    await flush();
    expect(clock).toBeTruthy();
    href = 'https://claude.ai/chat/next';
    listeners.get('navigatesuccess')?.();
    clock.fire();
    await flush();
    expect(bridge.messages.filter(isAuto)).toHaveLength(0);
  });

  it('watches the document element with subtree', () => {
    const source = readFileSync(join(process.cwd(), 'src/capture/install-auto-capture.ts'), 'utf8');
    expect(source).toContain('documentElement');
    expect(source).toContain('subtree: true');
  });
});

function isAuto(message: unknown): boolean {
  return isRecord(message) && message.type === 'capture/auto';
}

function isWatch(message: unknown): boolean {
  return isRecord(message) && message.type === 'capture/watch';
}
