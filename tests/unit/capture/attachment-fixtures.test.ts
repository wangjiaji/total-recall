import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const FIXTURES = join(process.cwd(), 'tests/fixtures');
const PROVIDERS = ['chatgpt', 'claude', 'gemini'] as const;
const KINDS = ['image', 'document', 'generated-image', 'artifact'] as const;

const FORBIDDEN = [
  'oaiusercontent',
  'googleusercontent',
  'claudeusercontent',
  'usercontent.goog',
  'blob:',
  'sig=',
  'jiaji',
  '?',
];

describe('attachment fixtures', () => {
  it('has a sanitized fixture for every provider and attachment kind', () => {
    for (const provider of PROVIDERS) {
      const names = readdirSync(join(FIXTURES, provider));
      for (const kind of KINDS) {
        const name = `attachment-${kind}.html`;
        expect(names, provider).toContain(name);
        const html = readFileSync(join(FIXTURES, provider, name), 'utf8');
        for (const forbidden of FORBIDDEN) {
          expect(html.toLowerCase(), `${provider}/${name}`).not.toContain(forbidden);
        }
      }
    }
  });

  it('records the observed ChatGPT, Claude, and Gemini cues', () => {
    const read = (provider: string, kind: string) =>
      readFileSync(join(FIXTURES, provider, `attachment-${kind}.html`), 'utf8');

    expect(read('chatgpt', 'image')).toContain('<figure>');
    expect(read('chatgpt', 'image')).toContain('data:application/octet-stream;base64,');
    expect(read('chatgpt', 'document')).toContain('data-file-reference="file"');
    expect(read('chatgpt', 'document')).toContain('aria-label="Download file"');
    expect(read('chatgpt', 'generated-image')).toContain('chatgpt-image-group-shimmer-tile');
    expect(read('chatgpt', 'artifact')).toContain('Open preview of fixture.md');

    expect(read('claude', 'image')).toContain('data-testid="file-thumbnail"');
    expect(read('claude', 'image')).toContain('https://cdn.example/fixture.webp');
    expect(read('claude', 'document')).toContain('data-artifact-mark="document"');
    expect(read('claude', 'generated-image')).toContain('not-observed');
    expect(read('claude', 'artifact')).toContain('https://fixture.example/preview');

    expect(read('gemini', 'image')).toContain('not-observed');
    expect(read('gemini', 'document')).toContain('not-observed');
    expect(read('gemini', 'generated-image')).toContain('https://cdn.example/fixture.png');
    expect(read('gemini', 'artifact')).toContain('<web-preview');
  });
});
