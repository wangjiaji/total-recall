/**
 * Finds the provider composer for a local math preview. Separate from
 * TranscriptProbe so the preview script does not pull in auto-capture.
 */
export interface ComposerLocator {
  findComposer(document: Document): HTMLElement | null;
}

/**
 * The chat column that contains the composer. Walks up from the composer so
 * a sidebar sibling is never chosen.
 */
export interface ChatRegionLocator {
  findChatRegion(composer: HTMLElement): HTMLElement | null;
}

/**
 * The conversation title bar. A sibling bar is not an ancestor of the
 * composer, so this searches a bounded ancestor instead of `closest`.
 */
export interface ChatChromeLocator {
  findChatChrome(composer: HTMLElement, region: HTMLElement | null): HTMLElement | null;
}

/**
 * The text element of a visible, non-editing sent user message. The preview
 * reads it with `readComposerText` (`innerText`), which skips `hidden` and
 * `script` content but includes `aria-hidden` and visually hidden text, so
 * this must be the narrowest text element and not the turn container.
 */
export interface SentMessageLocator {
  /** The text element of the visible, non-editing sent user message containing `target`, or null. */
  findSentMessage(target: Element): HTMLElement | null;
}

function closestRegion(composer: HTMLElement, selector: string): HTMLElement | null {
  const region = composer.closest(selector);
  return region instanceof HTMLElement ? region : null;
}

export function chatRegion(selector: string): ChatRegionLocator['findChatRegion'] {
  return (composer) => closestRegion(composer, selector);
}

const SIDEBAR = 'nav, aside, [data-testid="sidebar"]';

/**
 * The title bar inside the region's parent, or inside `scopeSelector` when
 * the region is missing. Skips the sidebar and the region itself.
 */
export function chatChrome(
  scopeSelector: string,
  chromeSelector: string,
): ChatChromeLocator['findChatChrome'] {
  return (composer, region) => {
    const parent = region?.parentElement;
    const scope = parent instanceof HTMLElement ? parent : composer.closest(scopeSelector);
    if (!(scope instanceof Element)) return null;
    for (const node of scope.querySelectorAll(chromeSelector)) {
      if (!(node instanceof HTMLElement)) continue;
      if (node === region) continue;
      if (node.closest(SIDEBAR) !== null) continue;
      return node;
    }
    return null;
  };
}

/** The element's own text. A textarea uses `value`; anything else uses `innerText`. */
export function readComposerText(element: HTMLElement): string {
  if (element instanceof HTMLTextAreaElement) return element.value;
  return element.innerText;
}

/** True when `element` is, or contains, a textarea or `contenteditable="true"` control. */
export function containsEditable(element: Element): boolean {
  if (element.matches('textarea, [contenteditable="true"]')) return true;
  return element.querySelector('textarea, [contenteditable="true"]') !== null;
}

/** The element when it is a textarea or `contenteditable="true"`. */
export function asEditable(element: Element | null): HTMLElement | null {
  if (element instanceof HTMLTextAreaElement) return element;
  if (element instanceof HTMLElement && element.getAttribute('contenteditable') === 'true') {
    return element;
  }
  return null;
}
