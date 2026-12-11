// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AUTO_CAPTURE_DEBOUNCE_MS,
  createAutoCaptureSession,
  type AutoCaptureClock,
  type AutoSendResult,
} from '../../../src/capture/auto-session.ts';
import type { TranscriptProbe } from '../../../src/capture/transcript-probe.ts';
import type { CaptureSnapshot } from '../../../src/domain/snapshot.ts';

function snapshot(text: string): CaptureSnapshot {
  return {
    sourceProvider: 'claude',
    sourceConversationId: 'abc',
    sourceUrl: 'https://claude.ai/chat/abc',
    sourceTitle: 'Fixture',
    messages: [{ role: 'user', content: [{ type: 'text', text }] }],
    capturedAt: '2026-11-10T00:00:00.000Z',
    adapterId: 'claude-dom',
    adapterVersion: '1',
    warnings: [],
  };
}

function manualClock(): AutoCaptureClock & { fire(): void; armed: boolean } {
  let callback: (() => void) | undefined;
  return {
    get armed() {
      return callback !== undefined;
    },
    set(next, delayMs) {
      expect(delayMs).toBe(AUTO_CAPTURE_DEBOUNCE_MS);
      callback = next;
    },
    clear() {
      callback = undefined;
    },
    fire() {
      const current = callback;
      callback = undefined;
      current?.();
    },
  };
}

function harness() {
  let href = 'https://claude.ai/chat/old';
  let identity: unknown = ['a'];
  let empty = false;
  const holds: unknown[] = [];
  const root = document.createElement('div');
  document.body.append(root);
  const clock = manualClock();
  const extracted: string[] = [];
  const sent: string[] = [];
  let sendResult: AutoSendResult | 'throw' | 'defer' = { ok: true, write: 'created' };
  let failExtract = false;
  let releaseSend: ((result: AutoSendResult) => void) | undefined;
  const stopped = vi.fn();
  const probe: TranscriptProbe = {
    attributes: [],
    findRoot: () => (root.isConnected ? root : null),
    inComposer: () => false,
    identity: () => identity,
    same: (left, right) => JSON.stringify(left) === JSON.stringify(right),
    gate: (_root, page, hold) => {
      holds.push(hold);
      if (page.endsWith('/new')) return 'skip';
      if (empty) return 'wait';
      if (hold !== undefined && JSON.stringify(identity) === JSON.stringify(hold)) return 'wait';
      return 'ready';
    },
  };
  const session = createAutoCaptureSession({
    probe,
    document,
    href: () => href,
    clock,
    extract: () => {
      extracted.push(href);
      if (failExtract) return { code: 'no-conversation' };
      return snapshot(JSON.stringify(identity));
    },
    send: (value) => {
      const text = value.messages[0]?.content[0];
      sent.push(text !== undefined && text.type === 'text' ? text.text : '');
      if (sendResult === 'throw') {
        return Promise.reject(new Error('Extension context invalidated.'));
      }
      if (sendResult === 'defer') {
        return new Promise((resolve) => {
          releaseSend = resolve;
        });
      }
      return Promise.resolve(sendResult);
    },
    onStop: stopped,
  });
  return {
    session,
    clock,
    holds,
    extracted,
    sent,
    stopped,
    setHref(next: string) {
      href = next;
    },
    setIdentity(next: unknown) {
      identity = next;
    },
    setEmpty(next: boolean) {
      empty = next;
    },
    setSend(next: AutoSendResult | 'throw' | 'defer') {
      sendResult = next;
    },
    setFailExtract(next: boolean) {
      failExtract = next;
    },
    release(result: AutoSendResult) {
      releaseSend?.(result);
    },
    disconnect() {
      root.remove();
    },
  };
}

async function tick(clock: { fire(): void }): Promise<void> {
  clock.fire();
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

describe('auto-capture session', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it('cancels a pending debounce when the URL changes and keeps the stored identity', () => {
    const session = harness();
    session.session.start();
    expect(session.clock.armed).toBe(true);

    session.setHref('https://claude.ai/chat/next');
    session.session.urlChanged();
    session.clock.fire();

    expect(session.extracted).toEqual([]);
    expect(session.clock.armed).toBe(false);
  });

  it('uses the identity stored before the href change when a mutation sees the new URL', async () => {
    const session = harness();
    session.session.start();
    await tick(session.clock);
    expect(session.sent).toEqual(['["a"]']);

    session.setIdentity(['b']);
    session.setHref('https://claude.ai/chat/next');
    session.session.mutated();
    await tick(session.clock);

    expect(session.holds.at(-1)).toEqual(['a']);
    expect(session.sent).toEqual(['["a"]', '["b"]']);
  });

  it('sends nothing while the new page still has the identity stored for the previous URL', async () => {
    const session = harness();
    session.session.start();
    await tick(session.clock);

    session.setHref('https://claude.ai/chat/next');
    session.session.mutated();
    await tick(session.clock);

    expect(session.holds.at(-1)).toEqual(['a']);
    expect(session.sent).toEqual(['["a"]']);
  });

  it('does not extract the old transcript when navigation succeeds before paint', () => {
    const session = harness();
    session.session.start();
    session.setHref('https://claude.ai/chat/next');
    session.session.urlChanged();
    session.clock.fire();

    expect(session.extracted).toEqual([]);
  });

  it('sends a finished thread once when it is already rendered at start', async () => {
    const session = harness();
    session.session.start();
    await tick(session.clock);
    session.clock.fire();

    expect(session.sent).toEqual(['["a"]']);
  });

  it('keeps no hold when a draft URL becomes a conversation', async () => {
    const session = harness();
    session.setHref('https://claude.ai/new');
    session.session.start();
    await tick(session.clock);
    expect(session.sent).toEqual([]);

    session.setHref('https://claude.ai/chat/abc');
    session.session.mutated();
    await tick(session.clock);

    expect(session.holds.at(-1)).toBeUndefined();
    expect(session.sent).toEqual(['["a"]']);
  });

  it('does not send when two conversation URLs still show the same identity', async () => {
    const session = harness();
    session.session.start();
    await tick(session.clock);
    session.setHref('https://claude.ai/chat/other');
    session.session.mutated();
    await tick(session.clock);

    expect(session.sent).toEqual(['["a"]']);
  });

  it('does not attach the new root identity as the previous URL hold', async () => {
    const session = harness();
    session.session.start();
    session.setIdentity(['b']);
    session.setHref('https://claude.ai/chat/next');
    session.session.rootAttached();
    await tick(session.clock);

    expect(session.holds.at(-1)).toEqual(['a']);
    expect(session.sent).toEqual(['["b"]']);
  });

  it('sends grown text again and suppresses an unchanged fingerprint', async () => {
    const session = harness();
    session.session.start();
    await tick(session.clock);
    session.session.mutated();
    await tick(session.clock);
    session.setIdentity(['a', 'grown']);
    session.session.mutated();
    await tick(session.clock);

    expect(session.sent).toEqual(['["a"]', '["a","grown"]']);
  });

  it('suppresses the same fingerprint after diverged, invalid-snapshot, stale-snapshot, and in-trash', async () => {
    for (const outcome of ['diverged', 'invalid-snapshot', 'stale-snapshot', 'in-trash'] as const) {
      document.body.replaceChildren();
      const session = harness();
      session.setSend({ ok: false, outcome });
      session.session.start();
      await tick(session.clock);
      session.session.mutated();
      await tick(session.clock);
      session.setIdentity(['next']);
      session.session.mutated();
      await tick(session.clock);
      expect(session.sent).toEqual(['["a"]', '["next"]']);
    }
  });

  it('retries the same transcript after persistence-failed and sends nothing when extract fails', async () => {
    const failed = harness();
    failed.setSend({ ok: false, outcome: 'persistence-failed' });
    failed.session.start();
    await tick(failed.clock);
    failed.session.mutated();
    await tick(failed.clock);
    expect(failed.sent).toEqual(['["a"]', '["a"]']);

    document.body.replaceChildren();
    const broken = harness();
    broken.setFailExtract(true);
    broken.session.start();
    broken.clock.fire();
    expect(broken.sent).toEqual([]);
  });

  it('stops after not-enabled, permission-missing, or a thrown send', async () => {
    const denied = harness();
    denied.setSend({ ok: false, outcome: 'not-enabled' });
    denied.session.start();
    await tick(denied.clock);
    denied.session.mutated();
    denied.clock.fire();
    expect(denied.sent).toEqual(['["a"]']);
    expect(denied.stopped).toHaveBeenCalledTimes(1);

    document.body.replaceChildren();
    const missing = harness();
    missing.setSend({ ok: false, outcome: 'permission-missing' });
    missing.session.start();
    await tick(missing.clock);
    missing.session.mutated();
    missing.clock.fire();
    expect(missing.sent).toEqual(['["a"]']);

    document.body.replaceChildren();
    const invalidated = harness();
    invalidated.setSend('throw');
    invalidated.session.start();
    await tick(invalidated.clock);
    invalidated.session.mutated();
    invalidated.clock.fire();
    expect(invalidated.sent).toEqual(['["a"]']);
    expect(invalidated.stopped).toHaveBeenCalledTimes(1);
  });

  it('drops the draft flag on the first conversation URL so the next change keeps the hold', async () => {
    const session = harness();
    session.setHref('https://claude.ai/new');
    session.session.start();
    await tick(session.clock);

    session.setHref('https://claude.ai/chat/a');
    session.session.urlChanged();
    session.setHref('https://claude.ai/chat/b');
    session.session.urlChanged();
    await tick(session.clock);

    expect(session.holds.at(-1)).toEqual(['a']);
    expect(session.sent).toEqual([]);
  });

  it('clears the hold when a conversation becomes a draft and then a conversation again', async () => {
    const session = harness();
    session.session.start();
    session.setHref('https://claude.ai/new');
    session.session.urlChanged();
    session.setHref('https://claude.ai/chat/abc');
    session.session.urlChanged();
    await tick(session.clock);

    expect(session.holds.at(-1)).toBeUndefined();
    expect(session.sent).toEqual(['["a"]']);
  });

  it('does not store a wait identity as the next hold', async () => {
    const session = harness();
    session.session.start();
    await tick(session.clock);

    session.setHref('https://claude.ai/chat/next');
    session.session.urlChanged();
    session.setEmpty(true);
    session.setIdentity([]);
    session.session.mutated();
    session.setHref('https://claude.ai/chat/after');
    session.setEmpty(false);
    session.setIdentity(['a']);
    session.session.urlChanged();
    await tick(session.clock);

    expect(session.holds.at(-1)).toEqual(['a']);
    expect(session.sent).toEqual(['["a"]']);
  });

  it('saves a draft thread when the URL change itself is the only signal', async () => {
    const session = harness();
    session.setHref('https://claude.ai/new');
    session.session.start();
    await tick(session.clock);

    session.setHref('https://claude.ai/chat/abc');
    session.session.urlChanged();
    await tick(session.clock);

    expect(session.sent).toEqual(['["a"]']);
  });

  it('arms another settle when the pending timer is the first to see the new URL', async () => {
    const session = harness();
    session.setHref('https://claude.ai/new');
    session.session.start();
    session.setHref('https://claude.ai/chat/abc');
    session.clock.fire();

    expect(session.sent).toEqual([]);
    expect(session.clock.armed).toBe(true);
    await tick(session.clock);
    expect(session.sent).toEqual(['["a"]']);
  });

  it('does not let a stale settle stop a session that started again', async () => {
    const session = harness();
    session.setSend('defer');
    session.session.start();
    session.clock.fire();
    await Promise.resolve();
    expect(session.sent).toEqual(['["a"]']);

    session.session.stop();
    session.setSend({ ok: true, write: 'created' });
    session.session.start();
    session.release({ ok: false, outcome: 'not-enabled' });
    await Promise.resolve();
    session.session.mutated();
    await tick(session.clock);

    expect(session.stopped).toHaveBeenCalledTimes(1);
    expect(session.sent).toEqual(['["a"]', '["a"]']);
  });

  it('keeps the settle armed by a restart that overlaps an older send', async () => {
    const session = harness();
    session.setSend('defer');
    session.session.start();
    session.clock.fire();
    await Promise.resolve();
    expect(session.sent).toEqual(['["a"]']);

    session.setSend({ ok: true, write: 'created' });
    session.session.start();
    session.clock.fire();
    await Promise.resolve();
    session.release({ ok: false, outcome: 'not-enabled' });
    await Promise.resolve();
    session.setIdentity(['b']);
    session.session.mutated();
    await tick(session.clock);

    expect(session.stopped).not.toHaveBeenCalled();
    expect(session.sent).toEqual(['["a"]', '["a"]', '["b"]']);
  });

  it('does not read provider selectors', () => {
    const source = readFileSync(join(process.cwd(), 'src/capture/auto-session.ts'), 'utf8');
    expect(source).not.toContain('data-thread-find-target');
    expect(source).not.toContain('[role=feed]');
    expect(source).not.toContain('[role="feed"]');
    expect(source).not.toContain('query-content');
    expect(source).not.toContain('data-composer-markdown');
    expect(source).not.toContain('input-area-v2');
  });
});
