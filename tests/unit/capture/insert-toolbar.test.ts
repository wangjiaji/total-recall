// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import {
  createInsertToolbar,
  type InsertToolbar,
} from '../../../src/capture/math-preview/insert-toolbar.ts';
import { PANEL_LAYOUT } from '../../../src/capture/math-preview/preview-styles.ts';
import type { MathTemplateGroup } from '../../../src/domain/math-templates.ts';

const groups: readonly MathTemplateGroup[] = [
  {
    id: 'one',
    label: '<b>One</b>',
    icon: 'a',
    templates: [
      { id: 'alpha-btn', label: '<b>Alpha</b>', icon: 'a', body: 'a', display: false },
      { id: 'beta-btn', label: 'Beta', icon: 'b', body: 'b', display: false },
    ],
  },
  {
    id: 'two',
    label: 'Two',
    icon: '\\frac{',
    templates: [{ id: 'broken', label: 'Broken', icon: '\\frac{', body: 'x', display: false }],
  },
];

const mounted: InsertToolbar[] = [];

function mount(onInsert: (id: string) => void = () => undefined): HTMLElement {
  const toolbar = createInsertToolbar(document, { groups, onInsert });
  mounted.push(toolbar);
  document.body.append(toolbar.element, toolbar.tooltip);
  return toolbar.element;
}

afterEach(() => {
  for (const toolbar of mounted) toolbar.destroy();
  mounted.length = 0;
  document.body.replaceChildren();
});

function tabs(root: ParentNode): HTMLButtonElement[] {
  return [...root.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
}

describe('createInsertToolbar', () => {
  it('switches groups and inserts the clicked template', () => {
    const inserted: string[] = [];
    const root = mount((id) => inserted.push(id));
    const [first, second] = tabs(root);
    expect(first?.getAttribute('aria-selected')).toBe('true');
    expect(second?.getAttribute('aria-selected')).toBe('false');
    expect(root.querySelector('[aria-label="Beta"]')).not.toBeNull();
    second?.click();
    expect(second?.getAttribute('aria-selected')).toBe('true');
    expect(first?.getAttribute('aria-selected')).toBe('false');
    expect(root.querySelector('[aria-label="Broken"]')?.textContent).toBe('Broken');
    expect(root.querySelector('[data-math-state="unrendered"]')).toBeNull();
    first?.click();
    root.querySelector<HTMLButtonElement>('[aria-label="<b>Alpha</b>"]')?.click();
    expect(inserted).toEqual(['alpha-btn']);
  });

  it('cancels mousedown on a tab, a button, and the row', () => {
    const root = mount();
    for (const target of [
      tabs(root)[0],
      root.querySelector('[aria-label="<b>Alpha</b>"]'),
      root.querySelector('[data-insert-buttons]'),
    ]) {
      const event = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
      target?.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    }
  });

  it('moves a roving tabindex with the arrow keys, Home, and End', () => {
    const root = mount();
    const [first, second] = tabs(root);
    first?.focus();
    first?.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    expect(document.activeElement).toBe(second);
    expect(second?.tabIndex).toBe(0);
    expect(first?.tabIndex).toBe(-1);
    second?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    expect(document.activeElement).toBe(first);
    const alpha = root.querySelector<HTMLButtonElement>('[aria-label="<b>Alpha</b>"]');
    const beta = root.querySelector<HTMLButtonElement>('[aria-label="Beta"]');
    alpha?.focus();
    alpha?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(document.activeElement).toBe(beta);
    expect(beta?.tabIndex).toBe(0);
    expect(alpha?.tabIndex).toBe(-1);
    beta?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    expect(document.activeElement).toBe(alpha);
  });

  it('activates the focused button with Enter and shows a text-only tooltip', () => {
    const inserted: string[] = [];
    const root = mount((id) => inserted.push(id));
    const alpha = root.querySelector<HTMLButtonElement>('[aria-label="<b>Alpha</b>"]');
    alpha?.focus();
    alpha?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(inserted).toEqual(['alpha-btn']);
    const tip = document.querySelector<HTMLElement>('[data-insert-tip]');
    expect(tip?.parentElement).toBe(document.body);
    expect(root.contains(tip)).toBe(false);
    expect(tip?.hidden).toBe(false);
    expect(tip?.querySelector('b')).toBeNull();
    expect(tip?.textContent).toContain('<b>Alpha</b>');
    expect(tip?.querySelector('code')?.textContent).toContain('$a$');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(tip?.hidden).toBe(true);
    alpha?.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
    expect(tip?.hidden).toBe(false);
    document.dispatchEvent(new Event('scroll'));
    expect(tip?.hidden).toBe(true);
    alpha?.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
    expect(tip?.hidden).toBe(false);
    root.querySelector('[data-insert-tabs]')?.dispatchEvent(new Event('scroll'));
    expect(tip?.hidden).toBe(true);
    alpha?.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
    expect(tip?.hidden).toBe(false);
    alpha?.dispatchEvent(new FocusEvent('blur'));
    expect(tip?.hidden).toBe(true);
  });
});

describe('insert toolbar css', () => {
  it('hides the row when minimized, sent, or turned off, and fixes the tooltip', () => {
    expect(PANEL_LAYOUT).toContain(
      "[data-preview-panel][data-minimized='true'] [data-insert-toolbar]",
    );
    expect(PANEL_LAYOUT).toContain(
      "[data-preview-panel][data-source='sent'] [data-insert-toolbar]",
    );
    expect(PANEL_LAYOUT).toContain(
      "[data-preview-panel][data-toolbar='false'] [data-insert-toolbar]",
    );
    expect(PANEL_LAYOUT).toContain('[data-insert-tip]');
    expect(PANEL_LAYOUT).toContain('position: fixed');
    expect(PANEL_LAYOUT).toContain('overflow-x: auto');
    const headerStart = PANEL_LAYOUT.indexOf('[data-preview-header] {');
    const gripStart = PANEL_LAYOUT.indexOf('[data-preview-grip]');
    expect(PANEL_LAYOUT.slice(headerStart, gripStart)).toContain('flex-wrap: wrap');
  });
});
