import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MAX_FIELD_CHARS } from '../../../src/domain/limits.ts';
import {
  parseChatGptExport,
  type ChatGptExportLimits,
} from '../../../src/importers/chatgpt-export.ts';

const NOW = '2026-11-12T01:00:00.000Z';
const FIXTURES = join(process.cwd(), 'tests/fixtures/chatgpt-export');

function fixture(name: string): string {
  return readFileSync(join(FIXTURES, name), 'utf8');
}

function iso(seconds: number): string {
  return new Date(seconds * 1000).toISOString();
}

async function parse(
  value: unknown,
  limits?: Partial<ChatGptExportLimits>,
  yieldNow?: () => Promise<void>,
) {
  return parseChatGptExport(typeof value === 'string' ? value : JSON.stringify(value), {
    now: () => NOW,
    ...(limits !== undefined ? { limits } : {}),
    ...(yieldNow !== undefined ? { yieldNow } : {}),
  });
}

function textMessage(text: string, role = 'user'): Record<string, unknown> {
  return {
    id: 'm',
    author: { role },
    content: { content_type: 'text', parts: [text] },
  };
}

function single(
  id: string,
  extra: Record<string, unknown> = {},
  message: Record<string, unknown> = textMessage('Hello'),
): Record<string, unknown> {
  return {
    conversation_id: id,
    current_node: 'm',
    mapping: { m: { id: 'm', parent: null, message } },
    ...extra,
  };
}

describe('parseChatGptExport', () => {
  it('rejects invalid JSON, a non-array, an empty array, and a file over the byte cap', async () => {
    const invalid = await parse('{');
    expect(invalid.valid).toBe(false);
    expect(invalid.conversations).toEqual([]);
    expect(invalid.parseErrors).toEqual([
      { code: 'invalid-json', message: 'The file is not valid JSON.' },
    ]);

    const objectFile = await parse({ conversation_id: 'x' });
    expect(objectFile.valid).toBe(false);
    expect(objectFile.parseErrors[0]?.code).toBe('not-an-array');

    const empty = await parse([]);
    expect(empty.valid).toBe(false);
    expect(empty.parseErrors[0]?.code).toBe('empty-file');

    const tooLarge = await parse('[{}]', { maxArchiveBytes: 2 });
    expect(tooLarge.valid).toBe(false);
    expect(tooLarge.parseErrors[0]?.code).toBe('too-large');
    expect(tooLarge.conversations).toEqual([]);
  });

  it('reads the parent chain, ignores mapping order and children, and stamps the preview clock once', async () => {
    let clocks = 0;
    const parsed = await parseChatGptExport(fixture('linear.json'), {
      now: () => {
        clocks += 1;
        return NOW;
      },
    });

    expect(clocks).toBe(1);
    expect(parsed.valid).toBe(true);
    expect(parsed.parseErrors).toEqual([]);
    expect(parsed.conversations).toHaveLength(1);
    const conversation = parsed.conversations[0];
    if (!conversation) throw new Error('missing conversation');
    expect(conversation.recordIndex).toBe(0);
    expect(conversation.warnings).toEqual([]);
    const snapshot = conversation.snapshot;
    expect(snapshot).toMatchObject({
      sourceProvider: 'chatgpt',
      sourceConversationId: 'linear-1',
      sourceKey: 'chatgpt:id:linear-1',
      sourceUrl: 'https://chatgpt.com/c/linear-1',
      sourceTitle: 'Linear notes',
      sourceCreatedAt: iso(1700000000),
      sourceUpdatedAt: iso(1700000100),
      capturedAt: NOW,
      adapterId: 'chatgpt-export',
      adapterVersion: '1',
      sourceMetadata: { model: 'gpt-4o' },
    });
    expect(snapshot.messages.map((message) => message.role)).toEqual(['user', 'assistant']);
    expect(snapshot.messages.map((message) => message.content)).toEqual([
      [{ type: 'text', text: 'Hello' }],
      [{ type: 'text', text: 'Hi' }],
    ]);
    expect(snapshot.messages.map((message) => message.sourceMessageId)).toEqual(['m1', 'm2']);
    expect(snapshot.messages.map((message) => message.sourceCreatedAt)).toEqual([
      iso(1700000001),
      iso(1700000002),
    ]);

    const withChildren = await parse(fixture('with-children.json'));
    expect(
      withChildren.conversations[0]?.snapshot.messages.map((message) => message.content),
    ).toEqual([[{ type: 'text', text: 'first' }], [{ type: 'text', text: 'second' }]]);
    expect(withChildren.conversations[0]?.warnings).toEqual([]);
  });

  it('warns once for an inactive branch and includes the off-chain count', async () => {
    const parsed = await parse(fixture('inactive-branch.json'));
    const conversation = parsed.conversations[0];
    if (!conversation) throw new Error('missing conversation');
    expect(conversation.warnings).toEqual([
      {
        code: 'inactive-branch-skipped',
        message: 'Skipped 1 inactive branch node.',
      },
    ]);
    expect(JSON.stringify(conversation.snapshot)).not.toContain('dormant sibling');
    expect(conversation.snapshot.warnings).toEqual(conversation.warnings);
  });

  it('maps pointer parts to attachment refs and drops context messages', async () => {
    const parsed = await parse(fixture('multimodal.json'));
    const snapshot = parsed.conversations[0]?.snapshot;
    if (!snapshot) throw new Error('missing conversation');
    expect(snapshot.messages).toHaveLength(1);
    expect(snapshot.messages[0]?.content).toEqual([
      { type: 'text', text: 'Look' },
      { type: 'attachment-ref', label: 'Image' },
    ]);
    expect(snapshot.messages[0]?.content[1]).not.toHaveProperty('url');
    const serialized = JSON.stringify(snapshot);
    expect(serialized).not.toContain('file-service://');
    expect(serialized).not.toContain('profile secret');
    expect(parsed.conversations[0]?.warnings.map((warning) => warning.code)).toEqual([
      'context-skipped',
      'attachment-omitted',
    ]);
  });

  it('drops an empty assistant part and keeps the surrounding turns', async () => {
    const parsed = await parse(fixture('empty-message.json'));
    const conversation = parsed.conversations[0];
    if (!conversation) throw new Error('missing conversation');
    expect(conversation.snapshot.messages.map((message) => message.content)).toEqual([
      [{ type: 'text', text: 'Before' }],
      [{ type: 'text', text: 'After' }],
    ]);
    expect(conversation.warnings).toEqual([
      { code: 'empty-message', message: 'Dropped 1 empty message.' },
    ]);
  });

  it('drops a title over the field cap and keeps the conversation', async () => {
    const parsed = await parse(fixture('title-too-long.json'));
    const snapshot = parsed.conversations[0]?.snapshot;
    if (!snapshot) throw new Error('missing conversation');
    expect(snapshot).not.toHaveProperty('sourceTitle');
    expect(snapshot.messages[0]?.content).toEqual([{ type: 'text', text: 'Kept' }]);
    expect(parsed.conversations[0]?.warnings[0]).toEqual({
      code: 'title-too-long',
      message: 'The title was omitted because it is too long.',
    });
    expect(fixture('title-too-long.json').includes('x'.repeat(MAX_FIELD_CHARS + 1))).toBe(true);
  });

  it('keeps code and execution output and skips an unknown content type', async () => {
    const parsed = await parse(fixture('content-types.json'));
    const snapshot = parsed.conversations[0]?.snapshot;
    if (!snapshot) throw new Error('missing conversation');
    expect(snapshot.messages.map((message) => message.content)).toEqual([
      [{ type: 'code', text: 'print(1)', language: 'python' }],
      [{ type: 'text', text: '1' }],
    ]);
    expect(JSON.stringify(snapshot)).not.toContain('browser secret');
    expect(parsed.conversations[0]?.warnings).toEqual([
      { code: 'unsupported-content', message: 'Skipped 1 unsupported message.' },
    ]);
  });

  it('skips a broken parent, an empty chain, and a duplicate id without failing the file', async () => {
    const parsed = await parse(fixture('skips.json'));
    expect(parsed.valid).toBe(true);
    expect(parsed.conversations).toHaveLength(1);
    expect(parsed.conversations[0]?.snapshot.messages[0]?.content).toEqual([
      { type: 'text', text: 'first' },
    ]);
    expect(parsed.skipped.map((skip) => ({ index: skip.recordIndex, code: skip.code }))).toEqual([
      { index: 1, code: 'broken-parent' },
      { index: 2, code: 'empty-messages' },
      { index: 3, code: 'duplicate-source-id' },
    ]);
    expect(JSON.stringify(parsed.conversations)).not.toContain('second');
    expect(JSON.stringify(parsed.conversations)).not.toContain('orphan');
  });

  it('omits a URL for a gizmo id and stores that id in metadata', async () => {
    const parsed = await parse(fixture('gizmo.json'));
    const snapshot = parsed.conversations[0]?.snapshot;
    if (!snapshot) throw new Error('missing conversation');
    expect(snapshot).not.toHaveProperty('sourceUrl');
    expect(snapshot.sourceMetadata).toEqual({ model: 'gpt-4o', gizmoId: 'g-abc' });
    expect(snapshot.sourceKey).toBe('chatgpt:id:gpt-1');
  });

  it('collapses more than 100 attachment parts into one snapshot warning', async () => {
    const parsed = await parse(fixture('many-attachments.json'));
    const conversation = parsed.conversations[0];
    if (!conversation) throw new Error('missing conversation');
    expect(conversation.warnings).toEqual([
      { code: 'attachment-omitted', message: 'Omitted 101 attachments.' },
    ]);
    expect(conversation.snapshot.warnings.length).toBeLessThanOrEqual(100);
    expect(conversation.snapshot.messages[0]?.content).toHaveLength(101);
    expect(conversation.snapshot.messages[0]?.content[0]).toEqual({
      type: 'attachment-ref',
      label: 'Image',
    });
    expect(JSON.stringify(conversation.snapshot)).not.toContain('file-service://');
    expect(parsed.warningsTruncated).toBe(false);
  });

  it('keeps a file valid when every conversation is skipped and skips one bad element', async () => {
    const allSkipped = await parse([
      { conversation_id: 'only-root', current_node: 'root', mapping: { root: { message: null } } },
    ]);
    expect(allSkipped.valid).toBe(true);
    expect(allSkipped.conversations).toEqual([]);
    expect(allSkipped.skipped[0]?.code).toBe('empty-messages');
    expect(allSkipped.parseErrors).toEqual([]);

    const mixed = await parse([single('ok-1'), null, single('ok-2')]);
    expect(mixed.valid).toBe(true);
    expect(
      mixed.conversations.map((conversation) => conversation.snapshot.sourceConversationId),
    ).toEqual(['ok-1', 'ok-2']);
    expect(mixed.skipped).toEqual([{ recordIndex: 1, code: 'invalid-conversation' }]);

    const surrogate = await parse([single('ok-1'), single('bad-\uD800'), single('ok-2')]);
    expect(surrogate.valid).toBe(true);
    expect(
      surrogate.conversations.map((conversation) => conversation.snapshot.sourceConversationId),
    ).toEqual(['ok-1', 'ok-2']);
    expect(surrogate.skipped).toEqual([{ recordIndex: 1, code: 'invalid-conversation' }]);
  });

  it('uses conversation_id, warns on an id mismatch, and skips a record with neither id', async () => {
    const parsed = await parse([
      single('kept', { id: 'other' }),
      {
        title: 'no id',
        current_node: 'm',
        mapping: { m: { parent: null, message: textMessage('x') } },
      },
    ]);
    expect(parsed.conversations[0]?.snapshot.sourceConversationId).toBe('kept');
    expect(parsed.conversations[0]?.warnings.map((warning) => warning.code)).toContain(
      'id-mismatch',
    );
    expect(parsed.conversations[0]?.warnings[0]?.message).not.toContain('other');
    expect(parsed.skipped[0]).toMatchObject({ recordIndex: 1, code: 'missing-id' });
  });

  it('does not treat a millisecond or string time as seconds', async () => {
    const parsed = await parse([
      single('millis', {
        update_time: 1700000100000,
        create_time: 1700000000,
      }),
      single('text-time', { update_time: '1700000100', create_time: '1700000000' }),
    ]);
    expect(parsed.conversations[0]?.snapshot.sourceUpdatedAt).toBe(iso(1700000000));
    expect(parsed.conversations[0]?.warnings.map((warning) => warning.code)).toContain(
      'invalid-source-timestamp',
    );
    expect(
      parsed.conversations[0]?.warnings.map((warning) => warning.message).join(' '),
    ).not.toContain('1700000100000');
    expect(parsed.conversations[1]?.snapshot).not.toHaveProperty('sourceUpdatedAt');
    expect(parsed.conversations[1]?.snapshot).not.toHaveProperty('sourceCreatedAt');
  });

  it('stores system text, pointer content types, and partial status, and skips hidden context', async () => {
    const parsed = await parse([
      {
        conversation_id: 'rich-1',
        is_archived: true,
        current_node: 'last',
        mapping: {
          sys: {
            id: 'sys',
            parent: null,
            message: textMessage('system note', 'system'),
          },
          hidden: {
            id: 'hidden',
            parent: 'sys',
            message: {
              ...textMessage('hidden note', 'user'),
              metadata: { is_visually_hidden_from_conversation: true },
            },
          },
          image: {
            id: 'image',
            parent: 'hidden',
            message: {
              id: 'image',
              author: { role: 'user' },
              content: { content_type: 'audio_asset_pointer', asset_pointer: 'file-service://a' },
            },
          },
          code: {
            id: 'code',
            parent: 'image',
            message: {
              id: 'code',
              author: { role: 'assistant' },
              status: 'in_progress',
              content: { content_type: 'code', language: 'unknown', text: 'x = 1' },
            },
          },
          odd: {
            id: 'odd',
            parent: 'code',
            message: {
              id: 'odd',
              author: { role: 'narrator' },
              content: {
                content_type: 'text',
                parts: ['keep', 3, { content_type: 'widget', text: 'part secret' }, ''],
              },
            },
          },
          last: {
            id: 'last',
            parent: 'odd',
            message: {
              id: 'last',
              author: { role: 'model_editable_context' },
              content: { content_type: 'text', parts: ['instruction secret'] },
            },
          },
        },
      },
    ]);
    const snapshot = parsed.conversations[0]?.snapshot;
    if (!snapshot) throw new Error('missing conversation');
    expect(snapshot.messages.map((message) => message.role)).toEqual([
      'system',
      'user',
      'assistant',
      'unknown',
    ]);
    expect(snapshot.messages[1]?.content).toEqual([{ type: 'attachment-ref', label: 'Audio' }]);
    expect(snapshot.messages[2]?.content).toEqual([{ type: 'code', text: 'x = 1' }]);
    expect(snapshot.messages[2]?.isPartial).toBe(true);
    expect(snapshot.messages[3]?.content).toEqual([{ type: 'text', text: 'keep' }]);
    const serialized = JSON.stringify(snapshot);
    expect(serialized).not.toContain('hidden note');
    expect(serialized).not.toContain('instruction secret');
    expect(serialized).not.toContain('part secret');
    expect(serialized).not.toContain('file-service://');
    expect(parsed.conversations[0]?.warnings.map((warning) => warning.code)).toEqual([
      'archive-flag-ignored',
      'context-skipped',
      'hidden-message',
      'unknown-role',
      'unsupported-part',
      'attachment-omitted',
    ]);
  });

  it('skips a missing current node and a cycle', async () => {
    const parsed = await parse([
      {
        conversation_id: 'no-current',
        mapping: { m: { parent: null, message: textMessage('x') } },
      },
      {
        conversation_id: 'loop',
        current_node: 'a',
        mapping: {
          a: { parent: 'b', message: textMessage('a') },
          b: { parent: 'a', message: textMessage('b') },
        },
      },
    ]);
    expect(parsed.skipped.map((skip) => skip.code)).toEqual(['missing-current-node', 'cycle']);
    expect(parsed.conversations).toEqual([]);
  });

  it('skips a conversation that exceeds a message, block, or text cap', async () => {
    const tooMany = await parse(
      [
        {
          conversation_id: 'many',
          current_node: 'b',
          mapping: {
            a: { id: 'a', parent: null, message: textMessage('one') },
            b: { id: 'b', parent: 'a', message: { ...textMessage('two'), id: 'b' } },
          },
        },
      ],
      { maxCaptureMessages: 1 },
    );
    expect(tooMany.skipped[0]?.code).toBe('too-many-messages');

    const tooManyBlocks = await parse(
      [
        single(
          'blocks',
          {},
          {
            id: 'm',
            author: { role: 'user' },
            content: { content_type: 'text', parts: ['a', 'b'] },
          },
        ),
      ],
      { maxBlocksPerMessage: 1 },
    );
    expect(tooManyBlocks.skipped[0]?.code).toBe('too-many-blocks');

    const tooLong = await parse([single('long', {}, textMessage('abcdef'))], { maxTextChars: 5 });
    expect(tooLong.skipped[0]?.code).toBe('text-too-long');
    expect(tooLong.conversations).toEqual([]);
  });

  it('skips later conversations past the file caps with one warning', async () => {
    const conversations = await parse([single('one'), single('two', {}, textMessage('ab'))], {
      maxConversations: 1,
    });
    expect(conversations.conversations).toHaveLength(1);
    expect(conversations.skipped[0]?.code).toBe('conversation-cap');
    expect(
      conversations.warnings.filter((warning) => warning.code === 'conversation-cap'),
    ).toHaveLength(1);

    const messages = await parse(
      [
        {
          conversation_id: 'wide',
          current_node: 'b',
          mapping: {
            a: { parent: null, message: textMessage('a') },
            b: { id: 'b', parent: 'a', message: { ...textMessage('b'), id: 'b' } },
          },
        },
        single('next'),
      ],
      { maxMessages: 1 },
    );
    expect(messages.conversations).toEqual([]);
    expect(messages.skipped.map((skip) => skip.code)).toEqual(['message-cap', 'message-cap']);
    expect(messages.warnings.filter((warning) => warning.code === 'message-cap')).toHaveLength(1);
  });

  it('skips a snapshot the validator rejects and caps snapshot warnings', async () => {
    const parsed = await parse([single('x'.repeat(MAX_FIELD_CHARS + 1))]);
    expect(parsed.valid).toBe(true);
    expect(parsed.conversations).toEqual([]);
    expect(parsed.skipped[0]).toMatchObject({
      recordIndex: 0,
      code: 'invalid-snapshot',
      issues: ['field-too-long'],
    });

    const capped = await parse([single('warn', { is_archived: true, id: 'different' })], {
      maxWarnings: 1,
    });
    expect(capped.conversations[0]?.snapshot.warnings).toHaveLength(1);
    expect(capped.warningsTruncated).toBe(true);
  });

  it('yields once per conversation', async () => {
    let yields = 0;
    await parse([single('a'), single('b')], undefined, () => {
      yields += 1;
      return Promise.resolve();
    });
    expect(yields).toBe(2);
  });

  it('stores a template id without inventing a URL and keeps reasoning recap text', async () => {
    const parsed = await parse([
      single('template', { conversation_template_id: 'tmpl-1' }),
      {
        conversation_id: 'reason-1',
        current_node: 'm',
        mapping: {
          m: {
            parent: null,
            message: {
              id: 'm',
              author: { role: 'assistant' },
              content: { content_type: 'reasoning_recap', content: 'short recap' },
            },
          },
        },
      },
      single(
        'video',
        {},
        {
          id: 'm',
          author: { role: 'user' },
          content: { content_type: 'video_container_asset_pointer' },
        },
      ),
    ]);
    expect(parsed.conversations[0]?.snapshot).not.toHaveProperty('sourceUrl');
    expect(parsed.conversations[0]?.snapshot.sourceMetadata).toEqual({ templateId: 'tmpl-1' });
    expect(parsed.conversations[1]?.snapshot.messages[0]?.content).toEqual([
      { type: 'text', text: 'short recap' },
    ]);
    expect(parsed.conversations[2]?.snapshot.messages[0]?.content).toEqual([
      { type: 'attachment-ref', label: 'Video' },
    ]);
  });

  it('keeps an id-only record, a fractional second, and a developer message', async () => {
    const idOnly = await parse([
      {
        id: 'only-id',
        current_node: 'm',
        mapping: { m: { id: 'm', parent: null, message: textMessage('Hello') } },
      },
    ]);
    expect(idOnly.conversations[0]?.snapshot.sourceConversationId).toBe('only-id');
    expect(idOnly.conversations[0]?.snapshot.sourceUrl).toBe('https://chatgpt.com/c/only-id');

    const fractional = await parse([
      single(
        'frac',
        { update_time: 1700000000.5, create_time: 1700000000.25 },
        {
          ...textMessage('Hello'),
          create_time: 1700000000.5,
        },
      ),
    ]);
    const updatedAt = new Date(1700000000.5 * 1000).toISOString();
    expect(fractional.conversations[0]?.snapshot.sourceUpdatedAt).toBe(updatedAt);
    expect(fractional.conversations[0]?.snapshot.sourceCreatedAt).toBe(
      new Date(1700000000.25 * 1000).toISOString(),
    );
    expect(fractional.conversations[0]?.snapshot.messages[0]?.sourceCreatedAt).toBe(updatedAt);

    const developer = await parse([single('dev', {}, textMessage('dev note', 'developer'))]);
    expect(developer.conversations[0]?.snapshot.messages[0]?.role).toBe('developer');
    expect(developer.conversations[0]?.warnings.map((warning) => warning.code)).not.toContain(
      'unknown-role',
    );
  });

  it('skips context content types without copying their text', async () => {
    const parsed = await parse([
      {
        conversation_id: 'ctx',
        current_node: 'user',
        mapping: {
          profile: {
            id: 'profile',
            parent: null,
            message: {
              id: 'profile',
              author: { role: 'user' },
              content: { content_type: 'user_editable_context', parts: ['profile secret'] },
            },
          },
          instructions: {
            id: 'instructions',
            parent: 'profile',
            message: {
              id: 'instructions',
              author: { role: 'assistant' },
              content: {
                content_type: 'model_editable_context',
                content: 'custom instructions',
              },
            },
          },
          user: {
            id: 'user',
            parent: 'instructions',
            message: textMessage('Hello'),
          },
        },
      },
    ]);
    const conversation = parsed.conversations[0];
    expect(conversation?.snapshot.messages).toHaveLength(1);
    expect(conversation?.snapshot.messages[0]?.content).toEqual([{ type: 'text', text: 'Hello' }]);
    expect(conversation?.warnings).toEqual([
      { code: 'context-skipped', message: 'Skipped 2 context messages.' },
    ]);
    expect(JSON.stringify(conversation?.snapshot)).not.toContain('profile secret');
    expect(JSON.stringify(conversation?.snapshot)).not.toContain('custom instructions');
  });
});
