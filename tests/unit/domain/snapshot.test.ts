import { describe, expect, it } from 'vitest';
import { validateCaptureSnapshot } from '../../../src/domain/snapshot.ts';

const capturedAt = '2026-10-24T08:23:00.000Z';

function snapshot(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    sourceProvider: 'chatgpt',
    sourceConversationId: 'conv-1',
    sourceUrl: 'https://chatgpt.com/c/conv-1',
    messages: [
      {
        role: 'user',
        content: [{ type: 'text', text: 'Hello' }],
      },
    ],
    capturedAt,
    adapterId: 'chatgpt-dom',
    adapterVersion: '1',
    warnings: [],
    ...overrides,
  };
}

describe('validateCaptureSnapshot', () => {
  it('canonicalizes a valid snapshot and keys it by the provider conversation id', () => {
    const result = validateCaptureSnapshot(
      snapshot({
        sourceConversationId: ' abc ',
        sourceUrl: 'https://ChatGPT.com/c/abc/?utm_source=x#top',
      }),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.snapshot.sourceKey).toBe('chatgpt:id:abc');
    expect(result.snapshot.sourceUrl).toBe('https://chatgpt.com/c/abc');
    expect(result.snapshot.sourceConversationId).toBe('abc');
    expect(result.warnings).toEqual([]);
  });

  it('rejects a known provider snapshot without a conversation id', () => {
    expect(validateCaptureSnapshot(snapshot({ sourceConversationId: '  ' }))).toEqual({
      ok: false,
      code: 'invalid-snapshot',
      issues: ['missing-conversation-id'],
    });
  });

  it('rejects an empty message list', () => {
    expect(validateCaptureSnapshot(snapshot({ messages: [] }))).toEqual({
      ok: false,
      code: 'invalid-snapshot',
      issues: ['empty-messages'],
    });
  });

  it('rejects a bad role', () => {
    expect(
      validateCaptureSnapshot(
        snapshot({
          messages: [{ role: 'narrator', content: [{ type: 'text', text: 'Hello' }] }],
        }),
      ),
    ).toEqual({
      ok: false,
      code: 'invalid-snapshot',
      issues: ['invalid-role'],
    });
  });

  it('rejects an unknown block', () => {
    expect(
      validateCaptureSnapshot(
        snapshot({
          messages: [{ role: 'user', content: [{ type: 'image', text: 'nope' }] }],
        }),
      ),
    ).toEqual({
      ok: false,
      code: 'invalid-snapshot',
      issues: ['unknown-block-type'],
    });
  });

  it('rejects a text field over 200_000 characters and a message over 500 blocks', () => {
    expect(
      validateCaptureSnapshot(
        snapshot({
          messages: [{ role: 'user', content: [{ type: 'text', text: 'x'.repeat(200_001) }] }],
        }),
      ),
    ).toEqual({
      ok: false,
      code: 'invalid-snapshot',
      issues: ['text-too-long'],
    });

    expect(
      validateCaptureSnapshot(
        snapshot({
          messages: [
            {
              role: 'user',
              content: Array.from({ length: 501 }, () => ({ type: 'text', text: 'ok' })),
            },
          ],
        }),
      ),
    ).toEqual({
      ok: false,
      code: 'invalid-snapshot',
      issues: ['too-many-blocks'],
    });
  });

  it('rejects more than 2_000 messages', () => {
    const messages = Array.from({ length: 2_001 }, () => ({
      role: 'user',
      content: [{ type: 'text', text: 'ok' }],
    }));
    expect(validateCaptureSnapshot(snapshot({ messages }))).toEqual({
      ok: false,
      code: 'invalid-snapshot',
      issues: ['too-many-messages'],
    });
  });

  it('rejects oversized source metadata', () => {
    expect(
      validateCaptureSnapshot(snapshot({ sourceMetadata: { blob: 'x'.repeat(8_001) } })),
    ).toEqual({
      ok: false,
      code: 'invalid-snapshot',
      issues: ['source-metadata-too-large'],
    });
  });

  it('rejects oversized identifier, title, URL, and block attribute fields', () => {
    const long = 'x'.repeat(2_049);
    const cases: Record<string, unknown>[] = [
      { sourceConversationId: long },
      { adapterId: long },
      { adapterVersion: long },
      { sourceTitle: long },
      { sourceUrl: `https://chatgpt.com/c/${'x'.repeat(8_192)}` },
      {
        messages: [{ role: 'user', content: [{ type: 'text', text: 'a' }], sourceMessageId: long }],
      },
      { messages: [{ role: 'user', content: [{ type: 'code', text: 'a', language: long }] }] },
      {
        messages: [
          { role: 'user', content: [{ type: 'attachment-ref', label: 'a', mediaType: long }] },
        ],
      },
    ];
    for (const overrides of cases) {
      expect(validateCaptureSnapshot(snapshot(overrides))).toEqual({
        ok: false,
        code: 'invalid-snapshot',
        issues: ['field-too-long'],
      });
    }
  });

  it('rejects a source URL whose canonical form exceeds the URL cap', () => {
    expect(
      validateCaptureSnapshot(
        snapshot({ sourceUrl: `https://chatgpt.com/c/${'é'.repeat(2_000)}` }),
      ),
    ).toEqual({ ok: false, code: 'invalid-snapshot', issues: ['field-too-long'] });
  });

  it('keeps only http(s) attachment URLs, strips credentials, and caps their length', () => {
    const attachment = (url: string) =>
      snapshot({
        messages: [{ role: 'user', content: [{ type: 'attachment-ref', label: 'a', url }] }],
      });

    const accepted = validateCaptureSnapshot(attachment('https://u:p@files.example.com/a.png'));
    expect(accepted.ok).toBe(true);
    if (!accepted.ok) throw new Error('expected a valid snapshot');
    expect(accepted.snapshot.messages[0]?.content[0]).toEqual({
      type: 'attachment-ref',
      label: 'a',
      url: 'https://files.example.com/a.png',
    });

    expect(validateCaptureSnapshot(attachment('javascript:alert(1)'))).toEqual({
      ok: false,
      code: 'invalid-snapshot',
      issues: ['invalid-block'],
    });
    expect(
      validateCaptureSnapshot(attachment(`https://files.example.com/${'x'.repeat(8_192)}`)),
    ).toEqual({ ok: false, code: 'invalid-snapshot', issues: ['field-too-long'] });
  });

  it('rejects oversized label and unsupported text fields', () => {
    const long = 'x'.repeat(200_001);
    for (const block of [
      { type: 'attachment-ref', label: long },
      { type: 'unsupported', label: long },
      { type: 'unsupported', label: 'a', text: long },
    ]) {
      expect(
        validateCaptureSnapshot(snapshot({ messages: [{ role: 'user', content: [block] }] })),
      ).toEqual({ ok: false, code: 'invalid-snapshot', issues: ['text-too-long'] });
    }
  });

  it('rejects too many or oversized adapter warnings', () => {
    const tooMany = Array.from({ length: 101 }, () => ({ code: 'w', message: 'm' }));
    expect(validateCaptureSnapshot(snapshot({ warnings: tooMany }))).toEqual({
      ok: false,
      code: 'invalid-snapshot',
      issues: ['invalid-warnings'],
    });
    expect(
      validateCaptureSnapshot(snapshot({ warnings: [{ code: 'w', message: 'x'.repeat(2_049) }] })),
    ).toEqual({ ok: false, code: 'invalid-snapshot', issues: ['invalid-warnings'] });
  });

  it('rejects missing adapter fields, impossible capture dates, and non-http source URLs', () => {
    expect(
      validateCaptureSnapshot(snapshot({ adapterId: ' ', adapterVersion: undefined })),
    ).toEqual({
      ok: false,
      code: 'invalid-snapshot',
      issues: ['missing-adapter-id', 'missing-adapter-version'],
    });
    expect(validateCaptureSnapshot(snapshot({ capturedAt: '2026-02-30T00:00:00.000Z' }))).toEqual({
      ok: false,
      code: 'invalid-snapshot',
      issues: ['invalid-captured-at'],
    });
    expect(validateCaptureSnapshot(snapshot({ sourceUrl: 'javascript:alert(1)' }))).toEqual({
      ok: false,
      code: 'invalid-snapshot',
      issues: ['invalid-source-url'],
    });
  });

  it('keys an other-provider snapshot by its canonical URL and rejects a bad URL', () => {
    const result = validateCaptureSnapshot(
      snapshot({
        sourceProvider: 'other',
        sourceConversationId: undefined,
        sourceUrl: 'https://Example.com/notes/1/?utm_source=x',
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('expected a valid snapshot');
    expect(result.snapshot.sourceKey).toBe('other:url:https://example.com/notes/1');

    expect(
      validateCaptureSnapshot(
        snapshot({ sourceProvider: 'other', sourceConversationId: undefined, sourceUrl: 'nope' }),
      ),
    ).toEqual({
      ok: false,
      code: 'invalid-snapshot',
      issues: ['invalid-source-url', 'uncanonicalizable-url'],
    });
  });

  it('rejects non-plain, null, array, and throwing inputs without throwing', () => {
    const invalidShape = { ok: false, code: 'invalid-snapshot', issues: ['invalid-shape'] };
    const throwing = new Proxy(
      {},
      {
        get() {
          throw new Error('boom');
        },
      },
    );
    expect(validateCaptureSnapshot(null)).toEqual(invalidShape);
    expect(validateCaptureSnapshot([])).toEqual(invalidShape);
    expect(validateCaptureSnapshot(Object.create(snapshot()))).toEqual(invalidShape);
    expect(validateCaptureSnapshot(throwing)).toEqual(invalidShape);
  });

  it('rejects circular or BigInt source metadata', () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    for (const sourceMetadata of [circular, { big: 1n }]) {
      expect(validateCaptureSnapshot(snapshot({ sourceMetadata }))).toEqual({
        ok: false,
        code: 'invalid-snapshot',
        issues: ['source-metadata-too-large'],
      });
    }
  });

  it('accepts a chatgpt snapshot that omits sourceUrl when the conversation id is present', () => {
    const result = validateCaptureSnapshot(snapshot({ sourceUrl: undefined }));

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.snapshot.sourceKey).toBe('chatgpt:id:conv-1');
    expect(result.snapshot).not.toHaveProperty('sourceUrl');
  });

  it('keys an other snapshot by a markdown fingerprint and does not store it', () => {
    const fingerprint = 'fnv1a64:0123456789abcdef';
    const result = validateCaptureSnapshot(
      snapshot({
        sourceProvider: 'other',
        sourceConversationId: undefined,
        sourceUrl: undefined,
        contentFingerprint: fingerprint,
      }),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.snapshot.sourceKey).toBe(`other:markdown:${fingerprint}`);
    expect(result.snapshot).not.toHaveProperty('sourceUrl');
    expect(result.snapshot).not.toHaveProperty('contentFingerprint');
  });

  it('rejects a fingerprint that is not an fnv1a64 rollup without an uncanonicalizable URL issue', () => {
    for (const contentFingerprint of ['fnv1a64:ABCDEF0123456789', 'rollup', 12, null]) {
      expect(
        validateCaptureSnapshot(
          snapshot({
            sourceProvider: 'other',
            sourceConversationId: undefined,
            sourceUrl: undefined,
            contentFingerprint,
          }),
        ),
      ).toEqual({
        ok: false,
        code: 'invalid-snapshot',
        issues: ['invalid-content-fingerprint'],
      });
    }
  });

  it('rejects other when a canonical URL and a fingerprint are both present', () => {
    expect(
      validateCaptureSnapshot(
        snapshot({
          sourceProvider: 'other',
          sourceConversationId: undefined,
          sourceUrl: 'https://example.com/notes/1',
          contentFingerprint: 'fnv1a64:0123456789abcdef',
        }),
      ),
    ).toEqual({
      ok: false,
      code: 'invalid-snapshot',
      issues: ['invalid-source-url'],
    });
  });

  it('rejects a fingerprint on a known provider', () => {
    expect(
      validateCaptureSnapshot(snapshot({ contentFingerprint: 'fnv1a64:0123456789abcdef' })),
    ).toEqual({
      ok: false,
      code: 'invalid-snapshot',
      issues: ['invalid-content-fingerprint'],
    });
  });

  it('still requires a source URL for other providers and for chatgpt when a URL is present', () => {
    expect(
      validateCaptureSnapshot(
        snapshot({
          sourceProvider: 'other',
          sourceConversationId: undefined,
          sourceUrl: undefined,
        }),
      ),
    ).toEqual({
      ok: false,
      code: 'invalid-snapshot',
      issues: ['invalid-source-url', 'uncanonicalizable-url'],
    });
    expect(
      validateCaptureSnapshot(snapshot({ sourceProvider: 'claude', sourceUrl: undefined })),
    ).toEqual({
      ok: false,
      code: 'invalid-snapshot',
      issues: ['invalid-source-url'],
    });

    const present = validateCaptureSnapshot(
      snapshot({ sourceUrl: 'https://ChatGPT.com/c/conv-1/?utm_source=x' }),
    );
    expect(present.ok).toBe(true);
    if (!present.ok) return;
    expect(present.snapshot.sourceUrl).toBe('https://chatgpt.com/c/conv-1');
  });

  it('copies plain source metadata and rejects an array or string', () => {
    const result = validateCaptureSnapshot(snapshot({ sourceMetadata: { model: 'gpt-4' } }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.snapshot.sourceMetadata).toEqual({ model: 'gpt-4' });

    expect(validateCaptureSnapshot(snapshot({ sourceMetadata: ['gpt-4'] }))).toEqual({
      ok: false,
      code: 'invalid-snapshot',
      issues: ['invalid-source-metadata'],
    });
    expect(validateCaptureSnapshot(snapshot({ sourceMetadata: 'gpt-4' }))).toEqual({
      ok: false,
      code: 'invalid-snapshot',
      issues: ['invalid-source-metadata'],
    });
  });

  it('keeps valid conversation source times and drops unparseable ones without the raw value', () => {
    const result = validateCaptureSnapshot(
      snapshot({
        sourceCreatedAt: capturedAt,
        sourceUpdatedAt: 'not-a-time',
      }),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.snapshot.sourceCreatedAt).toBe(capturedAt);
    expect(result.snapshot).not.toHaveProperty('sourceUpdatedAt');
    expect(result.warnings).toEqual([
      {
        code: 'invalid-source-timestamp',
        message: 'Dropped an unparseable source timestamp.',
      },
    ]);
    expect(result.warnings[0]?.message).not.toContain('not-a-time');
  });

  it('drops an unparseable optional source time and keeps a valid one', () => {
    const result = validateCaptureSnapshot(
      snapshot({
        messages: [
          {
            role: 'user',
            content: [{ type: 'text', text: 'Hello' }],
            sourceCreatedAt: 'yesterday',
          },
          {
            role: 'assistant',
            content: [{ type: 'text', text: 'Hi' }],
            sourceCreatedAt: capturedAt,
          },
        ],
      }),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.snapshot.messages[0]).not.toHaveProperty('sourceCreatedAt');
    expect(result.snapshot.messages[1]?.sourceCreatedAt).toBe(capturedAt);
    expect(result.warnings.map((warning) => warning.code)).toEqual(['invalid-source-timestamp']);
    expect(result.warnings[0]?.message).not.toContain('yesterday');
  });

  it('keeps attachment kind and sha256 when they are valid', () => {
    const sha256 = 'a'.repeat(64);
    const result = validateCaptureSnapshot(
      snapshot({
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'attachment-ref',
                label: 'fixture.png',
                kind: 'image',
                mediaType: 'image/png',
                sha256,
              },
            ],
          },
        ],
      }),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.snapshot.messages[0]?.content[0]).toEqual({
      type: 'attachment-ref',
      label: 'fixture.png',
      kind: 'image',
      mediaType: 'image/png',
      sha256,
    });
  });

  it('rejects an unknown attachment kind and a sha256 that is not 64 lowercase hex characters', () => {
    const attachment = (block: Record<string, unknown>) =>
      snapshot({ messages: [{ role: 'user', content: [block] }] });

    expect(
      validateCaptureSnapshot(attachment({ type: 'attachment-ref', label: 'a', kind: 'video' })),
    ).toEqual({ ok: false, code: 'invalid-snapshot', issues: ['invalid-block'] });
    expect(
      validateCaptureSnapshot(
        attachment({ type: 'attachment-ref', label: 'a', sha256: 'A'.repeat(64) }),
      ),
    ).toEqual({ ok: false, code: 'invalid-snapshot', issues: ['invalid-block'] });
    expect(
      validateCaptureSnapshot(attachment({ type: 'attachment-ref', label: 'a', sha256: 'ab' })),
    ).toEqual({ ok: false, code: 'invalid-snapshot', issues: ['invalid-block'] });
  });
});
