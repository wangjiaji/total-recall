import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  canonicalMessageSerialization,
  combineContentHashes,
  hashMessageContent,
  normalizedText,
} from '../../../src/domain/content-hash.ts';

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

describe('message content hash', () => {
  it('hashes canonical role and content, ignoring input key order', async () => {
    const reordered = { text: 'hello', type: 'text' as const };
    const expected = sha256Hex(
      JSON.stringify({ role: 'user', content: [{ type: 'text', text: 'hello' }] }),
    );

    expect(canonicalMessageSerialization('user', [reordered])).toBe(
      JSON.stringify({ role: 'user', content: [{ type: 'text', text: 'hello' }] }),
    );
    expect(await hashMessageContent('user', [reordered])).toBe(expected);
    expect(await hashMessageContent('user', [{ type: 'text', text: 'hello' }])).toBe(expected);
  });

  it('changes the hash when the text or the role changes', async () => {
    const original = await hashMessageContent('user', [{ type: 'text', text: 'hello' }]);
    expect(await hashMessageContent('user', [{ type: 'text', text: 'hello!' }])).not.toBe(original);
    expect(await hashMessageContent('assistant', [{ type: 'text', text: 'hello' }])).not.toBe(
      original,
    );
  });

  it('omits absent optional block fields from the canonical payload', async () => {
    const withLanguage = sha256Hex(
      JSON.stringify({
        role: 'assistant',
        content: [{ type: 'code', text: 'const a = 1', language: 'ts' }],
      }),
    );
    const withoutLanguage = sha256Hex(
      JSON.stringify({
        role: 'assistant',
        content: [{ type: 'code', text: 'const a = 1' }],
      }),
    );
    const reordered = { language: 'ts', text: 'const a = 1', type: 'code' as const };

    expect(await hashMessageContent('assistant', [reordered])).toBe(withLanguage);
    expect(await hashMessageContent('assistant', [{ type: 'code', text: 'const a = 1' }])).toBe(
      withoutLanguage,
    );
    expect(withLanguage).not.toBe(withoutLanguage);
  });

  it('includes attachment kind and sha256 without changing hashes that omit them', () => {
    const sha256 = 'ab'.repeat(32);
    const withIdentity = sha256Hex(
      JSON.stringify({
        role: 'user',
        content: [
          {
            type: 'attachment-ref',
            label: 'a',
            url: 'https://example.com/a.png',
            mediaType: 'image/png',
            kind: 'image',
            sha256,
          },
        ],
      }),
    );
    const withoutIdentity = sha256Hex(
      JSON.stringify({
        role: 'user',
        content: [
          {
            type: 'attachment-ref',
            label: 'a',
            url: 'https://example.com/a.png',
            mediaType: 'image/png',
          },
        ],
      }),
    );

    expect(
      canonicalMessageSerialization('user', [
        {
          sha256,
          kind: 'image',
          mediaType: 'image/png',
          url: 'https://example.com/a.png',
          label: 'a',
          type: 'attachment-ref',
        },
      ]),
    ).toBe(
      JSON.stringify({
        role: 'user',
        content: [
          {
            type: 'attachment-ref',
            label: 'a',
            url: 'https://example.com/a.png',
            mediaType: 'image/png',
            kind: 'image',
            sha256,
          },
        ],
      }),
    );
    expect(withIdentity).not.toBe(withoutIdentity);
  });

  it('uses a fixed key order for math, attachment, and unsupported blocks', () => {
    expect(
      canonicalMessageSerialization('assistant', [
        { displayMode: 'block', text: 'x^2', type: 'math' },
        {
          mediaType: 'image/png',
          url: 'https://example.com/a.png',
          label: 'a',
          type: 'attachment-ref',
        },
        { text: 'inner', label: 'widget', type: 'unsupported' },
      ]),
    ).toBe(
      JSON.stringify({
        role: 'assistant',
        content: [
          { type: 'math', text: 'x^2', displayMode: 'block' },
          {
            type: 'attachment-ref',
            label: 'a',
            url: 'https://example.com/a.png',
            mediaType: 'image/png',
          },
          { type: 'unsupported', label: 'widget', text: 'inner' },
        ],
      }),
    );
  });

  it('joins normalized block text in block order', () => {
    expect(
      normalizedText([
        { type: 'text', text: 'a' },
        { type: 'code', text: 'b', language: 'js' },
        { type: 'math', text: 'c', displayMode: 'block' },
        { type: 'attachment-ref', label: 'd', url: 'https://example.com/d' },
        { type: 'unsupported', label: 'e', text: 'f' },
        { type: 'unsupported', label: 'g' },
      ]),
    ).toBe('a\nb\nc\nd\nf\ng');
  });
});

describe('combineContentHashes', () => {
  it('is a synchronous, deterministic, order-sensitive combiner', () => {
    const forward = combineContentHashes(['aa', 'bb']);
    expect(forward).toBe('fnv1a64:4043f52719ed0807');
    expect(combineContentHashes(['bb', 'aa'])).toBe('fnv1a64:296f9d996d8b1eaf');
    expect(combineContentHashes([])).toBe('fnv1a64:cbf29ce484222325');
    expect(forward).not.toBeInstanceOf(Promise);
  });
});
