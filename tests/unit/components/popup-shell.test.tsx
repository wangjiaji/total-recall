// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../../../entrypoints/popup/App.tsx';
import type { ProviderConsentResult } from '../../../src/features/settings/provider-consent.ts';
import { PopupApp } from '../../../src/components/popup/PopupApp.tsx';

function renderPopup({
  openLibrary = () => Promise.resolve(),
  loadStatus = () => new Promise<unknown>(() => undefined),
  captureNow = () => new Promise<unknown>(() => undefined),
  enableProvider,
}: {
  openLibrary?: () => Promise<void>;
  loadStatus?: () => Promise<unknown>;
  captureNow?: () => Promise<unknown>;
  enableProvider?: (provider: 'chatgpt' | 'claude' | 'gemini') => Promise<ProviderConsentResult>;
} = {}) {
  return render(
    <PopupApp
      openLibrary={openLibrary}
      loadStatus={loadStatus}
      captureNow={captureNow}
      {...(enableProvider === undefined ? {} : { enableProvider })}
    />,
  );
}

describe('popup shell', () => {
  it('shows the local-archive privacy line', () => {
    renderPopup();

    expect(screen.getByRole('heading', { name: 'Total Recall' })).toBeTruthy();
    expect(screen.getByText('Local archive. No AI API is configured.')).toBeTruthy();
  });

  it('opens a library tab', async () => {
    const user = userEvent.setup();
    let opened = 0;
    renderPopup({
      openLibrary: () => {
        opened += 1;
        return Promise.resolve();
      },
    });

    await user.click(screen.getByRole('button', { name: 'Open Library' }));

    expect(opened).toBe(1);
  });

  it('shows the frozen error when opening the tab fails', async () => {
    const user = userEvent.setup();
    renderPopup({ openLibrary: () => Promise.reject(new Error('tab boom')) });

    await user.click(screen.getByRole('button', { name: 'Open Library' }));

    expect(screen.getByText('Could not open the library.')).toBeTruthy();
    const button = screen.getByRole('button', { name: 'Open Library' });
    expect(button.hasAttribute('disabled')).toBe(false);
    expect(document.body.textContent).not.toContain('tab boom');
  });

  it('keeps the open result from the latest click', async () => {
    const user = userEvent.setup();
    const pending: Array<{ resolve: () => void; reject: (error: Error) => void }> = [];
    renderPopup({
      openLibrary: () =>
        new Promise((resolve, reject) => {
          pending.push({ resolve, reject });
        }),
    });

    const button = screen.getByRole('button', { name: 'Open Library' });
    await user.click(button);
    await user.click(button);
    const first = pending[0];
    const second = pending[1];
    if (!first || !second) throw new Error('expected two open attempts');

    await act(async () => {
      second.resolve();
      await Promise.resolve();
    });
    expect(screen.queryByText('Could not open the library.')).toBeNull();

    await act(async () => {
      first.reject(new Error('tab boom'));
      await Promise.resolve();
    });
    expect(screen.queryByText('Could not open the library.')).toBeNull();
    expect(document.body.textContent).not.toContain('tab boom');

    await user.click(button);
    await user.click(button);
    const third = pending[2];
    const fourth = pending[3];
    if (!third || !fourth) throw new Error('expected two more open attempts');

    await act(async () => {
      fourth.reject(new Error('later failure'));
      await Promise.resolve();
    });
    expect(screen.getByText('Could not open the library.')).toBeTruthy();
    expect(document.body.textContent).not.toContain('later failure');

    await act(async () => {
      third.resolve();
      await Promise.resolve();
    });
    expect(screen.getByText('Could not open the library.')).toBeTruthy();
    expect(document.body.textContent).not.toContain('later failure');
  });

  it('shows ChatGPT capture as off on load', async () => {
    renderPopup({
      loadStatus: () =>
        Promise.resolve({ page: 'provider', provider: 'chatgpt', access: 'not-enabled' }),
    });

    expect(await screen.findByText('ChatGPT')).toBeTruthy();
    expect(screen.getByText('ChatGPT capture is off.')).toBeTruthy();
    expect(screen.queryByText('Saved.')).toBeNull();
    expect(screen.getByRole('button', { name: 'Capture now' }).hasAttribute('disabled')).toBe(
      false,
    );
  });

  it('shows the no-tab sentence on the access line', async () => {
    renderPopup({ loadStatus: () => Promise.resolve({ page: 'no-tab' }) });

    expect(await screen.findByText('Unsupported page.')).toBeTruthy();
    expect(
      screen.getByText(
        "Total Recall can't see this tab. Open it from the page you want to capture.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText('Could not save this conversation. Try again.')).toBeNull();
  });

  it('shows a check failure on the access line', async () => {
    renderPopup({ loadStatus: () => Promise.resolve({ page: 'check-failed' }) });

    expect(await screen.findByText('Could not check this page.')).toBeTruthy();
  });

  it('renders an unsupported capture on the result line', async () => {
    const user = userEvent.setup();
    renderPopup({
      loadStatus: () =>
        Promise.resolve({ page: 'provider', provider: 'chatgpt', access: 'not-enabled' }),
      captureNow: () => Promise.resolve({ ok: false, outcome: 'unsupported-page' }),
    });
    await screen.findByText('ChatGPT');

    await user.click(screen.getByRole('button', { name: 'Capture now' }));

    expect((await screen.findByRole('alert')).textContent).toBe('Unsupported page.');
  });

  it('names the provider from the capture result', async () => {
    const user = userEvent.setup();
    renderPopup({
      loadStatus: () =>
        Promise.resolve({ page: 'provider', provider: 'chatgpt', access: 'not-enabled' }),
      captureNow: () => Promise.resolve({ ok: false, outcome: 'not-enabled', provider: 'claude' }),
    });
    await screen.findByText('ChatGPT capture is off.');

    await user.click(screen.getByRole('button', { name: 'Capture now' }));

    expect(await screen.findByText('Claude capture is off.')).toBeTruthy();
    expect(screen.getByText('ChatGPT')).toBeTruthy();
    expect(screen.getByText('ChatGPT capture is off.')).toBeTruthy();
  });

  it('clears the result line on click and leaves the access line', async () => {
    const user = userEvent.setup();
    const pending: Array<(value: unknown) => void> = [];
    renderPopup({
      loadStatus: () =>
        Promise.resolve({ page: 'provider', provider: 'chatgpt', access: 'not-enabled' }),
      captureNow: () =>
        new Promise((resolve) => {
          pending.push(resolve);
        }),
    });
    await screen.findByText('ChatGPT capture is off.');
    const button = screen.getByRole('button', { name: 'Capture now' });

    await user.click(button);
    const first = pending[0];
    if (!first) throw new Error('expected a capture attempt');
    await act(async () => {
      first({ ok: false, outcome: 'unsupported-page' });
      await Promise.resolve();
    });
    expect(screen.getByText('Unsupported page.')).toBeTruthy();

    await user.click(button);

    expect(screen.queryByText('Unsupported page.')).toBeNull();
    expect(screen.getByText('ChatGPT capture is off.')).toBeTruthy();
    expect(button.hasAttribute('disabled')).toBe(false);
  });

  it('shows Saved only after a captured result resolves', async () => {
    const user = userEvent.setup();
    let resolveCapture: (value: unknown) => void = () => undefined;
    renderPopup({
      loadStatus: () => Promise.resolve({ page: 'provider', provider: 'chatgpt', access: 'ready' }),
      captureNow: () =>
        new Promise((resolve) => {
          resolveCapture = resolve;
        }),
    });
    await screen.findByText('ChatGPT');

    await user.click(screen.getByRole('button', { name: 'Capture now' }));
    expect(screen.queryByText('Saved.')).toBeNull();

    await act(async () => {
      resolveCapture({
        ok: true,
        outcome: 'captured',
        conversationId: 'c1',
        write: 'created',
      });
      await Promise.resolve();
    });

    expect(screen.getByRole('status').textContent).toBe('Saved.');
  });

  it('shows divergence as an alert without Saved', async () => {
    const user = userEvent.setup();
    renderPopup({
      loadStatus: () => Promise.resolve({ page: 'provider', provider: 'chatgpt', access: 'ready' }),
      captureNow: () => Promise.resolve({ ok: false, outcome: 'diverged', conversationId: 'c1' }),
    });
    await screen.findByText('ChatGPT');

    await user.click(screen.getByRole('button', { name: 'Capture now' }));

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Not updated. This page no longer matches the saved copy, so the saved copy was kept.',
    );
    expect(document.body.textContent).not.toContain('Saved');
  });

  it('does not show Saved while capture is still pending', async () => {
    const user = userEvent.setup();
    renderPopup({
      loadStatus: () => Promise.resolve({ page: 'provider', provider: 'chatgpt', access: 'ready' }),
      captureNow: () => new Promise(() => undefined),
    });
    await screen.findByText('ChatGPT');

    await user.click(screen.getByRole('button', { name: 'Capture now' }));

    expect(screen.queryByText('Saved.')).toBeNull();
  });

  it('keeps a capture result when a late status reply arrives', async () => {
    const user = userEvent.setup();
    let resolveStatus: (value: unknown) => void = () => undefined;
    renderPopup({
      loadStatus: () =>
        new Promise((resolve) => {
          resolveStatus = resolve;
        }),
      captureNow: () =>
        Promise.resolve({
          ok: true,
          outcome: 'captured',
          conversationId: 'c1',
          write: 'created',
        }),
    });

    await user.click(screen.getByRole('button', { name: 'Capture now' }));
    expect((await screen.findByRole('status')).textContent).toBe('Saved.');

    await act(async () => {
      resolveStatus({ page: 'provider', provider: 'claude', access: 'permission-missing' });
      await Promise.resolve();
    });

    expect(screen.getByText('Claude')).toBeTruthy();
    expect(screen.getByText('Allow Total Recall to read Claude, then try again.')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('Saved.');
  });

  it('keeps the newer capture result when an older one resolves later', async () => {
    const user = userEvent.setup();
    const pending: Array<(value: unknown) => void> = [];
    renderPopup({
      loadStatus: () => Promise.resolve({ page: 'provider', provider: 'chatgpt', access: 'ready' }),
      captureNow: () =>
        new Promise((resolve) => {
          pending.push(resolve);
        }),
    });
    await screen.findByText('ChatGPT');
    const button = screen.getByRole('button', { name: 'Capture now' });
    await user.click(button);
    await user.click(button);
    const first = pending[0];
    const second = pending[1];
    if (!first || !second) throw new Error('expected two capture attempts');

    await act(async () => {
      second({ ok: false, outcome: 'persistence-failed' });
      await Promise.resolve();
    });
    expect(screen.getByRole('alert').textContent).toBe(
      'Could not save this conversation. Try again.',
    );
    expect(screen.queryByText('Saved.')).toBeNull();

    await act(async () => {
      first({ ok: true, outcome: 'captured', conversationId: 'c1', write: 'created' });
      await Promise.resolve();
    });
    expect(screen.getByRole('alert').textContent).toBe(
      'Could not save this conversation. Try again.',
    );
    expect(screen.queryByText('Saved.')).toBeNull();
  });

  it('renders Saved from a captured reply and drops transcript fields', async () => {
    const user = userEvent.setup();
    renderPopup({
      loadStatus: () => Promise.resolve({ page: 'provider', provider: 'chatgpt', access: 'ready' }),
      captureNow: () =>
        Promise.resolve({
          ok: true,
          outcome: 'captured',
          conversationId: 'c1',
          write: 'updated',
          title: 'Secret Title',
          sourceUrl: 'https://secret.example/path',
          transcript: 'secret transcript words',
          warnings: ['warning leak'],
        }),
    });
    await screen.findByText('ChatGPT');

    await user.click(screen.getByRole('button', { name: 'Capture now' }));

    expect((await screen.findByRole('status')).textContent).toBe('Saved.');
    expect(document.body.textContent).not.toContain('Secret Title');
    expect(document.body.textContent).not.toContain('secret.example');
    expect(document.body.textContent).not.toContain('secret transcript words');
    expect(document.body.textContent).not.toContain('warning leak');
  });

  it('uses frozen sentences when status or capture rejects', async () => {
    const user = userEvent.setup();
    renderPopup({
      loadStatus: () => Promise.reject(new Error('status secret')),
      captureNow: () => Promise.reject(new Error('capture secret')),
    });

    expect(await screen.findByText('Could not check this page.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Capture now' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not save this conversation. Try again.',
    );
    expect(document.body.textContent).not.toContain('status secret');
    expect(document.body.textContent).not.toContain('capture secret');
  });
});

describe('popup entry', () => {
  it('asks the background about the active tab and renders that status', async () => {
    const sendMessage = vi.fn(() =>
      Promise.resolve({
        page: 'provider',
        provider: 'chatgpt',
        access: 'not-enabled',
      }),
    );
    render(
      <App
        queryActiveTabId={() => Promise.resolve(1)}
        sendMessage={sendMessage}
        openLibrary={() => Promise.resolve()}
      />,
    );

    expect(await screen.findByText('ChatGPT')).toBeTruthy();
    expect(screen.getByText('ChatGPT capture is off.')).toBeTruthy();
    expect(screen.queryByText('Could not save this conversation. Try again.')).toBeNull();
    expect(sendMessage).toHaveBeenCalledWith({ type: 'capture/status', tabId: 1 });
  });

  it('reports no-tab without sending when the popup has no tab id', async () => {
    const sendMessage = vi.fn();
    render(
      <App
        queryActiveTabId={() => Promise.resolve(undefined)}
        sendMessage={sendMessage}
        openLibrary={() => Promise.resolve()}
      />,
    );

    expect(
      await screen.findByText(
        "Total Recall can't see this tab. Open it from the page you want to capture.",
      ),
    ).toBeTruthy();
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('offers Enable on a provider that is off', async () => {
    const user = userEvent.setup();
    const enableProvider = vi.fn(() => Promise.resolve({ status: 'enabled' as const }));
    renderPopup({
      loadStatus: () =>
        Promise.resolve({ page: 'provider', provider: 'chatgpt', access: 'not-enabled' }),
      enableProvider,
    });

    expect(
      await screen.findByText(
        'Total Recall reads the visible conversation on this site and saves it in this browser. It does not save or send unsent prompts, and it does not read other sites or your account.',
      ),
    ).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Enable ChatGPT' }));
    expect(enableProvider).toHaveBeenCalledWith('chatgpt');
  });

  it('offers Allow when the provider grant is missing', async () => {
    renderPopup({
      loadStatus: () =>
        Promise.resolve({ page: 'provider', provider: 'claude', access: 'permission-missing' }),
      enableProvider: () => Promise.resolve({ status: 'enabled' }),
    });

    expect(await screen.findByRole('button', { name: 'Allow Claude' })).toBeTruthy();
    expect(
      screen.getByText(
        'Total Recall reads the visible conversation on this site and saves it in this browser. It does not save or send unsent prompts, and it does not read other sites or your account.',
      ),
    ).toBeTruthy();
  });

  it('ignores a second enable while the first request is still open', async () => {
    const user = userEvent.setup();
    let resolveEnable: (value: ProviderConsentResult) => void = () => undefined;
    const enableProvider = vi.fn(
      () =>
        new Promise<ProviderConsentResult>((resolve) => {
          resolveEnable = resolve;
        }),
    );
    const loadStatus = vi.fn(() =>
      Promise.resolve({ page: 'provider', provider: 'chatgpt', access: 'not-enabled' }),
    );
    renderPopup({ loadStatus, enableProvider });

    await user.click(await screen.findByRole('button', { name: 'Enable ChatGPT' }));
    await user.click(screen.getByRole('button', { name: 'Enable ChatGPT' }));
    expect(enableProvider).toHaveBeenCalledTimes(1);

    resolveEnable({ status: 'enabled' });
    await act(async () => {
      await Promise.resolve();
    });
    expect(loadStatus.mock.calls.length).toBeGreaterThan(1);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps a request failure after the status reload', async () => {
    const user = userEvent.setup();
    let loads = 0;
    renderPopup({
      loadStatus: () => {
        loads += 1;
        return Promise.resolve({ page: 'provider', provider: 'chatgpt', access: 'not-enabled' });
      },
      enableProvider: () => Promise.resolve({ status: 'request-failed' }),
    });
    await user.click(await screen.findByRole('button', { name: 'Enable ChatGPT' }));
    expect(await screen.findByText('Could not request permission.')).toBeTruthy();
    expect(screen.getByText('ChatGPT capture is off.')).toBeTruthy();
    expect(loads).toBeGreaterThan(1);
  });

  it('keeps a sync failure after the status reload', async () => {
    const user = userEvent.setup();
    let loads = 0;
    renderPopup({
      loadStatus: () => {
        loads += 1;
        return Promise.resolve(
          loads === 1
            ? { page: 'provider', provider: 'chatgpt', access: 'not-enabled' }
            : { page: 'provider', provider: 'chatgpt', access: 'ready' },
        );
      },
      enableProvider: () => Promise.resolve({ status: 'sync-failed' }),
    });
    await user.click(await screen.findByRole('button', { name: 'Enable ChatGPT' }));
    expect(await screen.findByText('Could not start capture.')).toBeTruthy();
    expect(loads).toBeGreaterThan(1);
    expect(screen.getByText('Could not start capture.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Enable ChatGPT' })).toBeNull();
  });
});
