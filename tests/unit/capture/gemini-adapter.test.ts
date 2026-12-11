// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createGeminiAdapter } from '../../../src/capture/adapters/gemini.ts';
import { attachmentSourcesOf } from '../../../src/capture/attachment-sources.ts';
import type { CaptureFailure } from '../../../src/capture/adapters/stub.ts';
import { MAX_FIELD_CHARS } from '../../../src/domain/limits.ts';
import { validateCaptureSnapshot, type CaptureSnapshot } from '../../../src/domain/snapshot.ts';

const adapter = createGeminiAdapter({ now: () => '2026-11-05T00:00:00.000Z' });
const ABC = 'https://gemini.google.com/app/abc';

const FORBIDDEN = [
  'UNSENT COMPOSER TEXT',
  'COPY CONTROL',
  'HIDDEN BRANCH',
  'SCRIPT DECOY',
  'user@example.test',
  'SIDEBAR DECOY TITLE',
  'ARTIFACT CARD',
  'FOLLOW UP',
  'FEEDBACK',
];

function load(name: string): Document {
  // happy-dom rewrites import.meta.url, so fixture paths are rooted at the project.
  const html = readFileSync(join(process.cwd(), 'tests/fixtures/gemini', `${name}.html`), 'utf8');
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

describe('createGeminiAdapter', () => {
  it('reads a finished thread from the conversation container', () => {
    const result = snapshot(extract('thread'));
    expect(result).toMatchObject({
      sourceProvider: 'gemini',
      sourceConversationId: 'abc',
      sourceUrl: 'https://gemini.google.com/app/abc',
      sourceTitle: 'Fixture conversation',
      capturedAt: '2026-11-05T00:00:00.000Z',
      adapterId: 'gemini-dom',
      adapterVersion: '3',
      warnings: [
        {
          code: 'attachment-unavailable',
          message: 'Attachment bytes were not stored.',
        },
      ],
    });
    expect(result.messages.map((message) => message.role)).toEqual(['user', 'assistant']);
    expect(result.messages[0]?.content).toEqual([{ type: 'text', text: 'Fixture user line' }]);
    expect(result.messages[1]?.content).toEqual([
      { type: 'text', text: 'Hello there' },
      { type: 'text', text: 'Second paragraph' },
      { type: 'attachment-ref', kind: 'artifact', label: 'Artifact' },
    ]);
    for (const message of result.messages) {
      expect(message).not.toHaveProperty('isPartial');
      expect(message).not.toHaveProperty('sourceMessageId');
    }
    const serialized = JSON.stringify(result);
    for (const needle of FORBIDDEN) {
      expect(serialized).not.toContain(needle);
    }
    expect(JSON.stringify(result.warnings)).not.toContain('Fixture user line');
    expect(JSON.stringify(result.warnings)).not.toContain('Hello there');
    expect(JSON.stringify(result.warnings)).not.toContain('https://');
  });

  it('keeps the gemini host in sourceUrl', () => {
    expect(snapshot(extract('thread')).sourceUrl).toBe('https://gemini.google.com/app/abc');
  });

  it('omits the untitled title, the affixed generic title, and an over-long title', () => {
    const untitled = load('thread');
    untitled.title = 'Google Gemini';
    expect(snapshot(adapter.extract(untitled, new URL(ABC))).sourceTitle).toBeUndefined();

    const affixed = load('thread');
    affixed.title = 'Google Gemini - Google Gemini';
    expect(snapshot(adapter.extract(affixed, new URL(ABC))).sourceTitle).toBeUndefined();

    const overlong = load('thread');
    overlong.title = 'a'.repeat(MAX_FIELD_CHARS + 1);
    expect(snapshot(adapter.extract(overlong, new URL(ABC))).sourceTitle).toBeUndefined();

    const rawOverlong = load('thread');
    rawOverlong.title = `${'a'.repeat(MAX_FIELD_CHARS)} - Google Gemini`;
    expect(snapshot(adapter.extract(rawOverlong, new URL(ABC))).sourceTitle).toBeUndefined();
    expect(JSON.stringify(snapshot(extract('thread')))).not.toContain('SIDEBAR DECOY TITLE');
  });

  it('claims inline math from data-math and drops the painted glyphs', () => {
    const result = snapshot(extract('math'));
    expect(result.messages[1]?.content).toEqual([
      { type: 'text', text: 'See' },
      { type: 'math', text: 'x+y', displayMode: 'inline' },
      { type: 'text', text: 'end' },
    ]);
    expect(JSON.stringify(result)).not.toContain('PAINTED GLYPH');
    expect(result.messages[1]?.content.filter((block) => block.type === 'math')).toHaveLength(1);
    expect(JSON.stringify(result.warnings)).not.toContain('x+y');
    expect(JSON.stringify(result.warnings)).not.toContain('https://');
  });

  it('ignores a light-dom shadow decoy', () => {
    const document = load('thread');
    const host = document.querySelector('.query-content');
    if (!host) throw new Error('fixture host missing');
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = '<p>SHADOW DECOY</p>';
    const result = snapshot(adapter.extract(document, new URL(ABC)));
    expect(JSON.stringify(result)).not.toContain('SHADOW DECOY');
    expect(result.messages[0]?.content).toEqual([{ type: 'text', text: 'Fixture user line' }]);
  });

  it('reads a role cue from each turn ancestor below the transcript', () => {
    const html = `<!doctype html><title>Ancestor cues - Google Gemini</title>
      <div class="conversation-container">
        <div>
          <user-query>
            <div class="query-content"><p>First line</p></div>
          </user-query>
        </div>
        <div>
          <model-response>
            <message-content><p>Second line</p></message-content>
          </model-response>
        </div>
      </div>`;
    const document = new DOMParser().parseFromString(html, 'text/html');
    const result = snapshot(adapter.extract(document, new URL(ABC)));
    expect(result.messages.map((message) => message.role)).toEqual(['user', 'assistant']);
    expect(result.messages[0]?.content).toEqual([{ type: 'text', text: 'First line' }]);
    expect(result.messages[1]?.content).toEqual([{ type: 'text', text: 'Second line' }]);
    expect(result.sourceTitle).toBe('Ancestor cues');
  });

  it('keeps the recorded role when a content shell exclusively owns the turn', () => {
    const html = `<!doctype html><title>Content shells - Google Gemini</title>
      <div class="conversation-container">
        <user-query>
          <span>
            <user-query-content>
              <div class="query-content"><p class="query-text-line">User line</p></div>
            </user-query-content>
          </span>
        </user-query>
        <model-response>
          <response-container>
            <div>
              <model-response-content>
                <structured-content-container>
                  <message-content><p>Assistant line</p></message-content>
                </structured-content-container>
              </model-response-content>
            </div>
          </response-container>
        </model-response>
      </div>`;
    const document = new DOMParser().parseFromString(html, 'text/html');
    const result = snapshot(adapter.extract(document, new URL(ABC)));
    expect(result.messages.map((message) => message.role)).toEqual(['user', 'assistant']);
    expect(result.messages[0]?.content).toEqual([{ type: 'text', text: 'User line' }]);
    expect(result.messages[1]?.content).toEqual([{ type: 'text', text: 'Assistant line' }]);
    expect(result.warnings).toEqual([]);
  });

  it('maps a wrapped owning custom element that is not a recorded role to unknown', () => {
    const html = `<!doctype html><title>Wrapped unknown - Google Gemini</title>
      <div class="conversation-container">
        <div>
          <other-turn>
            <message-content><p>Hi</p></message-content>
          </other-turn>
        </div>
      </div>`;
    const document = new DOMParser().parseFromString(html, 'text/html');
    const result = snapshot(adapter.extract(document, new URL(ABC)));
    expect(result.messages).toEqual([{ role: 'unknown', content: [{ type: 'text', text: 'Hi' }] }]);
    expect(result.warnings).toEqual([
      { code: 'unknown-role', message: 'A turn used an unmapped role.' },
    ]);
  });

  it('uses the nearer exclusive custom element when an outer role tag contains another turn', () => {
    const html = `<!doctype html><title>Nested owners - Google Gemini</title>
      <div class="conversation-container">
        <user-query>
          <other-turn>
            <message-content><p>Inner</p></message-content>
          </other-turn>
          <model-response>
            <message-content><p>Nested assistant</p></message-content>
          </model-response>
        </user-query>
      </div>`;
    const document = new DOMParser().parseFromString(html, 'text/html');
    const result = snapshot(adapter.extract(document, new URL(ABC)));
    expect(result.messages.map((message) => message.role)).toEqual(['unknown', 'assistant']);
    expect(result.messages[0]?.content).toEqual([{ type: 'text', text: 'Inner' }]);
    expect(result.messages[1]?.content).toEqual([{ type: 'text', text: 'Nested assistant' }]);
    expect(result.warnings).toEqual([
      { code: 'unknown-role', message: 'A turn used an unmapped role.' },
    ]);
  });

  it('returns layout-changed when a later turn has no cue of its own', () => {
    const html = `<!doctype html><title>Fixture conversation - Google Gemini</title>
      <div class="conversation-container">
        <user-query>
          <div class="query-content"><p>First line</p></div>
        </user-query>
        <div>
          <message-content><p>No cue</p></message-content>
        </div>
      </div>`;
    const document = new DOMParser().parseFromString(html, 'text/html');
    expectFailure(adapter.extract(document, new URL(ABC)), 'layout-changed');
  });

  it('returns layout-changed when the only role cue is on the transcript root', () => {
    const html = `<!doctype html><title>Fixture conversation - Google Gemini</title>
      <user-query class="conversation-container">
        <div class="query-content"><p>Only line</p></div>
      </user-query>`;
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

  it('uses the url conversation id and ignores a decoy id planted in the document', () => {
    const document = load('thread');
    document.body.setAttribute('data-conversation-id', 'decoy-not-used');
    const first = snapshot(adapter.extract(document, new URL('https://gemini.google.com/app/one')));
    const second = snapshot(
      adapter.extract(document, new URL('https://gemini.google.com/app/two')),
    );
    expect(first.sourceConversationId).toBe('one');
    expect(second.sourceConversationId).toBe('two');
    expect(second.sourceUrl).toBe('https://gemini.google.com/app/two');
    expect(JSON.stringify(first)).not.toContain('decoy-not-used');
    expect(JSON.stringify(second)).not.toContain('decoy-not-used');
  });

  it('returns the saved path id and no-conversation for every other url', () => {
    const base = snapshot(extract('thread'));
    for (const href of [
      'https://gemini.google.com/app/abc',
      'https://gemini.google.com/app/abc/',
      'https://gemini.google.com/app/abc?q=1',
      'https://gemini.google.com/app/abc#frag',
    ]) {
      const result = snapshot(extract('thread', href));
      expect(result.sourceConversationId).toBe('abc');
      expect(result.messages).toEqual(base.messages);
    }
    const decoded = snapshot(extract('thread', 'https://gemini.google.com/app/%2561bc'));
    expect(decoded.sourceConversationId).toBe('%61bc');
    expect(decoded.messages).toEqual(base.messages);

    const rejected = [
      'https://gemini.google.com/',
      'https://gemini.google.com/app',
      'https://gemini.google.com/app/',
      'https://gemini.google.com/app/abc//',
      'https://gemini.google.com/app/abc/extra',
      'https://gemini.google.com/app/%',
      'https://gemini.google.com/app/%20',
      `https://gemini.google.com/app/${'a'.repeat(MAX_FIELD_CHARS + 1)}`,
      'https://gemini.google.com/u/0/app/abc',
      'https://gemini.google.com/gem/abc',
      'http://gemini.google.com/app/abc',
      'https://claude.ai/chat/abc',
    ];
    for (const href of rejected) {
      expectFailure(extract('thread', href), 'no-conversation');
    }
  });

  it('returns no-conversation for an empty transcript and layout-changed when the root or a role is missing', () => {
    expectFailure(extract('empty'), 'no-conversation');
    expectFailure(extract('missing-root'), 'layout-changed');
    expectFailure(extract('no-role'), 'layout-changed');
  });

  it('returns one unsupported block for a visible turn with no content', () => {
    const result = snapshot(extract('unsupported'));
    expect(result.messages).toEqual([
      {
        role: 'user',
        content: [{ type: 'unsupported', label: 'Unsupported visible turn' }],
      },
    ]);
  });

  it('returns layout-changed when dom access throws', () => {
    const document = load('thread');
    let titleReads = 0;
    Object.defineProperty(document, 'title', {
      get() {
        titleReads += 1;
        return 'Fixture conversation - Google Gemini';
      },
    });
    // Assigning querySelector matches a deprecated tag-name overload.
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- force extract's DOM read to throw
    document.querySelector = () => {
      throw new Error('boom');
    };
    expectFailure(adapter.extract(document, new URL(ABC)), 'layout-changed');
    expect(titleReads).toBe(0);

    const titled = load('thread');
    Object.defineProperty(titled, 'title', {
      get() {
        throw new Error('title');
      },
    });
    expectFailure(adapter.extract(titled, new URL(ABC)), 'layout-changed');
  });

  it('reads a math-block as display math and warns when a math element has no annotation', () => {
    const displayed = snapshot(extract('math-block'));
    expect(displayed.messages[0]?.content).toEqual([
      { type: 'math', text: 'y=x^2', displayMode: 'block' },
    ]);
    expect(displayed.warnings).toEqual([]);
    expect(JSON.stringify(displayed)).not.toContain('PAINTED GLYPH');
  });

  it('classifies a full-width image as a generated image with a read URL and no stored URL', () => {
    const result = snapshot(extract('full-width-image'));
    expect(result.messages[0]?.content).toEqual([
      { type: 'attachment-ref', kind: 'generated-image', label: 'Fixture plot' },
      { type: 'text', text: 'fixture.png' },
    ]);
    expect(result.messages[0]?.content[0]).not.toHaveProperty('url');
    expect(attachmentSourcesOf(result)[0]?.readUrl).toBe('https://cdn.example/fixture.png');
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain('Download');
    expect(serialized).not.toContain('data:image/svg+xml');
    expect(result.warnings).toEqual([]);
  });

  it('labels a full-width image Image and uses image outside a model response', () => {
    const html = `<!doctype html><title>Fixture conversation - Google Gemini</title>
      <div class="conversation-container">
        <user-query><div class="query-content">
          <full-width-image><div><img alt="" src="https://cdn.example/upload.png" /></div></full-width-image>
        </div></user-query>
        <model-response><message-content>
          <full-width-image>
            <button type="button"><img alt="" src="data:image/svg+xml,icon" /></button>
          </full-width-image>
          <p>Still text</p>
        </message-content></model-response>
      </div>`;
    const result = snapshot(
      adapter.extract(new DOMParser().parseFromString(html, 'text/html'), new URL(ABC)),
    );
    expect(result.messages[0]?.content).toEqual([
      { type: 'attachment-ref', kind: 'image', label: 'Image' },
    ]);
    expect(result.messages[0]?.content[0]).not.toHaveProperty('url');
    expect(attachmentSourcesOf(result)[0]?.readUrl).toBe('https://cdn.example/upload.png');
    expect(result.messages[1]?.content).toEqual([{ type: 'text', text: 'Still text' }]);
    expect(JSON.stringify(result)).not.toContain('data:image/svg+xml');
  });

  it('reads math source text and warns when a math element has no source', () => {
    const missing = `<!doctype html><html><head><title>Missing math - Google Gemini</title></head><body>
      <div class="conversation-container"><model-response><message-content>
        <p>Visible <math><mi>KEPT GLYPH</mi></math> text</p>
      </message-content></model-response></div>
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

    const katex = `<!doctype html><html><head><title>Katex fallback - Google Gemini</title></head><body>
      <div class="conversation-container"><model-response><message-content>
        <p>See <span class="katex"><span class="katex-mathml"><math><semantics>
          <mrow><mi>PAINTED GLYPH</mi></mrow>
          <annotation encoding="application/x-tex">x^2</annotation>
        </semantics></math></span><span class="katex-html" aria-hidden="true">PAINTED GLYPH</span></span> end</p>
        <span class="katex-display"><span class="katex"><span class="katex-mathml"><math display="block"><semantics>
          <mrow><mi>PAINTED GLYPH</mi></mrow>
          <annotation encoding="application/x-tex">y=x^2</annotation>
        </semantics></math></span></span></span>
      </message-content></model-response></div>
    </body></html>`;
    const fallback = snapshot(
      adapter.extract(new DOMParser().parseFromString(katex, 'text/html'), new URL(ABC)),
    );
    expect(fallback.messages[0]?.content).toEqual([
      { type: 'text', text: 'See' },
      { type: 'math', text: 'x^2', displayMode: 'inline' },
      { type: 'text', text: 'end' },
      { type: 'math', text: 'y=x^2', displayMode: 'block' },
    ]);
    expect(fallback.warnings).toEqual([]);
    expect(JSON.stringify(fallback)).not.toContain('PAINTED GLYPH');
  });
});
