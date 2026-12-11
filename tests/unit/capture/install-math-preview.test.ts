// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { chatGptComposer } from '../../../src/capture/adapters/chatgpt.ts';
import type { ChatChromeLocator } from '../../../src/capture/composer-locator.ts';
import {
  MATH_PREVIEW_DEBOUNCE_MS,
  installMathPreview,
  MAX_COMPOSER_PREVIEW_CHARS,
  type MathPreviewClock,
  type MathPreviewRuntime,
} from '../../../src/capture/math-preview/install-math-preview.ts';
import {
  mathPreviewStyleText,
  PANEL_LAYOUT,
} from '../../../src/capture/math-preview/preview-styles.ts';

const KEY = 'testMathPreview';
const INLINE = String.raw`$\frac{1}{2}mv^2$`;
const DISPLAY = String.raw`$$\int_0^\infty e^{-x^2}\,dx = \frac{\sqrt{\pi}}{2}$$`;

function loadThread(): Document {
  const html = readFileSync(join(process.cwd(), 'tests/fixtures/chatgpt/thread.html'), 'utf8');
  return new DOMParser().parseFromString(html, 'text/html');
}

function manualClock(): MathPreviewClock & { fire(): void } {
  let callback: (() => void) | undefined;
  return {
    set(next, delayMs) {
      expect(delayMs).toBe(MATH_PREVIEW_DEBOUNCE_MS);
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
  mathPreview?: boolean | (() => boolean);
  send?: (message: unknown) => Promise<unknown>;
  style?: { fontSizePx?: number; glass?: boolean; toolbar?: boolean };
}): {
  runtime: MathPreviewRuntime;
  messages: unknown[];
  listeners: Array<(message: unknown) => void>;
} {
  const messages: unknown[] = [];
  const listeners: Array<(message: unknown) => void> = [];
  const enabled = options?.mathPreview ?? true;
  const readEnabled = typeof enabled === 'function' ? enabled : () => enabled;
  return {
    messages,
    listeners,
    runtime: {
      sendMessage(message) {
        messages.push(structuredClone(message));
        if (options?.send) return options.send(message);
        if (!readEnabled()) return Promise.resolve({ mathPreview: false });
        if (options?.style) {
          return Promise.resolve({
            mathPreview: true,
            style: {
              fontSizePx: options.style.fontSizePx ?? 16,
              glass: options.style.glass ?? false,
              toolbar: options.style.toolbar ?? true,
            },
          });
        }
        return Promise.resolve({ mathPreview: true });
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

async function flush(): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function previewHost(page: ParentNode): HTMLElement | null {
  const host = page.querySelector('[data-total-recall-math-preview]');
  return host instanceof HTMLElement ? host : null;
}

function shadowPart(page: ParentNode, selector: string): HTMLElement {
  const node = previewHost(page)?.shadowRoot?.querySelector(selector);
  expect(node).toBeInstanceOf(HTMLElement);
  if (!(node instanceof HTMLElement)) throw new Error(`missing ${selector}`);
  return node;
}

function observerMethod<K extends 'disconnect'>(name: K): MutationObserver[K] {
  return MutationObserver.prototype[name];
}

function composerOf(page: Document): HTMLElement {
  const composer = chatGptComposer.findComposer(page);
  expect(composer).toBeInstanceOf(HTMLElement);
  if (!(composer instanceof HTMLElement)) throw new Error('missing composer');
  return composer;
}

function install(
  page: Document,
  bridge: ReturnType<typeof runtime>,
  clock: MathPreviewClock,
  options?: { isAlive?: () => boolean; chromeLocator?: ChatChromeLocator },
): void {
  installMathPreview({
    key: KEY,
    locator: chatGptComposer,
    regionLocator: chatGptComposer,
    sentLocator: chatGptComposer,
    ...(options?.chromeLocator === undefined ? {} : { chromeLocator: options.chromeLocator }),
    document: page,
    runtime: bridge.runtime,
    clock,
    shadowMode: 'open',
    styles: '@font-face { src: url("Temml.woff2"); } .tml { color: canvastext; }',
    ...(options?.isAlive === undefined ? {} : { isAlive: options.isAlive }),
  });
}

function sentBubble(page: Document): HTMLElement {
  const bubble = page.querySelector('[data-user-message-bubble]');
  if (!(bubble instanceof HTMLElement)) throw new Error('missing user message');
  return bubble;
}

function click(target: Element, init?: MouseEventInit): void {
  target.dispatchEvent(
    new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init }),
  );
}

function sentSource(page: Document): string | null {
  return (
    previewHost(page)
      ?.shadowRoot?.querySelector('[data-preview-panel]')
      ?.getAttribute('data-source') ?? null
  );
}

async function armedInline(): Promise<{ page: Document; bubble: HTMLElement }> {
  const page = loadThread();
  const bubble = sentBubble(page);
  bubble.textContent = INLINE;
  const clock = manualClock();
  install(page, runtime({ style: { toolbar: false } }), clock);
  await flush();
  clock.fire();
  return { page, bubble };
}

function isStop(value: unknown): value is () => void {
  return typeof value === 'function';
}

function stopInstalled(): void {
  const slot = (globalThis as Record<string, unknown>)[KEY];
  if (typeof slot === 'object' && slot !== null && 'stop' in slot && isStop(slot.stop)) {
    slot.stop();
  }
  (globalThis as Record<string, unknown>)[KEY] = undefined;
}

describe('installMathPreview', () => {
  afterEach(() => {
    stopInstalled();
  });

  it('renders both examples locally and never sends or writes the composer text', async () => {
    const page = loadThread();
    const composer = composerOf(page);
    const clock = manualClock();
    const bridge = runtime({ style: { toolbar: false } });
    const logged: unknown[][] = [];
    const log = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logged.push(args);
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => {
      logged.push(args);
    });
    const error = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      logged.push(args);
    });
    try {
      expect(composer.innerText).toContain('UNSENT COMPOSER TEXT');
      const fixtureOuter = composer.outerHTML;

      install(page, bridge, clock);
      await flush();
      clock.fire();
      expect(composer.outerHTML).toBe(fixtureOuter);
      expect(previewHost(page)).toBeNull();

      composer.textContent = INLINE;
      const inlineOuter = composer.outerHTML;
      await flush();
      clock.fire();

      const inlineHost = previewHost(page);
      expect(inlineHost).not.toBeNull();
      expect(composer.contains(inlineHost)).toBe(false);
      expect(inlineHost?.shadowRoot?.querySelector('[data-preview-body] math')).not.toBeNull();
      expect(inlineHost?.shadowRoot?.querySelector('[data-preview-body] mfrac')).not.toBeNull();
      expect(composer.outerHTML).toBe(inlineOuter);

      composer.textContent = DISPLAY;
      const displayOuter = composer.outerHTML;
      await flush();
      clock.fire();
      const displayMath = previewHost(page)?.shadowRoot?.querySelector('[data-preview-body] math');
      expect(displayMath).not.toBeNull();
      expect(displayMath?.getAttribute('display')).toBe('block');
      expect(composer.outerHTML).toBe(displayOuter);

      composer.textContent = 'hello';
      const helloOuter = composer.outerHTML;
      await flush();
      clock.fire();
      expect(previewHost(page)).toBeNull();
      expect(composer.outerHTML).toBe(helloOuter);

      bridge.listeners[0]?.({ type: 'capture/watch-changed' });
      await flush();
      clock.fire();
      expect(composer.outerHTML).toBe(helloOuter);

      expect(bridge.messages.length).toBeGreaterThan(1);
      for (const message of bridge.messages) {
        expect(message).toEqual({ type: 'preview/watch' });
      }
      const sent = JSON.stringify(bridge.messages);
      expect(sent).not.toContain('frac');
      expect(sent).not.toContain('UNSENT');
      const printed = JSON.stringify(logged);
      expect(printed).not.toContain('UNSENT');
      expect(printed).not.toContain('frac');

      stopInstalled();
      expect(previewHost(page)).toBeNull();
      expect(composer.outerHTML).toBe(helloOuter);
      expect(inlineHost?.shadowRoot?.querySelector('style')?.textContent).not.toContain(
        'Temml.woff2',
      );
      expect(inlineHost?.shadowRoot?.querySelector('style')?.textContent).not.toContain(
        '@font-face',
      );
    } finally {
      log.mockRestore();
      warn.mockRestore();
      error.mockRestore();
    }
  });

  it('keeps markup in the composer as text', async () => {
    const page = loadThread();
    const composer = composerOf(page);
    const clock = manualClock();
    const bridge = runtime();
    install(page, bridge, clock);
    await flush();

    composer.textContent = '<img src=x> $x$';
    await flush();
    clock.fire();

    const body = previewHost(page)?.shadowRoot?.querySelector('[data-preview-body]');
    expect(body?.querySelector('img')).toBeNull();
    expect(body?.textContent).toContain('<img src=x>');
    expect(body?.querySelector('math')).not.toBeNull();
  });

  it('hides when the composer is cleared without an input event', async () => {
    const page = loadThread();
    const composer = composerOf(page);
    const clock = manualClock();
    install(page, runtime({ style: { toolbar: false } }), clock);
    await flush();
    composer.textContent = INLINE;
    await flush();
    clock.fire();
    expect(previewHost(page)).not.toBeNull();

    composer.textContent = '';
    await flush();
    clock.fire();
    expect(previewHost(page)).toBeNull();
  });

  it('hides a composer that is too long to split safely', async () => {
    const page = loadThread();
    const composer = composerOf(page);
    const clock = manualClock();
    install(page, runtime({ style: { toolbar: false } }), clock);
    await flush();
    composer.textContent = `$x$ ${'a'.repeat(20_000)}`;
    await flush();
    clock.fire();
    expect(previewHost(page)).toBeNull();
  });

  it('removes a preview host left by a previous isolated world', () => {
    const page = loadThread();
    const stale = page.createElement('div');
    stale.setAttribute('data-total-recall-math-preview', '');
    page.body.append(stale);

    install(page, runtime(), manualClock());

    expect(page.contains(stale)).toBe(false);
    expect(page.querySelectorAll('[data-total-recall-math-preview]')).toHaveLength(0);
  });

  it('stops and does not recreate the panel when the extension context is dead', async () => {
    const page = loadThread();
    const composer = composerOf(page);
    const clock = manualClock();
    let alive = true;
    install(page, runtime(), clock, { isAlive: () => alive });
    await flush();
    composer.textContent = INLINE;
    await flush();
    clock.fire();
    expect(previewHost(page)).not.toBeNull();

    alive = false;
    composer.textContent = DISPLAY;
    await flush();
    clock.fire();
    expect(previewHost(page)).toBeNull();

    composer.textContent = INLINE;
    await flush();
    clock.fire();
    expect(previewHost(page)).toBeNull();
  });

  it('leaves one host when installed twice with the same key', async () => {
    const page = loadThread();
    const composer = composerOf(page);
    const clock = manualClock();
    const bridge = runtime();
    install(page, bridge, clock);
    install(page, bridge, clock);
    await flush();
    composer.textContent = INLINE;
    await flush();
    clock.fire();
    expect(page.querySelectorAll('[data-total-recall-math-preview]')).toHaveLength(1);
  });

  it('removes the host when preview is off or a later watch-changed says so', async () => {
    const page = loadThread();
    const composer = composerOf(page);
    let enabled = false;
    const clock = manualClock();
    const bridge = runtime({ mathPreview: () => enabled });
    install(page, bridge, clock);
    await flush();
    composer.textContent = INLINE;
    await flush();
    clock.fire();
    expect(previewHost(page)).toBeNull();

    enabled = true;
    bridge.listeners[0]?.({ type: 'capture/watch-changed' });
    await flush();
    clock.fire();
    expect(previewHost(page)).not.toBeNull();

    enabled = false;
    bridge.listeners[0]?.({ type: 'capture/watch-changed' });
    await flush();
    expect(previewHost(page)).toBeNull();
  });

  it('stops the host and disconnects the observers', async () => {
    const page = loadThread();
    const composer = composerOf(page);
    const clock = manualClock();
    const disconnects: string[] = [];
    const originalDisconnect = observerMethod('disconnect');
    MutationObserver.prototype.disconnect = function (this: MutationObserver) {
      disconnects.push('mutation');
      originalDisconnect.call(this);
    };
    try {
      install(page, runtime(), clock);
      await flush();
      composer.textContent = INLINE;
      await flush();
      clock.fire();
      expect(previewHost(page)).not.toBeNull();

      stopInstalled();
      expect(previewHost(page)).toBeNull();
      expect(disconnects.length).toBeGreaterThan(0);

      composer.textContent = DISPLAY;
      await flush();
      clock.fire();
      expect(previewHost(page)).toBeNull();
    } finally {
      MutationObserver.prototype.disconnect = originalDisconnect;
    }
  });

  it('follows a remounted composer', async () => {
    const page = loadThread();
    const composer = composerOf(page);
    const clock = manualClock();
    install(page, runtime(), clock);
    await flush();
    composer.textContent = INLINE;
    await flush();
    clock.fire();
    expect(previewHost(page)).not.toBeNull();

    const next = page.createElement('div');
    next.setAttribute('data-composer-markdown', '');
    next.setAttribute('contenteditable', 'true');
    next.textContent = DISPLAY;
    composer.replaceWith(next);
    await flush();
    clock.fire();
    expect(
      previewHost(page)
        ?.shadowRoot?.querySelector('[data-preview-body] math')
        ?.getAttribute('display'),
    ).toBe('block');
  });

  it('follows a dark or light ancestor and does not clip the host', async () => {
    const page = loadThread();
    const composer = composerOf(page);
    const parent = composer.parentElement;
    expect(parent).toBeInstanceOf(HTMLElement);
    if (!(parent instanceof HTMLElement)) return;
    composer.style.backgroundColor = 'rgba(0, 0, 0, 0)';
    parent.style.backgroundColor = 'rgb(51, 51, 51)';
    const clock = manualClock();
    install(page, runtime(), clock);
    await flush();
    composer.textContent = INLINE;
    await flush();
    clock.fire();

    const host = previewHost(page);
    const panel = shadowPart(page, '[data-preview-panel]');
    expect(panel.getAttribute('data-theme')).toBe('dark');
    expect(host?.style.maxHeight).toBe('');
    expect(host?.style.overflow).toBe('');

    parent.style.backgroundColor = 'rgb(153, 153, 153)';
    composer.textContent = DISPLAY;
    await flush();
    clock.fire();
    expect(panel.getAttribute('data-theme')).toBe('light');
  });

  it('sets data-theme to dark or light on the first render', async () => {
    const page = loadThread();
    const composer = composerOf(page);
    const clock = manualClock();
    install(page, runtime(), clock);
    await flush();
    composer.textContent = INLINE;
    await flush();
    clock.fire();

    expect(['dark', 'light']).toContain(
      shadowPart(page, '[data-preview-panel]').getAttribute('data-theme'),
    );
  });

  it('themes a closed shadow panel when the host hides its shadow root', async () => {
    const page = loadThread();
    const composer = composerOf(page);
    const parent = composer.parentElement;
    expect(parent).toBeInstanceOf(HTMLElement);
    if (!(parent instanceof HTMLElement)) return;
    composer.style.backgroundColor = 'rgba(0, 0, 0, 0)';
    parent.style.backgroundColor = 'rgb(51, 51, 51)';

    const roots = new WeakMap<Element, ShadowRoot>();
    const proto = Object.getPrototypeOf(page.createElement('div')) as {
      attachShadow: (init: ShadowRootInit) => ShadowRoot;
    };
    const original = proto.attachShadow;
    proto.attachShadow = function (this: Element, init: ShadowRootInit): ShadowRoot {
      const root = original.call(this, init);
      roots.set(this, root);
      Object.defineProperty(this, 'shadowRoot', {
        configurable: true,
        get: () => null,
      });
      return root;
    };

    try {
      const clock = manualClock();
      installMathPreview({
        key: KEY,
        locator: chatGptComposer,
        regionLocator: chatGptComposer,
        sentLocator: chatGptComposer,
        document: page,
        runtime: runtime().runtime,
        clock,
        styles: '.tml { color: canvastext; }',
      });
      await flush();
      composer.textContent = INLINE;
      await flush();
      clock.fire();

      const host = previewHost(page);
      expect(host?.shadowRoot).toBeNull();
      const panel = roots
        .get(host ?? page.createElement('div'))
        ?.querySelector('[data-preview-panel]');
      expect(panel).toBeInstanceOf(HTMLElement);
      if (!(panel instanceof HTMLElement)) return;
      expect(panel.getAttribute('data-theme')).toBe('dark');
      expect(panel.getAttribute('data-glass')).toBe('false');
      expect(panel.style.getPropertyValue('--tr-font')).toBe('16px');
    } finally {
      proto.attachShadow = original;
    }
  });

  it('changes the font, sends only style fields, and toggles glass', async () => {
    const page = loadThread();
    const composer = composerOf(page);
    const clock = manualClock();
    const bridge = runtime({
      send(message) {
        if (isRecord(message) && message.type === 'preview/style') {
          return Promise.resolve({
            ok: true,
            style: {
              fontSizePx: typeof message.fontSizePx === 'number' ? message.fontSizePx : 16,
              glass: message.glass === true,
              toolbar: typeof message.toolbar === 'boolean' ? message.toolbar : true,
            },
          });
        }
        return Promise.resolve({
          mathPreview: true,
          style: { fontSizePx: 16, glass: false, toolbar: true },
        });
      },
    });
    install(page, bridge, clock);
    await flush();
    composer.textContent = INLINE;
    await flush();
    clock.fire();

    const panel = shadowPart(page, '[data-preview-panel]');
    const shadow = previewHost(page)?.shadowRoot;
    shadow?.querySelector<HTMLButtonElement>('[aria-label="Increase font size"]')?.click();
    await flush();

    expect(panel.style.getPropertyValue('--tr-font')).toBe('18px');
    const styleMessage = bridge.messages.find(
      (message) => isRecord(message) && message.type === 'preview/style',
    );
    expect(styleMessage).toEqual({ type: 'preview/style', fontSizePx: 18 });
    expect(JSON.stringify(styleMessage)).not.toContain('frac');
    if (isRecord(styleMessage)) {
      const strings = Object.values(styleMessage).filter((value) => typeof value === 'string');
      expect(strings).toEqual(['preview/style']);
    }

    const glass = shadow?.querySelector<HTMLButtonElement>(
      '[aria-label="Liquid glass background"]',
    );
    expect(glass?.getAttribute('aria-pressed')).toBe('false');
    glass?.click();
    await flush();
    expect(panel.getAttribute('data-glass')).toBe('true');
    expect(glass?.getAttribute('aria-pressed')).toBe('true');
  });

  it('reverts a failed style save to the last confirmed style', async () => {
    const page = loadThread();
    const composer = composerOf(page);
    const clock = manualClock();
    const bridge = runtime({
      send(message) {
        if (isRecord(message) && message.type === 'preview/style') {
          return Promise.resolve({ ok: false });
        }
        return Promise.resolve({
          mathPreview: true,
          style: { fontSizePx: 20, glass: false, toolbar: true },
        });
      },
    });
    install(page, bridge, clock);
    await flush();
    composer.textContent = INLINE;
    await flush();
    clock.fire();
    const panel = shadowPart(page, '[data-preview-panel]');
    const header = shadowPart(page, '[data-preview-header]');
    expect(panel.style.getPropertyValue('--tr-font')).toBe('20px');

    previewHost(page)
      ?.shadowRoot?.querySelector<HTMLButtonElement>('[aria-label="Increase font size"]')
      ?.click();
    await flush();
    expect(panel.style.getPropertyValue('--tr-font')).toBe('20px');
    expect(header.hasAttribute('data-save-error')).toBe(true);
    expect(header.title).toBe('Could not save preview style');
  });

  it('ignores an older style reply after a newer change', async () => {
    const page = loadThread();
    const composer = composerOf(page);
    const clock = manualClock();
    const pending: Array<(value: unknown) => void> = [];
    const bridge = runtime({
      send(message) {
        if (!isRecord(message) || message.type !== 'preview/style') {
          return Promise.resolve({
            mathPreview: true,
            style: { fontSizePx: 16, glass: false, toolbar: true },
          });
        }
        if (message.fontSizePx === 18) {
          return new Promise((resolve) => {
            pending.push(resolve);
          });
        }
        return Promise.resolve({
          ok: true,
          style: { fontSizePx: 20, glass: false, toolbar: true },
        });
      },
    });
    install(page, bridge, clock);
    await flush();
    composer.textContent = INLINE;
    await flush();
    clock.fire();
    const panel = shadowPart(page, '[data-preview-panel]');
    const increase = previewHost(page)?.shadowRoot?.querySelector<HTMLButtonElement>(
      '[aria-label="Increase font size"]',
    );
    increase?.click();
    increase?.click();
    await flush();
    expect(panel.style.getPropertyValue('--tr-font')).toBe('20px');
    pending[0]?.({ ok: true, style: { fontSizePx: 18, glass: false, toolbar: true } });
    await flush();
    expect(panel.style.getPropertyValue('--tr-font')).toBe('20px');
  });

  it('keeps the current style when a watch reply is malformed', async () => {
    const page = loadThread();
    const composer = composerOf(page);
    const clock = manualClock();
    const replies = [
      { mathPreview: true, style: { fontSizePx: 'big', glass: false, toolbar: true } },
      { mathPreview: true, style: { fontSizePx: 22, glass: true, toolbar: true } },
      { mathPreview: true, style: { fontSizePx: Number.NaN, glass: false, toolbar: true } },
    ];
    const bridge = runtime({
      send() {
        const next = replies.shift();
        return Promise.resolve(next ?? { mathPreview: false });
      },
    });
    install(page, bridge, clock);
    await flush();
    composer.textContent = INLINE;
    await flush();
    clock.fire();
    const panel = shadowPart(page, '[data-preview-panel]');
    expect(panel.style.getPropertyValue('--tr-font')).toBe('16px');
    expect(panel.getAttribute('data-glass')).toBe('false');

    bridge.listeners[0]?.({ type: 'capture/watch-changed' });
    await flush();
    expect(panel.style.getPropertyValue('--tr-font')).toBe('22px');
    expect(panel.getAttribute('data-glass')).toBe('true');

    bridge.listeners[0]?.({ type: 'capture/watch-changed' });
    await flush();
    expect(panel.style.getPropertyValue('--tr-font')).toBe('22px');
    expect(panel.getAttribute('data-glass')).toBe('true');
  });

  it('keeps a dragged position across scroll and restores it on double-click', async () => {
    const page = loadThread();
    const composer = composerOf(page);
    const view = page.defaultView;
    expect(view).not.toBeNull();
    if (view === null) return;
    const clock = manualClock();
    install(page, runtime(), clock);
    await flush();
    const composerRect = vi.spyOn(composer, 'getBoundingClientRect');
    composerRect.mockReturnValue(new DOMRect(40, 300, 320, 48));
    composer.textContent = INLINE;
    await flush();
    clock.fire();

    const host = previewHost(page);
    const header = host?.shadowRoot?.querySelector('[data-preview-header]');
    expect(host).toBeInstanceOf(HTMLElement);
    expect(header).toBeInstanceOf(HTMLElement);
    if (!(host instanceof HTMLElement) || !(header instanceof HTMLElement)) return;
    vi.spyOn(host, 'getBoundingClientRect').mockReturnValue(new DOMRect(40, 260, 320, 40));
    header.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, clientX: 40, clientY: 260, pointerId: 1 }),
    );
    header.dispatchEvent(
      new PointerEvent('pointermove', { bubbles: true, clientX: 70, clientY: 200, pointerId: 1 }),
    );
    expect(host.style.left).toBe('70px');
    expect(host.style.top).toBe('200px');

    composerRect.mockReturnValue(new DOMRect(10, 600, 200, 48));
    view.dispatchEvent(new Event('scroll'));
    expect(host.style.left).toBe('70px');
    expect(host.style.top).toBe('200px');
    expect(host.style.width).toBe('200px');

    header.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(host.style.left).toBe('10px');
    expect(host.style.top).toBe(`${String(Math.max(0, 600 - host.offsetHeight))}px`);
  });

  it('cancels header mousedown and drops drag listeners on stop', async () => {
    const page = loadThread();
    const composer = composerOf(page);
    const clock = manualClock();
    install(page, runtime(), clock);
    await flush();
    composer.textContent = INLINE;
    await flush();
    clock.fire();
    const host = previewHost(page);
    const header = host?.shadowRoot?.querySelector('[data-preview-header]');
    expect(header).toBeInstanceOf(HTMLElement);
    if (!(host instanceof HTMLElement) || !(header instanceof HTMLElement)) return;

    const mouseDown = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    header.dispatchEvent(mouseDown);
    expect(mouseDown.defaultPrevented).toBe(true);

    header.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, clientX: 20, clientY: 20, pointerId: 3 }),
    );
    const remove = vi.spyOn(header, 'removeEventListener');
    const left = host.style.left;
    stopInstalled();
    expect(remove).toHaveBeenCalledWith('pointermove', expect.any(Function));
    header.dispatchEvent(
      new PointerEvent('pointermove', { bubbles: true, clientX: 80, clientY: 80, pointerId: 3 }),
    );
    expect(host.style.left).toBe(left);
  });
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

describe('PANEL_LAYOUT', () => {
  it('uses a glass blur and an opaque fallback without a remote url', () => {
    expect(PANEL_LAYOUT).toContain('font-size: var(--tr-font)');
    expect(PANEL_LAYOUT).toContain('backdrop-filter: blur(18px) saturate(180%)');
    expect(PANEL_LAYOUT).toContain('-webkit-backdrop-filter: blur(18px) saturate(180%)');
    expect(PANEL_LAYOUT).toContain('prefers-reduced-transparency: reduce');
    expect(PANEL_LAYOUT).toContain(
      '@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px)))',
    );
    expect(PANEL_LAYOUT).not.toContain('url(');
  });

  it('defines readable text and background on the base panel rule', () => {
    const start = PANEL_LAYOUT.indexOf('[data-preview-panel] {');
    const darkAt = PANEL_LAYOUT.indexOf("[data-preview-panel][data-theme='dark']");
    const lightAt = PANEL_LAYOUT.indexOf("[data-preview-panel][data-theme='light']");
    expect(start).toBeGreaterThanOrEqual(0);
    expect(darkAt).toBeGreaterThan(start);
    expect(lightAt).toBeGreaterThan(darkAt);
    const base = PANEL_LAYOUT.slice(start, darkAt);
    const dark = PANEL_LAYOUT.slice(darkAt, lightAt);
    expect(base).toContain('--tr-fg: #18181b');
    expect(base).toContain('--tr-bg: #ffffff');
    expect(base).toContain('color-scheme: light');
    expect(dark).toContain('color-scheme: dark');
    expect(dark).toContain('--tr-bg: #2a2a2e');
    expect(dark).toContain('--tr-fg: #f4f4f5');
    expect(dark).toContain('--tr-border: rgba(255, 255, 255, 0.22)');
    expect(dark).toContain('--tr-glass-bg: rgba(52, 52, 58, 0.72)');
    expect(dark).toContain('--tr-glass-border: rgba(255, 255, 255, 0.3)');
  });

  it('keeps the toolbar at a fixed size and fills the glass button while it is on', () => {
    const headerStart = PANEL_LAYOUT.indexOf('[data-preview-header] {');
    const gripStart = PANEL_LAYOUT.indexOf('[data-preview-grip]');
    expect(headerStart).toBeGreaterThanOrEqual(0);
    expect(gripStart).toBeGreaterThan(headerStart);
    const header = PANEL_LAYOUT.slice(headerStart, gripStart);
    expect(PANEL_LAYOUT).toContain(
      "[data-preview-panel][data-dock='float'][data-sized]:not([data-minimized='true'])",
    );
    expect(PANEL_LAYOUT).toContain("[data-preview-panel][data-minimized='true'] [data-resize]");
    expect(PANEL_LAYOUT).toContain('writing-mode: vertical-rl');
    expect(header).toContain('font-size: 16px');
    expect(header).not.toContain('var(--tr-font)');
    expect(PANEL_LAYOUT).toContain("[data-preview-header] button[aria-pressed='true']");
    expect(PANEL_LAYOUT).toContain('background: var(--tr-fg)');
    expect(PANEL_LAYOUT).toContain('color: var(--tr-bg)');
  });
});

describe('mathPreviewStyleText', () => {
  it('drops the font-face block and keeps the rest of the stylesheet', () => {
    const css =
      "/* Temml.woff2 lives here */\n@font-face { src: url('Temml.woff2'); }\nmath { color: black; }";
    const stripped = mathPreviewStyleText(css);
    expect(stripped).not.toContain('Temml.woff2');
    expect(stripped).not.toContain('@font-face');
    expect(stripped).toContain('math { color: black; }');
  });
});

const STORED_LAYOUT = {
  dock: 'float' as const,
  minimized: false,
  sideWidthPx: 360,
  bottomHeightPx: 240,
  floatWidthPx: null as number | null,
  floatHeightPx: null as number | null,
};

function layoutEcho(message: Record<string, unknown>): {
  ok: true;
  layout: {
    dock: 'float' | 'left' | 'right' | 'bottom';
    minimized: boolean;
    sideWidthPx: number;
    bottomHeightPx: number;
    floatWidthPx: number | null;
    floatHeightPx: number | null;
  };
} {
  const dock = message.dock;
  const width = message.floatWidthPx;
  const height = message.floatHeightPx;
  return {
    ok: true,
    layout: {
      dock:
        dock === 'left' || dock === 'right' || dock === 'bottom' || dock === 'float'
          ? dock
          : 'float',
      minimized: message.minimized === true,
      sideWidthPx: typeof message.sideWidthPx === 'number' ? message.sideWidthPx : 360,
      bottomHeightPx: typeof message.bottomHeightPx === 'number' ? message.bottomHeightPx : 240,
      floatWidthPx: width === null || typeof width === 'number' ? width : null,
      floatHeightPx: height === null || typeof height === 'number' ? height : null,
    },
  };
}

function layoutMessages(messages: unknown[]): Record<string, unknown>[] {
  return messages.filter(
    (message): message is Record<string, unknown> =>
      isRecord(message) && message.type === 'preview/layout',
  );
}

function pointerAt(type: string, x: number, y: number, pointerId = 7): PointerEvent {
  return new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y,
    pointerId,
    button: 0,
  });
}

describe('math preview dock', () => {
  afterEach(() => {
    stopInstalled();
  });

  async function shown(): Promise<{
    page: Document;
    bridge: ReturnType<typeof runtime>;
    clock: ReturnType<typeof manualClock>;
    composer: HTMLElement;
    main: HTMLElement;
  }> {
    const page = loadThread();
    const composer = composerOf(page);
    const main = page.createElement('main');
    main.style.paddingLeft = '12px';
    main.style.paddingRight = '8px';
    main.style.paddingBottom = '4px';
    composer.replaceWith(main);
    main.append(composer);
    vi.spyOn(main, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 800, 600));
    const view = page.defaultView;
    if (view !== null) {
      Object.defineProperty(view, 'innerWidth', { configurable: true, value: 1000 });
      Object.defineProperty(view, 'innerHeight', { configurable: true, value: 800 });
    }
    const bridge = runtime({
      send(message) {
        if (isRecord(message) && message.type === 'preview/layout') {
          return Promise.resolve(layoutEcho(message));
        }
        return Promise.resolve({
          mathPreview: true,
          style: { fontSizePx: 16, glass: false, toolbar: false },
          layout: { ...STORED_LAYOUT },
        });
      },
    });
    const clock = manualClock();
    install(page, bridge, clock);
    await flush();
    composer.textContent = INLINE;
    await flush();
    clock.fire();
    return { page, bridge, clock, composer, main };
  }

  it('docks from the header, adds the region padding, and removes the squeeze on float, pause, and stop', async () => {
    const { page, bridge, main } = await shown();
    shadowPart(page, '[aria-label="Dock left"]').click();
    await flush();

    expect(main.getAttribute('data-total-recall-dock')).toBe('left');
    expect(main.style.getPropertyValue('--total-recall-dock-base')).toBe('12px');
    expect(main.style.getPropertyValue('--total-recall-dock-size')).toBe('360px');
    expect(previewHost(page)?.style.width).toBe('360px');
    expect(shadowPart(page, '[aria-label="Dock left"]').getAttribute('aria-pressed')).toBe('true');
    expect(shadowPart(page, '[aria-label="Float"]').getAttribute('aria-pressed')).toBe('false');
    const docked = layoutMessages(bridge.messages);
    expect(docked).toHaveLength(1);
    expect(docked[0]?.dock).toBe('left');
    expect(JSON.stringify(docked[0])).not.toContain('frac');

    shadowPart(page, '[aria-label="Float"]').click();
    await flush();
    expect(main.hasAttribute('data-total-recall-dock')).toBe(false);
    expect(page.querySelector('style[data-total-recall-dock-style]')).toBeNull();

    shadowPart(page, '[aria-label="Dock right"]').click();
    await flush();
    expect(main.getAttribute('data-total-recall-dock')).toBe('right');
    const enabled = { current: true };
    bridge.runtime.sendMessage = (message: unknown) => {
      bridge.messages.push(structuredClone(message));
      if (!enabled.current) return Promise.resolve({ mathPreview: false });
      if (isRecord(message) && message.type === 'preview/layout') {
        return Promise.resolve(layoutEcho(message));
      }
      return Promise.resolve({
        mathPreview: true,
        style: { fontSizePx: 16, glass: false, toolbar: true },
      });
    };
    enabled.current = false;
    bridge.listeners[0]?.({ type: 'capture/watch-changed' });
    await flush();
    expect(main.hasAttribute('data-total-recall-dock')).toBe(false);
  });

  it('removes a squeeze left by a previous world and on stop or composer removal', async () => {
    const page = loadThread();
    const stale = page.createElement('main');
    stale.setAttribute('data-total-recall-dock', 'bottom');
    page.body.append(stale);
    const staleBar = page.createElement('header');
    staleBar.setAttribute('data-total-recall-dock', 'right');
    staleBar.style.setProperty('--total-recall-dock-size', '360px');
    page.body.append(staleBar);
    const style = page.createElement('style');
    style.setAttribute('data-total-recall-dock-style', '');
    page.head.append(style);
    install(page, runtime(), manualClock());
    expect(stale.hasAttribute('data-total-recall-dock')).toBe(false);
    expect(staleBar.hasAttribute('data-total-recall-dock')).toBe(false);
    expect(staleBar.style.getPropertyValue('--total-recall-dock-size')).toBe('');
    expect(page.querySelector('style[data-total-recall-dock-style]')).toBeNull();
    stopInstalled();

    const first = await shown();
    shadowPart(first.page, '[aria-label="Dock bottom"]').click();
    await flush();
    expect(first.main.getAttribute('data-total-recall-dock')).toBe('bottom');
    first.composer.remove();
    await flush();
    expect(first.main.hasAttribute('data-total-recall-dock')).toBe(false);
    stopInstalled();

    const second = await shown();
    shadowPart(second.page, '[aria-label="Dock left"]').click();
    await flush();
    stopInstalled();
    expect(second.page.querySelector('[data-total-recall-dock]')).toBeNull();
  });

  it('shrinks a minimized side dock to the rail and a bottom dock to the strip', async () => {
    const { page, main } = await shown();
    shadowPart(page, '[aria-label="Dock left"]').click();
    shadowPart(page, '[aria-label="Minimize"]').click();
    await flush();
    expect(main.style.getPropertyValue('--total-recall-dock-size')).toBe('32px');
    expect(previewHost(page)?.style.width).toBe('32px');
    expect(shadowPart(page, '[data-preview-panel]').getAttribute('data-minimized')).toBe('true');

    shadowPart(page, '[aria-label="Restore math preview"]').click();
    shadowPart(page, '[aria-label="Dock bottom"]').click();
    shadowPart(page, '[aria-label="Minimize"]').click();
    await flush();
    expect(main.getAttribute('data-total-recall-dock')).toBe('bottom');
    expect(main.style.getPropertyValue('--total-recall-dock-size')).toBe('36px');
    expect(previewHost(page)?.style.height).toBe('36px');
  });

  it('docks on pointerup near an edge and undocks a docked header after 24px, once each', async () => {
    const { page, bridge, main } = await shown();
    const header = shadowPart(page, '[data-preview-header]');
    const before = layoutMessages(bridge.messages).length;
    header.dispatchEvent(pointerAt('pointerdown', 400, 200));
    header.dispatchEvent(pointerAt('pointermove', 20, 200));
    expect(layoutMessages(bridge.messages)).toHaveLength(before);
    header.dispatchEvent(pointerAt('pointerup', 20, 200));
    await flush();
    expect(main.getAttribute('data-total-recall-dock')).toBe('left');
    expect(layoutMessages(bridge.messages)).toHaveLength(before + 1);

    const docked = layoutMessages(bridge.messages).length;
    header.dispatchEvent(pointerAt('pointerdown', 30, 200, 8));
    header.dispatchEvent(pointerAt('pointermove', 40, 200, 8));
    header.dispatchEvent(pointerAt('pointerup', 40, 200, 8));
    await flush();
    expect(layoutMessages(bridge.messages)).toHaveLength(docked);
    expect(main.getAttribute('data-total-recall-dock')).toBe('left');

    header.dispatchEvent(pointerAt('pointerdown', 30, 200, 9));
    header.dispatchEvent(pointerAt('pointermove', 80, 200, 9));
    expect(layoutMessages(bridge.messages)).toHaveLength(docked);
    expect(main.hasAttribute('data-total-recall-dock')).toBe(false);
    expect(shadowPart(page, '[data-preview-panel]').getAttribute('data-dock')).toBe('float');
    header.dispatchEvent(pointerAt('pointerup', 80, 200, 9));
    await flush();
    expect(main.hasAttribute('data-total-recall-dock')).toBe(false);
    const undocked = layoutMessages(bridge.messages);
    expect(undocked).toHaveLength(docked + 1);
    expect(undocked.at(-1)?.dock).toBe('float');

    const clicks = layoutMessages(bridge.messages).length;
    header.dispatchEvent(pointerAt('pointerdown', 20, 200, 12));
    header.dispatchEvent(pointerAt('pointerup', 20, 200, 12));
    await flush();
    expect(layoutMessages(bridge.messages)).toHaveLength(clicks);
    expect(main.hasAttribute('data-total-recall-dock')).toBe(false);

    shadowPart(page, '[aria-label="Dock left"]').click();
    await flush();
    const redock = layoutMessages(bridge.messages).length;
    header.dispatchEvent(pointerAt('pointerdown', 30, 200, 13));
    header.dispatchEvent(pointerAt('pointermove', 80, 200, 13));
    header.dispatchEvent(pointerAt('pointermove', 30, 200, 13));
    header.dispatchEvent(pointerAt('pointerup', 30, 200, 13));
    await flush();
    expect(main.getAttribute('data-total-recall-dock')).toBe('left');
    expect(layoutMessages(bridge.messages)).toHaveLength(redock + 1);
    expect(layoutMessages(bridge.messages).at(-1)?.dock).toBe('left');
  });

  it('sends splitter and floating resize once on pointerup', async () => {
    const { page, bridge } = await shown();
    shadowPart(page, '[aria-label="Dock left"]').click();
    await flush();
    const before = layoutMessages(bridge.messages).length;
    const splitter = shadowPart(page, '[data-dock-splitter]');
    splitter.dispatchEvent(pointerAt('pointerdown', 360, 100, 4));
    splitter.dispatchEvent(pointerAt('pointermove', 400, 100, 4));
    expect(layoutMessages(bridge.messages)).toHaveLength(before);
    splitter.dispatchEvent(pointerAt('pointerup', 400, 100, 4));
    await flush();
    const resized = layoutMessages(bridge.messages);
    expect(resized).toHaveLength(before + 1);
    expect(resized.at(-1)?.sideWidthPx).toBe(400);

    shadowPart(page, '[aria-label="Float"]').click();
    await flush();
    const host = previewHost(page);
    expect(host).toBeInstanceOf(HTMLElement);
    if (!(host instanceof HTMLElement)) return;
    vi.spyOn(host, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 100, 300, 200));
    const handle = shadowPart(page, '[data-resize="e"]');
    const floatBefore = layoutMessages(bridge.messages).length;
    handle.dispatchEvent(pointerAt('pointerdown', 400, 200, 5));
    handle.dispatchEvent(pointerAt('pointermove', 450, 200, 5));
    expect(host.style.width).toBe('350px');
    page.defaultView?.dispatchEvent(new Event('scroll'));
    expect(host.style.width).toBe('350px');
    expect(layoutMessages(bridge.messages)).toHaveLength(floatBefore);
    handle.dispatchEvent(pointerAt('pointerup', 450, 200, 5));
    await flush();
    const floated = layoutMessages(bridge.messages);
    expect(floated).toHaveLength(floatBefore + 1);
    expect(floated.at(-1)?.floatWidthPx).toBe(350);
    expect(floated.at(-1)?.floatHeightPx).toBe(200);

    const still = layoutMessages(bridge.messages).length;
    handle.dispatchEvent(pointerAt('pointerdown', 450, 200, 6));
    handle.dispatchEvent(pointerAt('pointermove', 500, 200, 6));
    handle.dispatchEvent(pointerAt('pointermove', 450, 200, 6));
    handle.dispatchEvent(pointerAt('pointerup', 450, 200, 6));
    await flush();
    expect(layoutMessages(bridge.messages)).toHaveLength(still);
    expect(shadowPart(page, '[data-preview-panel]').hasAttribute('data-sized')).toBe(true);

    shadowPart(page, '[data-preview-header]').dispatchEvent(
      new MouseEvent('dblclick', { bubbles: true }),
    );
    await flush();
    const unsized = layoutMessages(bridge.messages).length;
    handle.dispatchEvent(pointerAt('pointerdown', 400, 200, 14));
    handle.dispatchEvent(pointerAt('pointermove', 460, 200, 14));
    expect(shadowPart(page, '[data-preview-panel]').hasAttribute('data-sized')).toBe(true);
    handle.dispatchEvent(pointerAt('pointermove', 400, 200, 14));
    handle.dispatchEvent(pointerAt('pointerup', 400, 200, 14));
    await flush();
    expect(layoutMessages(bridge.messages)).toHaveLength(unsized);
    expect(shadowPart(page, '[data-preview-panel]').hasAttribute('data-sized')).toBe(false);
  });

  it('resets a floating size on double-click and ignores a docked double-click', async () => {
    const { page, bridge } = await shown();
    const host = previewHost(page);
    expect(host).toBeInstanceOf(HTMLElement);
    if (!(host instanceof HTMLElement)) return;
    vi.spyOn(host, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 100, 300, 200));
    const handle = shadowPart(page, '[data-resize="e"]');
    handle.dispatchEvent(pointerAt('pointerdown', 400, 200, 5));
    handle.dispatchEvent(pointerAt('pointermove', 450, 200, 5));
    handle.dispatchEvent(pointerAt('pointerup', 450, 200, 5));
    await flush();
    expect(shadowPart(page, '[data-preview-panel]').hasAttribute('data-sized')).toBe(true);

    const header = shadowPart(page, '[data-preview-header]');
    header.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await flush();
    const reset = layoutMessages(bridge.messages).at(-1);
    expect(reset?.floatWidthPx).toBeNull();
    expect(reset?.floatHeightPx).toBeNull();
    expect(shadowPart(page, '[data-preview-panel]').hasAttribute('data-sized')).toBe(false);

    shadowPart(page, '[aria-label="Dock left"]').click();
    await flush();
    const count = layoutMessages(bridge.messages).length;
    header.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await flush();
    expect(layoutMessages(bridge.messages)).toHaveLength(count);
    expect(shadowPart(page, '[data-preview-panel]').getAttribute('data-dock')).toBe('left');
  });

  it('keeps a docked placeholder for empty and over-long composers and hides a floating one', async () => {
    const { page, composer, clock } = await shown();
    shadowPart(page, '[aria-label="Dock left"]').click();
    await flush();
    composer.textContent = 'hello';
    await flush();
    clock.fire();
    expect(previewHost(page)).not.toBeNull();
    expect(shadowPart(page, '[data-preview-body]').textContent).toBe('Type $…$ to preview math');

    composer.textContent = 'x'.repeat(20_001);
    await flush();
    clock.fire();
    expect(previewHost(page)).not.toBeNull();
    expect(shadowPart(page, '[data-preview-body]').textContent).toBe('Too long to preview');

    shadowPart(page, '[aria-label="Float"]').click();
    await flush();
    expect(previewHost(page)).toBeNull();
    composer.textContent = 'hello';
    await flush();
    clock.fire();
    expect(previewHost(page)).toBeNull();
  });

  it('reverts a failed layout save and ignores a watch reply during a drag or an in-flight save', async () => {
    const page = loadThread();
    const composer = composerOf(page);
    const main = page.createElement('main');
    composer.replaceWith(main);
    main.append(composer);
    vi.spyOn(main, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 800, 600));
    let watchedDock: 'float' | 'right' = 'float';
    let releaseLayout: ((value: unknown) => void) | undefined;
    const bridge = runtime({
      send(message) {
        if (isRecord(message) && message.type === 'preview/layout') {
          return new Promise((resolve) => {
            releaseLayout = resolve;
          });
        }
        return Promise.resolve({
          mathPreview: true,
          style: { fontSizePx: 16, glass: false, toolbar: true },
          layout: { ...STORED_LAYOUT, dock: watchedDock },
        });
      },
    });
    const clock = manualClock();
    install(page, bridge, clock);
    await flush();
    composer.textContent = INLINE;
    await flush();
    clock.fire();

    shadowPart(page, '[aria-label="Dock left"]').click();
    watchedDock = 'right';
    bridge.listeners[0]?.({ type: 'capture/watch-changed' });
    await flush();
    expect(shadowPart(page, '[data-preview-panel]').getAttribute('data-dock')).toBe('left');
    expect(main.getAttribute('data-total-recall-dock')).toBe('left');
    releaseLayout?.({ ok: false });
    await flush();
    expect(shadowPart(page, '[data-preview-panel]').getAttribute('data-dock')).toBe('float');
    expect(main.hasAttribute('data-total-recall-dock')).toBe(false);
    expect(shadowPart(page, '[data-preview-header]').hasAttribute('data-save-error')).toBe(true);

    composer.textContent = INLINE;
    await flush();
    clock.fire();
    const header = shadowPart(page, '[data-preview-header]');
    header.dispatchEvent(pointerAt('pointerdown', 400, 200, 11));
    watchedDock = 'right';
    bridge.listeners[0]?.({ type: 'capture/watch-changed' });
    await flush();
    expect(shadowPart(page, '[data-preview-panel]').getAttribute('data-dock')).toBe('float');
    header.dispatchEvent(pointerAt('pointerup', 400, 200, 11));
    await flush();
    expect(shadowPart(page, '[data-preview-panel]').getAttribute('data-dock')).toBe('right');
    expect(main.getAttribute('data-total-recall-dock')).toBe('right');
  });

  it('applies a layout reply after the gesture and drops it when a newer save starts', async () => {
    const page = loadThread();
    const composer = composerOf(page);
    const main = page.createElement('main');
    composer.replaceWith(main);
    main.append(composer);
    vi.spyOn(main, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 800, 600));
    const pending: ((value: unknown) => void)[] = [];
    const bridge = runtime({
      send(message) {
        if (isRecord(message) && message.type === 'preview/layout') {
          return new Promise((resolve) => {
            pending.push(resolve);
          });
        }
        return Promise.resolve({
          mathPreview: true,
          style: { fontSizePx: 16, glass: false, toolbar: true },
          layout: { ...STORED_LAYOUT },
        });
      },
    });
    const clock = manualClock();
    install(page, bridge, clock);
    await flush();
    composer.textContent = INLINE;
    await flush();
    clock.fire();

    shadowPart(page, '[aria-label="Dock left"]').click();
    const header = shadowPart(page, '[data-preview-header]');
    header.dispatchEvent(pointerAt('pointerdown', 400, 200, 16));
    header.dispatchEvent(pointerAt('pointermove', 410, 200, 16));
    pending[0]?.({ ok: true, layout: { ...STORED_LAYOUT, dock: 'right' } });
    await flush();
    expect(shadowPart(page, '[data-preview-panel]').getAttribute('data-dock')).toBe('left');
    header.dispatchEvent(pointerAt('pointerup', 410, 200, 16));
    await flush();
    expect(shadowPart(page, '[data-preview-panel]').getAttribute('data-dock')).toBe('right');
    expect(main.getAttribute('data-total-recall-dock')).toBe('right');

    shadowPart(page, '[aria-label="Dock bottom"]').click();
    header.dispatchEvent(pointerAt('pointerdown', 30, 200, 17));
    header.dispatchEvent(pointerAt('pointermove', 80, 200, 17));
    pending[1]?.({ ok: true, layout: { ...STORED_LAYOUT, dock: 'bottom' } });
    await flush();
    expect(main.hasAttribute('data-total-recall-dock')).toBe(false);
    header.dispatchEvent(pointerAt('pointerup', 80, 200, 17));
    await flush();
    expect(shadowPart(page, '[data-preview-panel]').getAttribute('data-dock')).toBe('float');
    pending.at(-1)?.({ ok: true, layout: { ...STORED_LAYOUT, dock: 'float' } });
    await flush();
    expect(main.hasAttribute('data-total-recall-dock')).toBe(false);
  });

  it('restores a docked placeholder when floating with no math fails to save', async () => {
    const { page, composer, clock, bridge, main } = await shown();
    shadowPart(page, '[aria-label="Dock left"]').click();
    await flush();
    composer.textContent = 'plain';
    await flush();
    clock.fire();
    expect(shadowPart(page, '[data-preview-body]').textContent).toBe('Type $…$ to preview math');

    bridge.runtime.sendMessage = (message: unknown) => {
      bridge.messages.push(structuredClone(message));
      if (isRecord(message) && message.type === 'preview/layout') {
        return Promise.resolve({ ok: false });
      }
      return Promise.resolve({
        mathPreview: true,
        style: { fontSizePx: 16, glass: false, toolbar: true },
        layout: { ...STORED_LAYOUT, dock: 'left' },
      });
    };
    shadowPart(page, '[aria-label="Float"]').click();
    await flush();
    expect(previewHost(page)).not.toBeNull();
    expect(shadowPart(page, '[data-preview-panel]').getAttribute('data-dock')).toBe('left');
    expect(shadowPart(page, '[data-preview-body]').textContent).toBe('Type $…$ to preview math');
    expect(main.getAttribute('data-total-recall-dock')).toBe('left');
  });

  it('ignores a stale layout reply after a newer request has settled', async () => {
    const { page, bridge } = await shown();
    const pending: ((value: unknown) => void)[] = [];
    bridge.runtime.sendMessage = (message: unknown) => {
      bridge.messages.push(structuredClone(message));
      if (isRecord(message) && message.type === 'preview/layout') {
        return new Promise((resolve) => {
          pending.push(resolve);
        });
      }
      return Promise.resolve({
        mathPreview: true,
        style: { fontSizePx: 16, glass: false, toolbar: true },
        layout: { ...STORED_LAYOUT },
      });
    };
    shadowPart(page, '[aria-label="Dock left"]').click();
    shadowPart(page, '[aria-label="Dock right"]').click();
    const first = pending[0];
    const second = pending[1];
    expect(first).toBeTypeOf('function');
    expect(second).toBeTypeOf('function');
    second?.({ ok: true, layout: { ...STORED_LAYOUT, dock: 'right' } });
    await flush();
    shadowPart(page, '[aria-label="Dock bottom"]').click();
    const third = pending[2];
    first?.({ ok: true, layout: { ...STORED_LAYOUT, dock: 'left' } });
    await flush();
    expect(shadowPart(page, '[data-preview-panel]').getAttribute('data-dock')).toBe('bottom');
    third?.({ ok: true, layout: { ...STORED_LAYOUT, dock: 'bottom' } });
    await flush();
    expect(shadowPart(page, '[data-preview-panel]').getAttribute('data-dock')).toBe('bottom');
    expect(page.querySelector('main')?.getAttribute('data-total-recall-dock')).toBe('bottom');
  });

  it('insets the title bar on a side dock and clears it on float, bottom, and replacement', async () => {
    const page = loadThread();
    const composer = composerOf(page);
    const main = page.createElement('main');
    main.style.paddingRight = '8px';
    main.style.paddingLeft = '12px';
    composer.replaceWith(main);
    const fixed = page.createElement('header');
    fixed.style.position = 'fixed';
    const bar = page.createElement('div');
    bar.setAttribute('data-testid', 'app-shell-header-context-menu-surface');
    bar.style.paddingRight = '5px';
    bar.style.paddingLeft = '3px';
    fixed.append(bar);
    main.append(fixed, composer);
    vi.spyOn(main, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 800, 600));
    const view = page.defaultView;
    if (view !== null) {
      Object.defineProperty(view, 'innerWidth', { configurable: true, value: 1000 });
      Object.defineProperty(view, 'innerHeight', { configurable: true, value: 800 });
    }
    const bridge = runtime({
      send(message) {
        if (isRecord(message) && message.type === 'preview/layout') {
          return Promise.resolve(layoutEcho(message));
        }
        return Promise.resolve({
          mathPreview: true,
          style: { fontSizePx: 16, glass: false, toolbar: false },
          layout: { ...STORED_LAYOUT },
        });
      },
    });
    const clock = manualClock();
    install(page, bridge, clock, { chromeLocator: chatGptComposer });
    await flush();
    composer.textContent = INLINE;
    await flush();
    clock.fire();

    shadowPart(page, '[aria-label="Dock right"]').click();
    await flush();
    expect(main.getAttribute('data-total-recall-dock')).toBe('right');
    expect(bar.getAttribute('data-total-recall-dock')).toBe('right');
    expect(bar.style.getPropertyValue('--total-recall-dock-base')).toBe('5px');
    expect(bar.style.getPropertyValue('--total-recall-dock-size')).toBe('360px');

    shadowPart(page, '[aria-label="Minimize"]').click();
    await flush();
    expect(bar.getAttribute('data-total-recall-dock')).toBe('right');
    expect(bar.style.getPropertyValue('--total-recall-dock-size')).toBe('32px');

    shadowPart(page, '[aria-label="Float"]').click();
    await flush();
    expect(bar.hasAttribute('data-total-recall-dock')).toBe(false);
    expect(main.hasAttribute('data-total-recall-dock')).toBe(false);

    shadowPart(page, '[aria-label="Dock right"]').click();
    await flush();
    shadowPart(page, '[aria-label="Dock bottom"]').click();
    await flush();
    expect(main.getAttribute('data-total-recall-dock')).toBe('bottom');
    expect(bar.hasAttribute('data-total-recall-dock')).toBe(false);

    shadowPart(page, '[aria-label="Dock right"]').click();
    await flush();
    const replacement = page.createElement('div');
    replacement.setAttribute('data-testid', 'app-shell-header-context-menu-surface');
    replacement.style.paddingRight = '9px';
    bar.replaceWith(replacement);
    view?.dispatchEvent(new Event('scroll'));
    expect(bar.isConnected).toBe(false);
    expect(bar.hasAttribute('data-total-recall-dock')).toBe(false);
    expect(replacement.getAttribute('data-total-recall-dock')).toBe('right');
    expect(replacement.style.getPropertyValue('--total-recall-dock-base')).toBe('9px');
  });

  it('moves the squeeze when the composer region is replaced', async () => {
    const { page, composer, main } = await shown();
    shadowPart(page, '[aria-label="Dock left"]').click();
    await flush();
    const next = page.createElement('main');
    next.style.paddingLeft = '20px';
    vi.spyOn(next, 'getBoundingClientRect').mockReturnValue(new DOMRect(40, 0, 900, 600));
    page.body.append(next);
    next.append(composer);
    page.defaultView?.dispatchEvent(new Event('scroll'));
    expect(main.hasAttribute('data-total-recall-dock')).toBe(false);
    expect(next.getAttribute('data-total-recall-dock')).toBe('left');
    expect(next.style.getPropertyValue('--total-recall-dock-base')).toBe('20px');
  });

  it('pins a clicked user message and keeps the minimized state', async () => {
    const page = loadThread();
    const composer = composerOf(page);
    const bubble = sentBubble(page);
    const clock = manualClock();
    const bridge = runtime();
    const logged: unknown[][] = [];
    const log = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logged.push(args);
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => {
      logged.push(args);
    });
    const error = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      logged.push(args);
    });
    try {
      composer.textContent = INLINE;
      bubble.textContent = INLINE;
      const outer = bubble.outerHTML;
      install(page, bridge, clock);
      await flush();
      clock.fire();
      shadowPart(page, '[aria-label="Minimize"]').click();
      const before = bridge.messages.length;

      click(bubble);

      const panel = shadowPart(page, '[data-preview-panel]');
      expect(panel.getAttribute('data-source')).toBe('sent');
      expect(panel.getAttribute('data-minimized')).toBe('true');
      expect(panel.querySelector('[data-preview-pill-label]')?.textContent).toBe('Sent');
      expect(panel.querySelector('[data-preview-body] math')).not.toBeNull();
      expect(panel.querySelector('[data-preview-body] mfrac')).not.toBeNull();
      expect(bubble.outerHTML).toBe(outer);
      expect(bridge.messages).toHaveLength(before);
      expect(logged).toEqual([]);
      const back = panel.querySelector('[aria-label="Back to composer"]');
      expect(back).toBeInstanceOf(HTMLButtonElement);
      if (!(back instanceof HTMLButtonElement)) return;
      expect(back.type).toBe('button');
    } finally {
      log.mockRestore();
      warn.mockRestore();
      error.mockRestore();
    }
  });

  it('ignores clicks that are not a plain left click on a sent user message', async () => {
    const page = loadThread();
    const composer = composerOf(page);
    const bubble = sentBubble(page);
    const clock = manualClock();
    const bridge = runtime({ style: { toolbar: false } });
    bubble.textContent = INLINE;
    install(page, bridge, clock);
    await flush();
    clock.fire();

    click(bubble, { button: 2 });
    click(bubble, { shiftKey: true });
    click(bubble, { metaKey: true });
    expect(sentSource(page)).toBeNull();

    const selection = page.getSelection();
    selection?.removeAllRanges();
    selection?.selectAllChildren(bubble);
    expect(selection?.isCollapsed).toBe(false);
    click(bubble);
    expect(sentSource(page)).toBeNull();
    selection?.removeAllRanges();

    for (const control of [
      page.createElement('a'),
      page.createElement('button'),
      page.createElement('input'),
      page.createElement('textarea'),
      page.createElement('select'),
    ]) {
      bubble.append(control);
      click(control);
      control.remove();
    }
    const editable = page.createElement('div');
    editable.setAttribute('contenteditable', 'true');
    bubble.append(editable);
    click(editable);
    editable.remove();
    expect(sentSource(page)).toBeNull();

    composer.textContent = INLINE;
    await flush();
    clock.fire();
    click(shadowPart(page, '[data-preview-grip]'));
    expect(sentSource(page)).toBe('composer');

    composer.remove();
    click(bubble);
    expect(sentSource(page)).not.toBe('sent');

    const fresh = await armedInline();
    const assistant = fresh.page.querySelector('[data-markdown-text-style]');
    const hidden = fresh.page.querySelector('[data-chatgpt-search-message-ids="fixture-hidden"]');
    expect(assistant).toBeInstanceOf(Element);
    expect(hidden).toBeInstanceOf(Element);
    if (assistant instanceof Element) click(assistant);
    if (hidden instanceof Element) click(hidden);
    fresh.bubble.append(fresh.page.createElement('textarea'));
    click(fresh.bubble);
    expect(sentSource(fresh.page)).toBeNull();
  });

  it('pins a click whose bubble handler stops propagation', async () => {
    const { page, bubble } = await armedInline();
    bubble.addEventListener('click', (event) => {
      event.stopPropagation();
    });
    click(bubble);
    expect(sentSource(page)).toBe('sent');
    expect(
      previewHost(page)?.shadowRoot?.querySelector('[data-preview-body] mfrac'),
    ).not.toBeNull();
  });

  it('shows sent notes for a message with no math and for a message that is too long', async () => {
    const page = loadThread();
    const clock = manualClock();
    const bridge = runtime();
    const bubble = sentBubble(page);
    install(page, bridge, clock);
    await flush();
    clock.fire();

    click(bubble);
    expect(sentSource(page)).toBe('sent');
    expect(shadowPart(page, '[data-preview-panel]').getAttribute('data-dock')).toBe('float');
    expect(shadowPart(page, '[data-preview-body]').textContent).toBe('No math in this message');

    bubble.textContent = 'x'.repeat(20_001);
    click(bubble);
    expect(shadowPart(page, '[data-preview-body]').textContent).toBe('Too long to preview');
  });

  it('returns to the composer on input, the back button, disconnect, and edit', async () => {
    const page = loadThread();
    const composer = composerOf(page);
    const bubble = sentBubble(page);
    const clock = manualClock();
    const bridge = runtime();
    composer.textContent = INLINE;
    bubble.textContent = DISPLAY;
    install(page, bridge, clock);
    await flush();
    clock.fire();

    click(bubble);
    expect(sentSource(page)).toBe('sent');
    composer.textContent = INLINE;
    await flush();
    clock.fire();
    expect(sentSource(page)).toBe('sent');
    expect(
      previewHost(page)
        ?.shadowRoot?.querySelector('[data-preview-body] math')
        ?.getAttribute('display'),
    ).toBe('block');

    composer.dispatchEvent(new Event('input', { bubbles: true }));
    expect(sentSource(page)).toBe('composer');
    expect(
      previewHost(page)
        ?.shadowRoot?.querySelector('[data-preview-body] math')
        ?.getAttribute('display'),
    ).not.toBe('block');

    click(bubble);
    expect(sentSource(page)).toBe('sent');
    shadowPart(page, '[aria-label="Back to composer"]').click();
    expect(sentSource(page)).toBe('composer');

    click(bubble);
    bubble.remove();
    await flush();
    expect(sentSource(page)).toBe('composer');

    const again = sentBubble(loadThread());
    again.textContent = INLINE;
    const pageTwo = again.ownerDocument;
    const composerTwo = composerOf(pageTwo);
    composerTwo.textContent = INLINE;
    const clockTwo = manualClock();
    install(pageTwo, runtime(), clockTwo);
    await flush();
    clockTwo.fire();
    click(again);
    expect(sentSource(pageTwo)).toBe('sent');
    again.append(pageTwo.createElement('textarea'));
    await flush();
    expect(sentSource(pageTwo)).toBe('composer');
  });

  it('ignores sent clicks while preview is off, once per refresh, and after stop', async () => {
    const off = loadThread();
    const offBubble = sentBubble(off);
    offBubble.textContent = INLINE;
    const offClock = manualClock();
    install(off, runtime({ mathPreview: false }), offClock);
    await flush();
    click(offBubble);
    expect(previewHost(off)).toBeNull();

    const page = loadThread();
    const bubble = sentBubble(page);
    bubble.textContent = INLINE;
    const clock = manualClock();
    const bridge = runtime();
    const add = vi.spyOn(page, 'addEventListener');
    const remove = vi.spyOn(page, 'removeEventListener');
    install(page, bridge, clock);
    await flush();
    const clickAdds = (): number => add.mock.calls.filter((call) => call[0] === 'click').length;
    expect(clickAdds()).toBe(1);
    bridge.listeners[0]?.({ type: 'capture/watch-changed' });
    await flush();
    expect(clickAdds()).toBe(1);
    click(bubble);
    expect(
      previewHost(page)?.shadowRoot?.querySelectorAll('[data-preview-body] math'),
    ).toHaveLength(1);

    const handler = add.mock.calls.find((call) => call[0] === 'click')?.[1];
    stopInstalled();
    expect(remove).toHaveBeenCalledWith('click', handler, true);
    click(bubble);
    expect(previewHost(page)).toBeNull();
  });
});

describe('math insert toolbar', () => {
  afterEach(() => {
    stopInstalled();
  });

  function previewRuntime(send?: (message: unknown) => Promise<unknown>) {
    return runtime({
      style: { fontSizePx: 16, glass: false, toolbar: true },
      send(message) {
        if (send) return send(message);
        if (isRecord(message) && message.type === 'preview/layout') {
          return Promise.resolve(layoutEcho(message));
        }
        if (isRecord(message) && message.type === 'preview/style') {
          const fontSizePx = typeof message.fontSizePx === 'number' ? message.fontSizePx : 16;
          const glass = message.glass === true;
          const toolbar = message.toolbar !== false;
          return Promise.resolve({ ok: true, style: { fontSizePx, glass, toolbar } });
        }
        return Promise.resolve({
          mathPreview: true,
          style: { fontSizePx: 16, glass: false, toolbar: true },
          layout: { ...STORED_LAYOUT },
        });
      },
    });
  }

  async function openPreview(text: string): Promise<{
    page: Document;
    composer: HTMLElement;
    clock: ReturnType<typeof manualClock>;
    bridge: ReturnType<typeof runtime>;
  }> {
    const page = loadThread();
    const composer = composerOf(page);
    const clock = manualClock();
    const bridge = previewRuntime();
    install(page, bridge, clock);
    await flush();
    composer.textContent = text;
    await flush();
    clock.fire();
    return { page, composer, clock, bridge };
  }

  it('renders the toolbar and switches tabs', async () => {
    const { page } = await openPreview(INLINE);
    const tabs = [
      ...(previewHost(page)?.shadowRoot?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? []),
    ];
    expect(tabs.length).toBeGreaterThan(1);
    expect(tabs[0]?.getAttribute('aria-selected')).toBe('true');
    expect(tabs[0]?.getAttribute('aria-label')).toBe('Basics');
    const shadow = previewHost(page)?.shadowRoot;
    const tip = shadow?.querySelector('[data-insert-tip]');
    expect(tip?.parentNode).toBe(shadow);
    expect(shadow?.querySelector('[data-preview-panel]')?.contains(tip ?? null)).toBe(false);
    tabs[1]?.click();
    expect(tabs[1]?.getAttribute('aria-selected')).toBe('true');
    expect(tabs[0]?.getAttribute('aria-selected')).toBe('false');
    expect(
      previewHost(page)?.shadowRoot?.querySelector('[aria-label="Derivative"]'),
    ).toBeInstanceOf(HTMLButtonElement);
  });

  it('inserts a template without sending composer text', async () => {
    const { page, composer, bridge } = await openPreview('hello');
    const inserted: string[] = [];
    Object.defineProperty(page, 'execCommand', {
      configurable: true,
      value: (command: string, _showUi: boolean, value?: string) => {
        if (command !== 'insertText' || typeof value !== 'string') return false;
        inserted.push(value);
        composer.append(value);
        return true;
      },
    });
    previewHost(page)
      ?.shadowRoot?.querySelector<HTMLButtonElement>('[aria-label="Fraction"]')
      ?.click();
    expect(inserted[0]).toBe('$\\frac{a}{b}$');
    expect(composer.textContent).toContain('$\\frac{a}{b}$');
    expect(inserted[0]).not.toContain('\n');
    const sent = JSON.stringify(bridge.messages);
    expect(sent).not.toContain('hello');
    expect(sent).not.toContain('frac');
  });

  it('publishes the toolbar toggle and reverts it when the save fails', async () => {
    const page = loadThread();
    const composer = composerOf(page);
    const clock = manualClock();
    const bridge = previewRuntime((message) => {
      if (isRecord(message) && message.type === 'preview/style') {
        return Promise.resolve({ ok: false });
      }
      return Promise.resolve({
        mathPreview: true,
        style: { fontSizePx: 16, glass: false, toolbar: true },
        layout: { ...STORED_LAYOUT },
      });
    });
    install(page, bridge, clock);
    await flush();
    composer.textContent = INLINE;
    await flush();
    clock.fire();
    const toggle = previewHost(page)?.shadowRoot?.querySelector<HTMLButtonElement>(
      '[aria-label="Math insert toolbar"]',
    );
    expect(toggle?.getAttribute('aria-pressed')).toBe('true');
    expect(shadowPart(page, '[data-preview-panel]').getAttribute('data-toolbar')).toBe('true');
    toggle?.click();
    await flush();
    expect(bridge.messages.at(-1)).toEqual({ type: 'preview/style', toolbar: false });
    expect(JSON.stringify(bridge.messages)).not.toContain('frac');
    expect(toggle?.getAttribute('aria-pressed')).toBe('true');
    expect(shadowPart(page, '[data-preview-panel]').getAttribute('data-toolbar')).toBe('true');
  });

  it('hides the toolbar when minimized and when showing a sent message', async () => {
    const { page } = await openPreview(INLINE);
    const toolbar = (): HTMLElement | null =>
      previewHost(page)?.shadowRoot?.querySelector('[data-insert-toolbar]') ?? null;
    expect(toolbar()).toBeInstanceOf(HTMLElement);
    shadowPart(page, '[aria-label="Minimize"]').click();
    await flush();
    expect(shadowPart(page, '[data-preview-panel]').getAttribute('data-minimized')).toBe('true');
    expect(page.defaultView?.getComputedStyle(toolbar() ?? page.body).display).toBe('none');

    shadowPart(page, '[aria-label="Restore math preview"]').click();
    await flush();
    const bubble = sentBubble(page);
    bubble.textContent = INLINE;
    click(bubble);
    expect(shadowPart(page, '[data-preview-panel]').getAttribute('data-source')).toBe('sent');
    expect(page.defaultView?.getComputedStyle(toolbar() ?? page.body).display).toBe('none');
  });

  it('shows the empty note for a floating composer when the toolbar is on', async () => {
    const { page } = await openPreview('hello');
    expect(previewHost(page)).not.toBeNull();
    expect(shadowPart(page, '[data-preview-body]').textContent).toBe('Type $…$ to preview math');
  });

  it('hides an empty floating panel when the toolbar is turned off', async () => {
    const { page } = await openPreview('hello');
    shadowPart(page, '[aria-label="Math insert toolbar"]').click();
    await flush();
    expect(previewHost(page)).toBeNull();
  });

  it('shows the long note for a floating composer when the toolbar is on', async () => {
    const { page, composer, clock } = await openPreview('hello');
    composer.textContent = 'x'.repeat(MAX_COMPOSER_PREVIEW_CHARS + 1);
    await flush();
    clock.fire();
    expect(shadowPart(page, '[data-preview-body]').textContent).toBe('Too long to preview');
  });

  it('still hides a minimized floating panel when the composer is over the limit', async () => {
    const { page, composer, clock } = await openPreview(INLINE);
    shadowPart(page, '[aria-label="Minimize"]').click();
    await flush();
    composer.textContent = 'x'.repeat(MAX_COMPOSER_PREVIEW_CHARS + 1);
    await flush();
    clock.fire();
    expect(previewHost(page)).toBeNull();
  });

  it('refreshes a textarea preview from its input event', async () => {
    const page = document.implementation.createHTMLDocument('textarea preview');
    const textarea = page.createElement('textarea');
    page.body.append(textarea);
    const clock = manualClock();
    const bridge = previewRuntime();
    installMathPreview({
      key: KEY,
      locator: { findComposer: () => textarea },
      regionLocator: { findChatRegion: () => page.body },
      sentLocator: { findSentMessage: () => null },
      document: page,
      runtime: bridge.runtime,
      clock,
      shadowMode: 'open',
      styles: '',
    });
    await flush();
    clock.fire();
    expect(previewHost(page)?.shadowRoot?.querySelector('[data-preview-body]')?.textContent).toBe(
      'Type $…$ to preview math',
    );
    textarea.value = INLINE;
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    clock.fire();
    expect(
      previewHost(page)?.shadowRoot?.querySelector('[data-preview-body] mfrac'),
    ).not.toBeNull();
  });

  it('still hides a minimized floating panel when the composer has no math', async () => {
    const { page, composer, clock } = await openPreview(INLINE);
    shadowPart(page, '[aria-label="Minimize"]').click();
    await flush();
    composer.textContent = 'hello';
    await flush();
    clock.fire();
    expect(previewHost(page)).toBeNull();
  });

  it('shows a header error when insertion fails or the composer is gone', async () => {
    const { page, composer } = await openPreview('hello');
    Object.defineProperty(page, 'execCommand', {
      configurable: true,
      value: () => false,
    });
    previewHost(page)
      ?.shadowRoot?.querySelector<HTMLButtonElement>('[aria-label="Fraction"]')
      ?.click();
    const header = shadowPart(page, '[data-preview-header]');
    expect(header.getAttribute('data-save-error')).toBe('');
    expect(header.title).toBe('Could not insert into the message box');
    expect(composer.textContent).toBe('hello');

    header.removeAttribute('data-save-error');
    header.title = '';
    composer.remove();
    previewHost(page)
      ?.shadowRoot?.querySelector<HTMLButtonElement>('[aria-label="Fraction"]')
      ?.click();
    expect(shadowPart(page, '[data-preview-header]').title).toBe(
      'Could not insert into the message box',
    );
  });

  it('cancels mousedown on a tab and a template button', async () => {
    const { page } = await openPreview(INLINE);
    const shadow = previewHost(page)?.shadowRoot;
    for (const target of [
      shadow?.querySelector('[role="tab"]'),
      shadow?.querySelector('[aria-label="Fraction"]'),
    ]) {
      const event = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
      target?.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    }
  });
});
