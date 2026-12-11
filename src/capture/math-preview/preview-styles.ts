/**
 * Drops Temml's font-face and file comments before the CSS is inserted.
 * The font URL is relative, so on a provider page it would be requested from
 * that provider's origin. Local fonts cover the preview without it.
 */
export function mathPreviewStyleText(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/@font-face\s*\{[^}]*\}/gu, '');
}

/**
 * Panel chrome for the composer preview. Glass falls back to the opaque style
 * when backdrop-filter is missing, including the prefixed Safari property, or
 * the user prefers reduced transparency.
 */
export const PANEL_LAYOUT = `
:host {
  all: initial;
  display: block;
  --tr-font: 16px;
  --tr-fg: #18181b;
  --tr-bg: #ffffff;
  --tr-border: rgba(24, 24, 27, 0.18);
  --tr-shadow: 0 10px 28px rgba(0, 0, 0, 0.12);
  --tr-glass-bg: rgba(255, 255, 255, 0.62);
  --tr-glass-border: rgba(255, 255, 255, 0.85);
  --tr-glass-shadow: 0 16px 40px rgba(0, 0, 0, 0.16);
  color-scheme: light;
}
[data-preview-panel] {
  --tr-font: 16px;
  --tr-fg: #18181b;
  --tr-bg: #ffffff;
  --tr-border: rgba(24, 24, 27, 0.18);
  --tr-shadow: 0 10px 28px rgba(0, 0, 0, 0.12);
  --tr-glass-bg: rgba(255, 255, 255, 0.62);
  --tr-glass-border: rgba(255, 255, 255, 0.85);
  --tr-glass-shadow: 0 16px 40px rgba(0, 0, 0, 0.16);
  color-scheme: light;
  box-sizing: border-box;
  position: relative;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-radius: 12px;
  color: var(--tr-fg);
  background: var(--tr-bg);
  border: 1px solid var(--tr-border);
  box-shadow: var(--tr-shadow);
  font-family: system-ui, sans-serif;
  font-size: var(--tr-font);
  line-height: 1.4;
}
:host([data-theme='dark']),
[data-preview-panel][data-theme='dark'] {
  color-scheme: dark;
  --tr-fg: #f4f4f5;
  --tr-bg: #2a2a2e;
  --tr-border: rgba(255, 255, 255, 0.22);
  --tr-shadow: 0 0 0 1px rgba(255, 255, 255, 0.06), 0 12px 32px rgba(0, 0, 0, 0.6);
  --tr-glass-bg: rgba(52, 52, 58, 0.72);
  --tr-glass-border: rgba(255, 255, 255, 0.3);
  --tr-glass-shadow: 0 16px 40px rgba(0, 0, 0, 0.45);
}
:host([data-theme='light']),
[data-preview-panel][data-theme='light'] {
  color-scheme: light;
  --tr-fg: #18181b;
  --tr-bg: #ffffff;
  --tr-border: rgba(24, 24, 27, 0.18);
  --tr-shadow: 0 10px 28px rgba(0, 0, 0, 0.12);
  --tr-glass-bg: rgba(255, 255, 255, 0.62);
  --tr-glass-border: rgba(255, 255, 255, 0.85);
  --tr-glass-shadow: 0 16px 40px rgba(0, 0, 0, 0.16);
}
[data-preview-panel][data-glass='true'] {
  background: var(--tr-glass-bg);
  border: 1px solid var(--tr-glass-border);
  box-shadow: var(--tr-glass-shadow), inset 0 1px 0 var(--tr-glass-border);
  backdrop-filter: blur(18px) saturate(180%);
  -webkit-backdrop-filter: blur(18px) saturate(180%);
}
@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
  [data-preview-panel][data-glass='true'] {
    background: var(--tr-bg);
    border: 1px solid var(--tr-border);
    box-shadow: var(--tr-shadow);
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
  }
}
@media (prefers-reduced-transparency: reduce) {
  [data-preview-panel][data-glass='true'] {
    background: var(--tr-bg);
    border: 1px solid var(--tr-border);
    box-shadow: var(--tr-shadow);
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
  }
}
[data-preview-header] {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  border-bottom: 1px solid var(--tr-border);
  font-size: 16px;
  line-height: 1.4;
  touch-action: none;
  user-select: none;
  cursor: grab;
}
[data-preview-grip] {
  width: 14px;
  height: 10px;
  margin-right: 2px;
  opacity: 0.7;
  background:
    linear-gradient(currentColor, currentColor) 0 0 / 100% 2px no-repeat,
    linear-gradient(currentColor, currentColor) 0 4px / 100% 2px no-repeat,
    linear-gradient(currentColor, currentColor) 0 8px / 100% 2px no-repeat;
}
[data-preview-header] button {
  font: inherit;
  color: inherit;
  background: transparent;
  border: 1px solid var(--tr-border);
  border-radius: 6px;
  padding: 0 6px;
  cursor: pointer;
}
[data-preview-header] button:disabled {
  opacity: 0.4;
  cursor: default;
}
[data-preview-header] button[aria-pressed='true'] {
  background: var(--tr-fg);
  color: var(--tr-bg);
  border-color: transparent;
}
[data-preview-tools] {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
[data-preview-dock] {
  display: flex;
  gap: 2px;
}
[data-preview-pill-label],
[data-preview-restore],
[data-preview-back] {
  display: none;
}
[data-preview-panel][data-source='sent'] [data-preview-back] {
  display: inline;
}
[data-preview-panel][data-minimized='true'] [data-preview-tools] {
  display: none;
}
[data-preview-panel][data-minimized='true'] [data-preview-pill-label],
[data-preview-panel][data-minimized='true'] [data-preview-restore] {
  display: inline;
}
[data-preview-panel][data-minimized='true'] [data-preview-body] {
  display: none;
}
[data-preview-panel][data-dock='left'][data-minimized='true'] [data-preview-pill-label],
[data-preview-panel][data-dock='right'][data-minimized='true'] [data-preview-pill-label] {
  writing-mode: vertical-rl;
  transform: rotate(180deg);
}
[data-preview-panel][data-dock='left'][data-minimized='true'] [data-preview-header],
[data-preview-panel][data-dock='right'][data-minimized='true'] [data-preview-header] {
  flex-direction: column;
  align-items: center;
  height: 100%;
  box-sizing: border-box;
  padding: 6px 0;
  gap: 8px;
  border-bottom: 0;
}
[data-preview-panel][data-dock='left'][data-minimized='true'] [data-preview-grip],
[data-preview-panel][data-dock='right'][data-minimized='true'] [data-preview-grip] {
  width: 10px;
  margin: 0;
}
[data-preview-panel][data-dock='left'][data-minimized='true'] [data-preview-header] button,
[data-preview-panel][data-dock='right'][data-minimized='true'] [data-preview-header] button {
  padding: 0 2px;
}
[data-preview-panel][data-dock='bottom'][data-minimized='true'] [data-preview-header] {
  height: 100%;
  box-sizing: border-box;
  border-bottom: 0;
}
[data-preview-panel][data-dock='left'],
[data-preview-panel][data-dock='right'],
[data-preview-panel][data-dock='bottom'] {
  border-radius: 0;
  width: 100%;
  height: 100%;
}
[data-preview-panel][data-dock='float'][data-sized]:not([data-minimized='true']) {
  height: 100%;
}
[data-preview-panel][data-dock='float']:not([data-sized]) [data-preview-body] {
  max-height: 240px;
}
[data-preview-body] {
  box-sizing: border-box;
  display: block;
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 8px 10px;
  white-space: pre-wrap;
  font-size: var(--tr-font);
}
[data-dock-splitter],
[data-resize] {
  position: absolute;
  z-index: 2;
  touch-action: none;
}
[data-preview-panel][data-dock='float'] [data-dock-splitter],
[data-preview-panel]:not([data-dock='float']) [data-resize],
[data-preview-panel][data-minimized='true'] [data-dock-splitter],
[data-preview-panel][data-minimized='true'] [data-resize] {
  display: none;
}
[data-preview-panel][data-dock='left'] [data-dock-splitter] {
  top: 0;
  right: 0;
  width: 6px;
  height: 100%;
  cursor: ew-resize;
}
[data-preview-panel][data-dock='right'] [data-dock-splitter] {
  top: 0;
  left: 0;
  width: 6px;
  height: 100%;
  cursor: ew-resize;
}
[data-preview-panel][data-dock='bottom'] [data-dock-splitter] {
  top: 0;
  left: 0;
  width: 100%;
  height: 6px;
  cursor: ns-resize;
}
[data-resize='n'],
[data-resize='s'] {
  left: 8px;
  right: 8px;
  height: 6px;
  cursor: ns-resize;
}
[data-resize='n'] { top: 0; }
[data-resize='s'] { bottom: 0; }
[data-resize='e'],
[data-resize='w'] {
  top: 8px;
  bottom: 8px;
  width: 6px;
  cursor: ew-resize;
}
[data-resize='e'] { right: 0; }
[data-resize='w'] { left: 0; }
[data-resize='ne'],
[data-resize='nw'],
[data-resize='se'],
[data-resize='sw'] {
  width: 10px;
  height: 10px;
}
[data-resize='ne'] { top: 0; right: 0; cursor: nesw-resize; }
[data-resize='nw'] { top: 0; left: 0; cursor: nwse-resize; }
[data-resize='se'] { bottom: 0; right: 0; cursor: nwse-resize; }
[data-resize='sw'] { bottom: 0; left: 0; cursor: nesw-resize; }
[data-insert-toolbar] {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  padding: 4px 8px 6px;
  border-bottom: 1px solid var(--tr-border);
  user-select: none;
}
[data-preview-panel][data-minimized='true'] [data-insert-toolbar],
[data-preview-panel][data-source='sent'] [data-insert-toolbar],
[data-preview-panel][data-toolbar='false'] [data-insert-toolbar] {
  display: none;
}
[data-insert-tabs],
[data-insert-buttons] {
  display: flex;
  gap: 4px;
  min-width: 0;
  overflow-x: auto;
}
[data-insert-toolbar] button {
  flex: 0 0 auto;
  font: inherit;
  color: inherit;
  background: transparent;
  border: 1px solid var(--tr-border);
  border-radius: 6px;
  padding: 2px 6px;
  cursor: pointer;
}
[data-insert-toolbar] button[aria-selected='true'] {
  background: var(--tr-fg);
  color: var(--tr-bg);
  border-color: transparent;
}
[data-insert-icon] {
  display: inline-flex;
  pointer-events: none;
}
[data-insert-tip] {
  position: fixed;
  z-index: 5;
  max-width: 280px;
  padding: 6px 8px;
  border-radius: 8px;
  background: var(--tr-bg);
  color: var(--tr-fg);
  border: 1px solid var(--tr-border);
  box-shadow: var(--tr-shadow);
  font-family: system-ui, sans-serif;
  font-size: 14px;
  line-height: 1.4;
  pointer-events: none;
}
[data-insert-tip] code {
  display: block;
  margin-top: 4px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
`;
