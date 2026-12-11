// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createChatGptAdapter } from '../../../src/capture/adapters/chatgpt.ts';
import { createClaudeAdapter } from '../../../src/capture/adapters/claude.ts';
import { createGeminiAdapter } from '../../../src/capture/adapters/gemini.ts';
import { attachmentSourcesOf } from '../../../src/capture/attachment-sources.ts';
import type { CaptureFailure } from '../../../src/capture/adapters/stub.ts';
import type { CaptureSnapshot } from '../../../src/domain/snapshot.ts';

const chatgpt = createChatGptAdapter({ now: () => '2026-11-13T00:00:00.000Z' });
const claude = createClaudeAdapter({ now: () => '2026-11-13T00:00:00.000Z' });
const gemini = createGeminiAdapter({ now: () => '2026-11-13T00:00:00.000Z' });

function load(provider: string, name: string): Document {
  const html = readFileSync(
    join(process.cwd(), 'tests/fixtures', provider, `${name}.html`),
    'utf8',
  );
  return new DOMParser().parseFromString(html, 'text/html');
}

function isFailure(result: CaptureSnapshot | CaptureFailure): result is CaptureFailure {
  return 'code' in result;
}

describe('attachment adapter fixtures', () => {
  it('classifies a ChatGPT image, file, generated image, and artifact', () => {
    const image = chatgpt.extract(
      load('chatgpt', 'attachment-image'),
      new URL('https://chatgpt.com/c/abc'),
    );
    expect(isFailure(image)).toBe(false);
    if (isFailure(image)) return;
    expect(image.adapterVersion).toBe('3');
    expect(image.messages[0]?.content).toEqual([
      { type: 'attachment-ref', kind: 'image', label: 'fixture.png' },
    ]);
    expect(image.warnings).toEqual([]);
    expect(attachmentSourcesOf(image)[0]?.readUrl.startsWith('data:')).toBe(true);
    expect(JSON.stringify(image)).not.toContain('iVBORw0KGgo');

    const file = chatgpt.extract(
      load('chatgpt', 'attachment-document'),
      new URL('https://chatgpt.com/c/abc'),
    );
    expect(isFailure(file)).toBe(false);
    if (isFailure(file)) return;
    expect(file.messages[0]?.content).toEqual([
      { type: 'attachment-ref', kind: 'file', label: 'fixture.zip' },
    ]);
    expect(file.warnings.map((warning) => warning.code)).toEqual(['attachment-unavailable']);
    expect(JSON.stringify(file)).not.toContain('Download file');

    const generated = chatgpt.extract(
      load('chatgpt', 'attachment-generated-image'),
      new URL('https://chatgpt.com/c/abc'),
    );
    expect(isFailure(generated)).toBe(false);
    if (isFailure(generated)) return;
    expect(generated.messages[0]?.content).toEqual([
      { type: 'attachment-ref', kind: 'generated-image', label: 'Generated image' },
    ]);

    const artifact = chatgpt.extract(
      load('chatgpt', 'attachment-artifact'),
      new URL('https://chatgpt.com/c/abc'),
    );
    expect(isFailure(artifact)).toBe(false);
    if (isFailure(artifact)) return;
    expect(artifact.messages[0]?.content).toEqual([
      { type: 'attachment-ref', kind: 'artifact', label: 'Open preview of fixture.md' },
    ]);
    expect(JSON.stringify(artifact)).not.toContain('Open editor');
  });

  it('keeps a signed ChatGPT url out of the snapshot and available to the reader', () => {
    const result = chatgpt.extract(load('chatgpt', 'file'), new URL('https://chatgpt.com/c/abc'));
    expect(isFailure(result)).toBe(false);
    if (isFailure(result)) return;
    expect(JSON.stringify(result)).not.toContain('sig=fixture-signed');
    expect(attachmentSourcesOf(result)[0]?.readUrl).toBe(
      'https://cdn.example/fixture.png?sig=fixture-signed',
    );
  });

  it('classifies Claude images and document cards and skips an unread preview', () => {
    const image = claude.extract(
      load('claude', 'attachment-image'),
      new URL('https://claude.ai/chat/abc'),
    );
    expect(isFailure(image)).toBe(false);
    if (isFailure(image)) return;
    expect(image.adapterVersion).toBe('3');
    expect(image.messages[0]?.content).toEqual([
      {
        type: 'attachment-ref',
        kind: 'image',
        label: 'fixture.webp',
        url: 'https://cdn.example/fixture.webp',
      },
    ]);
    expect(image.warnings).toEqual([]);

    const file = claude.extract(
      load('claude', 'attachment-document'),
      new URL('https://claude.ai/chat/abc'),
    );
    expect(isFailure(file)).toBe(false);
    if (isFailure(file)) return;
    expect(file.messages[0]?.content).toEqual([
      { type: 'attachment-ref', kind: 'file', label: 'fixture.md' },
    ]);
    expect(file.warnings.map((warning) => warning.code)).toEqual(['attachment-unavailable']);

    expect(
      claude.extract(
        load('claude', 'attachment-generated-image'),
        new URL('https://claude.ai/chat/abc'),
      ),
    ).toEqual({ code: 'no-conversation' });

    const artifact = claude.extract(
      load('claude', 'attachment-artifact'),
      new URL('https://claude.ai/chat/abc'),
    );
    expect(isFailure(artifact)).toBe(false);
    if (isFailure(artifact)) return;
    expect(artifact.messages[0]?.content).toEqual([
      { type: 'attachment-ref', kind: 'file', label: 'fixture.md' },
    ]);
    expect(JSON.stringify(artifact)).not.toContain('fixture.example');
  });

  it('classifies a Claude iframe inside a turn as an artifact and drops its address', () => {
    const html = `<!doctype html><title>Fixture - Claude</title>
      <div role="feed"><div role="article">
        <div data-cds="AssistantMessage" data-turn-key="preview">
          <iframe title="Fixture preview" src="https://fixture.example/preview"></iframe>
        </div>
      </div></div>`;
    const document = new DOMParser().parseFromString(html, 'text/html');
    const result = claude.extract(document, new URL('https://claude.ai/chat/abc'));
    expect(isFailure(result)).toBe(false);
    if (isFailure(result)) return;
    expect(result.messages[0]?.content).toEqual([
      { type: 'attachment-ref', kind: 'artifact', label: 'Fixture preview' },
    ]);
    expect(JSON.stringify(result)).not.toContain('fixture.example');
    expect(attachmentSourcesOf(result)).toEqual([]);
  });

  it('classifies Gemini generated images and canvas cards, and records missing uploads', () => {
    expect(
      gemini.extract(
        load('gemini', 'attachment-image'),
        new URL('https://gemini.google.com/app/abc'),
      ),
    ).toEqual({ code: 'no-conversation' });
    expect(
      gemini.extract(
        load('gemini', 'attachment-document'),
        new URL('https://gemini.google.com/app/abc'),
      ),
    ).toEqual({ code: 'no-conversation' });
    expect(
      gemini.extract(
        load('gemini', 'attachment-generated-image'),
        new URL('https://gemini.google.com/app/abc'),
      ),
    ).toEqual({ code: 'layout-changed' });

    const html = `<!doctype html><title>Fixture conversation - Google Gemini</title>
      <div class="conversation-container"><model-response><message-content>
        <button type="button" aria-label="Preview or open fixture">
          <img alt="fixture" src="https://cdn.example/fixture.png" />
        </button>
      </message-content></model-response></div>`;
    const generated = gemini.extract(
      new DOMParser().parseFromString(html, 'text/html'),
      new URL('https://gemini.google.com/app/abc'),
    );
    expect(isFailure(generated)).toBe(false);
    if (isFailure(generated)) return;
    expect(generated.adapterVersion).toBe('3');
    expect(generated.messages[0]?.content).toEqual([
      {
        type: 'attachment-ref',
        kind: 'generated-image',
        label: 'fixture',
        url: 'https://cdn.example/fixture.png',
      },
    ]);

    const artifact = gemini.extract(
      load('gemini', 'attachment-artifact'),
      new URL('https://gemini.google.com/app/abc'),
    );
    expect(isFailure(artifact)).toBe(false);
    if (isFailure(artifact)) return;
    expect(artifact.messages[0]?.content).toEqual([
      { type: 'attachment-ref', kind: 'artifact', label: 'Artifact' },
    ]);
    expect(artifact.warnings.map((warning) => warning.code)).toEqual(['attachment-unavailable']);
  });
});
