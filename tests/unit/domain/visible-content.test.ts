import { describe, expect, it } from 'vitest';
import { visibleContentBlocks } from '../../../src/domain/visible-content.ts';
import type { ContentBlock } from '../../../src/domain/types.ts';

describe('visibleContentBlocks', () => {
  it('keeps text, code, math, and unsupported values unchanged', () => {
    const blocks: ContentBlock[] = [
      { type: 'text', text: '<script>alert(1)</script>' },
      { type: 'code', text: 'javascript:alert(1)', language: 'js' },
      { type: 'math', text: '$$E=mc^2$$', displayMode: 'block' },
      { type: 'math', text: '\\( \\alpha \\)', displayMode: 'inline' },
      { type: 'unsupported', label: 'widget', text: 'é 🙂 \u0301' },
    ];

    expect(visibleContentBlocks(blocks)).toEqual(blocks);
  });

  it('copies only the known fields of each block type', () => {
    const text = { type: 'text' as const, text: 'plain' };
    const code = { type: 'code' as const, text: 'const n = 1' };
    const math = { type: 'math' as const, text: 'x' };
    const attachment = { type: 'attachment-ref' as const, label: 'file' };
    const unsupported = { type: 'unsupported' as const, label: 'Widget' };
    // Rows written outside capture validation can carry extra keys.
    const extra = { type: 'text' as const, text: 'plain', html: '<b>x</b>' } as ContentBlock;

    const result = visibleContentBlocks([text, code, math, attachment, unsupported, extra]);

    expect(result.map((block) => Object.keys(block))).toEqual([
      ['type', 'text'],
      ['type', 'text'],
      ['type', 'text'],
      ['type', 'label'],
      ['type', 'label'],
      ['type', 'text'],
    ]);
    expect(result[5]).toEqual({ type: 'text', text: 'plain' });
  });

  it('lowercases an attachment host and keeps query, fragment, and trailing slash', () => {
    const [block] = visibleContentBlocks([
      {
        type: 'attachment-ref',
        label: 'notes',
        url: 'https://Example.com/a/?q=1#frag',
        mediaType: 'text/plain',
      },
    ]);

    expect(block).toEqual({
      type: 'attachment-ref',
      label: 'notes',
      url: 'https://example.com/a/?q=1#frag',
      mediaType: 'text/plain',
    });
  });

  it('strips credentials from an attachment URL', () => {
    const [block] = visibleContentBlocks([
      {
        type: 'attachment-ref',
        label: 'notes',
        url: 'https://user:pass@example.com/a',
      },
    ]);

    expect(block).toEqual({
      type: 'attachment-ref',
      label: 'notes',
      url: 'https://example.com/a',
    });
  });

  it('omits attachment URLs that are not http or https', () => {
    const result = visibleContentBlocks([
      {
        type: 'attachment-ref',
        label: 'script',
        url: 'javascript:alert(1)',
        mediaType: 'text/html',
      },
      { type: 'attachment-ref', label: 'data', url: 'data:text/html,hi', mediaType: 'text/html' },
      { type: 'attachment-ref', label: 'broken', url: 'not a url', mediaType: 'text/plain' },
    ]);

    expect(result).toEqual([
      { type: 'attachment-ref', label: 'script', mediaType: 'text/html' },
      { type: 'attachment-ref', label: 'data', mediaType: 'text/html' },
      { type: 'attachment-ref', label: 'broken', mediaType: 'text/plain' },
    ]);
  });

  it('keeps attachment kind and sha256', () => {
    const sha256 = 'cd'.repeat(32);
    const [block] = visibleContentBlocks([
      {
        type: 'attachment-ref',
        label: 'fixture.png',
        kind: 'generated-image',
        mediaType: 'image/png',
        sha256,
        url: 'https://Example.com/a.png',
      },
    ]);

    expect(block).toEqual({
      type: 'attachment-ref',
      label: 'fixture.png',
      kind: 'generated-image',
      mediaType: 'image/png',
      sha256,
      url: 'https://example.com/a.png',
    });
  });

  it('does not mutate the input blocks', () => {
    const blocks: ContentBlock[] = [
      { type: 'text', text: 'keep' },
      {
        type: 'attachment-ref',
        label: 'notes',
        url: 'https://user:pass@example.com/a/?q=1#frag',
      },
    ];
    const snapshot = structuredClone(blocks);

    visibleContentBlocks(blocks);

    expect(blocks).toEqual(snapshot);
  });
});
