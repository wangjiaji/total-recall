import type { DockEdge } from './panel-geometry.ts';

export const DOCK_ATTRIBUTE = 'data-total-recall-dock';
export const DOCK_STYLE_ATTRIBUTE = 'data-total-recall-dock-style';
export const DOCK_BASE_VAR = '--total-recall-dock-base';
export const DOCK_SIZE_VAR = '--total-recall-dock-size';

/** One rule per edge. The base variable is the region's own padding on that side. */
export const DOCK_SQUEEZE_CSS = [
  '[data-total-recall-dock=left]{padding-left:calc(var(--total-recall-dock-base) + var(--total-recall-dock-size))!important;box-sizing:border-box!important}',
  '[data-total-recall-dock=right]{padding-right:calc(var(--total-recall-dock-base) + var(--total-recall-dock-size))!important;box-sizing:border-box!important}',
  '[data-total-recall-dock=bottom]{padding-bottom:calc(var(--total-recall-dock-base) + var(--total-recall-dock-size))!important;box-sizing:border-box!important}',
].join('');

const bases = new WeakMap<HTMLElement, Record<DockEdge, string>>();
/** The title bar last stamped in a document, so a detached bar can still be cleared. */
const activeChrome = new WeakMap<Document, HTMLElement>();

function paddingLength(value: string): string {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? `${String(parsed)}px` : '0px';
}

function captureBase(region: HTMLElement): Record<DockEdge, string> {
  const cached = bases.get(region);
  if (cached) return cached;
  if (region.hasAttribute(DOCK_ATTRIBUTE)) region.removeAttribute(DOCK_ATTRIBUTE);
  const view = region.ownerDocument.defaultView;
  const style = view?.getComputedStyle(region);
  const captured = {
    left: paddingLength(style?.paddingLeft ?? ''),
    right: paddingLength(style?.paddingRight ?? ''),
    bottom: paddingLength(style?.paddingBottom ?? ''),
  };
  bases.set(region, captured);
  return captured;
}

function clearElement(node: Element): void {
  node.removeAttribute(DOCK_ATTRIBUTE);
  const view = node.ownerDocument.defaultView;
  const htmlElement = view?.HTMLElement ?? HTMLElement;
  if (node instanceof htmlElement) {
    node.style.removeProperty(DOCK_BASE_VAR);
    node.style.removeProperty(DOCK_SIZE_VAR);
    bases.delete(node);
  }
}

function ensureStyle(document: Document): void {
  const existing = document.querySelectorAll(`style[${DOCK_STYLE_ATTRIBUTE}]`);
  const first = existing[0];
  if (first !== undefined) {
    if (first.textContent !== DOCK_SQUEEZE_CSS) first.textContent = DOCK_SQUEEZE_CSS;
    if (first.parentNode !== document.head) document.head.append(first);
    for (const extra of existing) {
      if (extra !== first) extra.remove();
    }
    return;
  }
  const style = document.createElement('style');
  style.setAttribute(DOCK_STYLE_ATTRIBUTE, '');
  style.textContent = DOCK_SQUEEZE_CSS;
  document.head.append(style);
}

function takenOutOfFlow(element: HTMLElement): boolean {
  const position = element.ownerDocument.defaultView?.getComputedStyle(element).position ?? '';
  return position === 'absolute' || position === 'fixed';
}

/**
 * A left or right dock insets the title bar. A bar that contains the region
 * would shrink the region a second time. An in-flow bar inside the region
 * already moves with the region's padding.
 */
function shouldStampChrome(region: HTMLElement, chrome: HTMLElement, edge: DockEdge): boolean {
  if (edge !== 'left' && edge !== 'right') return false;
  if (!chrome.isConnected || chrome === region || chrome.contains(region)) return false;
  if (!region.contains(chrome)) return true;
  let node: HTMLElement | null = chrome;
  while (node !== null && node !== region) {
    if (takenOutOfFlow(node)) return true;
    node = node.parentElement;
  }
  return false;
}

function stamp(element: HTMLElement, edge: DockEdge, size: number): void {
  const base = captureBase(element);
  element.setAttribute(DOCK_ATTRIBUTE, edge);
  element.style.setProperty(DOCK_BASE_VAR, base[edge]);
  element.style.setProperty(DOCK_SIZE_VAR, `${String(size)}px`);
}

/** Removes a dock squeeze, including one left by an orphaned isolated world. */
export function clearDockSqueeze(document: Document): void {
  for (const node of document.querySelectorAll(`style[${DOCK_STYLE_ATTRIBUTE}]`)) node.remove();
  for (const node of document.querySelectorAll(`[${DOCK_ATTRIBUTE}]`)) clearElement(node);
  const chrome = activeChrome.get(document);
  if (chrome !== undefined) {
    clearElement(chrome);
    activeChrome.delete(document);
  }
}

/**
 * Squeezes `region` by `sizePx` on `edge`. The base padding is read before the
 * attribute is set, then reused for later size changes on the same element.
 * On left or right, `chrome` receives the same inset when padding it moves the
 * title bar and does not shrink `region` again.
 */
export function applyDockSqueeze(
  region: HTMLElement,
  edge: DockEdge,
  sizePx: number,
  chrome: HTMLElement | null = null,
): void {
  const document = region.ownerDocument;
  ensureStyle(document);
  const stamped = chrome !== null && shouldStampChrome(region, chrome, edge) ? chrome : null;
  const previous = activeChrome.get(document);
  if (previous !== undefined && previous !== region && previous !== stamped) clearElement(previous);
  if (stamped === null) activeChrome.delete(document);
  else activeChrome.set(document, stamped);
  for (const node of document.querySelectorAll(`[${DOCK_ATTRIBUTE}]`)) {
    if (node !== region && node !== stamped) clearElement(node);
  }
  const size = Number.isFinite(sizePx) ? Math.max(0, Math.round(sizePx)) : 0;
  stamp(region, edge, size);
  if (stamped !== null) stamp(stamped, edge, size);
}
