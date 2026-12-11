import {
  expandTemplate,
  type MathTemplate,
  type MathTemplateGroup,
} from '../../domain/math-templates.ts';
import { renderMathInto } from '../../render/render-math.ts';

export interface InsertToolbar {
  element: HTMLElement;
  /** Outside the panel so glass `backdrop-filter` cannot clip this fixed tip. */
  tooltip: HTMLElement;
  hideTooltip: () => void;
  destroy: () => void;
}

/**
 * Tabbed math-insert controls. The active tab stays in memory.
 * `mousedown` is cancelled on the whole row so the composer keeps its selection.
 */
export function createInsertToolbar(
  document: Document,
  options: {
    groups: readonly MathTemplateGroup[];
    onInsert: (id: string) => void;
  },
): InsertToolbar {
  const root = document.createElement('div');
  root.setAttribute('data-insert-toolbar', '');
  const tablist = document.createElement('div');
  tablist.setAttribute('role', 'tablist');
  tablist.setAttribute('data-insert-tabs', '');
  const panel = document.createElement('div');
  panel.id = `tr-insert-panel-${String(toolbarId)}`;
  panel.setAttribute('role', 'tabpanel');
  const buttons = document.createElement('div');
  buttons.setAttribute('role', 'toolbar');
  buttons.setAttribute('data-insert-buttons', '');
  panel.append(buttons);
  const tip = document.createElement('div');
  tip.setAttribute('data-insert-tip', '');
  tip.hidden = true;
  toolbarId += 1;

  const tabs: HTMLButtonElement[] = [];
  const rows = new Map<string, HTMLButtonElement[]>();
  let active = 0;
  let destroyed = false;

  const hideTip = (): void => {
    tip.hidden = true;
    tip.replaceChildren();
  };
  const onScroll = (): void => {
    hideTip();
  };
  const onEscape = (event: Event): void => {
    if (!(event instanceof KeyboardEvent) || event.key !== 'Escape') return;
    hideTip();
  };
  document.addEventListener('scroll', onScroll, true);
  document.addEventListener('keydown', onEscape);
  tablist.addEventListener('scroll', hideTip);
  buttons.addEventListener('scroll', hideTip);
  root.addEventListener('mousedown', (event) => {
    event.preventDefault();
  });

  options.groups.forEach((group, index) => {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.id = `${panel.id}-tab-${group.id}`;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', panel.id);
    tab.setAttribute('aria-label', group.label);
    tab.setAttribute('aria-selected', index === 0 ? 'true' : 'false');
    tab.tabIndex = index === 0 ? 0 : -1;
    paintIcon(document, tab, group.icon, group.label);
    tab.addEventListener('click', () => {
      showGroup(index);
    });
    tab.addEventListener('keydown', (event) => {
      if (activateKey(event)) return;
      const next = stepIndex(index, options.groups.length, event.key);
      if (next === undefined) return;
      event.preventDefault();
      showGroup(next);
      tabs[next]?.focus();
    });
    bindTip(
      tab,
      () => {
        showTip(document, tip, tab, group.label, undefined, undefined);
      },
      hideTip,
    );
    tabs.push(tab);
    tablist.append(tab);
  });

  const showGroup = (index: number): void => {
    const group = options.groups[index];
    if (group === undefined) return;
    hideTip();
    active = index;
    tabs.forEach((tab, tabIndex) => {
      const selected = tabIndex === index;
      tab.setAttribute('aria-selected', selected ? 'true' : 'false');
      tab.tabIndex = selected ? 0 : -1;
    });
    panel.setAttribute('aria-labelledby', tabs[index]?.id ?? '');
    buttons.setAttribute('aria-label', group.label);
    let row = rows.get(group.id);
    if (row === undefined) {
      row = group.templates.map((template, buttonIndex) =>
        createTemplateButton(document, template, buttonIndex, options.onInsert, hideTip, tip),
      );
      rows.set(group.id, row);
    }
    buttons.replaceChildren(...row);
  };

  root.append(tablist, panel);
  if (options.groups.length > 0) showGroup(0);

  return {
    element: root,
    tooltip: tip,
    hideTooltip: hideTip,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      document.removeEventListener('scroll', onScroll, true);
      document.removeEventListener('keydown', onEscape);
      hideTip();
    },
  };

  function createTemplateButton(
    owner: Document,
    template: MathTemplate,
    index: number,
    onInsert: (id: string) => void,
    hide: () => void,
    tooltip: HTMLElement,
  ): HTMLButtonElement {
    const button = owner.createElement('button');
    button.type = 'button';
    button.tabIndex = index === 0 ? 0 : -1;
    button.setAttribute('aria-label', template.label);
    paintIcon(owner, button, template.icon, template.label);
    button.addEventListener('click', () => {
      onInsert(template.id);
    });
    button.addEventListener('keydown', (event) => {
      if (activateKey(event)) return;
      const row = rows.get(options.groups[active]?.id ?? '');
      if (row === undefined) return;
      const current = row.indexOf(button);
      const next = stepIndex(current, row.length, event.key);
      if (next === undefined) return;
      event.preventDefault();
      row.forEach((entry, entryIndex) => {
        entry.tabIndex = entryIndex === next ? 0 : -1;
      });
      row[next]?.focus();
    });
    bindTip(
      button,
      () => {
        const expansion = expandTemplate(template, {
          context: 'text',
          selection: '',
          after: undefined,
        });
        showTip(owner, tooltip, button, template.label, template.icon, expansion.text.trimEnd());
      },
      hide,
    );
    return button;
  }
}

let toolbarId = 0;

function paintIcon(document: Document, host: HTMLElement, tex: string, label: string): void {
  const icon = document.createElement('span');
  icon.setAttribute('data-insert-icon', '');
  renderMathInto(icon, { source: label, tex, displayMode: 'inline' });
  if (icon.querySelector('[data-math-state="unrendered"]') !== null) {
    host.textContent = label;
    return;
  }
  host.replaceChildren(icon);
}

function bindTip(target: HTMLElement, show: () => void, hide: () => void): void {
  target.addEventListener('mouseenter', show);
  target.addEventListener('focus', show);
  target.addEventListener('mouseleave', hide);
  target.addEventListener('blur', hide);
}

function showTip(
  document: Document,
  tip: HTMLElement,
  anchor: HTMLElement,
  label: string,
  tex: string | undefined,
  source: string | undefined,
): void {
  tip.replaceChildren();
  tip.style.left = '0px';
  tip.style.top = '0px';
  const name = document.createElement('div');
  name.textContent = label;
  tip.append(name);
  if (tex !== undefined) {
    const preview = document.createElement('div');
    renderMathInto(preview, { source: tex, tex, displayMode: 'inline' });
    tip.append(preview);
  }
  if (source !== undefined) {
    const code = document.createElement('code');
    code.textContent = source;
    tip.append(code);
  }
  tip.hidden = false;
  const anchorRect = anchor.getBoundingClientRect();
  const tipRect = tip.getBoundingClientRect();
  const margin = 4;
  const viewWidth = document.documentElement.clientWidth;
  const viewHeight = document.documentElement.clientHeight;
  const maxLeft = Math.max(margin, viewWidth - tipRect.width - margin);
  const left = clamp(anchorRect.left, margin, maxLeft);
  let top = anchorRect.bottom + margin;
  if (top + tipRect.height > viewHeight - margin) {
    top = Math.max(margin, anchorRect.top - tipRect.height - margin);
  }
  tip.style.left = `${String(left)}px`;
  tip.style.top = `${String(top)}px`;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function activateKey(event: KeyboardEvent): boolean {
  if (event.key !== 'Enter' && event.key !== ' ') return false;
  event.preventDefault();
  if (event.repeat) return true;
  if (event.currentTarget instanceof HTMLElement) event.currentTarget.click();
  return true;
}

function stepIndex(index: number, count: number, key: string): number | undefined {
  if (count <= 0) return undefined;
  if (key === 'ArrowRight') return (index + 1) % count;
  if (key === 'ArrowLeft') return (index - 1 + count) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return undefined;
}
