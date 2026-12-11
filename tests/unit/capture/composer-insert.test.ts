// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { MATH_TEMPLATE_GROUPS, type MathTemplate } from '../../../src/domain/math-templates.ts';
import {
  insertIntoComposer,
  type ComposerInsertDeps,
  type SavedComposerCaret,
} from '../../../src/capture/math-preview/composer-insert.ts';

function template(id: string): MathTemplate {
  const found = MATH_TEMPLATE_GROUPS.flatMap((group) => group.templates).find(
    (entry) => entry.id === id,
  );
  if (found === undefined) throw new Error(`missing template ${id}`);
  return found;
}

function deps(
  insertText: ComposerInsertDeps['insertText'],
  savedRange: SavedComposerCaret | null = null,
  moves: string[] = [],
): ComposerInsertDeps {
  return {
    insertText,
    moveSelection(direction, alter) {
      moves.push(`${alter}:${direction}`);
    },
    savedRange,
  };
}

function textareaInsert(textarea: HTMLTextAreaElement): ComposerInsertDeps['insertText'] {
  return (text) => {
    const start = textarea.selectionStart;
    textarea.setRangeText(text, start, textarea.selectionEnd, 'end');
    return true;
  };
}

describe('insertIntoComposer', () => {
  it('inserts into a textarea and selects the first slot', () => {
    const textarea = document.createElement('textarea');
    textarea.value = 'hello';
    document.body.append(textarea);
    textarea.focus();
    textarea.setSelectionRange(5, 5);
    const result = insertIntoComposer(
      textarea,
      template('fraction'),
      deps(textareaInsert(textarea)),
    );
    expect(result).toEqual({ ok: true });
    expect(textarea.value).toBe('hello$\\frac{a}{b}$');
    expect(textarea.value.slice(textarea.selectionStart, textarea.selectionEnd)).toBe('a');
    expect(textarea.value.includes('\n')).toBe(false);
  });

  it('inserts into a contenteditable and moves the selection onto the slot', () => {
    const composer = document.createElement('div');
    composer.setAttribute('contenteditable', 'true');
    composer.textContent = 'Hi ';
    document.body.append(composer);
    const text = composer.firstChild;
    if (text === null) throw new Error('missing text');
    const range = document.createRange();
    range.setStart(text, 3);
    range.collapse(true);
    const selection = document.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    const moves: string[] = [];
    let inserted = '';
    const result = insertIntoComposer(
      composer,
      template('fraction'),
      deps(
        (value) => {
          inserted = value;
          const current = document.getSelection()?.getRangeAt(0);
          current?.deleteContents();
          const node = document.createTextNode(value);
          current?.insertNode(node);
          const after = document.createRange();
          after.setStartAfter(node);
          after.collapse(true);
          selection?.removeAllRanges();
          selection?.addRange(after);
          return true;
        },
        null,
        moves,
      ),
    );
    expect(result).toEqual({ ok: true });
    expect(inserted).toBe('$\\frac{a}{b}$');
    expect(inserted.includes('\n')).toBe(false);
    expect(moves.filter((move) => move === 'move:backward')).toHaveLength(inserted.length - 7);
    expect(moves.filter((move) => move === 'extend:forward')).toHaveLength(1);
  });

  it('inserts at the end when the caret is outside and no range is saved', () => {
    const textarea = document.createElement('textarea');
    textarea.value = 'hello';
    document.body.append(textarea);
    const result = insertIntoComposer(
      textarea,
      template('square-root'),
      deps(textareaInsert(textarea)),
    );
    expect(result).toEqual({ ok: true });
    expect(textarea.value).toBe('hello$\\sqrt{x}$');
  });

  it('inserts at a saved textarea range when the caret is outside', () => {
    const textarea = document.createElement('textarea');
    textarea.value = 'hello';
    document.body.append(textarea);
    const result = insertIntoComposer(
      textarea,
      template('square-root'),
      deps(textareaInsert(textarea), { kind: 'textarea', start: 0, end: 0 }),
    );
    expect(result).toEqual({ ok: true });
    expect(textarea.value).toBe('$\\sqrt{x}$hello');
  });

  it('inserts at a saved contenteditable range when the caret is outside', () => {
    const composer = document.createElement('div');
    composer.setAttribute('contenteditable', 'true');
    composer.textContent = 'hello';
    document.body.append(composer);
    const text = composer.firstChild;
    if (text === null) throw new Error('missing text');
    const saved = document.createRange();
    saved.setStart(text, 2);
    saved.collapse(true);
    const outside = document.createElement('p');
    outside.textContent = 'other';
    document.body.append(outside);
    const away = document.createRange();
    away.selectNodeContents(outside);
    const selection = document.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(away);
    let insertedAt = '';
    const result = insertIntoComposer(
      composer,
      template('le'),
      deps(
        (value) => {
          const current = document.getSelection()?.getRangeAt(0);
          insertedAt = current?.startContainer.textContent?.slice(0, current.startOffset) ?? '';
          current?.insertNode(document.createTextNode(value));
          return true;
        },
        { kind: 'range', range: saved },
      ),
    );
    expect(result).toEqual({ ok: true });
    expect(insertedAt).toBe('he');
  });

  it('keeps a multi-line selection and a selection with a stray dollar', () => {
    const multiline = document.createElement('textarea');
    multiline.value = 'foo\nbar baz';
    document.body.append(multiline);
    multiline.focus();
    multiline.setSelectionRange(0, 7);
    const multilineResult = insertIntoComposer(
      multiline,
      template('fraction'),
      deps(textareaInsert(multiline)),
    );
    expect(multilineResult).toEqual({ ok: true });
    expect(multiline.value).toBe('foo\nbar$\\frac{a}{b}$ baz');

    const stray = document.createElement('textarea');
    stray.value = 'cost $5 now';
    document.body.append(stray);
    stray.focus();
    stray.setSelectionRange(5, 7);
    const strayResult = insertIntoComposer(
      stray,
      template('fraction'),
      deps(textareaInsert(stray)),
    );
    expect(strayResult).toEqual({ ok: true });
    expect(stray.value).toBe('cost $5$\\frac{a}{b}$ now');
  });

  it('removes the delimiters of a complete dollar selection', () => {
    const textarea = document.createElement('textarea');
    textarea.value = 'before $x$ after';
    document.body.append(textarea);
    textarea.focus();
    textarea.setSelectionRange(7, 10);
    insertIntoComposer(textarea, template('square-root'), deps(textareaInsert(textarea)));
    expect(textarea.value).toBe('before $\\sqrt{x}$ after');

    const display = document.createElement('textarea');
    display.value = 'go $$y$$';
    document.body.append(display);
    display.focus();
    display.setSelectionRange(3, 8);
    insertIntoComposer(display, template('square-root'), deps(textareaInsert(display)));
    expect(display.value).toBe('go $\\sqrt{y}$');
  });

  it('reports insert-failed when a contenteditable rejects the insert', () => {
    const composer = document.createElement('div');
    composer.setAttribute('contenteditable', 'true');
    composer.textContent = 'keep';
    document.body.append(composer);
    composer.focus();
    const result = insertIntoComposer(
      composer,
      template('fraction'),
      deps(() => false),
    );
    expect(result).toEqual({ ok: false, reason: 'insert-failed' });
    expect(composer.textContent).toBe('keep');
  });

  it('uses setRangeText and a bubbling input event when a textarea insert is rejected', () => {
    const textarea = document.createElement('textarea');
    textarea.value = 'hello';
    document.body.append(textarea);
    textarea.focus();
    textarea.setSelectionRange(5, 5);
    let bubbled = false;
    textarea.addEventListener('input', (event) => {
      bubbled = event.bubbles;
    });
    const result = insertIntoComposer(
      textarea,
      template('le'),
      deps(() => false),
    );
    expect(result).toEqual({ ok: true });
    expect(textarea.value).toBe('hello$\\le$');
    expect(bubbled).toBe(true);
  });

  it('serializes block boundaries as newlines so a previous line does not stay open', () => {
    const composer = document.createElement('div');
    composer.setAttribute('contenteditable', 'true');
    const first = document.createElement('div');
    first.textContent = '$x';
    const second = document.createElement('div');
    second.textContent = 'tail';
    composer.append(first, second);
    document.body.append(composer);
    const text = second.firstChild;
    if (text === null) throw new Error('missing text');
    const range = document.createRange();
    range.setStart(text, 0);
    range.collapse(true);
    const selection = document.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    let inserted = '';
    insertIntoComposer(
      composer,
      template('fraction'),
      deps((value) => {
        inserted = value;
        return true;
      }),
    );
    expect(inserted.startsWith('$')).toBe(true);
    expect(inserted.includes('\n')).toBe(false);
  });

  it('does not copy the element after a collapsed caret into the template', () => {
    const composer = document.createElement('div');
    composer.setAttribute('contenteditable', 'true');
    const span = document.createElement('span');
    span.textContent = 'foo';
    composer.append(span);
    document.body.append(composer);
    const range = document.createRange();
    range.setStart(composer, 0);
    range.collapse(true);
    const selection = document.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    let inserted = '';
    const result = insertIntoComposer(
      composer,
      template('fraction'),
      deps((value) => {
        inserted = value;
        return true;
      }),
    );
    expect(result).toEqual({ ok: true });
    expect(inserted).toBe('$\\frac{a}{b}$');
  });

  it('does not read past an empty element when locating the caret', () => {
    const composer = document.createElement('div');
    composer.setAttribute('contenteditable', 'true');
    composer.append(document.createElement('span'), document.createTextNode('$x'));
    document.body.append(composer);
    const range = document.createRange();
    const empty = composer.firstChild;
    if (empty === null) throw new Error('missing element');
    range.setStart(empty, 0);
    range.collapse(true);
    const selection = document.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    let inserted = '';
    insertIntoComposer(
      composer,
      template('fraction'),
      deps((value) => {
        inserted = value;
        return true;
      }),
    );
    expect(inserted).toBe('$\\frac{a}{b}$');
  });

  it('serializes a br as a newline so a dollar cannot cross it', () => {
    const composer = document.createElement('div');
    composer.setAttribute('contenteditable', 'true');
    composer.append(document.createTextNode('$'), document.createElement('br'));
    document.body.append(composer);
    const range = document.createRange();
    range.setStart(composer, 2);
    range.collapse(true);
    const selection = document.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    let inserted = '';
    insertIntoComposer(
      composer,
      template('fraction'),
      deps((value) => {
        inserted = value;
        return true;
      }),
    );
    expect(inserted.startsWith('$')).toBe(true);
  });

  it('keeps a contenteditable selection that crosses lines', () => {
    const composer = document.createElement('div');
    composer.setAttribute('contenteditable', 'true');
    const first = document.createElement('div');
    first.textContent = 'foo';
    const second = document.createElement('div');
    second.textContent = 'bar$';
    composer.append(first, second);
    document.body.append(composer);
    const startText = first.firstChild;
    const endText = second.firstChild;
    if (startText === null || endText === null) throw new Error('missing text');
    const range = document.createRange();
    range.setStart(startText, 0);
    range.setEnd(endText, 4);
    const selection = document.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    let collapsed = false;
    const result = insertIntoComposer(
      composer,
      template('fraction'),
      deps((value) => {
        collapsed = selection?.getRangeAt(0).collapsed === true;
        expect(value).toBe('$\\frac{a}{b}$');
        return true;
      }),
    );
    expect(result).toEqual({ ok: true });
    expect(collapsed).toBe(true);
    expect(composer.textContent).toBe('foobar$');
  });

  it('keeps an empty display-math selection instead of deleting it', () => {
    const textarea = document.createElement('textarea');
    textarea.value = '$$$$';
    document.body.append(textarea);
    textarea.focus();
    textarea.setSelectionRange(0, 4);
    const result = insertIntoComposer(
      textarea,
      template('fraction'),
      deps(textareaInsert(textarea)),
    );
    expect(result).toEqual({ ok: true });
    expect(textarea.value).toBe('$$$$$\\frac{a}{b}$');
  });

  it('leaves a saved range unchanged after restoring it', () => {
    const composer = document.createElement('div');
    composer.setAttribute('contenteditable', 'true');
    composer.textContent = 'hello';
    document.body.append(composer);
    const text = composer.firstChild;
    if (text === null) throw new Error('missing text');
    const saved = document.createRange();
    saved.setStart(text, 2);
    saved.collapse(true);
    document.getSelection()?.removeAllRanges();
    const result = insertIntoComposer(
      composer,
      template('square-root'),
      deps(
        () => {
          document.getSelection()?.getRangeAt(0).setStart(text, 0);
          return true;
        },
        { kind: 'range', range: saved },
      ),
    );
    expect(result).toEqual({ ok: true });
    expect(saved.startOffset).toBe(2);
    expect(saved.collapsed).toBe(true);
  });

  it('reports insert-failed when slot selection throws', () => {
    const composer = document.createElement('div');
    composer.setAttribute('contenteditable', 'true');
    composer.textContent = 'keep';
    document.body.append(composer);
    const result = insertIntoComposer(composer, template('fraction'), {
      insertText: () => true,
      moveSelection() {
        throw new Error('modify failed');
      },
      savedRange: null,
    });
    expect(result).toEqual({ ok: false, reason: 'insert-failed' });
  });

  it('returns not-editable for an element that cannot take text', () => {
    const block = document.createElement('div');
    document.body.append(block);
    expect(
      insertIntoComposer(
        block,
        template('le'),
        deps(() => true),
      ),
    ).toEqual({
      ok: false,
      reason: 'not-editable',
    });
  });
});
