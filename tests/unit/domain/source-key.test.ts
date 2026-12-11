import { describe, expect, it } from 'vitest';
import { canonicalUrl, sourceKeyFor } from '../../../src/domain/source-key.ts';

describe('canonicalUrl', () => {
  it('strips the fragment and tracking params, sorts the query, and keeps the conversation path', () => {
    expect(
      canonicalUrl('https://Example.COM/c/123/?utm_source=newsletter&b=2&fbclid=abc&a=1#section'),
    ).toBe('https://example.com/c/123?a=1&b=2');
  });

  it('drops gclid and mailchimp ids and strips a trailing slash', () => {
    expect(canonicalUrl('https://example.com/c/123/?gclid=1&mc_cid=2&mc_eid=3&keep=yes')).toBe(
      'https://example.com/c/123?keep=yes',
    );
    expect(canonicalUrl('https://example.com/c/123/')).toBe('https://example.com/c/123');
  });

  it('keeps a root path', () => {
    expect(canonicalUrl('https://example.com/')).toBe('https://example.com/');
  });

  it('removes embedded credentials', () => {
    expect(canonicalUrl('https://alice:s3cret@example.com/notes/1')).toBe(
      'https://example.com/notes/1',
    );
  });

  it('rejects javascript URLs', () => {
    expect(canonicalUrl('javascript:alert(1)')).toBeUndefined();
  });
});

describe('sourceKeyFor', () => {
  it('uses the trimmed provider conversation id for known providers', () => {
    expect(
      sourceKeyFor({
        sourceProvider: 'chatgpt',
        sourceConversationId: ' abc ',
        canonicalUrl: 'https://example.com/c/abc',
      }),
    ).toBe('chatgpt:id:abc');
  });

  it('does not fall back to a URL when a known provider has no conversation id', () => {
    expect(
      sourceKeyFor({
        sourceProvider: 'claude',
        sourceConversationId: '  ',
        canonicalUrl: 'https://claude.ai/chat/new',
      }),
    ).toBeUndefined();
  });

  it('uses the canonical URL only for other', () => {
    expect(
      sourceKeyFor({
        sourceProvider: 'other',
        canonicalUrl: 'https://example.com/notes/1',
      }),
    ).toBe('other:url:https://example.com/notes/1');
    expect(sourceKeyFor({ sourceProvider: 'other' })).toBeUndefined();
  });

  it('uses a markdown fingerprint for other when no URL is present', () => {
    const fingerprint = 'fnv1a64:0123456789abcdef';
    expect(
      sourceKeyFor({
        sourceProvider: 'other',
        contentFingerprint: fingerprint,
      }),
    ).toBe(`other:markdown:${fingerprint}`);
  });

  it('returns undefined when other has both a URL and a fingerprint', () => {
    expect(
      sourceKeyFor({
        sourceProvider: 'other',
        canonicalUrl: 'https://example.com/notes/1',
        contentFingerprint: 'fnv1a64:0123456789abcdef',
      }),
    ).toBeUndefined();
  });

  it('ignores a fingerprint on a known provider', () => {
    expect(
      sourceKeyFor({
        sourceProvider: 'chatgpt',
        sourceConversationId: 'abc',
        contentFingerprint: 'fnv1a64:0123456789abcdef',
      }),
    ).toBe('chatgpt:id:abc');
  });
});
