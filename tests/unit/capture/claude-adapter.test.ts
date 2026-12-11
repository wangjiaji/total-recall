// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createClaudeAdapter } from '../../../src/capture/adapters/claude.ts';
import { attachmentSourcesOf } from '../../../src/capture/attachment-sources.ts';
import type { CaptureFailure } from '../../../src/capture/adapters/stub.ts';
import { MAX_FIELD_CHARS } from '../../../src/domain/limits.ts';
import { validateCaptureSnapshot, type CaptureSnapshot } from '../../../src/domain/snapshot.ts';

const adapter = createClaudeAdapter({ now: () => '2026-11-04T00:00:00.000Z' });
const ABC = 'https://claude.ai/chat/abc';

const FORBIDDEN = [
  'UNSENT COMPOSER TEXT',
  'COPY CONTROL',
  'HIDDEN BRANCH',
  'SCRIPT DECOY',
  'user@example.test',
  'SIDEBAR DECOY TITLE',
  'FIND OMITTED',
  'TURN STATUS',
  'SUGGESTED ACTIONS',
  'MESSAGE ACTIONS',
];

function load(name: string): Document {
  // happy-dom rewrites import.meta.url, so fixture paths are rooted at the project.
  const html = readFileSync(join(process.cwd(), 'tests/fixtures/claude', `${name}.html`), 'utf8');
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

describe('createClaudeAdapter', () => {
  it('reads a finished thread from the transcript feed', () => {
    const result = snapshot(extract('thread'));
    expect(result).toMatchObject({
      sourceProvider: 'claude',
      sourceConversationId: 'abc',
      sourceUrl: 'https://claude.ai/chat/abc',
      sourceTitle: 'Fixture conversation',
      capturedAt: '2026-11-04T00:00:00.000Z',
      adapterId: 'claude-dom',
      adapterVersion: '3',
      warnings: [],
    });
    expect(result.messages.map((message) => message.role)).toEqual(['user', 'assistant']);
    expect(result.messages.map((message) => message.sourceMessageId)).toEqual([
      'fixture-user-1',
      'fixture-assistant-1',
    ]);
    expect(result.messages[0]?.content).toEqual([
      { type: 'attachment-ref', kind: 'image', label: 'fixture.png' },
      { type: 'text', text: 'Fixture user line' },
    ]);
    expect(result.messages[0]?.content[0]).not.toHaveProperty('url');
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

  it('keeps the www host in sourceUrl', () => {
    expect(snapshot(extract('thread', 'https://www.claude.ai/chat/abc')).sourceUrl).toBe(
      'https://www.claude.ai/chat/abc',
    );
  });

  it('omits the untitled title, the unsaved document title, and an over-long title', () => {
    const untitled = load('thread');
    untitled.title = 'New chat';
    expect(snapshot(adapter.extract(untitled, new URL(ABC))).sourceTitle).toBeUndefined();

    const unsaved = load('thread');
    unsaved.title = 'New chat - Claude';
    expect(snapshot(adapter.extract(unsaved, new URL(ABC))).sourceTitle).toBeUndefined();

    const overlong = load('thread');
    overlong.title = 'a'.repeat(MAX_FIELD_CHARS + 1);
    expect(snapshot(adapter.extract(overlong, new URL(ABC))).sourceTitle).toBeUndefined();
    expect(JSON.stringify(snapshot(extract('thread')))).not.toContain('SIDEBAR DECOY TITLE');
  });

  it('emits one attachment for a file-only turn and drops unsafe hrefs', () => {
    const result = snapshot(extract('file'));
    expect(result.messages[0]?.content).toEqual([
      {
        type: 'attachment-ref',
        kind: 'image',
        label: 'fixture.png',
        url: 'https://cdn.example/fixture.png',
      },
    ]);
    expect(result.messages[0]?.content.some((block) => block.type === 'unsupported')).toBe(false);
    expect(result.messages[1]?.content).toEqual([
      { type: 'attachment-ref', kind: 'image', label: 'signed.png' },
      { type: 'attachment-ref', kind: 'image', label: 'fragment.png' },
      { type: 'attachment-ref', kind: 'image', label: 'data.png' },
      { type: 'attachment-ref', kind: 'image', label: 'secret.png' },
    ]);
    for (const block of result.messages[1]?.content ?? []) {
      expect(block).not.toHaveProperty('url');
    }
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain('sig=fixture-signed');
    expect(serialized).not.toContain('fixture-fragment');
    expect(serialized).not.toContain('fixture-data');
    expect(serialized).not.toContain('fixture-user');
    expect(serialized).not.toContain('fixture-secret');
  });

  it('turns a visible turn with no extractable content into one unsupported block', () => {
    const result = snapshot(extract('unsupported'));
    expect(result.messages[0]?.content).toEqual([
      { type: 'unsupported', label: 'Unsupported visible turn' },
    ]);
    expect(JSON.stringify(result)).not.toContain('COPY CONTROL');
  });

  it('ignores a light-dom shadow decoy', () => {
    const document = load('thread');
    const host = document.querySelector('[data-cds="UserMessage"]');
    if (!host) throw new Error('fixture host missing');
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = '<p>SHADOW DECOY</p>';
    const result = snapshot(adapter.extract(document, new URL(ABC)));
    expect(JSON.stringify(result)).not.toContain('SHADOW DECOY');
    expect(result.messages[0]?.content).toEqual([
      { type: 'attachment-ref', kind: 'image', label: 'fixture.png' },
      { type: 'text', text: 'Fixture user line' },
    ]);
  });

  it('reads a role cue from each turn ancestor below the feed', () => {
    const html = `<!doctype html><title>Ancestor cues - Claude</title>
      <div role="feed">
        <div data-cds="UserMessage">
          <div role="article" data-turn-key="own-1"><p>First line</p></div>
        </div>
        <div data-cds="AssistantMessage">
          <div role="article" data-turn-key="own-2"><p>Second line</p></div>
        </div>
      </div>`;
    const document = new DOMParser().parseFromString(html, 'text/html');
    const result = snapshot(adapter.extract(document, new URL(ABC)));
    expect(result.messages.map((message) => message.role)).toEqual(['user', 'assistant']);
    expect(result.messages.map((message) => message.sourceMessageId)).toEqual(['own-1', 'own-2']);
    expect(result.sourceTitle).toBe('Ancestor cues');
  });

  it('reads a role cue from data-cds on the article', () => {
    const html = `<!doctype html><title>Article cue - Claude</title>
      <div role="feed">
        <div role="article" data-cds="UserMessage">
          <div data-turn-key="article-1"><p>First line</p></div>
        </div>
        <div role="article" data-cds="AssistantMessage">
          <div data-turn-key="article-2"><p>Second line</p></div>
        </div>
      </div>`;
    const document = new DOMParser().parseFromString(html, 'text/html');
    const result = snapshot(adapter.extract(document, new URL(ABC)));
    expect(result.messages.map((message) => message.role)).toEqual(['user', 'assistant']);
    expect(result.messages.map((message) => message.sourceMessageId)).toEqual([
      'article-1',
      'article-2',
    ]);
  });

  it('returns layout-changed when a later turn has no cue of its own', () => {
    const html = `<!doctype html><title>Fixture conversation - Claude</title>
      <div role="feed">
        <div data-cds="UserMessage">
          <div role="article" data-turn-key="own-1"><p>First line</p></div>
        </div>
        <div role="article" data-turn-key="own-2"><p>No cue</p></div>
      </div>`;
    const document = new DOMParser().parseFromString(html, 'text/html');
    expectFailure(adapter.extract(document, new URL(ABC)), 'layout-changed');
  });

  it('returns layout-changed when the only role cue is on the feed', () => {
    const html = `<!doctype html><title>Fixture conversation - Claude</title>
      <div role="feed" data-cds="UserMessage">
        <div role="article" data-turn-key="own-1"><p>Only line</p></div>
      </div>`;
    const document = new DOMParser().parseFromString(html, 'text/html');
    expectFailure(adapter.extract(document, new URL(ABC)), 'layout-changed');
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

  it('keeps distinct turn ids and drops shared, split, or over-long ids', () => {
    const document = load('message-ids');
    const long = document.querySelector('[data-turn-key="long-id"]');
    if (!long) throw new Error('long id turn missing');
    long.setAttribute('data-turn-key', 'a'.repeat(MAX_FIELD_CHARS + 1));
    const result = snapshot(adapter.extract(document, new URL(ABC)));
    expect(result.messages).toHaveLength(6);
    expect(result.messages[0]?.content).toEqual(result.messages[1]?.content);
    expect(result.messages.map((message) => message.sourceMessageId)).toEqual([
      'dup-1',
      'dup-2',
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
    for (const message of result.messages.slice(2)) {
      expect(message).not.toHaveProperty('sourceMessageId');
    }
  });

  it('uses the url conversation id and ignores a decoy id planted in the document', () => {
    const first = snapshot(extract('two-url', 'https://claude.ai/chat/one'));
    const second = snapshot(extract('two-url', 'https://www.claude.ai/chat/two'));
    expect(first.sourceConversationId).toBe('one');
    expect(second.sourceConversationId).toBe('two');
    expect(second.sourceUrl).toBe('https://www.claude.ai/chat/two');
    expect(JSON.stringify(first)).not.toContain('decoy-not-used');
    expect(JSON.stringify(second)).not.toContain('decoy-not-used');
  });

  it('returns no-conversation for urls that are not one saved /chat/ id', () => {
    const hrefs = [
      'https://claude.ai',
      'https://claude.ai/',
      'https://claude.ai/new',
      'https://claude.ai/chat',
      'https://claude.ai/chat/',
      'https://claude.ai/chat/%20',
      'https://claude.ai/chat/%',
      'https://claude.ai/chat/abc//',
      'https://claude.ai/chat/abc/extra',
      `https://claude.ai/chat/${'a'.repeat(MAX_FIELD_CHARS + 1)}`,
      'http://claude.ai/chat/abc',
      'https://chatgpt.com/c/abc',
    ];
    for (const href of hrefs) {
      expectFailure(extract('thread', href), 'no-conversation');
    }
  });

  it('returns no-conversation for an empty transcript and layout-changed when the feed or a role is missing', () => {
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

  it('labels a file thumbnail from its aria-label and keeps the caption', () => {
    const result = snapshot(extract('thumbnail-aria-label'));
    expect(result.messages[0]?.content).toEqual([
      {
        type: 'attachment-ref',
        kind: 'image',
        label: 'fixture.webp',
        url: 'https://cdn.example/fixture.webp',
      },
      { type: 'text', text: 'Caption line' },
    ]);
    expect(attachmentSourcesOf(result)[0]?.readUrl).toBe('https://cdn.example/fixture.webp');
  });

  it('labels a thumbnail Image when the chip has no aria-label and leaves a quote chip as text', () => {
    const html = `<!doctype html><title>Fixture conversation - Claude</title>
      <div role="feed">
        <div role="article">
          <div data-cds="UserMessage" data-turn-key="plain">
            <button type="button" data-testid="file-thumbnail">
              <img alt="" src="https://cdn.example/plain.webp" />
            </button>
          </div>
        </div>
        <div role="article">
          <div data-cds="UserMessage" data-turn-key="quote">
            <div data-cds="MessageAttachmentsQuote">Quoted line</div>
          </div>
        </div>
      </div>`;
    const result = snapshot(
      adapter.extract(new DOMParser().parseFromString(html, 'text/html'), new URL(ABC)),
    );
    expect(result.messages[0]?.content).toEqual([
      {
        type: 'attachment-ref',
        kind: 'image',
        label: 'Image',
        url: 'https://cdn.example/plain.webp',
      },
    ]);
    expect(result.messages[1]?.content).toEqual([{ type: 'text', text: 'Quoted line' }]);
  });

  it('leaves a labelled file thumbnail with no image as text', () => {
    const html = `<!doctype html><title>Fixture conversation - Claude</title>
      <div role="feed">
        <div role="article">
          <div data-cds="UserMessage" data-turn-key="notes">
            <button type="button" data-testid="file-thumbnail" aria-label="notes.txt">Notes</button>
          </div>
        </div>
      </div>`;
    const result = snapshot(
      adapter.extract(new DOMParser().parseFromString(html, 'text/html'), new URL(ABC)),
    );
    expect(result.messages[0]?.content).toEqual([{ type: 'text', text: 'Notes' }]);
    expect(JSON.stringify(result)).not.toContain('attachment-ref');
    expect(JSON.stringify(result)).not.toContain('notes.txt');
  });

  it('reads KaTeX annotation text and warns when a math element has no annotation', () => {
    const captured = snapshot(extract('math'));
    expect(captured.messages[0]?.content).toEqual([
      { type: 'text', text: 'See' },
      { type: 'math', text: 'x^2', displayMode: 'inline' },
      { type: 'text', text: 'end' },
      { type: 'math', text: 'y=x^2', displayMode: 'block' },
    ]);
    expect(captured.warnings).toEqual([]);
    expect(JSON.stringify(captured)).not.toContain('PAINTED GLYPH');

    const missing = `<!doctype html><html><head><title>Fixture conversation - Claude</title></head><body>
      <div role="feed"><div role="article">
        <div data-cds="AssistantMessage" data-turn-key="fixture-missing">
          <p>Visible <math><mi>KEPT GLYPH</mi></math> text</p>
        </div>
      </div></div>
    </body></html>`;
    const warned = snapshot(
      adapter.extract(new DOMParser().parseFromString(missing, 'text/html'), new URL(ABC)),
    );
    expect(warned.warnings).toEqual([
      { code: 'math-source-unavailable', message: 'Visible math had no source text.' },
    ]);
    expect(warned.messages[0]?.content).toEqual([
      { type: 'text', text: 'Visible KEPT GLYPH text' },
    ]);
  });
});
