import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { upsertCaptureSnapshot } from '../../src/capture/upsert-snapshot.ts';
import { createRepositories } from '../../src/db/repositories.ts';
import * as reconcile from '../../src/domain/reconcile-messages.ts';
import {
  parseChatGptExport,
  type ChatGptExportParseResult,
} from '../../src/importers/chatgpt-export.ts';
import { planChatGptImport, runChatGptImport } from '../../src/importers/chatgpt-import.ts';
import { createTestDatabase } from './helpers.ts';

const PREVIEW = '2026-11-12T00:00:00.000Z';
const CONFIRM = '2026-11-12T03:00:00.000Z';
const LATER = '2026-11-12T04:00:00.000Z';

function fixture(name: string): string {
  return readFileSync(join(process.cwd(), 'tests/fixtures/chatgpt-export', name), 'utf8');
}

function iso(seconds: number): string {
  return new Date(seconds * 1000).toISOString();
}

function exportText(id: string, text: string, updateTime: number, messageId = 'm1'): string {
  return JSON.stringify([
    {
      conversation_id: id,
      title: 'Exported',
      create_time: updateTime - 10,
      update_time: updateTime,
      current_node: 'm',
      mapping: {
        m: {
          id: messageId,
          parent: null,
          message: {
            id: messageId,
            author: { role: 'user' },
            content: { content_type: 'text', parts: [text] },
            create_time: updateTime - 5,
          },
        },
      },
    },
  ]);
}

async function parsed(text: string, now = PREVIEW): Promise<ChatGptExportParseResult> {
  return parseChatGptExport(text, { now: () => now });
}

describe('planChatGptImport and runChatGptImport', () => {
  it('shows a trashed chat as in trash and leaves it out of the run', async () => {
    const db = createTestDatabase();
    const text = exportText('conv-1', 'Hello', 1700000200);
    const plan = await planChatGptImport(db, await parsed(text));
    await runChatGptImport(db, plan, {
      now: () => CONFIRM,
      signal: new AbortController().signal,
      replaceAmbiguous: false,
    });
    const stored = (await db.conversations.toArray())[0];
    if (stored === undefined) throw new Error('missing imported chat');
    await createRepositories(db).conversations.trash(stored.id, LATER);
    const before = await db.conversations.get(stored.id);
    const messagesBefore = await db.messages.toArray();

    const preview = await planChatGptImport(db, await parsed(text));
    expect(preview.conversations[0]?.disposition).toBe('trashed');
    const skipped = await runChatGptImport(db, preview, {
      now: () => LATER,
      signal: new AbortController().signal,
      replaceAmbiguous: false,
    });
    expect(skipped).toMatchObject({ status: 'completed', saved: 0, total: 0 });
    expect(await db.conversations.get(stored.id)).toEqual(before);
    expect(await db.messages.toArray()).toEqual(messagesBefore);

    await createRepositories(db).conversations.restore(stored.id);
    const stale = await planChatGptImport(db, await parsed(text));
    expect(stale.conversations[0]?.disposition).toBe('aligned');
    await createRepositories(db).conversations.trash(stored.id, LATER);
    const parked = await db.conversations.get(stored.id);
    const parkedMessages = await db.messages.toArray();
    const moved = await runChatGptImport(db, stale, {
      now: () => LATER,
      signal: new AbortController().signal,
      replaceAmbiguous: false,
    });
    expect(moved).toMatchObject({ status: 'completed', saved: 0, total: 1 });
    if (moved.jobId === undefined) throw new Error('missing import job');
    const job = await db.importJobs.get(moved.jobId);
    expect(job?.errors).toEqual([
      {
        code: 'trashed',
        summary: 'A conversation in Trash was left unchanged.',
        recordIndex: 0,
      },
    ]);
    expect(await db.conversations.get(stored.id)).toEqual(parked);
    expect(await db.messages.toArray()).toEqual(parkedMessages);
  });

  it('stores import mode, the confirm clock, and the export update time', async () => {
    const db = createTestDatabase();
    const text = exportText('conv-1', 'Hello', 1700000200);
    const plan = await planChatGptImport(db, await parsed(text));
    expect(await db.conversations.count()).toBe(0);
    expect(plan.conversations[0]?.disposition).toBe('create');

    const result = await runChatGptImport(db, plan, {
      now: () => CONFIRM,
      signal: new AbortController().signal,
      replaceAmbiguous: false,
    });

    expect(result.status).toBe('completed');
    const conversation = (await db.conversations.toArray())[0];
    expect(conversation).toMatchObject({
      captureMode: 'import',
      sourceKey: 'chatgpt:id:conv-1',
      firstCapturedAt: CONFIRM,
      lastCapturedAt: CONFIRM,
      updatedAt: iso(1700000200),
      title: 'Exported',
    });
    expect(conversation?.firstCapturedAt).not.toBe(PREVIEW);
    const job = (await db.importJobs.toArray())[0];
    expect(job).toMatchObject({
      sourceLabel: 'ChatGPT export',
      sourceFormat: 'chatgpt-export',
      status: 'completed',
      startedAt: CONFIRM,
      counts: { conversations: 1, messages: 1, skipped: 0 },
    });
    expect(job?.sourceLabel).not.toContain('json');
  });

  it('keeps an edited title, pin, and tag when the same export is imported again', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const text = exportText('conv-1', 'Hello', 1700000200);
    const first = await planChatGptImport(db, await parsed(text));
    await runChatGptImport(db, first, {
      now: () => CONFIRM,
      signal: new AbortController().signal,
      replaceAmbiguous: false,
    });
    const stored = (await db.conversations.toArray())[0];
    if (!stored) throw new Error('missing conversation');
    await repos.conversations.put({ ...stored, title: 'Edited', pinned: true });
    const tag = await repos.tags.create({ name: 'Keep', createdAt: CONFIRM });
    await repos.conversationTags.create({ conversationId: stored.id, tagId: tag.id });

    const reconcileSpy = vi.spyOn(reconcile, 'reconcileMessages');
    const second = await planChatGptImport(db, await parsed(text));
    expect(second.conversations[0]?.disposition).toBe('aligned');
    expect(reconcileSpy).toHaveBeenCalled();
    const again = await runChatGptImport(db, second, {
      now: () => LATER,
      signal: new AbortController().signal,
      replaceAmbiguous: false,
    });

    expect(again.status).toBe('completed');
    expect(await repos.conversations.get(stored.id)).toMatchObject({
      title: 'Edited',
      pinned: true,
      captureMode: 'import',
      updatedAt: iso(1700000200),
    });
    expect(await db.conversationTags.count()).toBe(1);
    const messages = await repos.messages.listByConversation(stored.id);
    expect(messages.map((message) => message.normalizedText)).toEqual(['Hello']);
  });

  it('writes nothing when the export update time is older than the stored source time', async () => {
    const db = createTestDatabase();
    const newer = exportText('conv-1', 'Hello', 1700000200);
    await runChatGptImport(db, await planChatGptImport(db, await parsed(newer)), {
      now: () => CONFIRM,
      signal: new AbortController().signal,
      replaceAmbiguous: false,
    });
    const before = await db.conversations.toArray();
    const beforeMessages = await db.messages.toArray();

    const older = exportText('conv-1', 'Replaced', 1700000000);
    const plan = await planChatGptImport(db, await parsed(older));
    expect(plan.conversations[0]?.disposition).toBe('stale');
    await runChatGptImport(db, plan, {
      now: () => LATER,
      signal: new AbortController().signal,
      replaceAmbiguous: false,
    });

    expect(await db.conversations.toArray()).toEqual(before);
    expect(await db.messages.toArray()).toEqual(beforeMessages);
    expect(before[0]?.lastCapturedAt).toBe(CONFIRM);
    expect(before[0]?.updatedAt).toBe(iso(1700000200));
  });

  it('skips a chatgpt-dom row without reconciling it', async () => {
    const db = createTestDatabase();
    const created = await upsertCaptureSnapshot(db, {
      sourceProvider: 'chatgpt',
      sourceConversationId: 'conv-1',
      sourceUrl: 'https://chatgpt.com/c/conv-1',
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'Live text' }], sourceMessageId: 'dom-1' },
      ],
      capturedAt: CONFIRM,
      adapterId: 'chatgpt-dom',
      adapterVersion: '1',
      warnings: [],
    });
    if (created.status !== 'created') throw new Error('live row was not created');
    const beforeMessages = await db.messages.toArray();
    const reconcileSpy = vi.spyOn(reconcile, 'reconcileMessages');

    const plan = await planChatGptImport(
      db,
      await parsed(exportText('conv-1', 'Export text', 1700000200)),
    );

    expect(plan.conversations[0]?.disposition).toBe('live-capture');
    expect(reconcileSpy).not.toHaveBeenCalled();
    const result = await runChatGptImport(db, plan, {
      now: () => LATER,
      signal: new AbortController().signal,
      replaceAmbiguous: false,
    });
    expect(result.status).toBe('completed');
    expect(await db.messages.toArray()).toEqual(beforeMessages);
    expect(await createRepositories(db).conversations.get(created.conversationId)).toMatchObject({
      adapterId: 'chatgpt-dom',
      lastCaptureStatus: 'ok',
      lastCapturedAt: CONFIRM,
    });
  });

  it('skips a diverged export row and leaves lastCaptureStatus ok', async () => {
    const db = createTestDatabase();
    const original = exportText('conv-1', 'Hello', 1700000200, 'm1');
    await runChatGptImport(db, await planChatGptImport(db, await parsed(original)), {
      now: () => CONFIRM,
      signal: new AbortController().signal,
      replaceAmbiguous: false,
    });
    const before = await db.messages.toArray();
    const changed = exportText('conv-1', 'Goodbye', 1700000300, 'm2');
    const plan = await planChatGptImport(db, await parsed(changed));
    expect(plan.conversations[0]?.disposition).toBe('diverged');

    await runChatGptImport(db, plan, {
      now: () => LATER,
      signal: new AbortController().signal,
      replaceAmbiguous: false,
    });

    expect(await db.messages.toArray()).toEqual(before);
    expect((await db.conversations.toArray())[0]).toMatchObject({
      lastCaptureStatus: 'ok',
      lastCapturedAt: CONFIRM,
      updatedAt: iso(1700000200),
    });
  });

  it('skips a row that becomes a live capture after planning', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const text = exportText('conv-1', 'Hello', 1700000200);
    await runChatGptImport(db, await planChatGptImport(db, await parsed(text)), {
      now: () => CONFIRM,
      signal: new AbortController().signal,
      replaceAmbiguous: false,
    });
    const plan = await planChatGptImport(db, await parsed(text));
    expect(plan.conversations[0]?.disposition).toBe('aligned');
    const stored = (await db.conversations.toArray())[0];
    if (!stored) throw new Error('missing conversation');
    await repos.conversations.put({ ...stored, adapterId: 'chatgpt-dom' });
    const before = await db.messages.toArray();

    const result = await runChatGptImport(db, plan, {
      now: () => LATER,
      signal: new AbortController().signal,
      replaceAmbiguous: false,
    });

    expect(result.status).toBe('completed');
    if (result.jobId === undefined) throw new Error('missing job');
    expect((await db.importJobs.get(result.jobId))?.errors).toEqual([
      {
        code: 'live-capture',
        summary: 'A conversation already captured from ChatGPT was left unchanged.',
        recordIndex: 0,
      },
    ]);
    expect(await db.messages.toArray()).toEqual(before);
    expect(await repos.conversations.get(stored.id)).toMatchObject({
      adapterId: 'chatgpt-dom',
      captureMode: 'import',
      lastCaptureStatus: 'ok',
      lastCapturedAt: CONFIRM,
      updatedAt: iso(1700000200),
    });
  });

  it('stamps capturedAt from the confirm clock after the preview clock', async () => {
    const db = createTestDatabase();
    let clock = PREVIEW;
    const plan = await planChatGptImport(
      db,
      await parseChatGptExport(exportText('conv-1', 'Hello', 1700000200), { now: () => clock }),
    );
    clock = CONFIRM;
    await runChatGptImport(db, plan, {
      now: () => clock,
      signal: new AbortController().signal,
      replaceAmbiguous: false,
    });
    expect((await db.conversations.toArray())[0]).toMatchObject({
      firstCapturedAt: CONFIRM,
      lastCapturedAt: CONFIRM,
    });
  });

  it('cancels before the next conversation and marks the job cancelled', async () => {
    const db = createTestDatabase();
    const text = JSON.stringify(
      [
        JSON.parse(exportText('one', 'alpha', 1700000200)),
        JSON.parse(exportText('two', 'beta', 1700000200)),
      ].flat(),
    );
    const plan = await planChatGptImport(db, await parsed(text));
    const controller = new AbortController();
    let yields = 0;
    const result = await runChatGptImport(db, plan, {
      now: () => CONFIRM,
      signal: controller.signal,
      replaceAmbiguous: false,
      yieldNow: () => {
        yields += 1;
        if (yields === 1) controller.abort();
        return Promise.resolve();
      },
    });

    expect(result.status).toBe('cancelled');
    expect(
      (await db.conversations.toArray()).map((conversation) => conversation.sourceConversationId),
    ).toEqual(['one']);
    expect(await db.importJobs.toArray()).toMatchObject([
      {
        sourceLabel: 'ChatGPT export',
        sourceFormat: 'chatgpt-export',
        status: 'cancelled',
        counts: { conversations: 1, messages: 1 },
      },
    ]);
  });

  it('does not store context text or asset pointers', async () => {
    const db = createTestDatabase();
    await runChatGptImport(
      db,
      await planChatGptImport(db, await parsed(fixture('multimodal.json'))),
      {
        now: () => CONFIRM,
        signal: new AbortController().signal,
        replaceAmbiguous: false,
      },
    );
    const stored = JSON.stringify(await db.messages.toArray());
    expect(stored).not.toContain('profile secret');
    expect(stored).not.toContain('file-service://');
    expect(stored).toContain('Look');
    expect(stored).toContain('Image');
    expect((await db.importJobs.toArray())[0]?.counts).toMatchObject({
      conversations: 1,
      messages: 1,
      skipped: 0,
      warnings: 2,
    });
  });

  it('stores a gizmo id without a source URL', async () => {
    const db = createTestDatabase();
    await runChatGptImport(db, await planChatGptImport(db, await parsed(fixture('gizmo.json'))), {
      now: () => CONFIRM,
      signal: new AbortController().signal,
      replaceAmbiguous: false,
    });
    const conversation = (await db.conversations.toArray())[0];
    expect(conversation).not.toHaveProperty('sourceUrl');
    expect(conversation?.sourceMetadata).toEqual({ model: 'gpt-4o', gizmoId: 'g-abc' });
    expect(conversation?.captureMode).toBe('import');
  });

  it('imports a conversation with no export time only when that option is on', async () => {
    const db = createTestDatabase();
    const timed = exportText('conv-1', 'Hello', 1700000200);
    await runChatGptImport(db, await planChatGptImport(db, await parsed(timed)), {
      now: () => CONFIRM,
      signal: new AbortController().signal,
      replaceAmbiguous: false,
    });
    const undated = JSON.parse(timed) as Array<Record<string, unknown>>;
    const first = undated[0];
    if (!first) throw new Error('missing export');
    delete first.update_time;
    delete first.create_time;
    const plan = await planChatGptImport(db, await parsed(JSON.stringify(undated)));
    expect(plan.conversations[0]?.disposition).toBe('ambiguous-time');

    await runChatGptImport(db, plan, {
      now: () => LATER,
      signal: new AbortController().signal,
      replaceAmbiguous: false,
    });
    expect((await db.conversations.toArray())[0]?.lastCapturedAt).toBe(CONFIRM);

    await runChatGptImport(db, plan, {
      now: () => LATER,
      signal: new AbortController().signal,
      replaceAmbiguous: true,
    });
    expect((await db.conversations.toArray())[0]).toMatchObject({
      lastCapturedAt: LATER,
      updatedAt: iso(1700000200),
      captureMode: 'import',
    });
  });

  it('aligns a newer export when the message id matches and the text does not', async () => {
    const db = createTestDatabase();
    const first = exportText('conv-1', 'Hello', 1700000200, 'm1');
    await runChatGptImport(db, await planChatGptImport(db, await parsed(first)), {
      now: () => CONFIRM,
      signal: new AbortController().signal,
      replaceAmbiguous: false,
    });
    const second = exportText('conv-1', 'Hello again', 1700000300, 'm1');
    const plan = await planChatGptImport(db, await parsed(second));
    expect(plan.conversations[0]?.disposition).toBe('aligned');

    const result = await runChatGptImport(db, plan, {
      now: () => LATER,
      signal: new AbortController().signal,
      replaceAmbiguous: false,
    });

    expect(result.status).toBe('completed');
    if (result.jobId === undefined) throw new Error('missing job');
    expect((await db.importJobs.get(result.jobId))?.errors).toBeUndefined();
    expect(JSON.stringify(await db.messages.toArray())).toContain('Hello again');
    expect((await db.conversations.toArray())[0]).toMatchObject({
      lastCaptureStatus: 'ok',
      updatedAt: iso(1700000300),
    });
  });

  it('marks the job failed when a later conversation write throws and keeps earlier rows', async () => {
    const db = createTestDatabase();
    const text = JSON.stringify(
      [
        JSON.parse(exportText('one', 'alpha', 1700000200)),
        JSON.parse(exportText('two', 'beta', 1700000200)),
      ].flat(),
    );
    const plan = await planChatGptImport(db, await parsed(text));
    const originalAdd = db.conversations.add.bind(db.conversations);
    vi.spyOn(db.conversations, 'add').mockImplementation((item) => {
      if (item.sourceConversationId === 'two') throw new Error('disk full');
      return originalAdd(item);
    });

    const result = await runChatGptImport(db, plan, {
      now: () => CONFIRM,
      signal: new AbortController().signal,
      replaceAmbiguous: false,
    });

    expect(result.status).toBe('failed');
    expect(
      (await db.conversations.toArray()).map((conversation) => conversation.sourceConversationId),
    ).toEqual(['one']);
    const job = (await db.importJobs.toArray())[0];
    expect(job).toMatchObject({
      status: 'failed',
      errors: [{ code: 'import-failed', summary: 'The import could not be saved.' }],
    });
    expect(JSON.stringify(job)).not.toContain('disk full');
  });

  it('does not report success when the final job update throws', async () => {
    const db = createTestDatabase();
    const plan = await planChatGptImport(
      db,
      await parsed(exportText('conv-1', 'Hello', 1700000200)),
    );
    vi.spyOn(db.importJobs, 'put').mockRejectedValue(new Error('job disk'));

    const result = await runChatGptImport(db, plan, {
      now: () => CONFIRM,
      signal: new AbortController().signal,
      replaceAmbiguous: false,
    });

    expect(result.status).toBe('failed');
    expect(await db.conversations.count()).toBe(1);
    const job = (await db.importJobs.toArray())[0];
    expect(job?.status).toBe('running');
    expect(JSON.stringify(job)).not.toContain('job disk');
  });
});
