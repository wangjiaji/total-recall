// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { chatGptComposer } from '../../../src/capture/adapters/chatgpt.ts';
import { claudeComposer } from '../../../src/capture/adapters/claude.ts';
import { geminiComposer } from '../../../src/capture/adapters/gemini.ts';
import { readComposerText } from '../../../src/capture/composer-locator.ts';

function regionDocument(body: string): Document {
  return new DOMParser().parseFromString(`<body>${body}</body>`, 'text/html');
}

function load(provider: string, name: string): Document {
  const html = readFileSync(
    join(process.cwd(), 'tests/fixtures', provider, `${name}.html`),
    'utf8',
  );
  return new DOMParser().parseFromString(html, 'text/html');
}

describe('composer locators', () => {
  it('reads the ChatGPT editable composer and not the transcript', () => {
    const document = load('chatgpt', 'thread');
    const composer = chatGptComposer.findComposer(document);
    expect(composer).toBeInstanceOf(HTMLElement);
    if (!(composer instanceof HTMLElement)) return;
    expect(composer.getAttribute('data-composer-markdown')).toBe('');
    expect(composer.getAttribute('contenteditable')).toBe('true');
    expect(readComposerText(composer)).toBe('UNSENT COMPOSER TEXT');
    expect(
      chatGptComposer.findComposer(load('chatgpt', 'empty'))?.getAttribute('contenteditable'),
    ).toBe('true');
  });

  it('reads the Claude editable composer', () => {
    const document = load('claude', 'thread');
    const composer = claudeComposer.findComposer(document);
    expect(composer).toBeInstanceOf(HTMLElement);
    if (!(composer instanceof HTMLElement)) return;
    expect(composer.getAttribute('data-testid')).toBe('chat-input');
    expect(composer.getAttribute('contenteditable')).toBe('true');
    expect(readComposerText(composer)).toBe('UNSENT COMPOSER TEXT');
  });

  it('returns the Gemini contenteditable inside input-area-v2', () => {
    const document = load('gemini', 'thread');
    const area = document.querySelector('input-area-v2');
    const button = document.createElement('button');
    button.textContent = 'Send label';
    area?.prepend(button);

    const composer = geminiComposer.findComposer(document);
    expect(composer).toBeInstanceOf(HTMLElement);
    if (!(composer instanceof HTMLElement)) return;
    expect(composer).not.toBe(area);
    expect(composer.getAttribute('contenteditable')).toBe('true');
    expect(readComposerText(composer)).toBe('UNSENT COMPOSER TEXT');
    expect(readComposerText(composer)).not.toContain('Send label');
  });

  it('finds the ChatGPT chat column and not the sidebar', () => {
    const document = regionDocument(`
      <nav id="sidebar">history</nav>
      <main>
        <div contenteditable="true" id="composer">$x$</div>
      </main>
    `);
    const composer = document.querySelector('#composer');
    expect(composer).toBeInstanceOf(HTMLElement);
    if (!(composer instanceof HTMLElement)) return;
    const region = chatGptComposer.findChatRegion(composer);
    expect(region).toBe(document.querySelector('main'));
    expect(region).not.toBe(document.querySelector('#sidebar'));
  });

  it('finds the Gemini chat column and not the full-page main or sidebar', () => {
    const document = regionDocument(`
      <main class="chat-app">
        <div id="sidebar">history</div>
        <bard-sidenav-content>
          <div contenteditable="true" id="composer">$x$</div>
        </bard-sidenav-content>
      </main>
    `);
    const composer = document.querySelector('#composer');
    expect(composer).toBeInstanceOf(HTMLElement);
    if (!(composer instanceof HTMLElement)) return;
    const region = geminiComposer.findChatRegion(composer);
    expect(region).toBe(document.querySelector('bard-sidenav-content'));
    expect(region).not.toBe(document.querySelector('main'));
    expect(region).not.toBe(document.querySelector('#sidebar'));
  });

  it('returns null when the composer has no matching ancestor', () => {
    const document = regionDocument(`
      <div contenteditable="true" id="composer">$x$</div>
    `);
    const composer = document.querySelector('#composer');
    expect(composer).toBeInstanceOf(HTMLElement);
    if (!(composer instanceof HTMLElement)) return;
    expect(chatGptComposer.findChatRegion(composer)).toBeNull();
  });

  it('finds the Claude chat column and not the frame or sidebar', () => {
    const document = regionDocument(`
      <main class="dframe-content">
        <div id="sidebar">history</div>
        <div class="dframe-pane-primary">
          <div contenteditable="true" id="composer">$x$</div>
        </div>
      </main>
    `);
    const composer = document.querySelector('#composer');
    expect(composer).toBeInstanceOf(HTMLElement);
    if (!(composer instanceof HTMLElement)) return;
    const region = claudeComposer.findChatRegion(composer);
    expect(region).toBe(document.querySelector('.dframe-pane-primary'));
    expect(region).not.toBe(document.querySelector('main'));
    expect(region).not.toBe(document.querySelector('#sidebar'));
  });

  it('finds the current Claude chat column and not the sidebar or old pane', () => {
    const document = regionDocument(`
      <div id="root">
        <div data-app-frame="true">
          <aside class="dframe-root" data-app-frame-sidebar="true">
            <div class="dframe-sidebar" data-testid="sidebar" id="sidebar">history</div>
          </aside>
          <div data-stage="true">
            <div data-column="true">
              <main id="main-content" data-testid="chat-column">
                <div data-claude-chat-column="true">
                  <div role="feed" data-testid="transcript-list"></div>
                  <div id="dock" data-chat-input-container="true">
                    <form data-composer-card-holder="true">
                      <fieldset data-cds="ChatComposer">
                        <div data-testid="chat-input" contenteditable="true" id="composer"></div>
                      </fieldset>
                    </form>
                  </div>
                </div>
              </main>
            </div>
          </div>
        </div>
        <div id="page">
          <div class="dframe-root">
            <main class="dframe-content">
              <div class="dframe-content-inner">
                <div class="dframe-pane dframe-pane-primary" data-testid="primary-pane"></div>
              </div>
            </main>
          </div>
        </div>
      </div>
    `);
    const composer = document.querySelector('#composer');
    expect(composer).toBeInstanceOf(HTMLElement);
    if (!(composer instanceof HTMLElement)) return;
    const region = claudeComposer.findChatRegion(composer);
    const column = document.querySelector('[data-claude-chat-column]');
    expect(region).toBe(column);
    expect(column?.querySelector('[role="feed"]')).not.toBeNull();
    expect(region).not.toBe(document.querySelector('#sidebar'));
    expect(region).not.toBe(document.querySelector('.dframe-pane-primary'));
    expect(region).not.toBe(document.querySelector('#main-content'));
  });

  it('finds the Claude new-chat scroll column and not the sidebar, old pane, or dock', () => {
    const document = regionDocument(`
      <aside id="sidebar">history</aside>
      <div class="dframe-pane dframe-pane-primary" data-testid="primary-pane" style="height:0"></div>
      <main data-new-page-scroll-column data-page="true">
        <div id="dock">
          <div data-testid="chat-input" contenteditable="true" id="composer"></div>
        </div>
      </main>
    `);
    const composer = document.querySelector('#composer');
    expect(composer).toBeInstanceOf(HTMLElement);
    if (!(composer instanceof HTMLElement)) return;
    const region = claudeComposer.findChatRegion(composer);
    expect(region).toBe(document.querySelector('main[data-new-page-scroll-column]'));
    expect(region).not.toBe(document.querySelector('#sidebar'));
    expect(region).not.toBe(document.querySelector('.dframe-pane-primary'));
    expect(region).not.toBe(document.querySelector('#dock'));
  });

  it.each([
    {
      provider: 'chatgpt',
      locator: chatGptComposer,
      user: '[data-user-message-bubble]',
      assistant: '[data-markdown-text-style]',
      hidden: '[data-chatgpt-search-message-ids="fixture-hidden"]',
      turn: '[data-chatgpt-search-message-ids="fixture-user-1"]',
    },
    {
      provider: 'claude',
      locator: claudeComposer,
      user: '[data-testid="user-message"]',
      assistant: '[data-cds="AssistantMessage"]',
      hidden: '[data-turn-key="fixture-hidden"]',
      turn: '[data-cds="UserMessage"]',
    },
    {
      provider: 'gemini',
      locator: geminiComposer,
      user: 'user-query .query-content',
      assistant: 'model-response message-content',
      hidden: 'div[hidden] user-query .query-content',
      turn: 'user-query',
    },
  ])(
    'returns the $provider user text and rejects other clicks',
    ({ provider, locator, user, assistant, hidden, turn }) => {
      const document = load(provider, 'thread');
      const userText = document.querySelector(user);
      expect(userText).toBeInstanceOf(HTMLElement);
      if (!(userText instanceof HTMLElement)) return;
      const found = locator.findSentMessage(userText);
      expect(found).toBeInstanceOf(HTMLElement);
      if (!(found instanceof HTMLElement)) return;
      const text = readComposerText(found);
      expect(text.trim()).toBe('Fixture user line');
      expect(text).not.toContain('ROLE LABEL');
      expect(text).not.toContain('HIDDEN BRANCH');
      expect(text).not.toContain('COPY CONTROL');
      expect(text).not.toContain('fixture.png');

      const assistantText = document.querySelector(assistant);
      const hiddenText = document.querySelector(hidden);
      const composer = locator.findComposer(document);
      const unrelated = document.querySelector('nav');
      expect(assistantText).toBeInstanceOf(Element);
      expect(hiddenText).toBeInstanceOf(Element);
      expect(composer).toBeInstanceOf(Element);
      expect(unrelated).toBeInstanceOf(Element);
      if (
        !(assistantText instanceof Element) ||
        !(hiddenText instanceof Element) ||
        !(composer instanceof Element) ||
        !(unrelated instanceof Element)
      ) {
        return;
      }
      expect(locator.findSentMessage(assistantText)).toBeNull();
      expect(locator.findSentMessage(hiddenText)).toBeNull();
      expect(locator.findSentMessage(composer)).toBeNull();
      expect(locator.findSentMessage(unrelated)).toBeNull();

      const userTurn = document.querySelector(turn);
      expect(userTurn).toBeInstanceOf(HTMLElement);
      if (!(userTurn instanceof HTMLElement)) return;
      userTurn.append(document.createElement('textarea'));
      expect(locator.findSentMessage(userText)).toBeNull();
    },
  );

  it('skips the Gemini screen-reader label inside the query', () => {
    const document = regionDocument(`
      <div class="conversation-container">
        <user-query>
          <user-query-content>
            <div class="query-content">
              <div class="query-text">
                <h5 class="cdk-visually-hidden screen-reader-user-query-label">
                  <span>You said</span>
                  Fixture user line
                </h5>
                <p class="query-text-line"><span>Fixture user line</span></p>
              </div>
            </div>
          </user-query-content>
        </user-query>
      </div>
    `);
    const line = document.querySelector('.query-text-line');
    const label = document.querySelector('.screen-reader-user-query-label');
    expect(line).toBeInstanceOf(HTMLElement);
    expect(label).toBeInstanceOf(HTMLElement);
    if (!(line instanceof HTMLElement) || !(label instanceof HTMLElement)) return;
    const found = geminiComposer.findSentMessage(line);
    expect(found).toBe(line);
    expect(readComposerText(found ?? line)).toBe('Fixture user line');
    expect(readComposerText(found ?? line)).not.toContain('You said');
    expect(geminiComposer.findSentMessage(label)).toBeNull();
  });

  it('finds the ChatGPT title bar and not the sidebar or the transcript region', () => {
    const document = regionDocument(`
      <nav id="sidebar">
        <div data-testid="app-shell-header-context-menu-surface" id="sidebar-bar"></div>
      </nav>
      <div>
        <main>
          <header style="position: fixed">
            <div data-testid="app-shell-header-context-menu-surface" id="title-bar">
              <button aria-label="Share"></button>
            </div>
          </header>
          <div data-composer-markdown="" contenteditable="true" id="composer"></div>
        </main>
      </div>
    `);
    const composer = document.querySelector('#composer');
    expect(composer).toBeInstanceOf(HTMLElement);
    if (!(composer instanceof HTMLElement)) return;
    const region = chatGptComposer.findChatRegion(composer);
    const chrome = chatGptComposer.findChatChrome(composer, region);
    expect(region).toBe(document.querySelector('main'));
    expect(chrome).toBe(document.querySelector('#title-bar'));
    expect(chrome).not.toBe(region);
    expect(chrome).not.toBe(document.querySelector('#sidebar-bar'));
    expect(chatGptComposer.findChatChrome(composer, null)).toBe(chrome);
  });

  it('returns null when the ChatGPT title bar is missing', () => {
    const document = regionDocument(`
      <main>
        <div data-composer-markdown="" contenteditable="true" id="composer"></div>
      </main>
    `);
    const composer = document.querySelector('#composer');
    expect(composer).toBeInstanceOf(HTMLElement);
    if (!(composer instanceof HTMLElement)) return;
    const region = chatGptComposer.findChatRegion(composer);
    expect(chatGptComposer.findChatChrome(composer, region)).toBeNull();
  });

  it('finds the Claude title bar and not the sidebar or the chat column', () => {
    const document = regionDocument(`
      <aside data-testid="sidebar" id="sidebar">
        <header data-testid="chat-header" id="sidebar-bar"></header>
      </aside>
      <main id="main-content" data-testid="chat-column">
        <header data-testid="chat-header" id="title-bar">
          <button data-testid="wiggle-controls-actions-share"></button>
        </header>
        <div data-claude-chat-column="true">
          <div data-testid="chat-input" contenteditable="true" id="composer"></div>
        </div>
      </main>
    `);
    const composer = document.querySelector('#composer');
    expect(composer).toBeInstanceOf(HTMLElement);
    if (!(composer instanceof HTMLElement)) return;
    const region = claudeComposer.findChatRegion(composer);
    const chrome = claudeComposer.findChatChrome(composer, region);
    expect(region).toBe(document.querySelector('[data-claude-chat-column]'));
    expect(chrome).toBe(document.querySelector('#title-bar'));
    expect(chrome).not.toBe(region);
    expect(chrome).not.toBe(document.querySelector('#sidebar-bar'));
    expect(claudeComposer.findChatChrome(composer, null)).toBe(chrome);
  });

  it('returns null when the Claude title bar is missing', () => {
    const document = regionDocument(`
      <main id="main-content">
        <div data-claude-chat-column="true">
          <div data-testid="chat-input" contenteditable="true" id="composer"></div>
        </div>
      </main>
    `);
    const composer = document.querySelector('#composer');
    expect(composer).toBeInstanceOf(HTMLElement);
    if (!(composer instanceof HTMLElement)) return;
    const region = claudeComposer.findChatRegion(composer);
    expect(claudeComposer.findChatChrome(composer, region)).toBeNull();
  });

  it('returns null for a Gemini title bar', () => {
    const document = regionDocument(`
      <bard-sidenav-content>
        <header data-testid="chat-header" id="title-bar"></header>
        <input-area-v2>
          <div contenteditable="true" id="composer"></div>
        </input-area-v2>
      </bard-sidenav-content>
    `);
    const composer = document.querySelector('#composer');
    expect(composer).toBeInstanceOf(HTMLElement);
    if (!(composer instanceof HTMLElement)) return;
    const region = geminiComposer.findChatRegion(composer);
    expect(region).toBe(document.querySelector('bard-sidenav-content'));
    expect(geminiComposer.findChatChrome(composer, region)).toBeNull();
  });

  it('reads a textarea value', () => {
    const document = new DOMParser().parseFromString(
      '<textarea id="draft">typed</textarea>',
      'text/html',
    );
    const textarea = document.querySelector('textarea');
    expect(textarea).toBeInstanceOf(HTMLTextAreaElement);
    if (!(textarea instanceof HTMLTextAreaElement)) return;
    expect(readComposerText(textarea)).toBe('typed');
  });
});
