import { describe, expect, it } from 'vitest';
import { mapUpsert } from '../../../src/capture/handle-capture.ts';
import {
  parseCaptureResult,
  parseExtractReply,
  parsePageAssessment,
  readCaptureMessage,
} from '../../../src/capture/messages.ts';

describe('readCaptureMessage', () => {
  it('accepts status and now bodies with a tab id and no URL', () => {
    expect(
      readCaptureMessage({ type: 'capture/status', tabId: 4, url: 'https://chatgpt.com' }),
    ).toEqual({
      owned: true,
      valid: true,
      request: { type: 'capture/status', tabId: 4 },
    });
    expect(readCaptureMessage({ type: 'capture/now', tabId: 0 })).toEqual({
      owned: true,
      valid: true,
      request: { type: 'capture/now', tabId: 0 },
    });
  });

  it('leaves unknown types unowned', () => {
    expect(readCaptureMessage({ type: 'library/search' })).toEqual({ owned: false });
    expect(readCaptureMessage(null)).toEqual({ owned: false });
    expect(readCaptureMessage('capture/status')).toEqual({ owned: false });
  });

  it('classifies malformed capture messages as owned and invalid', () => {
    for (const tabId of [-1, 1.5, '1']) {
      expect(readCaptureMessage({ type: 'capture/status', tabId })).toEqual({
        owned: true,
        valid: false,
      });
      expect(readCaptureMessage({ type: 'capture/now', tabId })).toEqual({
        owned: true,
        valid: false,
      });
    }
    expect(readCaptureMessage({ type: 'capture/status' })).toEqual({ owned: true, valid: false });
  });

  it('classifies inbound capture/extract as owned and invalid', () => {
    expect(readCaptureMessage({ type: 'capture/extract' })).toEqual({ owned: true, valid: false });
  });

  it('does not claim watch or auto messages', () => {
    for (const type of [
      'capture/watch',
      'capture/watch-sync',
      'capture/watch-changed',
      'capture/auto',
      'capture/image-bytes',
    ]) {
      expect(readCaptureMessage({ type })).toEqual({ owned: false });
    }
  });

  it('does not throw when the message body throws', () => {
    const throwing: unknown = new Proxy(
      {},
      {
        get() {
          throw new Error('message secret');
        },
      },
    );

    expect(readCaptureMessage(throwing)).toEqual({ owned: false });
  });
});

describe('parseExtractReply', () => {
  it('copies a snapshot reply and known failure codes', () => {
    const snapshot = { sourceProvider: 'chatgpt', messages: [] };
    expect(parseExtractReply({ ok: true, snapshot, title: 'secret' })).toEqual({
      ok: true,
      snapshot,
    });
    expect(parseExtractReply({ ok: false, code: 'no-conversation' })).toEqual({
      ok: false,
      code: 'no-conversation',
    });
    expect(parseExtractReply({ ok: false, code: 'layout-changed', snapshot: 'secret' })).toEqual({
      ok: false,
      code: 'layout-changed',
    });
    expect(parseExtractReply({ ok: false, code: 'adapter-unavailable' })).toEqual({
      ok: false,
      code: 'adapter-unavailable',
    });
  });

  it('maps an unknown or unparseable body to adapter-unavailable', () => {
    expect(parseExtractReply({ ok: false, code: 'exploded' })).toEqual({
      ok: false,
      code: 'adapter-unavailable',
    });
    expect(parseExtractReply({ ok: true })).toEqual({
      ok: false,
      code: 'adapter-unavailable',
    });
    expect(parseExtractReply(null)).toEqual({ ok: false, code: 'adapter-unavailable' });
  });
});

describe('parsePageAssessment', () => {
  it('accepts the four page shapes and copies only closed fields', () => {
    expect(parsePageAssessment({ page: 'no-tab', title: 'secret' })).toEqual({ page: 'no-tab' });
    expect(parsePageAssessment({ page: 'unsupported', url: 'https://evil.example' })).toEqual({
      page: 'unsupported',
    });
    expect(parsePageAssessment({ page: 'check-failed', message: 'secret' })).toEqual({
      page: 'check-failed',
    });
    expect(
      parsePageAssessment({
        page: 'provider',
        provider: 'claude',
        access: 'ready',
        title: 'secret',
      }),
    ).toEqual({ page: 'provider', provider: 'claude', access: 'ready' });
    expect(
      parsePageAssessment({ page: 'provider', provider: 'chatgpt', access: 'not-enabled' }),
    ).toEqual({ page: 'provider', provider: 'chatgpt', access: 'not-enabled' });
    expect(
      parsePageAssessment({ page: 'provider', provider: 'gemini', access: 'permission-missing' }),
    ).toEqual({ page: 'provider', provider: 'gemini', access: 'permission-missing' });
  });

  it('rejects a capture outcome, including invalid-message', () => {
    expect(parsePageAssessment({ ok: false, outcome: 'invalid-message' })).toBeUndefined();
    expect(
      parsePageAssessment({
        ok: true,
        outcome: 'captured',
        conversationId: 'c1',
        write: 'created',
      }),
    ).toBeUndefined();
    expect(parsePageAssessment({ page: 'unsupported-page' })).toBeUndefined();
    expect(
      parsePageAssessment({ page: 'provider', provider: 'deepseek', access: 'ready' }),
    ).toBeUndefined();
  });
});

describe('parseCaptureResult', () => {
  it('rejects a page assessment', () => {
    expect(
      parseCaptureResult({ page: 'provider', provider: 'chatgpt', access: 'not-enabled' }),
    ).toBeUndefined();
  });

  it('copies closed capture fields and drops transcript extras from a captured result', () => {
    expect(
      parseCaptureResult({
        ok: true,
        outcome: 'captured',
        conversationId: 'c1',
        write: 'created',
        warnings: ['leak'],
        title: 'Secret title',
        sourceUrl: 'https://secret.example/a',
        transcript: 'secret transcript',
      }),
    ).toEqual({
      ok: true,
      outcome: 'captured',
      conversationId: 'c1',
      write: 'created',
    });
  });

  it('rejects diverged with ok true and a provider outside CaptureProvider', () => {
    expect(
      parseCaptureResult({ ok: true, outcome: 'diverged', conversationId: 'c1' }),
    ).toBeUndefined();
    expect(
      parseCaptureResult({
        ok: false,
        outcome: 'not-enabled',
        provider: 'deepseek',
      }),
    ).toBeUndefined();
    expect(
      parseCaptureResult({
        ok: false,
        outcome: 'diverged',
        conversationId: 'c1',
        provider: 'other',
      }),
    ).toBeUndefined();
  });

  it('copies provider, issues, and bare failure outcomes without extra fields', () => {
    expect(
      parseCaptureResult({
        ok: false,
        outcome: 'diverged',
        conversationId: 'c1',
        warnings: ['leak'],
      }),
    ).toEqual({ ok: false, outcome: 'diverged', conversationId: 'c1' });
    expect(
      parseCaptureResult({
        ok: false,
        outcome: 'adapter-unavailable',
        provider: 'gemini',
        title: 'secret',
      }),
    ).toEqual({ ok: false, outcome: 'adapter-unavailable', provider: 'gemini' });
    expect(
      parseCaptureResult({
        ok: false,
        outcome: 'invalid-snapshot',
        issues: ['invalid-shape'],
        title: 'secret',
      }),
    ).toEqual({ ok: false, outcome: 'invalid-snapshot', issues: ['invalid-shape'] });
    expect(parseCaptureResult({ ok: false, outcome: 'invalid-snapshot' })).toEqual({
      ok: false,
      outcome: 'invalid-snapshot',
    });
    expect(parseCaptureResult({ ok: false, outcome: 'unsupported-page', title: 'secret' })).toEqual(
      {
        ok: false,
        outcome: 'unsupported-page',
      },
    );
    expect(parseCaptureResult({ ok: false, outcome: 'no-tab' })).toEqual({
      ok: false,
      outcome: 'no-tab',
    });
    expect(
      parseCaptureResult({
        ok: false,
        outcome: 'in-trash',
        conversationId: 'c1',
        title: 'secret',
      }),
    ).toEqual({ ok: false, outcome: 'in-trash' });
  });
});

describe('mapUpsert', () => {
  it('maps a trashed skip to in-trash and still rejects other skips', () => {
    expect(mapUpsert({ status: 'skipped', reason: 'trashed', conversationId: 'c1' })).toEqual({
      ok: false,
      outcome: 'in-trash',
    });
    expect(() =>
      mapUpsert({ status: 'skipped', reason: 'live-capture', conversationId: 'c1' }),
    ).toThrow('Live capture does not use import skip.');
  });
});
