import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { entitiesEqual, validateArchive } from '../../../src/domain/archive.ts';
import type { ArchiveIssue } from '../../../src/domain/archive.ts';
import { isRecord } from '../../../src/domain/snapshot.ts';
import { combineContentHashes } from '../../../src/domain/content-hash.ts';
import {
  DEFAULT_ARCHIVE_LIMITS,
  MAX_CAPTURE_MESSAGES,
  MAX_FIELD_CHARS,
  MAX_TEXT_CHARS,
  MAX_URL_CHARS,
  MAX_WARNINGS,
} from '../../../src/domain/limits.ts';
import { canonicalUrl } from '../../../src/domain/source-key.ts';
import { parseArchive } from '../../../src/importers/json-archive.ts';

const T = '2026-10-24T08:23:00.000Z';
const CONVERSATION_ID = '33333333-3333-4333-8333-333333333333';
const MESSAGE_ID = '44444444-4444-4444-8444-444444444444';
const MESSAGE_HASH = 'opaque-message-hash';
const EMPTY_HASH = combineContentHashes([]);

const fixtureText = readFileSync(
  new URL('../../fixtures/archive/v1-round-trip.json', import.meta.url),
  'utf8',
);

function uuid(n: number): string {
  return `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
}

function conversation(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: CONVERSATION_ID,
    sourceProvider: 'chatgpt',
    sourceKey: 'chatgpt:id:conv-1',
    sourceConversationId: 'conv-1',
    sourceUrl: 'https://chatgpt.com/c/conv-1',
    title: 'Notes',
    firstCapturedAt: T,
    lastCapturedAt: T,
    captureMode: 'live',
    contentHash: combineContentHashes([MESSAGE_HASH]),
    messageCount: 1,
    pinned: false,
    archived: false,
    lastCaptureStatus: 'ok',
    ...overrides,
  };
}

function message(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: MESSAGE_ID,
    conversationId: CONVERSATION_ID,
    sequence: 0,
    role: 'user',
    content: [{ type: 'text', text: 'Hello' }],
    normalizedText: 'Hello',
    contentHash: MESSAGE_HASH,
    ...overrides,
  };
}

function envelope(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    format: 'total-recall-archive',
    formatVersion: 1,
    exportedAt: T,
    appVersion: '0.0.1',
    conversations: [conversation()],
    messages: [message()],
    projects: [],
    tags: [],
    conversationTags: [],
    savedItems: [],
    ...overrides,
  };
}

function arrayOf(value: unknown): unknown[] {
  if (!Array.isArray(value)) return [];
  const items: unknown[] = value;
  return [...items];
}

function issuesOf(result: ReturnType<typeof validateArchive>): ArchiveIssue[] {
  expect(result.ok).toBe(false);
  return result.ok ? [] : result.issues;
}

function emptyConversation(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return conversation({
    contentHash: EMPTY_HASH,
    messageCount: 0,
    ...overrides,
  });
}

describe('validateArchive', () => {
  it('accepts the synthetic v1 fixture', () => {
    const parsed: unknown = JSON.parse(fixtureText);
    expect(validateArchive(parsed).ok).toBe(true);
  });

  it('rejects malformed JSON and an oversize string before parsing', () => {
    expect(parseArchive('{')).toEqual({
      ok: false,
      issues: [{ code: 'not-json' }],
      issuesTruncated: false,
    });
    expect(parseArchive('x'.repeat(32), { ...DEFAULT_ARCHIVE_LIMITS, maxArchiveBytes: 8 })).toEqual(
      {
        ok: false,
        issues: [{ code: 'too-large' }],
        issuesTruncated: false,
      },
    );
    expect(parseArchive('☃'.repeat(3), { ...DEFAULT_ARCHIVE_LIMITS, maxArchiveBytes: 8 })).toEqual({
      ok: false,
      issues: [{ code: 'too-large' }],
      issuesTruncated: false,
    });
  });

  it('rejects a numeric exportedAt', () => {
    expect(validateArchive(envelope({ exportedAt: 1_700_000_000_000 }))).toEqual({
      ok: false,
      issues: [{ code: 'invalid-timestamp' }],
      issuesTruncated: false,
    });
  });

  it('accepts trashedAt and rejects a bad one', () => {
    const kept = validateArchive(envelope({ conversations: [conversation({ trashedAt: T })] }));
    expect(kept.ok).toBe(true);
    if (!kept.ok) return;
    expect(kept.archive.conversations[0]?.trashedAt).toBe(T);
    const absent = validateArchive(envelope());
    expect(absent.ok).toBe(true);
    if (!absent.ok) return;
    expect(absent.archive.conversations[0]).not.toHaveProperty('trashedAt');
    expect(
      validateArchive(envelope({ conversations: [conversation({ trashedAt: 'yesterday' })] })),
    ).toEqual({
      ok: false,
      issues: [{ code: 'invalid-timestamp', entity: 'conversations', recordIndex: 0 }],
      issuesTruncated: false,
    });
  });

  it('rejects a null optional field and an extra entity field', () => {
    expect(
      validateArchive(envelope({ conversations: [conversation({ sourceTitle: null })] })),
    ).toEqual({
      ok: false,
      issues: [{ code: 'invalid-field', entity: 'conversations', recordIndex: 0 }],
      issuesTruncated: false,
    });
    expect(validateArchive(envelope({ conversations: [conversation({ extra: true })] }))).toEqual({
      ok: false,
      issues: [{ code: 'unknown-field', entity: 'conversations', recordIndex: 0 }],
      issuesTruncated: false,
    });
  });

  it('rejects an extra content-block field and keeps unknown sourceMetadata keys', () => {
    const extraBlock = validateArchive(
      envelope({
        messages: [message({ content: [{ type: 'text', text: 'Hello', extra: true }] })],
      }),
    );
    expect(extraBlock).toEqual({
      ok: false,
      issues: [{ code: 'unknown-field', entity: 'messages', recordIndex: 0 }],
      issuesTruncated: false,
    });

    const metadata = { kept: true, nested: { z: 1, a: 'synthetic' } };
    const preserved = validateArchive(
      envelope({ conversations: [conversation({ sourceMetadata: metadata })] }),
    );
    expect(preserved.ok).toBe(true);
    if (!preserved.ok) return;
    expect(preserved.archive.conversations[0]?.sourceMetadata).toEqual(metadata);

    expect(
      validateArchive(envelope({ conversations: [conversation({ sourceMetadata: ['nope'] })] })),
    ).toEqual({
      ok: false,
      issues: [{ code: 'invalid-field', entity: 'conversations', recordIndex: 0 }],
      issuesTruncated: false,
    });
  });

  it('rejects an unsupported version, a broken reference, and a saved item on another conversation', () => {
    expect(validateArchive(envelope({ formatVersion: 2 }))).toEqual({
      ok: false,
      issues: [{ code: 'unsupported-version' }],
      issuesTruncated: false,
    });

    const missingConversation = '99999999-9999-4999-8999-999999999999';
    expect(
      validateArchive(
        envelope({
          conversations: [emptyConversation()],
          messages: [message({ conversationId: missingConversation })],
        }),
      ),
    ).toEqual({
      ok: false,
      issues: [{ code: 'broken-reference', entity: 'messages', recordIndex: 0 }],
      issuesTruncated: false,
    });

    const otherId = '88888888-8888-4888-8888-888888888888';
    const crossed = validateArchive(
      envelope({
        conversations: [
          conversation(),
          emptyConversation({
            id: otherId,
            sourceKey: 'chatgpt:id:other',
            sourceConversationId: 'other',
            sourceUrl: 'https://chatgpt.com/c/other',
          }),
        ],
        savedItems: [
          {
            id: '77777777-7777-4777-8777-777777777777',
            kind: 'note',
            conversationId: otherId,
            messageId: MESSAGE_ID,
            exactText: 'Hello',
            createdAt: T,
            updatedAt: T,
          },
        ],
      }),
    );
    expect(crossed).toEqual({
      ok: false,
      issues: [{ code: 'broken-reference', entity: 'savedItems', recordIndex: 0 }],
      issuesTruncated: false,
    });
  });

  it('rejects duplicate ids and duplicate business keys', () => {
    expect(
      validateArchive(
        envelope({
          conversations: [emptyConversation(), emptyConversation()],
          messages: [],
        }),
      ),
    ).toEqual({
      ok: false,
      issues: [{ code: 'duplicate-id', entity: 'conversations', recordIndex: 1 }],
      issuesTruncated: false,
    });

    expect(
      validateArchive(
        envelope({
          conversations: [
            emptyConversation(),
            emptyConversation({ id: '88888888-8888-4888-8888-888888888888' }),
          ],
          messages: [],
        }),
      ),
    ).toEqual({
      ok: false,
      issues: [{ code: 'duplicate-key', entity: 'conversations', recordIndex: 1 }],
      issuesTruncated: false,
    });

    const tag = {
      id: '22222222-2222-4222-8222-222222222222',
      name: 'Topic',
      normalizedName: 'topic',
      createdAt: T,
    };
    expect(
      validateArchive(
        envelope({
          conversations: [emptyConversation()],
          messages: [],
          tags: [tag, { ...tag, id: '22222222-2222-4222-8222-222222222223' }],
        }),
      ),
    ).toEqual({
      ok: false,
      issues: [{ code: 'duplicate-key', entity: 'tags', recordIndex: 1 }],
      issuesTruncated: false,
    });

    const secondMessage = '55555555-5555-4555-8555-555555555555';
    expect(
      validateArchive(
        envelope({
          messages: [message(), message({ id: secondMessage })],
        }),
      ),
    ).toEqual({
      ok: false,
      issues: [
        { code: 'duplicate-key', entity: 'messages', recordIndex: 1 },
        { code: 'invalid-sequence', entity: 'conversations', recordIndex: 0 },
      ],
      issuesTruncated: false,
    });

    const join = {
      id: '66666666-6666-4666-8666-666666666666',
      conversationId: CONVERSATION_ID,
      tagId: tag.id,
    };
    expect(
      validateArchive(
        envelope({
          conversations: [emptyConversation()],
          messages: [],
          tags: [tag],
          conversationTags: [join, { ...join, id: '66666666-6666-4666-8666-666666666667' }],
        }),
      ),
    ).toEqual({
      ok: false,
      issues: [{ code: 'duplicate-key', entity: 'conversationTags', recordIndex: 1 }],
      issuesTruncated: false,
    });
  });

  it('keeps the file index after an earlier row is dropped', () => {
    expect(
      validateArchive(
        envelope({
          conversations: [emptyConversation()],
          messages: [null, message({ conversationId: '99999999-9999-4999-8999-999999999999' })],
        }),
      ),
    ).toEqual({
      ok: false,
      issues: [
        { code: 'invalid-shape', entity: 'messages', recordIndex: 0 },
        { code: 'broken-reference', entity: 'messages', recordIndex: 1 },
      ],
      issuesTruncated: false,
    });

    expect(
      validateArchive(
        envelope({
          conversations: [
            null,
            emptyConversation(),
            emptyConversation({ id: '88888888-8888-4888-8888-888888888888' }),
          ],
          messages: [],
        }),
      ),
    ).toEqual({
      ok: false,
      issues: [
        { code: 'invalid-shape', entity: 'conversations', recordIndex: 0 },
        { code: 'duplicate-key', entity: 'conversations', recordIndex: 2 },
      ],
      issuesTruncated: false,
    });
  });

  it('accepts a sourceKey derived from a max-length id or URL', () => {
    const id = 'a'.repeat(MAX_FIELD_CHARS);
    expect(
      validateArchive(
        envelope({
          conversations: [
            emptyConversation({
              sourceConversationId: id,
              sourceKey: `chatgpt:id:${id}`,
            }),
          ],
          messages: [],
        }),
      ).ok,
    ).toBe(true);

    const prefix = 'https://example.com/?q=';
    const url = prefix + 'a'.repeat(MAX_URL_CHARS - prefix.length);
    expect(url).toHaveLength(MAX_URL_CHARS);
    expect(canonicalUrl(url)).toBe(url);
    expect(
      validateArchive(
        envelope({
          conversations: [
            emptyConversation({
              sourceProvider: 'other',
              sourceConversationId: undefined,
              sourceUrl: url,
              sourceKey: `other:url:${url}`,
            }),
          ],
          messages: [],
        }),
      ).ok,
    ).toBe(true);
  });

  it('rejects a gapped sequence and accepts more messages than one capture snapshot', () => {
    const secondId = '55555555-5555-4555-8555-555555555555';
    expect(
      validateArchive(
        envelope({
          conversations: [
            conversation({
              messageCount: 2,
              contentHash: combineContentHashes([MESSAGE_HASH, MESSAGE_HASH]),
            }),
          ],
          messages: [message(), message({ id: secondId, sequence: 2 })],
        }),
      ),
    ).toEqual({
      ok: false,
      issues: [{ code: 'invalid-sequence', entity: 'conversations', recordIndex: 0 }],
      issuesTruncated: false,
    });

    const count = MAX_CAPTURE_MESSAGES + 1;
    const hashes = Array.from({ length: count }, (_, index) => `hash-${String(index)}`);
    const messages = hashes.map((hash, sequence) =>
      message({
        id: uuid(sequence + 1),
        sequence,
        contentHash: hash,
        normalizedText: 'm',
        content: [{ type: 'text', text: 'm' }],
      }),
    );
    const result = validateArchive(
      envelope({
        conversations: [
          conversation({ messageCount: count, contentHash: combineContentHashes(hashes) }),
        ],
        messages,
      }),
    );
    expect(result.ok).toBe(true);
  });

  it('rejects attachment URLs with credentials and source URLs that are not already canonical', () => {
    expect(
      validateArchive(
        envelope({
          conversations: [emptyConversation()],
          messages: [
            message({
              content: [
                {
                  type: 'attachment-ref',
                  label: 'a',
                  url: 'https://user:secret@files.example.com/a.png',
                },
              ],
              normalizedText: 'a',
            }),
          ],
        }),
      ),
    ).toEqual({
      ok: false,
      issues: [{ code: 'invalid-block', entity: 'messages', recordIndex: 0 }],
      issuesTruncated: false,
    });

    const kept = validateArchive(
      envelope({
        messages: [
          message({
            content: [
              {
                type: 'attachment-ref',
                label: 'a',
                url: 'https://files.example.com/a.png?utm_source=x#part',
              },
            ],
            normalizedText: 'a',
          }),
        ],
      }),
    );
    expect(kept.ok).toBe(true);
    if (!kept.ok) return;
    expect(kept.archive.messages[0]?.content[0]).toEqual({
      type: 'attachment-ref',
      label: 'a',
      url: 'https://files.example.com/a.png?utm_source=x#part',
    });

    expect(
      validateArchive(
        envelope({
          conversations: [
            conversation({ sourceUrl: 'https://chatgpt.com/c/conv-1/?utm_source=x' }),
          ],
        }),
      ),
    ).toEqual({
      ok: false,
      issues: [{ code: 'url-not-canonical', entity: 'conversations', recordIndex: 0 }],
      issuesTruncated: false,
    });

    const raw = 'https://example.com/notes/';
    expect(
      validateArchive(
        envelope({
          conversations: [
            emptyConversation({
              sourceProvider: 'other',
              sourceConversationId: undefined,
              sourceUrl: raw,
              sourceKey: `other:url:${raw}`,
            }),
          ],
          messages: [],
        }),
      ),
    ).toEqual({
      ok: false,
      issues: [{ code: 'url-not-canonical', entity: 'conversations', recordIndex: 0 }],
      issuesTruncated: false,
    });
  });

  it('accepts a markdown row whose key suffix differs from its content hash', () => {
    const fingerprint = 'fnv1a64:0123456789abcdef';
    expect(EMPTY_HASH).not.toBe(fingerprint);
    const result = validateArchive(
      envelope({
        conversations: [
          emptyConversation({
            sourceProvider: 'other',
            sourceConversationId: undefined,
            sourceUrl: undefined,
            sourceKey: `other:markdown:${fingerprint}`,
            adapterId: 'markdown-transcript',
            adapterVersion: '1',
          }),
        ],
        messages: [],
      }),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.archive.conversations[0]?.sourceKey).toBe(`other:markdown:${fingerprint}`);
    expect(result.archive.conversations[0]?.contentHash).toBe(EMPTY_HASH);
  });

  it('rejects derived-field, hash, key, sequence, and envelope mismatches', () => {
    expect(validateArchive(envelope({ format: 'other-archive' }))).toEqual({
      ok: false,
      issues: [{ code: 'unsupported-format' }],
      issuesTruncated: false,
    });
    expect(validateArchive(envelope({ extra: true }))).toEqual({
      ok: false,
      issues: [{ code: 'unknown-field' }],
      issuesTruncated: false,
    });
    expect(
      validateArchive(
        envelope({ conversations: [conversation({ createdAt: 1_700_000_000_000 })] }),
      ),
    ).toEqual({
      ok: false,
      issues: [{ code: 'invalid-timestamp', entity: 'conversations', recordIndex: 0 }],
      issuesTruncated: false,
    });
    expect(
      validateArchive(
        envelope({
          conversations: [conversation({ sourceKey: 'chatgpt:id:other' })],
        }),
      ),
    ).toEqual({
      ok: false,
      issues: [{ code: 'source-key-mismatch', entity: 'conversations', recordIndex: 0 }],
      issuesTruncated: false,
    });
    expect(
      validateArchive(
        envelope({
          conversations: [conversation({ contentHash: 'not-the-rollup' })],
        }),
      ),
    ).toEqual({
      ok: false,
      issues: [{ code: 'content-hash-mismatch', entity: 'conversations', recordIndex: 0 }],
      issuesTruncated: false,
    });
    expect(
      validateArchive(
        envelope({
          conversations: [conversation({ lastCaptureIssue: 'reconciliation-ambiguous' })],
        }),
      ),
    ).toEqual({
      ok: false,
      issues: [{ code: 'invalid-field', entity: 'conversations', recordIndex: 0 }],
      issuesTruncated: false,
    });
    expect(
      validateArchive(
        envelope({
          conversations: [emptyConversation()],
          messages: [],
          tags: [
            {
              id: '22222222-2222-4222-8222-222222222222',
              name: 'Topic',
              normalizedName: 'nope',
              createdAt: T,
            },
          ],
        }),
      ),
    ).toEqual({
      ok: false,
      issues: [{ code: 'derived-field-mismatch', entity: 'tags', recordIndex: 0 }],
      issuesTruncated: false,
    });
    expect(
      validateArchive(
        envelope({
          savedItems: [
            {
              id: '77777777-7777-4777-8777-777777777777',
              kind: 'note',
              conversationId: CONVERSATION_ID,
              exactText: 'Hello',
              createdAt: T,
              updatedAt: T,
              startOffset: 5,
              endOffset: 1,
            },
          ],
        }),
      ),
    ).toEqual({
      ok: false,
      issues: [{ code: 'invalid-field', entity: 'savedItems', recordIndex: 0 }],
      issuesTruncated: false,
    });
  });

  it('caps issues and reports truncation', () => {
    const result = validateArchive(
      envelope({ conversations: [conversation({ one: 1, two: 2, three: 3 })] }),
      { ...DEFAULT_ARCHIVE_LIMITS, maxWarnings: 2 },
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues).toHaveLength(2);
    expect(result.issues.every((issue) => issue.code === 'unknown-field')).toBe(true);
    expect(result.issuesTruncated).toBe(true);
    expect(MAX_WARNINGS).toBe(100);
  });

  it('rejects ids that are not lowercase canonical UUIDs', () => {
    for (const id of [
      'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA',
      'not-a-uuid',
      `{${CONVERSATION_ID}}`,
    ]) {
      expect(
        validateArchive(envelope({ conversations: [emptyConversation({ id })], messages: [] })),
      ).toEqual({
        ok: false,
        issues: [{ code: 'invalid-id', entity: 'conversations', recordIndex: 0 }],
        issuesTruncated: false,
      });
    }
  });

  it('enforces per-field caps with the plan’s issue codes', () => {
    expect(
      validateArchive(
        envelope({
          conversations: [emptyConversation({ title: 'x'.repeat(MAX_FIELD_CHARS + 1) })],
          messages: [],
        }),
      ),
    ).toEqual({
      ok: false,
      issues: [{ code: 'field-too-long', entity: 'conversations', recordIndex: 0 }],
      issuesTruncated: false,
    });
    expect(
      validateArchive(
        envelope({
          projects: [
            {
              id: '66666666-6666-4666-8666-666666666666',
              name: 'Project',
              description: 'x'.repeat(MAX_TEXT_CHARS + 1),
              createdAt: T,
              updatedAt: T,
            },
          ],
        }),
      ),
    ).toEqual({
      ok: false,
      issues: [{ code: 'text-too-long', entity: 'projects', recordIndex: 0 }],
      issuesTruncated: false,
    });
    expect(
      issuesOf(validateArchive(envelope(), { ...DEFAULT_ARCHIVE_LIMITS, maxBlocksPerMessage: 0 })),
    ).toContainEqual({ code: 'too-many-blocks', entity: 'messages', recordIndex: 0 });
    expect(
      validateArchive(
        envelope({ conversations: [conversation({ sourceMetadata: { note: 'x'.repeat(32) } })] }),
        { ...DEFAULT_ARCHIVE_LIMITS, maxSourceMetadataChars: 16 },
      ),
    ).toEqual({
      ok: false,
      issues: [{ code: 'source-metadata-too-large', entity: 'conversations', recordIndex: 0 }],
      issuesTruncated: false,
    });
  });

  it('rejects a block type that names an inherited property without throwing', () => {
    for (const type of ['toString', '__proto__', 'constructor']) {
      expect(
        issuesOf(
          validateArchive(
            envelope({ messages: [message({ content: [{ type, text: 'Hello' }] })] }),
          ),
        ),
      ).toContainEqual({ code: 'invalid-block', entity: 'messages', recordIndex: 0 });
    }
  });

  it('checks normalizedText, messageCount, provider URL, sourceConversationId, and capture status', () => {
    expect(
      issuesOf(validateArchive(envelope({ messages: [message({ normalizedText: 'x' })] }))),
    ).toContainEqual({ code: 'derived-field-mismatch', entity: 'messages', recordIndex: 0 });

    expect(
      validateArchive(envelope({ conversations: [conversation({ messageCount: 2 })] })),
    ).toEqual({
      ok: false,
      issues: [{ code: 'invalid-sequence', entity: 'conversations', recordIndex: 0 }],
      issuesTruncated: false,
    });

    expect(
      issuesOf(
        validateArchive(
          envelope({
            conversations: [
              emptyConversation({
                sourceProvider: 'other',
                sourceConversationId: undefined,
                sourceUrl: undefined,
                sourceKey: 'other:url:',
              }),
            ],
            messages: [],
          }),
        ),
      ),
    ).toContainEqual({ code: 'invalid-field', entity: 'conversations', recordIndex: 0 });

    expect(
      validateArchive(
        envelope({
          conversations: [
            conversation({ sourceConversationId: ' conv-1 ', sourceKey: 'chatgpt:id:conv-1' }),
          ],
        }),
      ),
    ).toEqual({
      ok: false,
      issues: [{ code: 'invalid-field', entity: 'conversations', recordIndex: 0 }],
      issuesTruncated: false,
    });

    expect(
      validateArchive(
        envelope({
          conversations: [
            conversation({
              lastCaptureStatus: 'diverged',
              lastCaptureIssue: 'reconciliation-ambiguous',
            }),
          ],
        }),
      ).ok,
    ).toBe(true);
  });

  it('rejects duplicate ids in every entity array', () => {
    const fixture: unknown = JSON.parse(fixtureText);
    if (!isRecord(fixture)) throw new Error('fixture is not an object');
    for (const entity of [
      'conversations',
      'messages',
      'projects',
      'tags',
      'conversationTags',
      'savedItems',
    ] as const) {
      const rows = arrayOf(fixture[entity]);
      if (rows.length === 0) throw new Error(`fixture lacks ${entity}`);
      expect(
        issuesOf(validateArchive({ ...fixture, [entity]: [...rows, rows[0]] })),
      ).toContainEqual({ code: 'duplicate-id', entity, recordIndex: rows.length });
    }
  });

  it('applies each record cap to its own array', () => {
    const fixture: unknown = JSON.parse(fixtureText);
    const caps = {
      conversations: 'maxConversations',
      messages: 'maxMessages',
      projects: 'maxProjects',
      tags: 'maxTags',
      conversationTags: 'maxConversationTags',
      savedItems: 'maxSavedItems',
    } as const;
    for (const [entity, cap] of Object.entries(caps)) {
      const issues = issuesOf(validateArchive(fixture, { ...DEFAULT_ARCHIVE_LIMITS, [cap]: 0 }));
      expect(issues.filter((issue) => issue.code === 'too-many-records')).toEqual([
        { code: 'too-many-records', entity },
      ]);
    }
  });

  it('honors a lowered record cap and does not throw on hostile input', () => {
    const limited = validateArchive(envelope(), { ...DEFAULT_ARCHIVE_LIMITS, maxConversations: 0 });
    expect(limited.ok).toBe(false);
    if (limited.ok) return;
    expect(limited.issues.map((issue) => issue.code)).toContain('too-many-records');

    const throwing: unknown = new Proxy(
      {},
      {
        get() {
          throw new Error('boom');
        },
      },
    );
    expect(validateArchive(throwing)).toEqual({
      ok: false,
      issues: [{ code: 'invalid-shape' }],
      issuesTruncated: false,
    });
  });
});

describe('canonical archive equality', () => {
  it('treats an omitted optional field and undefined as equal, including nested metadata', () => {
    const omitted = conversation();
    const explicit: Record<string, unknown> = { ...conversation(), sourceTitle: undefined };
    expect(entitiesEqual('conversations', omitted, explicit)).toBe(true);

    const left = conversation({
      sourceMetadata: { b: 1, a: { d: true, c: 'x' } },
    });
    const right = conversation({
      sourceMetadata: { a: { c: 'x', d: true }, b: 1 },
    });
    expect(entitiesEqual('conversations', left, right)).toBe(true);
    expect(entitiesEqual('conversations', left, conversation({ title: 'Other' }))).toBe(false);
    expect(
      entitiesEqual(
        'conversations',
        conversation({ sourceMetadata: { a: 1, b: undefined } }),
        conversation({ sourceMetadata: { a: 1 } }),
      ),
    ).toBe(true);

    const ordered = message({
      content: [
        { type: 'text', text: 'a' },
        { type: 'text', text: 'b' },
      ],
    });
    const reversed = message({
      content: [
        { type: 'text', text: 'b' },
        { type: 'text', text: 'a' },
      ],
    });
    expect(entitiesEqual('messages', ordered, reversed)).toBe(false);
    expect(entitiesEqual('messages', ordered, { ...ordered })).toBe(true);
  });
});

describe('canonicalUrl', () => {
  it('is idempotent for the URLs archive validation depends on', () => {
    const samples = [
      'https://Example.com/c/1/?utm_source=x#h',
      'https://alice:pw@example.com/notes/1/',
      'https://example.com/',
      'https://chatgpt.com/c/conv-1',
      'javascript:alert(1)',
    ];
    for (const sample of samples) {
      const once = canonicalUrl(sample);
      expect(once === undefined ? undefined : canonicalUrl(once)).toBe(once);
    }
  });
});
