// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import {
  applyDockSqueeze,
  clearDockSqueeze,
  DOCK_ATTRIBUTE,
  DOCK_BASE_VAR,
  DOCK_SIZE_VAR,
  DOCK_SQUEEZE_CSS,
  DOCK_STYLE_ATTRIBUTE,
} from '../../../src/capture/math-preview/dock-squeeze.ts';

function region(padding: string): HTMLElement {
  const element = document.createElement('main');
  element.style.paddingLeft = padding;
  element.style.paddingRight = '8px';
  element.style.paddingBottom = '4px';
  document.body.append(element);
  return element;
}

describe('dock squeeze', () => {
  afterEach(() => {
    clearDockSqueeze(document);
    document.body.replaceChildren();
  });

  it('adds the region padding to the dock size and keeps that base when the size changes', () => {
    const element = region('12px');
    applyDockSqueeze(element, 'left', 360);
    expect(element.getAttribute(DOCK_ATTRIBUTE)).toBe('left');
    expect(element.style.getPropertyValue(DOCK_BASE_VAR)).toBe('12px');
    expect(element.style.getPropertyValue(DOCK_SIZE_VAR)).toBe('360px');
    expect(document.querySelector(`style[${DOCK_STYLE_ATTRIBUTE}]`)?.textContent).toBe(
      DOCK_SQUEEZE_CSS,
    );
    expect(DOCK_SQUEEZE_CSS).toContain(
      '[data-total-recall-dock=left]{padding-left:calc(var(--total-recall-dock-base) + var(--total-recall-dock-size))!important;box-sizing:border-box!important}',
    );
    expect(DOCK_SQUEEZE_CSS).toContain(
      '[data-total-recall-dock=right]{padding-right:calc(var(--total-recall-dock-base) + var(--total-recall-dock-size))!important;box-sizing:border-box!important}',
    );
    expect(DOCK_SQUEEZE_CSS).toContain(
      '[data-total-recall-dock=bottom]{padding-bottom:calc(var(--total-recall-dock-base) + var(--total-recall-dock-size))!important;box-sizing:border-box!important}',
    );

    applyDockSqueeze(element, 'left', 32);
    expect(element.style.getPropertyValue(DOCK_BASE_VAR)).toBe('12px');
    expect(element.style.getPropertyValue(DOCK_SIZE_VAR)).toBe('32px');
    expect(document.querySelectorAll(`style[${DOCK_STYLE_ATTRIBUTE}]`)).toHaveLength(1);
  });

  it('moves the attribute to a replacement region and removes a stale squeeze', () => {
    const first = region('10px');
    const stale = document.createElement('style');
    stale.setAttribute(DOCK_STYLE_ATTRIBUTE, '');
    document.head.append(stale);
    applyDockSqueeze(first, 'right', 300);
    expect(stale.textContent).toBe(DOCK_SQUEEZE_CSS);

    const second = region('6px');
    applyDockSqueeze(second, 'bottom', 36.4);
    expect(first.hasAttribute(DOCK_ATTRIBUTE)).toBe(false);
    expect(first.style.getPropertyValue(DOCK_BASE_VAR)).toBe('');
    expect(second.getAttribute(DOCK_ATTRIBUTE)).toBe('bottom');
    expect(second.style.getPropertyValue(DOCK_BASE_VAR)).toBe('4px');
    expect(second.style.getPropertyValue(DOCK_SIZE_VAR)).toBe('36px');

    clearDockSqueeze(document);
    expect(document.querySelector(`[${DOCK_ATTRIBUTE}]`)).toBeNull();
    expect(document.querySelector(`style[${DOCK_STYLE_ATTRIBUTE}]`)).toBeNull();
    expect(second.style.getPropertyValue(DOCK_SIZE_VAR)).toBe('');
  });

  it('keeps each side base when the same region changes edge', () => {
    const element = region('12px');
    applyDockSqueeze(element, 'left', 360);
    applyDockSqueeze(element, 'right', 300);
    expect(element.getAttribute(DOCK_ATTRIBUTE)).toBe('right');
    expect(element.style.getPropertyValue(DOCK_BASE_VAR)).toBe('8px');
    applyDockSqueeze(element, 'bottom', 200);
    expect(element.style.getPropertyValue(DOCK_BASE_VAR)).toBe('4px');
    applyDockSqueeze(element, 'left', 240);
    expect(element.style.getPropertyValue(DOCK_BASE_VAR)).toBe('12px');
  });

  it('reads padding after clearing an orphaned dock attribute on the same element', () => {
    const element = region('16px');
    element.setAttribute(DOCK_ATTRIBUTE, 'left');
    element.style.setProperty(DOCK_BASE_VAR, '1px');
    element.style.setProperty(DOCK_SIZE_VAR, '999px');
    applyDockSqueeze(element, 'left', 240);
    expect(element.style.getPropertyValue(DOCK_BASE_VAR)).toBe('16px');
    expect(element.style.getPropertyValue(DOCK_SIZE_VAR)).toBe('240px');
  });

  it('stamps a side dock on the title bar using that bar’s own padding', () => {
    const element = region('12px');
    const bar = titleBar();
    applyDockSqueeze(element, 'right', 300, bar);
    expect(element.getAttribute(DOCK_ATTRIBUTE)).toBe('right');
    expect(bar.getAttribute(DOCK_ATTRIBUTE)).toBe('right');
    expect(bar.style.getPropertyValue(DOCK_BASE_VAR)).toBe('7px');
    expect(bar.style.getPropertyValue(DOCK_SIZE_VAR)).toBe('300px');

    applyDockSqueeze(element, 'left', 360, bar);
    expect(bar.getAttribute(DOCK_ATTRIBUTE)).toBe('left');
    expect(bar.style.getPropertyValue(DOCK_BASE_VAR)).toBe('2px');
    expect(bar.style.getPropertyValue(DOCK_SIZE_VAR)).toBe('360px');
  });

  it('clears the title bar on a bottom dock and on clearDockSqueeze', () => {
    const element = region('12px');
    const bar = titleBar();
    applyDockSqueeze(element, 'right', 300, bar);
    expect(bar.getAttribute(DOCK_ATTRIBUTE)).toBe('right');
    applyDockSqueeze(element, 'bottom', 200, bar);
    expect(element.getAttribute(DOCK_ATTRIBUTE)).toBe('bottom');
    expect(bar.hasAttribute(DOCK_ATTRIBUTE)).toBe(false);
    expect(bar.style.getPropertyValue(DOCK_BASE_VAR)).toBe('');
    expect(bar.style.getPropertyValue(DOCK_SIZE_VAR)).toBe('');

    applyDockSqueeze(element, 'left', 240, bar);
    clearDockSqueeze(document);
    expect(bar.hasAttribute(DOCK_ATTRIBUTE)).toBe(false);
    expect(bar.style.getPropertyValue(DOCK_SIZE_VAR)).toBe('');
    expect(document.querySelector(`[${DOCK_ATTRIBUTE}]`)).toBeNull();
  });

  it('clears the previous title bar when a new one is stamped', () => {
    const element = region('12px');
    const first = titleBar();
    const second = titleBar();
    second.style.paddingRight = '11px';
    applyDockSqueeze(element, 'right', 300, first);
    applyDockSqueeze(element, 'right', 280, second);
    expect(first.hasAttribute(DOCK_ATTRIBUTE)).toBe(false);
    expect(first.style.getPropertyValue(DOCK_SIZE_VAR)).toBe('');
    expect(second.getAttribute(DOCK_ATTRIBUTE)).toBe('right');
    expect(second.style.getPropertyValue(DOCK_BASE_VAR)).toBe('11px');
    expect(second.style.getPropertyValue(DOCK_SIZE_VAR)).toBe('280px');
  });

  it('does not stamp a title bar that contains the region', () => {
    const element = region('12px');
    const bar = titleBar();
    bar.append(element);
    applyDockSqueeze(element, 'right', 300, bar);
    expect(element.getAttribute(DOCK_ATTRIBUTE)).toBe('right');
    expect(bar.hasAttribute(DOCK_ATTRIBUTE)).toBe(false);
  });

  it('does not stamp an in-flow title bar inside the region', () => {
    const element = region('12px');
    const bar = titleBar();
    element.append(bar);
    applyDockSqueeze(element, 'right', 300, bar);
    expect(element.getAttribute(DOCK_ATTRIBUTE)).toBe('right');
    expect(bar.hasAttribute(DOCK_ATTRIBUTE)).toBe(false);
  });

  it('stamps a title bar inside the region when it is taken out of flow', () => {
    const element = region('12px');
    const absolute = titleBar();
    absolute.style.position = 'absolute';
    element.append(absolute);
    applyDockSqueeze(element, 'right', 300, absolute);
    expect(absolute.getAttribute(DOCK_ATTRIBUTE)).toBe('right');
    expect(absolute.style.getPropertyValue(DOCK_BASE_VAR)).toBe('7px');

    const fixed = document.createElement('header');
    fixed.style.position = 'fixed';
    const nested = titleBar();
    nested.style.paddingRight = '4px';
    fixed.append(nested);
    element.append(fixed);
    applyDockSqueeze(element, 'left', 32, nested);
    expect(absolute.hasAttribute(DOCK_ATTRIBUTE)).toBe(false);
    expect(nested.getAttribute(DOCK_ATTRIBUTE)).toBe('left');
    expect(nested.style.getPropertyValue(DOCK_BASE_VAR)).toBe('2px');
    expect(nested.style.getPropertyValue(DOCK_SIZE_VAR)).toBe('32px');
  });

  it('clears a detached title bar that an earlier stamp left behind', () => {
    const element = region('12px');
    const bar = titleBar();
    applyDockSqueeze(element, 'right', 300, bar);
    expect(bar.getAttribute(DOCK_ATTRIBUTE)).toBe('right');
    bar.remove();
    applyDockSqueeze(element, 'right', 300, null);
    expect(bar.hasAttribute(DOCK_ATTRIBUTE)).toBe(false);
    expect(bar.style.getPropertyValue(DOCK_SIZE_VAR)).toBe('');
  });
});

function titleBar(): HTMLElement {
  const bar = document.createElement('header');
  bar.style.paddingLeft = '2px';
  bar.style.paddingRight = '7px';
  bar.style.paddingBottom = '1px';
  document.body.append(bar);
  return bar;
}
