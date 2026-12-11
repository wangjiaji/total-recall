// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { chatGptProbe } from '../../../src/capture/adapters/chatgpt.ts';
import { claudeProbe } from '../../../src/capture/adapters/claude.ts';
import { geminiProbe } from '../../../src/capture/adapters/gemini.ts';

afterEach(() => {
  document.body.replaceChildren();
});

describe('chatGptProbe', () => {
  it('skips a home URL and waits on a selection id that is not the URL id', () => {
    document.body.innerHTML =
      '<div data-thread-find-target><div data-chatgpt-search-message-ids="m1"></div><div data-chatgpt-selection-conversation-id="other"></div></div>';
    const root = chatGptProbe.findRoot(document);
    expect(root).not.toBeNull();
    if (root === null) return;

    expect(chatGptProbe.gate(root, 'https://chatgpt.com/', undefined)).toBe('skip');
    expect(chatGptProbe.gate(root, 'https://chatgpt.com/c/abc', undefined)).toBe('wait');
    expect(chatGptProbe.gate(root, 'https://chatgpt.com/c/abc', ['m1'])).toBe('wait');
  });

  it('finds the transcript whose selection target matches the page url', () => {
    document.body.innerHTML = [
      '<div data-thread-find-target data-chatgpt-conversation-selection-target="stale" data-which="stale"></div>',
      '<div data-thread-find-target data-chatgpt-conversation-selection-target="abc" data-which="live"></div>',
    ].join('');
    window.location.href = 'https://chatgpt.com/c/abc';
    const root = chatGptProbe.findRoot(document);
    expect(root?.getAttribute('data-which')).toBe('live');
    window.location.href = 'http://localhost:3000/';
  });

  it('returns no root when several threads are mounted and none match the url', () => {
    document.body.innerHTML = [
      '<div data-thread-find-target data-chatgpt-conversation-selection-target="stale" data-which="stale"></div>',
      '<div data-thread-find-target data-which="other"></div>',
    ].join('');
    window.location.href = 'https://chatgpt.com/c/abc';
    expect(chatGptProbe.findRoot(document)).toBeNull();
    window.location.href = 'http://localhost:3000/';
  });

  it('is ready when every selection id matches, and otherwise follows the message-id hold', () => {
    document.body.innerHTML =
      '<div data-thread-find-target><div data-chatgpt-search-message-ids="m1"></div></div>';
    const root = chatGptProbe.findRoot(document);
    expect(root).not.toBeNull();
    if (root === null) return;

    expect(chatGptProbe.gate(root, 'https://chatgpt.com/c/abc', undefined)).toBe('ready');
    expect(chatGptProbe.gate(root, 'https://chatgpt.com/c/abc', ['m1'])).toBe('wait');
    expect(chatGptProbe.gate(root, 'https://chatgpt.com/c/abc', ['m0'])).toBe('ready');

    const marker = document.createElement('div');
    marker.setAttribute('data-chatgpt-selection-conversation-id', 'abc');
    root.append(marker);
    expect(chatGptProbe.gate(root, 'https://chatgpt.com/c/abc', ['m1'])).toBe('ready');
    expect(chatGptProbe.inComposer(root)).toBe(false);
    const composer = document.createElement('div');
    composer.setAttribute('data-composer-markdown', '');
    expect(chatGptProbe.inComposer(composer)).toBe(true);
  });
});

describe('claudeProbe', () => {
  it('stays on wait while the key list is empty and releases when it differs from the hold', () => {
    document.body.innerHTML =
      '<div role="feed"><article role="article"><p>Old article</p></article></div>';
    const root = claudeProbe.findRoot(document);
    expect(root).not.toBeNull();
    if (root === null) return;

    expect(claudeProbe.gate(root, 'https://claude.ai/new', undefined)).toBe('skip');
    expect(claudeProbe.gate(root, 'https://claude.ai/chat/abc', undefined)).toBe('wait');
    expect(claudeProbe.gate(root, 'https://claude.ai/chat/abc', [])).toBe('wait');

    const keyed = document.createElement('div');
    keyed.setAttribute('data-turn-key', 'turn-1');
    root.append(keyed);
    expect(claudeProbe.gate(root, 'https://claude.ai/chat/abc', undefined)).toBe('ready');
    expect(claudeProbe.gate(root, 'https://claude.ai/chat/abc', ['turn-1'])).toBe('wait');
    keyed.setAttribute('data-turn-key', 'turn-2');
    expect(claudeProbe.identity(root)).toEqual(['turn-2']);
    expect(claudeProbe.gate(root, 'https://claude.ai/chat/abc', ['turn-1'])).toBe('ready');
    const composer = document.createElement('div');
    composer.setAttribute('data-testid', 'chat-input');
    expect(claudeProbe.inComposer(composer)).toBe(true);
  });
});

describe('geminiProbe', () => {
  it('waits while reused turn nodes match the hold, including after their text changes', () => {
    document.body.innerHTML =
      '<div class="conversation-container"><user-query><div class="query-content">Hello</div></user-query><input-area-v2><textarea>draft</textarea></input-area-v2><toolbox-drawer>tools</toolbox-drawer></div>';
    const root = geminiProbe.findRoot(document);
    expect(root).not.toBeNull();
    if (root === null) return;
    const turn = root.querySelector('.query-content');
    expect(turn).not.toBeNull();
    if (turn === null) return;

    expect(geminiProbe.gate(root, 'https://gemini.google.com/app', undefined)).toBe('skip');
    expect(geminiProbe.gate(root, 'https://gemini.google.com/app/abc', undefined)).toBe('ready');
    const hold = geminiProbe.identity(root);
    expect(geminiProbe.gate(root, 'https://gemini.google.com/app/abc', hold)).toBe('wait');
    turn.textContent = 'Hello there';
    expect(geminiProbe.same(geminiProbe.identity(root), hold)).toBe(true);
    expect(geminiProbe.gate(root, 'https://gemini.google.com/app/abc', hold)).toBe('wait');

    const added = document.createElement('div');
    added.className = 'query-content';
    root.append(added);
    expect(geminiProbe.gate(root, 'https://gemini.google.com/app/abc', hold)).toBe('ready');
    const empty = document.createElement('div');
    empty.className = 'conversation-container';
    expect(geminiProbe.gate(empty, 'https://gemini.google.com/app/abc', undefined)).toBe('wait');
    const composer = root.querySelector('textarea');
    const drawer = root.querySelector('toolbox-drawer');
    expect(composer).not.toBeNull();
    expect(drawer).not.toBeNull();
    if (composer === null || drawer === null) return;
    expect(geminiProbe.inComposer(composer)).toBe(true);
    expect(geminiProbe.inComposer(drawer)).toBe(false);
  });
});
