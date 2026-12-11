import { expandTemplate, type MathTemplate } from '../../domain/math-templates.ts';
import { mathContextAt } from '../../domain/math-segments.ts';

export type SavedComposerCaret =
  { kind: 'textarea'; start: number; end: number } | { kind: 'range'; range: Range };

export interface ComposerInsertDeps {
  /** Replaces the current selection. Leaves the caret at the end of the inserted text. */
  insertText: (text: string) => boolean;
  /** Chrome's `Selection.modify`, injected because happy-dom does not implement it. */
  moveSelection: (direction: 'backward' | 'forward', alter: 'move' | 'extend') => void;
  savedRange: SavedComposerCaret | null;
}

export type ComposerInsertResult =
  { ok: true } | { ok: false; reason: 'not-editable' | 'insert-failed' };

const BLOCK_TAGS = new Set([
  'ADDRESS',
  'ARTICLE',
  'ASIDE',
  'BLOCKQUOTE',
  'DD',
  'DIV',
  'DL',
  'DT',
  'FIGCAPTION',
  'FIGURE',
  'FOOTER',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'HEADER',
  'HR',
  'LI',
  'OL',
  'P',
  'PRE',
  'SECTION',
  'TABLE',
  'TR',
  'UL',
]);

/**
 * Inserts `template` at the composer caret. Reads composer text only for this
 * call and logs nothing. A rejected contenteditable insert does not change the DOM.
 */
export function insertIntoComposer(
  composer: HTMLElement,
  template: MathTemplate,
  deps: ComposerInsertDeps,
): ComposerInsertResult {
  try {
    return insertAtCaret(composer, template, deps);
  } catch {
    return { ok: false, reason: 'insert-failed' };
  }
}

function insertAtCaret(
  composer: HTMLElement,
  template: MathTemplate,
  deps: ComposerInsertDeps,
): ComposerInsertResult {
  if (!composer.isConnected || !isEditableComposer(composer)) {
    return { ok: false, reason: 'not-editable' };
  }
  placeInsertionPoint(composer, deps);
  let context = readInsertionContext(composer);
  const usable = usableSlotText(context.selected);
  if (usable === null) {
    collapseToSelectionEnd(composer);
    context = readInsertionContext(composer);
  }
  const expansion = expandTemplate(template, {
    context: mathContextAt(context.before),
    selection: usable ?? '',
    after: context.after,
  });
  if (expansion.text.includes('\n') || expansion.text.includes('\r')) {
    return { ok: false, reason: 'insert-failed' };
  }
  if (!deps.insertText(expansion.text)) {
    if (!(composer instanceof HTMLTextAreaElement)) return { ok: false, reason: 'insert-failed' };
    composer.setRangeText(expansion.text, composer.selectionStart, composer.selectionEnd, 'end');
    composer.dispatchEvent(new Event('input', { bubbles: true }));
  }
  selectInsertedSlot(composer, expansion.text, expansion.selectStart, expansion.selectEnd, deps);
  return { ok: true };
}

/** `document.execCommand('insertText')` for the production deps. */
export function browserInsertText(text: string, doc: Document = document): boolean {
  try {
    // Chrome's undoable text insert. There is no replacement that preserves Ctrl+Z.
    // eslint-disable-next-line @typescript-eslint/no-deprecated
    return doc.execCommand('insertText', false, text);
  } catch {
    return false;
  }
}

/**
 * Moves or extends the selection by one character.
 * `Selection.modify` is implemented in Chrome and absent from the DOM lib.
 */
export function browserMoveSelection(
  direction: 'backward' | 'forward',
  alter: 'move' | 'extend',
  doc: Document = document,
): void {
  const selection = doc.getSelection();
  if (selection === null) return;
  // Chrome implements Selection.modify. happy-dom does not, so the call is guarded.
  const modify = (
    selection as { modify?: (alter: string, direction: string, granularity: string) => void }
  ).modify;
  if (modify === undefined) return;
  modify(alter, direction, 'character');
}

/** The composer caret, or null when the selection is elsewhere. Stores no text. */
export function readComposerCaret(composer: HTMLElement): SavedComposerCaret | null {
  if (!composer.isConnected) return null;
  const doc = composer.ownerDocument;
  if (composer instanceof HTMLTextAreaElement) {
    if (doc.activeElement !== composer) return null;
    return { kind: 'textarea', start: composer.selectionStart, end: composer.selectionEnd };
  }
  const selection = doc.getSelection();
  if (selection === null || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  if (!composer.contains(range.startContainer) || !composer.contains(range.endContainer))
    return null;
  return { kind: 'range', range: range.cloneRange() };
}

function isEditableComposer(composer: HTMLElement): boolean {
  if (composer instanceof HTMLTextAreaElement) return true;
  return composer.getAttribute('contenteditable') === 'true';
}

function placeInsertionPoint(composer: HTMLElement, deps: ComposerInsertDeps): void {
  const doc = composer.ownerDocument;
  if (composer instanceof HTMLTextAreaElement) {
    if (doc.activeElement === composer) return;
    composer.focus();
    const saved = deps.savedRange;
    if (
      saved?.kind === 'textarea' &&
      saved.start >= 0 &&
      saved.end >= saved.start &&
      saved.end <= composer.value.length
    ) {
      composer.setSelectionRange(saved.start, saved.end);
      return;
    }
    const end = composer.value.length;
    composer.setSelectionRange(end, end);
    return;
  }
  const selection = doc.getSelection();
  if (
    selection !== null &&
    selection.rangeCount > 0 &&
    rangeInside(composer, selection.getRangeAt(0))
  ) {
    return;
  }
  composer.focus();
  const saved = deps.savedRange;
  if (
    saved?.kind === 'range' &&
    saved.range.startContainer.isConnected &&
    saved.range.endContainer.isConnected &&
    rangeInside(composer, saved.range)
  ) {
    selection?.removeAllRanges();
    selection?.addRange(saved.range.cloneRange());
    return;
  }
  const range = doc.createRange();
  range.selectNodeContents(composer);
  range.collapse(false);
  selection?.removeAllRanges();
  selection?.addRange(range);
}

function rangeInside(composer: HTMLElement, range: Range): boolean {
  return composer.contains(range.startContainer) && composer.contains(range.endContainer);
}

function collapseToSelectionEnd(composer: HTMLElement): void {
  if (composer instanceof HTMLTextAreaElement) {
    composer.setSelectionRange(composer.selectionEnd, composer.selectionEnd);
    return;
  }
  const selection = composer.ownerDocument.getSelection();
  if (selection === null || selection.rangeCount === 0) return;
  selection.collapseToEnd();
}

interface InsertionContext {
  before: string;
  selected: string;
  after: string | undefined;
}

function readInsertionContext(composer: HTMLElement): InsertionContext {
  if (composer instanceof HTMLTextAreaElement) {
    const start = composer.selectionStart;
    const end = composer.selectionEnd;
    return {
      before: composer.value.slice(0, start),
      selected: composer.value.slice(start, end),
      after: composer.value[end],
    };
  }
  const selection = composer.ownerDocument.getSelection();
  if (selection === null || selection.rangeCount === 0) {
    return { before: serializeSlice(composer, null, null), selected: '', after: undefined };
  }
  const range = selection.getRangeAt(0);
  const start = { node: range.startContainer, offset: range.startOffset };
  const end = { node: range.endContainer, offset: range.endOffset };
  const after = serializeSlice(composer, end, null, 1);
  return {
    before: serializeSlice(composer, null, start),
    selected: range.collapsed ? '' : serializeSlice(composer, start, end),
    after: after.length > 0 ? after : undefined,
  };
}

interface Boundary {
  node: Node;
  offset: number;
}

/**
 * Text of a DOM slice. `<br>` and the edge between block elements become `\n`,
 * because `Range.toString()` drops those and a single `$` cannot cross a line.
 */
function serializeSlice(
  root: HTMLElement,
  from: Boundary | null,
  to: Boundary | null,
  limit?: number,
): string {
  let out = '';
  let started = from === null;
  let stopped = false;

  const emit = (value: string): void => {
    if (stopped || value.length === 0) return;
    if (limit === undefined) {
      out += value;
      return;
    }
    const room = limit - out.length;
    if (room <= 0) {
      stopped = true;
      return;
    }
    out += value.slice(0, room);
    if (out.length >= limit) stopped = true;
  };
  const emitBreak = (): void => {
    if (!out.endsWith('\n')) emit('\n');
  };

  const walk = (node: Node): boolean => {
    if (stopped) return true;
    if (node.nodeType === Node.TEXT_NODE) {
      const value = node.textContent ?? '';
      let start = 0;
      let end = value.length;
      if (!started) {
        if (from?.node !== node) return false;
        started = true;
        start = from.offset;
      }
      if (to?.node === node) {
        end = to.offset;
        stopped = true;
      }
      emit(value.slice(start, end));
      return stopped;
    }
    if (node instanceof HTMLBRElement) {
      if (!started) {
        if (from?.node !== node) return false;
        started = true;
      }
      emit('\n');
      if (to?.node === node) stopped = true;
      return stopped;
    }
    if (!(node instanceof Element)) return false;
    const children = [...node.childNodes];
    let index = 0;
    if (!started && from?.node === node) {
      started = true;
      index = from.offset;
    }
    for (; index < children.length; index += 1) {
      if (to?.node === node && index >= to.offset) {
        stopped = true;
        return true;
      }
      const child = children.at(index);
      if (child === undefined) continue;
      if (!started && from !== null && child !== from.node && !child.contains(from.node)) continue;
      if (walk(child)) return true;
      if (started && isBlockElement(child)) emitBreak();
    }
    if (to?.node === node) {
      stopped = true;
      return true;
    }
    return false;
  };

  walk(root);
  return out;
}

function isBlockElement(node: Node): boolean {
  return node instanceof Element && BLOCK_TAGS.has(node.tagName);
}

/**
 * A complete `$…$` or `$$…$$` selection loses its outer delimiters.
 * A newline or any other unescaped `$` is not used, so the caller's text stays.
 */
function usableSlotText(selected: string): string | null {
  if (selected.length === 0) return '';
  if (selected.includes('\n') || selected.includes('\r')) return null;
  const display = /^\$\$([^$]*)\$\$$/u.exec(selected);
  if (display?.[1] !== undefined && display[1].length > 0) return display[1];
  const inline = /^\$([^$]*)\$$/u.exec(selected);
  if (inline?.[1] !== undefined && inline[1].length > 0) return inline[1];
  if (hasUnescapedDollar(selected)) return null;
  return selected;
}

function hasUnescapedDollar(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] !== '$') continue;
    let slashes = 0;
    for (let cursor = index - 1; cursor >= 0 && text[cursor] === '\\'; cursor -= 1) slashes += 1;
    if (slashes % 2 === 0) return true;
  }
  return false;
}

function selectInsertedSlot(
  composer: HTMLElement,
  text: string,
  selectStart: number,
  selectEnd: number,
  deps: ComposerInsertDeps,
): void {
  if (composer instanceof HTMLTextAreaElement) {
    const end = composer.selectionStart;
    const start = end - text.length;
    composer.setSelectionRange(start + selectStart, start + selectEnd);
    return;
  }
  const back = text.length - selectStart;
  for (let index = 0; index < back; index += 1) deps.moveSelection('backward', 'move');
  const span = selectEnd - selectStart;
  for (let index = 0; index < span; index += 1) deps.moveSelection('forward', 'extend');
}
