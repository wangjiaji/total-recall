// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  createChatGptAdapter,
  extractActiveChatGptSnapshot,
} from '../../../src/capture/adapters/chatgpt.ts';
import { attachmentSourcesOf } from '../../../src/capture/attachment-sources.ts';
import type { CaptureFailure } from '../../../src/capture/adapters/stub.ts';
import { MAX_FIELD_CHARS } from '../../../src/domain/limits.ts';
import { validateCaptureSnapshot, type CaptureSnapshot } from '../../../src/domain/snapshot.ts';

const adapter = createChatGptAdapter({ now: () => '2026-11-02T00:00:00.000Z' });
const ABC = 'https://chatgpt.com/c/abc';

const FORBIDDEN = [
  'UNSENT COMPOSER TEXT',
  'COPY CONTROL',
  'HIDDEN BRANCH',
  'SCRIPT DECOY',
  'user@example.test',
  'SHADOW DECOY',
  'LIGHT DECOY',
  'SIDEBAR DECOY TITLE',
  'ROLE LABEL',
  'sig=fixture-signed',
  'PAINTED GLYPH',
];

function load(name: string): Document {
  // happy-dom rewrites import.meta.url, so fixture paths are rooted at the project.
  const html = readFileSync(join(process.cwd(), 'tests/fixtures/chatgpt', `${name}.html`), 'utf8');
  return new DOMParser().parseFromString(html, 'text/html');
}

function parse(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html');
}

function isFailure(result: CaptureSnapshot | CaptureFailure): result is CaptureFailure {
  return 'code' in result;
}

function extract(name: string, href = ABC): CaptureSnapshot | CaptureFailure {
  return adapter.extract(load(name), new URL(href));
}

function snapshot(result: CaptureSnapshot | CaptureFailure): CaptureSnapshot {
  expect(isFailure(result)).toBe(false);
  if (isFailure(result)) {
    throw new Error(result.code);
  }
  expect(validateCaptureSnapshot(result).ok).toBe(true);
  return result;
}

function expectFailure(
  result: CaptureSnapshot | CaptureFailure,
  code: CaptureFailure['code'],
): void {
  expect(isFailure(result)).toBe(true);
  if (!isFailure(result)) return;
  expect(result).toEqual({ code });
}

describe('createChatGptAdapter', () => {
  it('reads a finished thread from the transcript root', () => {
    const result = snapshot(extract('thread'));
    expect(result).toMatchObject({
      sourceProvider: 'chatgpt',
      sourceConversationId: 'abc',
      sourceUrl: 'https://chatgpt.com/c/abc',
      sourceTitle: 'Fixture conversation',
      capturedAt: '2026-11-02T00:00:00.000Z',
      adapterId: 'chatgpt-dom',
      adapterVersion: '3',
      warnings: [],
    });
    expect(result.messages.map((message) => message.role)).toEqual(['user', 'assistant']);
    expect(result.messages.map((message) => message.sourceMessageId)).toEqual([
      'fixture-user-1',
      'fixture-assistant-1',
    ]);
    expect(result.messages[1]?.content).toEqual([
      { type: 'text', text: 'Hello there' },
      { type: 'text', text: 'Second paragraph' },
    ]);
    for (const message of result.messages) {
      expect(message).not.toHaveProperty('isPartial');
    }
    const serialized = JSON.stringify(result);
    for (const needle of FORBIDDEN) {
      expect(serialized).not.toContain(needle);
    }
    expect(JSON.stringify(result.warnings)).not.toContain('Fixture user line');
    expect(JSON.stringify(result.warnings)).not.toContain('https://');
  });

  it('keeps www and chat.openai.com hosts in sourceUrl', () => {
    expect(snapshot(extract('thread', 'https://www.chatgpt.com/c/abc')).sourceUrl).toBe(
      'https://www.chatgpt.com/c/abc',
    );
    expect(snapshot(extract('thread', 'https://chat.openai.com/c/abc')).sourceUrl).toBe(
      'https://chat.openai.com/c/abc',
    );
  });

  it('omits a generic or over-long document title and ignores inactive sidebar titles', () => {
    const generic = load('thread');
    generic.title = 'ChatGPT';
    expect(snapshot(adapter.extract(generic, new URL(ABC))).sourceTitle).toBeUndefined();

    const marketing = load('thread');
    marketing.title = 'ChatGPT: Chat, Work, Create & Code with AI';
    expect(snapshot(adapter.extract(marketing, new URL(ABC))).sourceTitle).toBeUndefined();

    const overlong = load('thread');
    overlong.title = 'a'.repeat(MAX_FIELD_CHARS + 1);
    expect(snapshot(adapter.extract(overlong, new URL(ABC))).sourceTitle).toBeUndefined();
  });

  it('emits one code block and does not repeat the code as text', () => {
    const result = snapshot(extract('code'));
    const content = result.messages[0]?.content;
    expect(content).toEqual([
      { type: 'text', text: 'Before' },
      { type: 'code', text: 'print("fixture")' },
      { type: 'text', text: 'after' },
    ]);
    expect(content?.[1]).not.toHaveProperty('language');
    expect(
      content?.filter((block) => block.type === 'text').map((block) => block.text),
    ).not.toContain('print("fixture")');
  });

  it('reads hidden math source text and the display cue, dropping painted glyphs', () => {
    const result = snapshot(extract('math'));
    expect(result.messages[0]?.content).toEqual([
      { type: 'text', text: 'Inline' },
      { type: 'math', text: 'x^2', displayMode: 'inline' },
      { type: 'text', text: 'end' },
      { type: 'math', text: 'y=x^2', displayMode: 'block' },
    ]);
    expect(JSON.stringify(result)).not.toContain('PAINTED GLYPH');
    expect(result.warnings).toEqual([]);
  });

  it('keeps visible math glyphs and warns once when no source node exists', () => {
    const result = snapshot(extract('math-missing'));
    expect(result.messages[0]?.content).toEqual([
      { type: 'text', text: 'Visible KEPT GLYPH text' },
    ]);
    expect(result.warnings).toEqual([
      { code: 'math-source-unavailable', message: 'Visible math had no source text.' },
    ]);
    expect(JSON.stringify(result.warnings)).not.toContain('KEPT GLYPH');
  });

  it('emits a file chip without a signed url and keeps a clean https url', () => {
    const result = snapshot(extract('file'));
    expect(result.messages[0]?.content).toEqual([
      { type: 'attachment-ref', kind: 'image', label: 'fixture.png' },
    ]);
    expect(result.messages[0]?.content[0]).not.toHaveProperty('url');
    expect(result.messages[0]?.content.some((block) => block.type === 'unsupported')).toBe(false);
    expect(result.messages[1]?.content).toEqual([
      { type: 'text', text: 'Caption' },
      {
        type: 'attachment-ref',
        kind: 'image',
        label: 'clean.png',
        url: 'https://cdn.example/clean.png',
      },
    ]);
    expect(JSON.stringify(result)).not.toContain('sig=fixture-signed');
    expect(result.messages[2]?.content).toEqual([
      { type: 'attachment-ref', kind: 'image', label: 'fragment.png' },
      { type: 'attachment-ref', kind: 'image', label: 'data.png' },
    ]);
    expect(result.messages[2]?.content[0]).not.toHaveProperty('url');
    expect(result.messages[2]?.content[1]).not.toHaveProperty('url');
    expect(JSON.stringify(result)).not.toContain('fixture-fragment');
    expect(JSON.stringify(result)).not.toContain('fixture-data');
  });

  it('turns a visible turn with no extractable content into one unsupported block', () => {
    const result = snapshot(extract('unsupported'));
    expect(result.messages[0]?.content).toEqual([
      { type: 'unsupported', label: 'Unsupported visible turn' },
    ]);
    expect(result.messages[0]?.content[0]).not.toHaveProperty('text');
    expect(result.messages[0]?.content[0]).not.toHaveProperty('url');
    expect(JSON.stringify(result)).not.toContain('COPY CONTROL');
  });

  it('ignores a light-dom shadow decoy', () => {
    const document = load('thread');
    const host = document.querySelector('[data-chatgpt-search-message-ids]');
    if (!host) throw new Error('fixture host missing');
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = '<p>SHADOW DECOY</p>';
    const result = snapshot(adapter.extract(document, new URL(ABC)));
    expect(JSON.stringify(result)).not.toContain('SHADOW DECOY');
    expect(result.messages[0]?.content).toEqual([{ type: 'text', text: 'Fixture user line' }]);
  });

  it('collapses two unknown roles into one warning', () => {
    const result = snapshot(extract('unknown-role'));
    expect(result.messages.map((message) => message.role)).toEqual(['unknown', 'unknown']);
    expect(result.warnings).toEqual([
      { code: 'unknown-role', message: 'A turn used an unmapped role.' },
    ]);
    expect(JSON.stringify(result.warnings)).not.toContain('First unknown');
    expect(JSON.stringify(result.warnings)).not.toContain('https://');
  });

  it('keeps identical consecutive turns as two messages when their provider ids differ', () => {
    const result = snapshot(extract('duplicates'));
    expect(result.messages.map((message) => message.sourceMessageId)).toEqual([
      'dup-1',
      'dup-2',
      undefined,
    ]);
    expect(result.messages[2]).not.toHaveProperty('sourceMessageId');
    expect(result.messages[0]?.content).toEqual(result.messages[1]?.content);
    expect(result.messages).toHaveLength(3);
  });

  it('uses the url conversation id and ignores a decoy id planted in the document', () => {
    const first = snapshot(extract('two-url', 'https://chatgpt.com/c/one'));
    const second = snapshot(extract('two-url', 'https://www.chatgpt.com/c/two'));
    expect(first.sourceConversationId).toBe('one');
    expect(second.sourceConversationId).toBe('two');
    expect(second.sourceUrl).toBe('https://www.chatgpt.com/c/two');
    expect(JSON.stringify(first)).not.toContain('decoy-not-used');
    expect(JSON.stringify(second)).not.toContain('decoy-not-used');
  });

  it('reads each message from its own preceding role heading', () => {
    const html = `<!doctype html><title>Fixture conversation</title>
      <div data-thread-find-target>
        <h4 data-conversation-role="user"><span>ROLE LABEL</span></h4>
        <div data-chatgpt-search-message-ids="own-1"><div>First line</div></div>
        <h4 data-conversation-role="assistant"><span>ROLE LABEL</span></h4>
        <div data-chatgpt-search-message-ids="own-2"><div>Second line</div></div>
      </div>`;
    const document = new DOMParser().parseFromString(html, 'text/html');
    const result = snapshot(adapter.extract(document, new URL(ABC)));
    expect(result.messages.map((message) => message.role)).toEqual(['user', 'assistant']);
    expect(result.messages.map((message) => message.sourceMessageId)).toEqual(['own-1', 'own-2']);
  });

  it('returns layout-changed when a later message has no role heading of its own', () => {
    const html = `<!doctype html><title>Fixture conversation</title>
      <div data-thread-find-target>
        <h4 data-conversation-role="user"><span>ROLE LABEL</span></h4>
        <div data-chatgpt-search-message-ids="own-1"><div>First line</div></div>
        <div data-chatgpt-search-message-ids="own-2"><div>No cue</div></div>
      </div>`;
    const document = new DOMParser().parseFromString(html, 'text/html');
    expectFailure(adapter.extract(document, new URL(ABC)), 'layout-changed');
  });

  it('returns no-conversation when the dom conversation id lags the url', () => {
    expectFailure(extract('thread', 'https://chatgpt.com/c/other'), 'no-conversation');
  });

  it('reads the first transcript root when a later root matches the url', () => {
    const html = `<!doctype html><title>Old thread</title>
      <div data-thread-find-target data-chatgpt-conversation-selection-target="stale">
        <h4 data-conversation-role="user"><span>ROLE LABEL</span></h4>
        <div data-chatgpt-search-message-ids="old-1"><div>Previous thread</div></div>
      </div>
      <div data-thread-find-target data-chatgpt-conversation-selection-target="abc">
        <h4 data-conversation-role="user"><span>ROLE LABEL</span></h4>
        <div data-chatgpt-search-message-ids="live-1"><div>Visible thread</div></div>
      </div>`;
    const document = new DOMParser().parseFromString(html, 'text/html');
    const result = snapshot(adapter.extract(document, new URL(ABC)));
    expect(result.messages.map((message) => message.sourceMessageId)).toEqual(['old-1']);
    expect(result.messages[0]?.content).toEqual([{ type: 'text', text: 'Previous thread' }]);
  });

  it('auto-capture reads the mounted root that matches the url', () => {
    document.body.innerHTML = [
      '<div data-thread-find-target data-chatgpt-conversation-selection-target="stale">',
      '<div data-chatgpt-search-message-ids="old-1"><h4 data-conversation-role="user"><span>ROLE LABEL</span></h4><p>Previous thread</p></div>',
      '</div>',
      '<div data-thread-find-target data-chatgpt-conversation-selection-target="abc">',
      '<div data-chatgpt-search-message-ids="live-1"><h4 data-conversation-role="user"><span>ROLE LABEL</span></h4><p>Visible thread</p></div>',
      '</div>',
    ].join('');
    window.location.href = ABC;
    try {
      const result = snapshot(
        extractActiveChatGptSnapshot(document, ABC, () => '2026-11-02T00:00:00.000Z'),
      );
      expect(result.messages.map((message) => message.sourceMessageId)).toEqual(['live-1']);
      expect(result.messages[0]?.content).toEqual([{ type: 'text', text: 'Visible thread' }]);
    } finally {
      window.location.href = 'http://localhost:3000/';
      document.body.replaceChildren();
    }
  });

  it('auto-capture does not read the first root when no mounted root matches the url', () => {
    document.body.innerHTML = [
      '<div data-thread-find-target data-chatgpt-conversation-selection-target="stale">',
      '<div data-chatgpt-search-message-ids="old-1"><h4 data-conversation-role="user"><span>ROLE LABEL</span></h4><p>Previous thread</p></div>',
      '</div>',
      '<div data-thread-find-target data-chatgpt-conversation-selection-target="other">',
      '<div data-chatgpt-search-message-ids="live-1"><h4 data-conversation-role="user"><span>ROLE LABEL</span></h4><p>Other thread</p></div>',
      '</div>',
    ].join('');
    window.location.href = ABC;
    try {
      expectFailure(
        extractActiveChatGptSnapshot(document, ABC, () => '2026-11-02T00:00:00.000Z'),
        'no-conversation',
      );
    } finally {
      window.location.href = 'http://localhost:3000/';
      document.body.replaceChildren();
    }
  });

  it('returns no-conversation for urls that are not one chatgpt /c/ id', () => {
    const hrefs = [
      'https://chatgpt.com',
      'https://chatgpt.com/',
      'https://chatgpt.com/c',
      'https://chatgpt.com/c/',
      'https://chatgpt.com/c/%20',
      'https://chatgpt.com/c/%',
      'https://chatgpt.com/c/abc//',
      'https://chatgpt.com/c/abc/extra',
      'https://chatgpt.com/share/abc',
      'https://chatgpt.com/g/g-fixture/c/abc',
      'http://chatgpt.com/c/abc',
      'https://cdn.chatgpt.com/c/abc',
      'https://claude.ai/chat/abc',
    ];
    for (const href of hrefs) {
      expectFailure(extract('thread', href), 'no-conversation');
    }
  });

  it('returns no-conversation for an empty transcript and layout-changed when the root or a role is missing', () => {
    expectFailure(extract('empty'), 'no-conversation');
    expectFailure(extract('missing-root'), 'layout-changed');
    expectFailure(extract('no-role'), 'layout-changed');
  });

  it('returns layout-changed when dom access throws', () => {
    const document = load('thread');
    // Assigning querySelector matches a deprecated tag-name overload.
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- force extract's DOM read to throw
    document.querySelector = () => {
      throw new Error('boom');
    };
    expectFailure(adapter.extract(document, new URL(ABC)), 'layout-changed');
  });

  it('attaches a figure outside the message node to the next message in the turn', () => {
    const result = snapshot(extract('turn-figure'));
    expect(result.messages[0]?.content).toEqual([{ type: 'text', text: 'User line' }]);
    expect(result.messages[0]?.content.some((block) => block.type === 'attachment-ref')).toBe(
      false,
    );
    expect(result.messages[1]?.content).toEqual([
      { type: 'attachment-ref', kind: 'image', label: 'Fixture plot' },
      { type: 'text', text: 'fixture.png' },
    ]);
    expect(result.messages[1]?.content[0]).not.toHaveProperty('url');
    expect(attachmentSourcesOf(result)[0]?.readUrl).toBe(
      'data:application/octet-stream;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    );
    expect(result.warnings).toEqual([]);
    expect(JSON.stringify(result)).not.toContain('iVBORw0KGgo');
  });

  it('labels a loose figure Image and skips hidden, bare, and draft images', () => {
    const html = `<!doctype html><title>Fixture conversation</title>
      <div data-thread-find-target>
        <div data-turn-key="edges">
          <h4 data-conversation-role="user"><span>ROLE LABEL</span></h4>
          <div data-chatgpt-search-message-ids="user"><p>User line</p></div>
          <figure><img alt="" src="https://cdn.example/plain.png" /></figure>
          <div hidden>
            <figure><img alt="hidden.png" src="https://cdn.example/hidden.png" /></figure>
          </div>
          <img alt="avatar.png" src="https://cdn.example/avatar.png" />
          <div contenteditable="true">
            <figure><img alt="draft.png" src="https://cdn.example/draft.png" /></figure>
          </div>
          <h4 data-conversation-role="assistant"><span>ROLE LABEL</span></h4>
          <div data-chatgpt-search-message-ids="assistant"><p>Answer</p></div>
          <figure>
            <img alt="one.png" src="https://cdn.example/one.png" />
            <img alt="two.png" src="https://cdn.example/two.png" />
          </figure>
        </div>
        <div>
          <h4 data-conversation-role="user"><span>ROLE LABEL</span></h4>
          <div data-chatgpt-search-message-ids="loose"><p>No turn</p></div>
          <figure><img alt="outside.png" src="https://cdn.example/outside.png" /></figure>
        </div>
        <div data-turn-key="only" hidden>
          <h4 data-conversation-role="assistant"><span>ROLE LABEL</span></h4>
          <div data-chatgpt-search-message-ids="hidden-message"><p>HIDDEN BRANCH</p></div>
        </div>
      </div>`;
    const result = snapshot(adapter.extract(parse(html), new URL(ABC)));
    expect(result.messages.map((message) => message.sourceMessageId)).toEqual([
      'user',
      'assistant',
      'loose',
    ]);
    expect(result.messages[0]?.content).toEqual([{ type: 'text', text: 'User line' }]);
    expect(result.messages[1]?.content).toEqual([
      {
        type: 'attachment-ref',
        kind: 'image',
        label: 'Image',
        url: 'https://cdn.example/plain.png',
      },
      { type: 'text', text: 'Answer' },
      {
        type: 'attachment-ref',
        kind: 'image',
        label: 'one.png',
        url: 'https://cdn.example/one.png',
      },
      {
        type: 'attachment-ref',
        kind: 'image',
        label: 'two.png',
        url: 'https://cdn.example/two.png',
      },
    ]);
    expect(result.messages[2]?.content).toEqual([{ type: 'text', text: 'No turn' }]);
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain('hidden.png');
    expect(serialized).not.toContain('avatar.png');
    expect(serialized).not.toContain('draft.png');
    expect(serialized).not.toContain('outside.png');
    expect(serialized).not.toContain('HIDDEN BRANCH');
  });

  it('keeps a message that is only a loose figure free of the unsupported placeholder', () => {
    const html = `<!doctype html><title>Fixture conversation</title>
      <div data-thread-find-target>
        <div data-turn-key="only-figure">
          <h4 data-conversation-role="assistant"><span>ROLE LABEL</span></h4>
          <div data-chatgpt-search-message-ids="only"></div>
          <figure><img alt="only.png" src="https://cdn.example/only.png" /></figure>
        </div>
      </div>`;
    const result = snapshot(adapter.extract(parse(html), new URL(ABC)));
    expect(result.messages[0]?.content).toEqual([
      {
        type: 'attachment-ref',
        kind: 'image',
        label: 'only.png',
        url: 'https://cdn.example/only.png',
      },
    ]);
    expect(JSON.stringify(result)).not.toContain('Unsupported visible turn');
  });

  it('attaches a loose figure to the previous visible message when the next message is hidden', () => {
    const html = `<!doctype html><title>Fixture conversation</title>
      <div data-thread-find-target>
        <div data-turn-key="branch">
          <h4 data-conversation-role="user"><span>ROLE LABEL</span></h4>
          <div data-chatgpt-search-message-ids="user"><p>User line</p></div>
          <figure><img alt="plot.png" src="https://cdn.example/plot.png" /></figure>
          <div hidden>
            <h4 data-conversation-role="assistant"><span>ROLE LABEL</span></h4>
            <div data-chatgpt-search-message-ids="hidden"><p>HIDDEN BRANCH</p></div>
          </div>
        </div>
      </div>`;
    const result = snapshot(adapter.extract(parse(html), new URL(ABC)));
    expect(result.messages).toHaveLength(1);
    expect(result.messages[0]?.content).toEqual([
      { type: 'text', text: 'User line' },
      {
        type: 'attachment-ref',
        kind: 'image',
        label: 'plot.png',
        url: 'https://cdn.example/plot.png',
      },
    ]);
    expect(JSON.stringify(result)).not.toContain('HIDDEN BRANCH');
  });

  it('reads KaTeX annotation text without a math-source warning', () => {
    const result = snapshot(extract('math-katex'));
    expect(result.messages[0]?.content).toEqual([
      { type: 'text', text: 'See' },
      { type: 'math', text: 'x^2', displayMode: 'inline' },
      { type: 'text', text: 'end' },
      { type: 'math', text: 'y=x^2', displayMode: 'block' },
    ]);
    expect(result.warnings).toEqual([]);
    expect(JSON.stringify(result)).not.toContain('PAINTED GLYPH');
  });
});
