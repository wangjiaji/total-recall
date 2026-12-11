import type {
  ChatChromeLocator,
  ChatRegionLocator,
  ComposerLocator,
  SentMessageLocator,
} from '../composer-locator.ts';
import { readComposerText } from '../composer-locator.ts';
import { MAX_COMPOSER_PREVIEW_CHARS } from '../../domain/limits.ts';
import { splitMathSegments, type MathSegment } from '../../domain/math-segments.ts';
import { findMathTemplate, MATH_TEMPLATE_GROUPS } from '../../domain/math-templates.ts';
import {
  clampPreviewBottomHeight,
  clampPreviewFloatHeight,
  clampPreviewFloatWidth,
  clampPreviewFontSize,
  clampPreviewSideWidth,
  DEFAULT_MATH_PREVIEW_LAYOUT,
  DEFAULT_MATH_PREVIEW_STYLE,
  isMathPreviewDock,
  MATH_PREVIEW_FONT_MAX,
  MATH_PREVIEW_FONT_MIN,
  MATH_PREVIEW_FONT_STEP,
  type MathPreviewDock,
  type MathPreviewLayout,
  type MathPreviewStyle,
} from '../../domain/types.ts';
import { renderMathInto } from '../../render/render-math.ts';
import { applyDockSqueeze, clearDockSqueeze } from './dock-squeeze.ts';
import { detectPageTheme } from './page-theme.ts';
import { placeDockedPanel, placeFloatingPanel, type PanelRect } from './panel-geometry.ts';
import {
  attachPanelPointer,
  RESIZE_EDGES,
  type DropZone,
  type PanelPointer,
} from './panel-pointer.ts';
import { mathPreviewStyleText, PANEL_LAYOUT } from './preview-styles.ts';
import {
  browserInsertText,
  browserMoveSelection,
  insertIntoComposer,
  readComposerCaret,
  type SavedComposerCaret,
} from './composer-insert.ts';
import { createInsertToolbar, type InsertToolbar } from './insert-toolbar.ts';

export const MATH_PREVIEW_DEBOUNCE_MS = 150;
export { MAX_COMPOSER_PREVIEW_CHARS };

const HOST_ATTRIBUTE = 'data-total-recall-math-preview';
const DROP_ATTRIBUTE = 'data-total-recall-drop-zone';
const SAVE_ERROR_MS = 4000;
const SAVE_ERROR_TITLE = 'Could not save preview style';
const LAYOUT_ERROR_TITLE = 'Could not save preview layout';
const INSERT_ERROR_TITLE = 'Could not insert into the message box';
const EMPTY_PREVIEW_NOTE = 'Type $…$ to preview math';
const SENT_EMPTY_NOTE = 'No math in this message';
const LONG_PREVIEW_NOTE = 'Too long to preview';

export interface MathPreviewClock {
  /** Replaces any pending callback. */
  set(callback: () => void, delayMs: number): void;
  clear(): void;
}

export interface MathPreviewRuntime {
  sendMessage(message: unknown): Promise<unknown>;
  onMessage: {
    addListener(listener: (message: unknown) => void): void;
    removeListener(listener: (message: unknown) => void): void;
  };
}

interface MathPreviewSlot {
  stop(): void;
}

interface DragPoint {
  left: number;
  top: number;
}

type PreviewSource = { kind: 'composer' } | { kind: 'sent'; element: HTMLElement };

export function installMathPreview(input: {
  key: string;
  locator: ComposerLocator;
  regionLocator: ChatRegionLocator;
  /** Resolved again on every placement. Omitted by tests that only squeeze the region. */
  chromeLocator?: ChatChromeLocator;
  sentLocator: SentMessageLocator;
  document: Document;
  runtime: MathPreviewRuntime;
  clock?: MathPreviewClock;
  /** Tests pass `open` so they can read the panel. The page uses `closed`. */
  shadowMode?: ShadowRootMode;
  styles: string;
  /**
   * False when this isolated world was orphaned by an extension reload.
   * The in-memory key cannot see that older world, and its panel lives in the shared DOM.
   */
  isAlive?: () => boolean;
}): void {
  const slot = globalThis as Record<string, unknown>;
  const previous = slot[input.key];
  if (isSlot(previous)) previous.stop();
  // A re-injected script cannot stop the previous isolated world. Drop its host before creating another.
  for (const node of input.document.querySelectorAll(`[${HOST_ATTRIBUTE}]`)) {
    node.remove();
  }
  clearDockSqueeze(input.document);
  for (const node of input.document.querySelectorAll(`[${DROP_ATTRIBUTE}]`)) node.remove();

  const clock = input.clock ?? timeoutClock();
  const view = input.document.defaultView;
  const shadowMode = input.shadowMode ?? 'closed';
  let host: HTMLElement | undefined;
  // Closed mode does not expose `host.shadowRoot`. The page host uses that mode.
  let panelEl: HTMLElement | undefined;
  let previewBody: HTMLElement | undefined;
  let headerEl: HTMLElement | undefined;
  let composer: HTMLElement | null = null;
  let composerObserver: MutationObserver | undefined;
  let documentObserver: MutationObserver | undefined;
  let resizeObserver: ResizeObserver | undefined;
  let listening = false;
  let listeningForSent = false;
  let watching = false;
  let source: PreviewSource = { kind: 'composer' };
  let retired = false;
  let watchGeneration = 0;
  let confirmed: MathPreviewStyle = { ...DEFAULT_MATH_PREVIEW_STYLE };
  let applied: MathPreviewStyle = { ...DEFAULT_MATH_PREVIEW_STYLE };
  let confirmedLayout: MathPreviewLayout = { ...DEFAULT_MATH_PREVIEW_LAYOUT };
  let appliedLayout: MathPreviewLayout = { ...DEFAULT_MATH_PREVIEW_LAYOUT };
  let styleRequest = 0;
  let layoutSeq = 0;
  let layoutRequest = 0;
  let errorTimer: ReturnType<typeof setTimeout> | undefined;
  let dragged: DragPoint | undefined;
  let regionEl: HTMLElement | null = null;
  let regionObserver: ResizeObserver | undefined;
  let pointer: PanelPointer | undefined;
  let dropEl: HTMLElement | undefined;
  let layoutGesture = false;
  let floatingResize = false;
  let gestureFloat = false;
  let gestureCommitted = false;
  let deferredWatch: unknown;
  let savedCaret: SavedComposerCaret | null = null;
  let insertToolbar: InsertToolbar | undefined;
  let listeningForSelection = false;
  let deferredLayout: { id: number; reply: unknown } | undefined;
  let draggedAtGesture: DragPoint | undefined;

  const onWatchChanged = (message: unknown): void => {
    if (!isWatchChanged(message)) return;
    void refresh();
  };

  function orphaned(): boolean {
    if (extensionAlive(input.isAlive)) return false;
    stop();
    return true;
  }

  function onPlace(): void {
    if (orphaned() || floatingResize) return;
    if (composer === null || !composer.isConnected || host === undefined || !host.isConnected) {
      return;
    }
    place(composer, host);
  }

  function listenForPlace(): void {
    if (listening || view === null) return;
    view.addEventListener('scroll', onPlace, true);
    view.addEventListener('resize', onPlace);
    listening = true;
  }

  function unlistenForPlace(): void {
    if (!listening || view === null) return;
    view.removeEventListener('scroll', onPlace, true);
    view.removeEventListener('resize', onPlace);
    listening = false;
  }

  function hideHost(): void {
    pointer?.cancel();
    gestureFloat = false;
    hideDrop();
    clearDockSqueeze(input.document);
    host?.remove();
  }

  function detachComposer(): void {
    composer?.removeEventListener('input', onComposerInput);
    composerObserver?.disconnect();
    composerObserver = undefined;
    resizeObserver?.disconnect();
    resizeObserver = undefined;
    regionObserver?.disconnect();
    regionObserver = undefined;
    regionEl = null;
    composer = null;
    savedCaret = null;
    source = { kind: 'composer' };
  }

  function pause(): void {
    watching = false;
    clock.clear();
    unlistenForSent();
    unlistenForSelection();
    detachComposer();
    documentObserver?.disconnect();
    documentObserver = undefined;
    hideHost();
  }

  function ensureHost(): HTMLElement {
    if (host !== undefined) {
      if (!host.isConnected) input.document.body.append(host);
      return host;
    }
    const created = input.document.createElement('div');
    created.setAttribute(HOST_ATTRIBUTE, '');
    const shadow = created.attachShadow({ mode: shadowMode });
    const style = input.document.createElement('style');
    style.textContent = `${mathPreviewStyleText(input.styles)}\n${PANEL_LAYOUT}`;
    const panel = input.document.createElement('div');
    panel.setAttribute('data-preview-panel', '');
    const header = input.document.createElement('div');
    header.setAttribute('data-preview-header', '');
    const grip = input.document.createElement('span');
    grip.setAttribute('data-preview-grip', '');
    grip.setAttribute('aria-hidden', 'true');
    const decrease = input.document.createElement('button');
    decrease.type = 'button';
    decrease.setAttribute('aria-label', 'Decrease font size');
    decrease.textContent = '−';
    const increase = input.document.createElement('button');
    increase.type = 'button';
    increase.setAttribute('aria-label', 'Increase font size');
    increase.textContent = '+';
    const glass = input.document.createElement('button');
    glass.type = 'button';
    glass.setAttribute('aria-label', 'Liquid glass background');
    glass.textContent = 'Glass';
    const tools = input.document.createElement('div');
    tools.setAttribute('data-preview-tools', '');
    const dockGroup = input.document.createElement('div');
    dockGroup.setAttribute('data-preview-dock', '');
    dockGroup.setAttribute('role', 'group');
    dockGroup.setAttribute('aria-label', 'Preview position');
    const floatButton = dockButton('Float', '◻', 'float');
    const leftButton = dockButton('Dock left', '⊣', 'left');
    const bottomButton = dockButton('Dock bottom', '⊥', 'bottom');
    const rightButton = dockButton('Dock right', '⊢', 'right');
    dockGroup.append(floatButton, leftButton, bottomButton, rightButton);
    const minimize = input.document.createElement('button');
    minimize.type = 'button';
    minimize.setAttribute('aria-label', 'Minimize');
    minimize.textContent = '–';
    const back = input.document.createElement('button');
    back.type = 'button';
    back.setAttribute('data-preview-back', '');
    back.setAttribute('aria-label', 'Back to composer');
    back.textContent = 'Back to composer';
    back.addEventListener('click', () => {
      if (source.kind !== 'sent') return;
      unpin();
    });
    const toolbarToggle = input.document.createElement('button');
    toolbarToggle.type = 'button';
    toolbarToggle.setAttribute('aria-label', 'Math insert toolbar');
    toolbarToggle.textContent = '∑+';
    toolbarToggle.addEventListener('click', () => {
      publish({ toolbar: !applied.toolbar });
    });
    tools.append(decrease, increase, glass, toolbarToggle, dockGroup, minimize, back);
    const pill = input.document.createElement('span');
    pill.setAttribute('data-preview-pill-label', '');
    pill.textContent = 'Math';
    const restore = input.document.createElement('button');
    restore.type = 'button';
    restore.setAttribute('data-preview-restore', '');
    restore.setAttribute('aria-label', 'Restore math preview');
    restore.textContent = '▸';
    const body = input.document.createElement('div');
    body.setAttribute('data-preview-body', '');
    const splitter = input.document.createElement('div');
    splitter.setAttribute('data-dock-splitter', '');
    const handles = RESIZE_EDGES.map((edge) => {
      const handle = input.document.createElement('div');
      handle.setAttribute('data-resize', edge);
      return handle;
    });
    header.append(grip, pill, tools, restore);
    insertToolbar = createInsertToolbar(input.document, {
      groups: MATH_TEMPLATE_GROUPS,
      onInsert: insertTemplate,
    });
    panel.append(header, insertToolbar.element, body, splitter, ...handles);
    shadow.append(style, panel, insertToolbar.tooltip);
    bindHeader(
      header,
      decrease,
      increase,
      glass,
      minimize,
      restore,
      floatButton,
      leftButton,
      bottomButton,
      rightButton,
    );
    pointer = attachPanelPointer({
      header,
      host: created,
      splitter,
      handles,
      view,
      getLayout: () => appliedLayout,
      getRegion: () => (composer === null ? null : regionRect(syncRegion(composer))),
      onFloatMove: (point, drop) => {
        gestureFloat = appliedLayout.dock !== 'float';
        dragged = point;
        if (gestureFloat) syncChrome(composer);
        if (composer !== null) place(composer, created);
        else {
          created.style.left = px(point.left);
          created.style.top = px(point.top);
        }
        showDrop(drop);
      },
      onCommitDock: (dock, point) => {
        if (point !== null) dragged = point;
        commitLayout({ ...appliedLayout, dock });
      },
      onResize: (rect, phase) => {
        if (phase === 'revert') {
          floatingResize = false;
          dragged = draggedAtGesture === undefined ? undefined : { ...draggedAtGesture };
          if (composer !== null) place(composer, created);
          syncChrome(composer);
          return;
        }
        if (phase === 'move') {
          floatingResize = true;
          created.style.left = px(rect.left);
          created.style.top = px(rect.top);
          created.style.width = px(clampPreviewFloatWidth(rect.width));
          created.style.height = px(clampPreviewFloatHeight(rect.height));
          panelEl?.setAttribute('data-sized', '');
          return;
        }
        floatingResize = false;
        dragged = { left: rect.left, top: rect.top };
        const next = {
          ...appliedLayout,
          floatWidthPx: clampPreviewFloatWidth(rect.width),
          floatHeightPx: clampPreviewFloatHeight(rect.height),
        };
        appliedLayout = next;
        created.style.left = px(rect.left);
        created.style.top = px(rect.top);
        created.style.width = px(next.floatWidthPx);
        created.style.height = px(next.floatHeightPx);
        syncChrome(composer);
        commitLayout(appliedLayout);
      },
      onSplitter: (sizePx, phase) => {
        appliedLayout =
          appliedLayout.dock === 'bottom'
            ? { ...appliedLayout, bottomHeightPx: sizePx }
            : { ...appliedLayout, sideWidthPx: sizePx };
        if (composer !== null) place(composer, created);
        if (phase === 'up') commitLayout(appliedLayout);
      },
      onTapMinimized: () => {
        if (!appliedLayout.minimized) return;
        commitLayout({ ...appliedLayout, minimized: false });
      },
      onGestureStart: () => {
        layoutGesture = true;
        gestureCommitted = false;
        draggedAtGesture = dragged === undefined ? undefined : { ...dragged };
      },
      onGestureEnd: () => {
        floatingResize = false;
        layoutGesture = false;
        const restoreDock = gestureFloat && !gestureCommitted;
        gestureFloat = false;
        hideDrop();
        if (restoreDock && composer !== null && host !== undefined && host.isConnected) {
          syncChrome(composer);
          place(composer, host);
        }
        const appliedReply = applyDeferredLayout();
        if (appliedReply) deferredWatch = undefined;
        else if (!gestureCommitted) applyDeferredWatch();
        gestureCommitted = false;
      },
    });
    host = created;
    panelEl = panel;
    previewBody = body;
    headerEl = header;
    input.document.body.append(created);
    listenForPlace();
    syncChrome(composer);
    return created;
  }

  function dockButton(label: string, symbol: string, dock: MathPreviewDock): HTMLButtonElement {
    const button = input.document.createElement('button');
    button.type = 'button';
    button.setAttribute('aria-label', label);
    button.setAttribute('data-dock-value', dock);
    button.textContent = symbol;
    return button;
  }

  function bindHeader(
    header: HTMLElement,
    decrease: HTMLButtonElement,
    increase: HTMLButtonElement,
    glass: HTMLButtonElement,
    minimize: HTMLButtonElement,
    restore: HTMLButtonElement,
    floatButton: HTMLButtonElement,
    leftButton: HTMLButtonElement,
    bottomButton: HTMLButtonElement,
    rightButton: HTMLButtonElement,
  ): void {
    header.addEventListener('mousedown', (event) => {
      event.preventDefault();
    });
    header.addEventListener('dblclick', onDoubleClick);
    decrease.addEventListener('click', () => {
      publishFont(applied.fontSizePx - MATH_PREVIEW_FONT_STEP);
    });
    increase.addEventListener('click', () => {
      publishFont(applied.fontSizePx + MATH_PREVIEW_FONT_STEP);
    });
    glass.addEventListener('click', () => {
      publish({ glass: !applied.glass });
    });
    floatButton.addEventListener('click', () => {
      commitLayout({ ...appliedLayout, dock: 'float' });
    });
    leftButton.addEventListener('click', () => {
      commitLayout({ ...appliedLayout, dock: 'left' });
    });
    bottomButton.addEventListener('click', () => {
      commitLayout({ ...appliedLayout, dock: 'bottom' });
    });
    rightButton.addEventListener('click', () => {
      commitLayout({ ...appliedLayout, dock: 'right' });
    });
    minimize.addEventListener('click', () => {
      commitLayout({ ...appliedLayout, minimized: !appliedLayout.minimized });
    });
    restore.addEventListener('click', () => {
      commitLayout({ ...appliedLayout, minimized: false });
    });
  }

  function preferredColorScheme(): 'dark' | 'light' {
    if (view === null) return 'light';
    return view.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  function syncChrome(current: HTMLElement | null): void {
    const panel = panelEl;
    if (panel === undefined) return;
    panel.style.setProperty('--tr-font', `${String(applied.fontSizePx)}px`);
    panel.setAttribute('data-glass', applied.glass ? 'true' : 'false');
    panel.setAttribute('data-toolbar', applied.toolbar ? 'true' : 'false');
    if (current !== null && view !== null) {
      panel.setAttribute('data-theme', detectPageTheme(current, view));
    }
    const theme = panel.getAttribute('data-theme');
    if (theme !== 'dark' && theme !== 'light') {
      panel.setAttribute('data-theme', preferredColorScheme());
    }
    const appliedTheme = panel.getAttribute('data-theme');
    if (appliedTheme === 'dark' || appliedTheme === 'light') {
      host?.setAttribute('data-theme', appliedTheme);
    }
    if (!toolbarRowVisible()) insertToolbar?.hideTooltip();
    const decrease = panel.querySelector('[aria-label="Decrease font size"]');
    const increase = panel.querySelector('[aria-label="Increase font size"]');
    if (decrease instanceof HTMLButtonElement) {
      decrease.disabled = applied.fontSizePx <= MATH_PREVIEW_FONT_MIN;
    }
    if (increase instanceof HTMLButtonElement) {
      increase.disabled = applied.fontSizePx >= MATH_PREVIEW_FONT_MAX;
    }
    const glassButton = panel.querySelector('[aria-label="Liquid glass background"]');
    if (glassButton instanceof HTMLButtonElement) {
      glassButton.setAttribute('aria-pressed', applied.glass ? 'true' : 'false');
    }
    const toolbarButton = panel.querySelector('[aria-label="Math insert toolbar"]');
    if (toolbarButton instanceof HTMLButtonElement) {
      toolbarButton.setAttribute('aria-pressed', applied.toolbar ? 'true' : 'false');
    }
    panel.setAttribute('data-dock', gestureFloat ? 'float' : appliedLayout.dock);
    panel.setAttribute('data-minimized', appliedLayout.minimized ? 'true' : 'false');
    panel.setAttribute('data-source', source.kind);
    const pill = panel.querySelector('[data-preview-pill-label]');
    if (pill !== null) pill.textContent = source.kind === 'sent' ? 'Sent' : 'Math';
    if (appliedLayout.floatWidthPx !== null) panel.setAttribute('data-sized', '');
    else panel.removeAttribute('data-sized');
    for (const dock of ['float', 'left', 'right', 'bottom'] as const) {
      const button = panel.querySelector(`[data-dock-value='${dock}']`);
      if (button instanceof HTMLButtonElement) {
        button.setAttribute('aria-pressed', appliedLayout.dock === dock ? 'true' : 'false');
      }
    }
    const minimize = panel.querySelector('[aria-label="Minimize"]');
    if (minimize instanceof HTMLButtonElement) {
      minimize.setAttribute('aria-pressed', appliedLayout.minimized ? 'true' : 'false');
    }
  }

  function publishFont(fontSizePx: number): void {
    const next = clampPreviewFontSize(fontSizePx);
    if (next === applied.fontSizePx) return;
    publish({ fontSizePx: next });
  }

  function publish(patch: Partial<MathPreviewStyle>): void {
    const next: MathPreviewStyle = {
      fontSizePx:
        patch.fontSizePx === undefined
          ? applied.fontSizePx
          : clampPreviewFontSize(patch.fontSizePx),
      glass: patch.glass === undefined ? applied.glass : patch.glass,
      toolbar: patch.toolbar === undefined ? applied.toolbar : patch.toolbar,
    };
    const toolbarBefore = applied.toolbar;
    applied = next;
    if (applied.toolbar !== toolbarBefore) revealLayout();
    else syncChrome(composer);
    const requestId = ++styleRequest;
    const message: {
      type: 'preview/style';
      fontSizePx?: number;
      glass?: boolean;
      toolbar?: boolean;
    } = {
      type: 'preview/style',
    };
    if (patch.fontSizePx !== undefined) message.fontSizePx = next.fontSizePx;
    if (patch.glass !== undefined) message.glass = next.glass;
    if (patch.toolbar !== undefined) message.toolbar = next.toolbar;
    let pending: Promise<unknown>;
    try {
      pending = input.runtime.sendMessage(message);
    } catch {
      settleStyle(requestId, undefined);
      return;
    }
    void pending.then(
      (reply) => {
        settleStyle(requestId, reply);
      },
      () => {
        settleStyle(requestId, undefined);
      },
    );
  }

  function settleStyle(requestId: number, reply: unknown): void {
    if (retired || requestId !== styleRequest) return;
    const toolbarBefore = applied.toolbar;
    if (isStyleSaved(reply)) {
      confirmed = {
        fontSizePx: clampPreviewFontSize(reply.style.fontSizePx),
        glass: reply.style.glass,
        toolbar: reply.style.toolbar,
      };
      applied = confirmed;
      clearSaveError();
    } else {
      applied = confirmed;
      showSaveError();
    }
    if (applied.toolbar !== toolbarBefore) revealLayout();
    else syncChrome(composer);
  }

  function showSaveError(title = SAVE_ERROR_TITLE): void {
    if (headerEl === undefined) return;
    headerEl.setAttribute('data-save-error', '');
    headerEl.title = title;
    if (errorTimer !== undefined) clearTimeout(errorTimer);
    errorTimer = setTimeout(() => {
      errorTimer = undefined;
      if (headerEl === undefined) return;
      headerEl.removeAttribute('data-save-error');
      if (headerEl.title === title) headerEl.title = '';
    }, SAVE_ERROR_MS);
  }

  function clearSaveError(): void {
    if (errorTimer !== undefined) clearTimeout(errorTimer);
    errorTimer = undefined;
    if (headerEl === undefined) return;
    headerEl.removeAttribute('data-save-error');
    if (
      headerEl.title === SAVE_ERROR_TITLE ||
      headerEl.title === LAYOUT_ERROR_TITLE ||
      headerEl.title === INSERT_ERROR_TITLE
    ) {
      headerEl.title = '';
    }
  }

  function onDoubleClick(event: MouseEvent): void {
    if (eventElement(event.target)?.closest('button')) return;
    if (appliedLayout.dock !== 'float') return;
    dragged = undefined;
    pointer?.cancel();
    commitLayout({ ...appliedLayout, floatWidthPx: null, floatHeightPx: null });
  }

  function commitLayout(next: MathPreviewLayout): void {
    gestureCommitted = true;
    deferredWatch = undefined;
    gestureFloat = false;
    appliedLayout = next;
    syncChrome(composer);
    if (watching && composer !== null && composer.isConnected) readNow();
    else if (composer !== null && host !== undefined) place(composer, host);
    publishLayout();
  }

  function publishLayout(): void {
    const snapshot: MathPreviewLayout = { ...appliedLayout };
    deferredLayout = undefined;
    const requestId = ++layoutSeq;
    layoutRequest = requestId;
    const message = { type: 'preview/layout' as const, ...snapshot };
    let pending: Promise<unknown>;
    try {
      pending = input.runtime.sendMessage(message);
    } catch {
      settleLayout(requestId, undefined);
      return;
    }
    void pending.then(
      (reply) => {
        settleLayout(requestId, reply);
      },
      () => {
        settleLayout(requestId, undefined);
      },
    );
  }

  function settleLayout(requestId: number, reply: unknown): void {
    if (retired || requestId !== layoutRequest) return;
    if (layoutGesture) {
      deferredLayout = { id: requestId, reply };
      return;
    }
    layoutRequest = 0;
    applyLayoutReply(reply);
  }

  function applyDeferredLayout(): boolean {
    const pending = deferredLayout;
    deferredLayout = undefined;
    if (pending === undefined || pending.id !== layoutRequest) return false;
    layoutRequest = 0;
    applyLayoutReply(pending.reply);
    return true;
  }

  function applyLayoutReply(reply: unknown): void {
    const saved = isLayoutSaved(reply) ? readWatchedLayout({ layout: reply.layout }) : undefined;
    if (saved !== undefined) {
      confirmedLayout = saved;
      appliedLayout = saved;
      revealLayout();
      clearSaveError();
      return;
    }
    appliedLayout = { ...confirmedLayout };
    revealLayout();
    showSaveError(LAYOUT_ERROR_TITLE);
  }

  function revealLayout(): void {
    syncChrome(composer);
    if (watching && composer !== null && composer.isConnected) {
      readNow();
      return;
    }
    if (composer !== null && host !== undefined && host.isConnected) place(composer, host);
  }

  function showSegments(target: HTMLElement, segments: readonly MathSegment[]): void {
    ensureHost();
    const body = previewBody;
    if (body === undefined) return;
    const nodes: Node[] = [];
    for (const segment of segments) {
      if (segment.kind === 'text') {
        if (segment.source.length === 0) continue;
        const span = input.document.createElement('span');
        span.textContent = segment.source;
        nodes.push(span);
        continue;
      }
      const mathHost = input.document.createElement(
        segment.displayMode === 'block' ? 'div' : 'span',
      );
      nodes.push(mathHost);
      // Temml replaces `render` with a throwing stub in quirks mode.
      // renderMathInto catches that and shows the source text.
      renderMathInto(mathHost, {
        source: segment.source,
        tex: segment.body,
        displayMode: segment.displayMode,
      });
    }
    body.replaceChildren(...nodes);
    syncChrome(target);
    if (host !== undefined) place(target, host);
  }

  function readNow(): void {
    if (orphaned()) return;
    if (retired || !watching) return;
    if (composer === null || !composer.isConnected) {
      rebind();
      return;
    }
    if (source.kind === 'sent') {
      const pinned = source.element;
      if (!pinned.isConnected || input.sentLocator.findSentMessage(pinned) !== pinned) {
        unpin();
        return;
      }
      showText(composer, readComposerText(pinned), true);
      return;
    }
    showText(composer, readComposerText(composer), false);
  }

  function unpin(): void {
    source = { kind: 'composer' };
    readNow();
  }

  function docked(): boolean {
    return !gestureFloat && appliedLayout.dock !== 'float';
  }

  /**
   * A floating composer panel stays up for an empty or over-long composer while
   * the toolbar is on and the panel is not minimized. A minimized pill still hides.
   * A sent message stays visible in every dock.
   */
  function showText(target: HTMLElement, text: string, sent: boolean): void {
    const keepFloating = !sent && !docked() && applied.toolbar && !appliedLayout.minimized;
    if (text.length > MAX_COMPOSER_PREVIEW_CHARS) {
      if (sent || docked() || keepFloating) showNote(target, LONG_PREVIEW_NOTE);
      else hideHost();
      return;
    }
    const segments = splitMathSegments(text, { singleDollar: true });
    if (!segments.some((segment) => segment.kind === 'math')) {
      if (sent) showNote(target, SENT_EMPTY_NOTE);
      else if (docked() || keepFloating) showNote(target, EMPTY_PREVIEW_NOTE);
      else hideHost();
      return;
    }
    showSegments(target, segments);
  }

  function insertTemplate(id: string): void {
    const template = findMathTemplate(id);
    if (template === undefined) return;
    const target = composer;
    if (target === null || !target.isConnected) {
      showSaveError(INSERT_ERROR_TITLE);
      return;
    }
    const result = insertIntoComposer(target, template, {
      insertText(text) {
        return browserInsertText(text, target.ownerDocument);
      },
      moveSelection(direction, alter) {
        browserMoveSelection(direction, alter, target.ownerDocument);
      },
      savedRange: savedCaret,
    });
    if (!result.ok) showSaveError(INSERT_ERROR_TITLE);
  }

  function showNote(target: HTMLElement, note: string): void {
    ensureHost();
    const body = previewBody;
    if (body === undefined) return;
    body.replaceChildren();
    body.textContent = note;
    syncChrome(target);
    if (host !== undefined) place(target, host);
  }

  function scheduleRead(): void {
    clock.set(readNow, MATH_PREVIEW_DEBOUNCE_MS);
  }

  function toolbarRowVisible(): boolean {
    return applied.toolbar && !appliedLayout.minimized && source.kind !== 'sent';
  }

  function onComposerInput(): void {
    if (orphaned()) return;
    if (source.kind === 'sent') {
      unpin();
      return;
    }
    scheduleRead();
  }

  function attachComposer(found: HTMLElement): void {
    detachComposer();
    composer = found;
    found.addEventListener('input', onComposerInput);
    const observer = new MutationObserver(() => {
      if (orphaned()) return;
      scheduleRead();
    });
    composerObserver = observer;
    observer.observe(found, { childList: true, characterData: true, subtree: true });
    if (typeof ResizeObserver === 'function') {
      const resize = new ResizeObserver(() => {
        onPlace();
      });
      resizeObserver = resize;
      resize.observe(found);
    }
    scheduleRead();
  }

  function rebind(): void {
    const found = input.locator.findComposer(input.document);
    if (found !== null && found === composer && found.isConnected) {
      scheduleRead();
      return;
    }
    detachComposer();
    if (found === null || !found.isConnected) {
      hideHost();
      return;
    }
    attachComposer(found);
  }

  function ensureDocumentObserver(): void {
    if (documentObserver !== undefined) return;
    const root = input.document.documentElement;
    const observer = new MutationObserver(() => {
      if (orphaned()) return;
      if (!watching) return;
      if (source.kind === 'sent') {
        const pinned = source.element;
        if (!pinned.isConnected || input.sentLocator.findSentMessage(pinned) !== pinned) {
          unpin();
          return;
        }
      }
      if (composer !== null && composer.isConnected) return;
      rebind();
    });
    documentObserver = observer;
    observer.observe(root, { childList: true, subtree: true });
  }

  function listenForSelection(): void {
    if (listeningForSelection) return;
    input.document.addEventListener('selectionchange', onSelectionChange);
    listeningForSelection = true;
  }

  function unlistenForSelection(): void {
    if (!listeningForSelection) return;
    input.document.removeEventListener('selectionchange', onSelectionChange);
    listeningForSelection = false;
  }

  function onSelectionChange(): void {
    if (composer === null) return;
    const caret = readComposerCaret(composer);
    if (caret !== null) savedCaret = caret;
  }

  function listenForSent(): void {
    if (listeningForSent) return;
    input.document.addEventListener('click', onSentClick, true);
    listeningForSent = true;
  }

  function unlistenForSent(): void {
    if (!listeningForSent) return;
    input.document.removeEventListener('click', onSentClick, true);
    listeningForSent = false;
  }

  function onSentClick(event: Event): void {
    if (!watching || retired) return;
    if (!(event instanceof MouseEvent) || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const target = eventElement(event.target);
    if (target === null) return;
    if (target.closest('a, button, input, textarea, select, [contenteditable]') !== null) return;
    if (host !== undefined && (target === host || host.contains(target))) return;
    const selection = input.document.getSelection();
    if (selection !== null && !selection.isCollapsed) return;
    if (composer === null || !composer.isConnected) return;
    const message = input.sentLocator.findSentMessage(target);
    if (message === null) return;
    source = { kind: 'sent', element: message };
    readNow();
  }

  function begin(): void {
    watching = true;
    listenForSent();
    listenForSelection();
    ensureDocumentObserver();
    rebind();
  }

  function acceptWatchedStyle(reply: unknown): void {
    const style = readWatchedStyle(reply);
    if (style === undefined) return;
    confirmed = style;
    applied = style;
    syncChrome(composer);
  }

  async function refresh(): Promise<void> {
    if (orphaned()) return;
    const generation = ++watchGeneration;
    let reply: unknown;
    try {
      reply = await input.runtime.sendMessage({ type: 'preview/watch' });
    } catch {
      if (retired || generation !== watchGeneration) return;
      pause();
      return;
    }
    if (retired || generation !== watchGeneration) return;
    if (!isMathOn(reply)) {
      pause();
      return;
    }
    acceptWatchedStyle(reply);
    acceptWatchedLayout(reply);
    begin();
  }

  function acceptWatchedLayout(reply: unknown): void {
    if (layoutRequest !== 0) return;
    if (layoutGesture) {
      deferredWatch = reply;
      return;
    }
    const layout = readWatchedLayout(reply);
    if (layout === undefined) return;
    confirmedLayout = layout;
    appliedLayout = layout;
    syncChrome(composer);
    if (watching && composer !== null && composer.isConnected && host !== undefined) readNow();
  }

  function applyDeferredWatch(): void {
    if (retired || deferredWatch === undefined || layoutRequest !== 0 || layoutGesture) return;
    const reply = deferredWatch;
    deferredWatch = undefined;
    acceptWatchedLayout(reply);
  }

  function stop(): void {
    retired = true;
    watchGeneration += 1;
    styleRequest += 1;
    layoutSeq += 1;
    layoutRequest = 0;
    deferredLayout = undefined;
    input.runtime.onMessage.removeListener(onWatchChanged);
    pointer?.stop();
    pointer = undefined;
    if (errorTimer !== undefined) clearTimeout(errorTimer);
    errorTimer = undefined;
    pause();
    unlistenForPlace();
    insertToolbar?.destroy();
    insertToolbar = undefined;
    host?.remove();
    host = undefined;
    panelEl = undefined;
    previewBody = undefined;
    headerEl = undefined;
  }

  function syncRegion(target: HTMLElement): HTMLElement | null {
    const next = input.regionLocator.findChatRegion(target);
    if (next !== regionEl) {
      regionObserver?.disconnect();
      regionObserver = undefined;
      regionEl = next;
      if (next !== null && typeof ResizeObserver === 'function') {
        const resize = new ResizeObserver(() => {
          onPlace();
        });
        regionObserver = resize;
        resize.observe(next);
      }
    }
    return regionEl !== null && regionEl.isConnected ? regionEl : null;
  }

  function regionRect(region: HTMLElement | null): PanelRect | null {
    if (region === null) return null;
    const rect = region.getBoundingClientRect();
    return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
  }

  function showDrop(drop: DropZone | null): void {
    if (drop === null) {
      hideDrop();
      return;
    }
    const element = dropEl ?? input.document.createElement('div');
    element.setAttribute(DROP_ATTRIBUTE, '');
    element.setAttribute('aria-hidden', 'true');
    element.style.position = 'fixed';
    element.style.left = px(drop.rect.left);
    element.style.top = px(drop.rect.top);
    element.style.width = px(drop.rect.width);
    element.style.height = px(drop.rect.height);
    element.style.background = 'rgba(37, 99, 235, 0.18)';
    element.style.zIndex = '2147483645';
    element.style.pointerEvents = 'none';
    dropEl = element;
    if (!element.isConnected) input.document.body.append(element);
  }

  function hideDrop(): void {
    dropEl?.remove();
    dropEl = undefined;
  }

  function place(target: HTMLElement, panelHost: HTMLElement): void {
    const region = syncRegion(target);
    const viewport =
      view === null
        ? { width: 0, height: 0 }
        : { width: view.innerWidth, height: view.innerHeight };
    panelHost.style.position = 'fixed';
    panelHost.style.zIndex = '2147483646';
    const dock = gestureFloat ? 'float' : appliedLayout.dock;
    if (dock !== 'float') {
      const placed = placeDockedPanel({
        dock,
        minimized: appliedLayout.minimized,
        region: regionRect(region),
        viewport,
        sideWidthPx: appliedLayout.sideWidthPx,
        bottomHeightPx: appliedLayout.bottomHeightPx,
      });
      panelHost.style.left = px(placed.rect.left);
      panelHost.style.top = px(placed.rect.top);
      panelHost.style.width = px(placed.rect.width);
      panelHost.style.height = px(placed.rect.height);
      if (placed.squeeze !== null && region !== null) {
        const chrome = input.chromeLocator?.findChatChrome(target, region) ?? null;
        applyDockSqueeze(region, placed.squeeze.edge, placed.squeeze.sizePx, chrome);
      } else {
        clearDockSqueeze(input.document);
      }
      return;
    }
    clearDockSqueeze(input.document);
    const rect = target.getBoundingClientRect();
    if (appliedLayout.floatWidthPx !== null && appliedLayout.floatHeightPx !== null) {
      if (appliedLayout.minimized) panelHost.style.height = '';
      const placed = placeFloatingPanel({
        viewport,
        composer: { left: rect.left, top: rect.top, width: rect.width },
        floatWidthPx: appliedLayout.floatWidthPx,
        floatHeightPx: appliedLayout.floatHeightPx,
        dragged: dragged ?? null,
        contentHeightPx: panelHost.offsetHeight,
        minimized: appliedLayout.minimized,
      });
      if (dragged !== undefined) dragged = { left: placed.left, top: placed.top };
      panelHost.style.left = px(placed.left);
      panelHost.style.top = px(placed.top);
      panelHost.style.width = px(placed.width);
      panelHost.style.height = appliedLayout.minimized ? '' : px(placed.height);
      return;
    }
    panelHost.style.width = px(rect.width);
    panelHost.style.height = '';
    if (dragged !== undefined) {
      const next = clampToViewport(dragged.left, dragged.top, panelHost);
      dragged = next;
      panelHost.style.left = px(next.left);
      panelHost.style.top = px(next.top);
      return;
    }
    panelHost.style.left = px(rect.left);
    const top = rect.top - panelHost.offsetHeight;
    panelHost.style.top = px(top < 0 ? 0 : top);
  }

  function clampToViewport(left: number, top: number, panelHost: HTMLElement): DragPoint {
    if (view === null) return { left, top };
    const maxLeft = Math.max(0, view.innerWidth - panelHost.offsetWidth);
    const maxTop = Math.max(0, view.innerHeight - panelHost.offsetHeight);
    return {
      left: Math.min(maxLeft, Math.max(0, left)),
      top: Math.min(maxTop, Math.max(0, top)),
    };
  }

  input.runtime.onMessage.addListener(onWatchChanged);
  slot[input.key] = { stop } satisfies MathPreviewSlot;
  void refresh();
}

function timeoutClock(): MathPreviewClock {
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

function eventElement(target: EventTarget | null): Element | null {
  if (target instanceof Element) return target;
  if (target instanceof Node) return target.parentElement;
  return null;
}

function px(value: number): string {
  return `${String(value)}px`;
}

function extensionAlive(isAlive: (() => boolean) | undefined): boolean {
  if (isAlive === undefined) return true;
  try {
    return isAlive();
  } catch {
    return false;
  }
}

function isSlot(value: unknown): value is MathPreviewSlot {
  return (
    typeof value === 'object' &&
    value !== null &&
    'stop' in value &&
    typeof value.stop === 'function'
  );
}

function isWatchChanged(message: unknown): boolean {
  return isRecord(message) && message.type === 'capture/watch-changed';
}

function isMathOn(reply: unknown): boolean {
  return isRecord(reply) && reply.mathPreview === true;
}

function readWatchedStyle(reply: unknown): MathPreviewStyle | undefined {
  if (!isRecord(reply)) return undefined;
  const style: unknown = reply.style;
  if (!isRecord(style)) return undefined;
  if (typeof style.fontSizePx !== 'number' || !Number.isFinite(style.fontSizePx)) return undefined;
  if (typeof style.glass !== 'boolean' || typeof style.toolbar !== 'boolean') return undefined;
  return {
    fontSizePx: clampPreviewFontSize(style.fontSizePx),
    glass: style.glass,
    toolbar: style.toolbar,
  };
}

function readWatchedLayout(reply: unknown): MathPreviewLayout | undefined {
  if (!isRecord(reply)) return undefined;
  const layout: unknown = reply.layout;
  if (!isRecord(layout)) return undefined;
  if (!isMathPreviewDock(layout.dock) || typeof layout.minimized !== 'boolean') return undefined;
  if (!isFiniteNumber(layout.sideWidthPx) || !isFiniteNumber(layout.bottomHeightPx))
    return undefined;
  const width = layout.floatWidthPx;
  const height = layout.floatHeightPx;
  const widthOk = width === null || isFiniteNumber(width);
  const heightOk = height === null || isFiniteNumber(height);
  if (!widthOk || !heightOk || (width === null) !== (height === null)) return undefined;
  return {
    dock: layout.dock,
    minimized: layout.minimized,
    sideWidthPx: clampPreviewSideWidth(layout.sideWidthPx),
    bottomHeightPx: clampPreviewBottomHeight(layout.bottomHeightPx),
    floatWidthPx: width === null ? null : clampPreviewFloatWidth(width),
    floatHeightPx: height === null ? null : clampPreviewFloatHeight(height),
  };
}

function isLayoutSaved(reply: unknown): reply is { ok: true; layout: unknown } {
  return isRecord(reply) && reply.ok === true && 'layout' in reply;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isStyleSaved(
  reply: unknown,
): reply is { ok: true; style: { fontSizePx: number; glass: boolean; toolbar: boolean } } {
  if (!isRecord(reply) || reply.ok !== true) return false;
  const style: unknown = reply.style;
  if (!isRecord(style)) return false;
  return (
    typeof style.fontSizePx === 'number' &&
    Number.isFinite(style.fontSizePx) &&
    typeof style.glass === 'boolean' &&
    typeof style.toolbar === 'boolean'
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
