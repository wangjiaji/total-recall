import { describe, expect, it } from 'vitest';
import { accessLine, providerLine, resultLine } from '../../../src/capture/status-copy.ts';

describe('capture status copy', () => {
  it('names a known provider and uses one unsupported sentence for no-tab and unknown hosts', () => {
    expect(providerLine({ page: 'provider', provider: 'chatgpt', access: 'ready' })).toBe(
      'ChatGPT',
    );
    expect(providerLine({ page: 'provider', provider: 'claude', access: 'ready' })).toBe('Claude');
    expect(providerLine({ page: 'provider', provider: 'gemini', access: 'ready' })).toBe('Gemini');
    expect(providerLine({ page: 'unsupported' })).toBe('Unsupported page.');
    expect(providerLine({ page: 'no-tab' })).toBe('Unsupported page.');
    expect(providerLine({ page: 'check-failed' })).toBe('');
  });

  it('keeps access sentences distinct from capture failures', () => {
    expect(accessLine({ page: 'provider', provider: 'chatgpt', access: 'not-enabled' })).toBe(
      'ChatGPT capture is off.',
    );
    expect(accessLine({ page: 'provider', provider: 'claude', access: 'permission-missing' })).toBe(
      'Allow Total Recall to read Claude, then try again.',
    );
    expect(accessLine({ page: 'provider', provider: 'gemini', access: 'ready' })).toBe('');
    expect(accessLine({ page: 'unsupported' })).toBe('');
    expect(accessLine({ page: 'no-tab' })).toBe(
      "Total Recall can't see this tab. Open it from the page you want to capture.",
    );
    expect(accessLine({ page: 'check-failed' })).toBe('Could not check this page.');
  });

  it('uses Saved only for captured and keeps other outcomes on their own sentences', () => {
    expect(
      resultLine({ ok: true, outcome: 'captured', conversationId: 'c1', write: 'created' }),
    ).toBe('Saved.');
    expect(resultLine({ ok: false, outcome: 'diverged', conversationId: 'c1' })).toBe(
      'Not updated. This page no longer matches the saved copy, so the saved copy was kept.',
    );
    expect(resultLine({ ok: false, outcome: 'not-enabled', provider: 'claude' })).toBe(
      'Claude capture is off.',
    );
    expect(resultLine({ ok: false, outcome: 'permission-missing', provider: 'gemini' })).toBe(
      'Allow Total Recall to read Gemini, then try again.',
    );
    expect(resultLine({ ok: false, outcome: 'no-conversation' })).toBe(
      'No conversation detected on this page.',
    );
    expect(resultLine({ ok: false, outcome: 'layout-changed' })).toBe(
      'Could not read this conversation—provider layout may have changed.',
    );
    expect(resultLine({ ok: false, outcome: 'adapter-unavailable', provider: 'chatgpt' })).toBe(
      'Reload this ChatGPT tab, then try again.',
    );
    expect(resultLine({ ok: false, outcome: 'invalid-snapshot' })).toBe(
      'Could not save this conversation. The page did not contain a valid transcript.',
    );
    expect(resultLine({ ok: false, outcome: 'stale-snapshot' })).toBe(
      'This page is older than the saved conversation.',
    );
    expect(resultLine({ ok: false, outcome: 'no-tab' })).toBe(
      "Total Recall can't see this tab. Open it from the page you want to capture.",
    );
    expect(resultLine({ ok: false, outcome: 'unsupported-page' })).toBe('Unsupported page.');
    expect(resultLine({ ok: false, outcome: 'persistence-failed' })).toBe(
      'Could not save this conversation. Try again.',
    );
    expect(resultLine({ ok: false, outcome: 'in-trash' })).toBe(
      'This chat is in Trash. Restore it in the library to save it again.',
    );
    expect(resultLine({ ok: false, outcome: 'invalid-message' })).toBe(
      'Could not save this conversation. Try again.',
    );
  });
});
