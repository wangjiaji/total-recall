// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { LibraryApp } from '../../../src/components/library/LibraryApp.tsx';
import { ProviderSettings } from '../../../src/components/library/ProviderSettings.tsx';
import type { LibraryClient } from '../../../src/features/library/library-sections.ts';
import type { ProviderConsentResult } from '../../../src/features/settings/provider-consent.ts';
import type { CaptureProvider } from '../../../src/capture/provider-page.ts';
import type { MathPreviewStyle } from '../../../src/domain/types.ts';

const off = { chatgpt: false, claude: false, gemini: false };
const onChatgpt = { chatgpt: true, claude: false, gemini: false };

function view(
  enabled: typeof off,
  granted: typeof off,
  autoCapture: typeof off = off,
  mathPreview: typeof off = off,
  previewStyle: MathPreviewStyle = { fontSizePx: 16, glass: false, toolbar: true },
  imagesGranted: typeof off = { chatgpt: true, claude: true, gemini: true },
) {
  return { enabled, granted, autoCapture, mathPreview, previewStyle, imagesGranted };
}

function consent(
  overrides: {
    load?: () => Promise<ReturnType<typeof view>>;
    enable?: (provider: CaptureProvider) => Promise<ProviderConsentResult>;
    disable?: (provider: CaptureProvider) => Promise<ProviderConsentResult>;
    retry?: (provider: CaptureProvider) => Promise<ProviderConsentResult>;
    syncScripts?: () => Promise<void>;
    setAutoCapture?: (provider: CaptureProvider, autoCapture: boolean) => Promise<void>;
    syncWatch?: () => Promise<unknown>;
    setMathPreview?: (provider: CaptureProvider, mathPreview: boolean) => Promise<void>;
    setMathPreviewStyle?: (patch: Partial<MathPreviewStyle>) => Promise<void>;
    allowImages?: (provider: CaptureProvider) => Promise<boolean>;
  } = {},
) {
  return {
    load: overrides.load ?? (() => Promise.resolve(view(off, off))),
    enable: overrides.enable ?? vi.fn(() => Promise.resolve({ status: 'enabled' as const })),
    disable: overrides.disable ?? vi.fn(() => Promise.resolve({ status: 'disabled' as const })),
    retry: overrides.retry ?? vi.fn(() => Promise.resolve({ status: 'synced' as const })),
    syncScripts: overrides.syncScripts ?? vi.fn(() => Promise.resolve()),
    setAutoCapture: overrides.setAutoCapture ?? vi.fn(() => Promise.resolve()),
    syncWatch: overrides.syncWatch ?? vi.fn(() => Promise.resolve()),
    setMathPreview: overrides.setMathPreview ?? vi.fn(() => Promise.resolve()),
    setMathPreviewStyle: overrides.setMathPreviewStyle ?? vi.fn(() => Promise.resolve()),
    allowImages: overrides.allowImages ?? vi.fn(() => Promise.resolve(true)),
  };
}

describe('provider settings', () => {
  it('shows three providers and does not sync while opening', async () => {
    const syncScripts = vi.fn(() => Promise.resolve());
    render(<ProviderSettings consent={consent({ syncScripts })} />);

    expect(await screen.findByRole('button', { name: 'Enable ChatGPT' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Enable Claude' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Enable Gemini' })).toBeTruthy();
    expect(screen.queryByText(/DeepSeek/u)).toBeNull();
    expect(screen.queryByText(/auto-capture/iu)).toBeNull();
    expect(syncScripts).not.toHaveBeenCalled();
    expect(
      screen.getByText(
        'Total Recall reads the visible conversation on ChatGPT and saves it in this browser. It does not save or send unsent prompts, and it does not read other sites or your account.',
      ),
    ).toBeTruthy();
  });

  it('shows On after a grant and stays Off when permission is denied', async () => {
    const user = userEvent.setup();
    const enable = vi
      .fn<(provider: CaptureProvider) => Promise<ProviderConsentResult>>()
      .mockResolvedValueOnce({ status: 'enabled' })
      .mockResolvedValueOnce({ status: 'denied' });
    render(<ProviderSettings consent={consent({ enable })} />);
    await screen.findByRole('button', { name: 'Enable Claude' });

    await user.click(screen.getByRole('button', { name: 'Enable Claude' }));
    expect(enable).toHaveBeenCalledWith('claude');
    expect(await screen.findByRole('button', { name: 'Turn off Claude' })).toBeTruthy();
    expect(screen.getByText('On')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Enable Gemini' }));
    expect(await screen.findByText('Permission was not granted.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Enable Gemini' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Turn off Gemini' })).toBeNull();
  });

  it('keeps both providers on when their enables overlap', async () => {
    const user = userEvent.setup();
    const chatgpt = deferred<ProviderConsentResult>();
    const claude = deferred<ProviderConsentResult>();
    const enable = vi.fn((provider: CaptureProvider) =>
      provider === 'chatgpt' ? chatgpt.promise : claude.promise,
    );
    render(<ProviderSettings consent={consent({ enable })} />);
    await screen.findByRole('button', { name: 'Enable Claude' });

    await user.click(screen.getByRole('button', { name: 'Enable ChatGPT' }));
    await user.click(screen.getByRole('button', { name: 'Enable Claude' }));
    chatgpt.resolve({ status: 'enabled' });
    claude.resolve({ status: 'enabled' });

    expect(await screen.findByRole('button', { name: 'Turn off ChatGPT' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Turn off Claude' })).toBeTruthy();
  });

  it('shows a denial when Allow is dismissed on a missing grant', async () => {
    const user = userEvent.setup();
    const enable = vi
      .fn<(provider: CaptureProvider) => Promise<ProviderConsentResult>>()
      .mockResolvedValueOnce({ status: 'denied' })
      .mockResolvedValueOnce({ status: 'request-failed' });
    render(
      <ProviderSettings
        consent={consent({
          load: () => Promise.resolve(view(onChatgpt, off)),
          enable,
        })}
      />,
    );

    await user.click(await screen.findByRole('button', { name: 'Allow ChatGPT' }));
    expect(await screen.findByText('Permission was not granted.')).toBeTruthy();
    expect(screen.getByText('Permission missing')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Allow ChatGPT' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Allow ChatGPT' }));
    expect(await screen.findByText('Could not request permission.')).toBeTruthy();
    expect(screen.getByText('Permission missing')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Allow ChatGPT' })).toBeTruthy();
  });

  it('asks for a missing grant instead of offering Turn off', async () => {
    render(
      <ProviderSettings consent={consent({ load: () => Promise.resolve(view(onChatgpt, off)) })} />,
    );

    expect(await screen.findByRole('button', { name: 'Allow ChatGPT' })).toBeTruthy();
    expect(screen.getByText('Permission missing')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Turn off ChatGPT' })).toBeNull();
  });

  it('offers Retry when enabling cannot start capture', async () => {
    const user = userEvent.setup();
    const retry = vi.fn(() => Promise.resolve({ status: 'synced' as const }));
    render(
      <ProviderSettings
        consent={consent({
          enable: () => Promise.resolve({ status: 'sync-failed' }),
          retry,
        })}
      />,
    );
    await user.click(await screen.findByRole('button', { name: 'Enable ChatGPT' }));

    expect(await screen.findByText('Could not start capture.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(retry).toHaveBeenCalledWith('chatgpt');
    expect(await screen.findByRole('button', { name: 'Turn off ChatGPT' })).toBeTruthy();
  });

  it('says capture stops while the Chrome site permission stays granted', async () => {
    const user = userEvent.setup();
    render(
      <ProviderSettings
        consent={consent({
          load: () => Promise.resolve(view(onChatgpt, onChatgpt)),
          disable: () => Promise.resolve({ status: 'disabled' }),
        })}
      />,
    );

    expect(
      await screen.findByText(
        "Capture stops. Chrome's site permission stays granted until you remove it in Chrome's extension settings.",
      ),
    ).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Turn off ChatGPT' }));
    expect(await screen.findByRole('button', { name: 'Enable ChatGPT' })).toBeTruthy();
    expect(
      screen.getByText(
        "Capture stops. Chrome's site permission stays granted until you remove it in Chrome's extension settings.",
      ),
    ).toBeTruthy();
  });

  it('keeps Retry when turning off cannot unregister the script', async () => {
    const user = userEvent.setup();
    const retry = vi.fn(() => Promise.resolve({ status: 'sync-failed' as const }));
    render(
      <ProviderSettings
        consent={consent({
          load: () => Promise.resolve(view(onChatgpt, onChatgpt)),
          disable: () => Promise.resolve({ status: 'disable-sync-failed' }),
          retry,
        })}
      />,
    );
    await user.click(await screen.findByRole('button', { name: 'Turn off ChatGPT' }));

    expect(
      await screen.findByText(
        'ChatGPT capture is off. The page script may still be present until sync succeeds.',
      ),
    ).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(retry).toHaveBeenCalledTimes(1);
    expect(
      screen.getByText(
        'ChatGPT capture is off. The page script may still be present until sync succeeds.',
      ),
    ).toBeTruthy();
  });

  it('offers auto-capture only for an On provider and syncs after the write', async () => {
    const user = userEvent.setup();
    const write = deferred<boolean>();
    const setAutoCapture = vi.fn(() => write.promise.then(() => undefined));
    const syncWatch = vi.fn(() => Promise.resolve());
    render(
      <ProviderSettings
        consent={consent({
          load: () => Promise.resolve(view(onChatgpt, onChatgpt, off)),
          setAutoCapture,
          syncWatch,
        })}
      />,
    );

    const chatgpt = await screen.findByRole('region', { name: 'ChatGPT' });
    const claude = screen.getByRole('region', { name: 'Claude' });
    const checkbox = within(chatgpt).getByRole('checkbox', { name: 'Auto-capture' });
    expect(within(claude).queryByRole('checkbox', { name: 'Auto-capture' })).toBeNull();
    expect((checkbox as HTMLInputElement).checked).toBe(false);

    await user.click(checkbox);
    expect(setAutoCapture).toHaveBeenCalledTimes(1);
    expect(setAutoCapture).toHaveBeenCalledWith('chatgpt', true);
    expect(syncWatch).not.toHaveBeenCalled();

    write.resolve(true);
    await screen.findByRole('checkbox', { name: 'Auto-capture', checked: true });
    expect(syncWatch).toHaveBeenCalledTimes(1);
  });

  it('hides auto-capture while permission is missing', async () => {
    render(
      <ProviderSettings consent={consent({ load: () => Promise.resolve(view(onChatgpt, off)) })} />,
    );

    expect(await screen.findByRole('button', { name: 'Allow ChatGPT' })).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: 'Auto-capture' })).toBeNull();
  });

  it('shows a row alert and does not sync when auto-capture cannot be saved', async () => {
    const user = userEvent.setup();
    const setAutoCapture = vi.fn(() => Promise.reject(new Error('disk')));
    const syncWatch = vi.fn(() => Promise.resolve());
    render(
      <ProviderSettings
        consent={consent({
          load: () => Promise.resolve(view(onChatgpt, onChatgpt, off)),
          setAutoCapture,
          syncWatch,
        })}
      />,
    );

    await user.click(await screen.findByRole('checkbox', { name: 'Auto-capture' }));

    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      'Could not save auto-capture.',
    );
    expect(syncWatch).not.toHaveBeenCalled();
    expect(screen.getByRole('checkbox', { name: 'Auto-capture' })).toHaveProperty('checked', false);
  });

  it('keeps the capture retry when auto-capture is saved or cannot be saved', async () => {
    const user = userEvent.setup();
    const setAutoCapture = vi
      .fn<() => Promise<void>>()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('disk'));
    const syncWatch = vi.fn(() => Promise.resolve());
    render(
      <ProviderSettings
        consent={consent({
          enable: () => Promise.resolve({ status: 'sync-failed' }),
          setAutoCapture,
          syncWatch,
        })}
      />,
    );
    await user.click(await screen.findByRole('button', { name: 'Enable ChatGPT' }));
    expect(await screen.findByText('Could not start capture.')).toBeTruthy();

    await user.click(screen.getByRole('checkbox', { name: 'Auto-capture' }));
    expect(
      await screen.findByRole('checkbox', { name: 'Auto-capture', checked: true }),
    ).toBeTruthy();
    expect(screen.getByText('Could not start capture.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
    expect(syncWatch).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('checkbox', { name: 'Auto-capture' }));
    expect(await screen.findByText('Could not save auto-capture.')).toBeTruthy();
    expect(screen.getByText('Could not start capture.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
    expect(syncWatch).toHaveBeenCalledTimes(1);
  });

  it('reports when a saved auto-capture change does not reach open tabs', async () => {
    const user = userEvent.setup();
    const syncWatch = vi
      .fn<() => Promise<unknown>>()
      .mockRejectedValueOnce(new Error('no listener'))
      .mockResolvedValueOnce({ ok: false });
    render(
      <ProviderSettings
        consent={consent({
          load: () => Promise.resolve(view(onChatgpt, onChatgpt, off)),
          syncWatch,
        })}
      />,
    );

    await user.click(await screen.findByRole('checkbox', { name: 'Auto-capture' }));
    expect(await screen.findByText('Could not update open tabs.')).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: 'Auto-capture' })).toHaveProperty('checked', true);

    await user.click(screen.getByRole('checkbox', { name: 'Auto-capture' }));
    expect(
      await screen.findByRole('checkbox', { name: 'Auto-capture', checked: false }),
    ).toBeTruthy();
    expect(screen.getByText('Could not update open tabs.')).toBeTruthy();
  });

  it('shows the stored auto-capture choice again after the provider is re-enabled', async () => {
    const user = userEvent.setup();
    const setAutoCapture = vi.fn(() => Promise.resolve());
    render(
      <ProviderSettings
        consent={consent({
          load: () => Promise.resolve(view(onChatgpt, onChatgpt, onChatgpt)),
          setAutoCapture,
          disable: () => Promise.resolve({ status: 'disabled' }),
          enable: () => Promise.resolve({ status: 'enabled' }),
        })}
      />,
    );

    expect(await screen.findByRole('checkbox', { name: 'Auto-capture' })).toHaveProperty(
      'checked',
      true,
    );
    await user.click(screen.getByRole('button', { name: 'Turn off ChatGPT' }));
    expect(screen.queryByRole('checkbox', { name: 'Auto-capture' })).toBeNull();
    await user.click(await screen.findByRole('button', { name: 'Enable ChatGPT' }));
    expect(await screen.findByRole('checkbox', { name: 'Auto-capture' })).toHaveProperty(
      'checked',
      true,
    );
    expect(setAutoCapture).not.toHaveBeenCalled();
  });

  it('clears the open-tabs alert after the provider turns off', async () => {
    const user = userEvent.setup();
    render(
      <ProviderSettings
        consent={consent({
          load: () => Promise.resolve(view(onChatgpt, onChatgpt, off)),
          syncWatch: () => Promise.reject(new Error('no listener')),
          disable: () => Promise.resolve({ status: 'disabled' }),
        })}
      />,
    );

    await user.click(await screen.findByRole('checkbox', { name: 'Auto-capture' }));
    expect(await screen.findByText('Could not update open tabs.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Turn off ChatGPT' }));
    expect(screen.queryByText('Could not update open tabs.')).toBeNull();
  });

  it('offers math preview only for an On provider and syncs scripts after the write', async () => {
    const user = userEvent.setup();
    const write = deferred<boolean>();
    const setMathPreview = vi.fn(() => write.promise.then(() => undefined));
    const syncScripts = vi.fn(() => Promise.resolve());
    const syncWatch = vi.fn(() => Promise.resolve());
    render(
      <ProviderSettings
        consent={consent({
          load: () => Promise.resolve(view(onChatgpt, onChatgpt, off, off)),
          setMathPreview,
          syncScripts,
          syncWatch,
        })}
      />,
    );

    const chatgpt = await screen.findByRole('region', { name: 'ChatGPT' });
    const claude = screen.getByRole('region', { name: 'Claude' });
    const checkbox = within(chatgpt).getByRole('checkbox', { name: 'Math preview while typing' });
    expect(
      within(claude).queryByRole('checkbox', { name: 'Math preview while typing' }),
    ).toBeNull();
    expect((checkbox as HTMLInputElement).checked).toBe(false);

    await user.click(checkbox);
    expect(setMathPreview).toHaveBeenCalledTimes(1);
    expect(setMathPreview).toHaveBeenCalledWith('chatgpt', true);
    expect(syncScripts).not.toHaveBeenCalled();
    expect(syncWatch).not.toHaveBeenCalled();

    write.resolve(true);
    await screen.findByRole('checkbox', { name: 'Math preview while typing', checked: true });
    expect(syncScripts).toHaveBeenCalledTimes(1);
    expect(syncWatch).not.toHaveBeenCalled();
  });

  it('hides math preview while the provider is off or permission is missing', async () => {
    const { rerender } = render(
      <ProviderSettings consent={consent({ load: () => Promise.resolve(view(off, off)) })} />,
    );
    expect(await screen.findByRole('button', { name: 'Enable ChatGPT' })).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: 'Math preview while typing' })).toBeNull();

    rerender(
      <ProviderSettings consent={consent({ load: () => Promise.resolve(view(onChatgpt, off)) })} />,
    );
    expect(await screen.findByRole('button', { name: 'Allow ChatGPT' })).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: 'Math preview while typing' })).toBeNull();
  });

  it('shows a save alert and does not sync when math preview cannot be saved', async () => {
    const user = userEvent.setup();
    const setMathPreview = vi.fn(() => Promise.reject(new Error('disk')));
    const syncScripts = vi.fn(() => Promise.resolve());
    render(
      <ProviderSettings
        consent={consent({
          load: () => Promise.resolve(view(onChatgpt, onChatgpt)),
          setMathPreview,
          syncScripts,
        })}
      />,
    );

    await user.click(await screen.findByRole('checkbox', { name: 'Math preview while typing' }));

    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      'Could not save math preview.',
    );
    expect(syncScripts).not.toHaveBeenCalled();
    expect(screen.getByRole('checkbox', { name: 'Math preview while typing' })).toHaveProperty(
      'checked',
      false,
    );
  });

  it('shows an open-tabs alert when script sync fails after math preview is saved', async () => {
    const user = userEvent.setup();
    const syncScripts = vi.fn(() => Promise.reject(new Error('no listener')));
    render(
      <ProviderSettings
        consent={consent({
          load: () => Promise.resolve(view(onChatgpt, onChatgpt)),
          syncScripts,
        })}
      />,
    );

    await user.click(await screen.findByRole('checkbox', { name: 'Math preview while typing' }));

    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      'Could not update open tabs.',
    );
    expect(syncScripts).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('checkbox', { name: 'Math preview while typing' })).toHaveProperty(
      'checked',
      true,
    );
  });

  it('clears the math open-tabs alert after the provider turns off', async () => {
    const user = userEvent.setup();
    render(
      <ProviderSettings
        consent={consent({
          load: () => Promise.resolve(view(onChatgpt, onChatgpt)),
          syncScripts: () => Promise.reject(new Error('no listener')),
          disable: () => Promise.resolve({ status: 'disabled' }),
        })}
      />,
    );

    await user.click(await screen.findByRole('checkbox', { name: 'Math preview while typing' }));
    expect(await screen.findByText('Could not update open tabs.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Turn off ChatGPT' }));
    expect(screen.queryByRole('checkbox', { name: 'Math preview while typing' })).toBeNull();
    expect(screen.queryByText('Could not update open tabs.')).toBeNull();
  });

  it('shows math preview appearance only when a provider has math preview on', async () => {
    const hidden = render(<ProviderSettings consent={consent()} />);
    expect(await screen.findByRole('button', { name: 'Enable ChatGPT' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Math preview appearance' })).toBeNull();
    hidden.unmount();

    render(
      <ProviderSettings
        consent={consent({
          load: () =>
            Promise.resolve(
              view(onChatgpt, onChatgpt, off, onChatgpt, {
                fontSizePx: 16,
                glass: false,
                toolbar: true,
              }),
            ),
        })}
      />,
    );
    const appearance = await screen.findByRole('region', { name: 'Math preview appearance' });
    expect(within(appearance).getByRole('combobox', { name: 'Font size' })).toHaveProperty(
      'value',
      '16',
    );
    expect(
      within(appearance)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['12', '14', '16', '18', '20', '22', '24', '26', '28']);
    expect(
      within(appearance).getByRole('checkbox', { name: 'Liquid glass background' }),
    ).toHaveProperty('checked', false);
  });

  it('saves preview style and then syncs open tabs', async () => {
    const user = userEvent.setup();
    const order: string[] = [];
    const setMathPreviewStyle = vi.fn((patch: Partial<MathPreviewStyle>) => {
      order.push(`save:${String(patch.fontSizePx)}:${String(patch.glass)}`);
      return Promise.resolve();
    });
    const syncWatch = vi.fn(() => {
      order.push('sync');
      return Promise.resolve();
    });
    render(
      <ProviderSettings
        consent={consent({
          load: () => Promise.resolve(view(onChatgpt, onChatgpt, off, onChatgpt)),
          setMathPreviewStyle,
          syncWatch,
        })}
      />,
    );

    await user.selectOptions(await screen.findByRole('combobox', { name: 'Font size' }), '20');
    expect(setMathPreviewStyle).toHaveBeenCalledWith({ fontSizePx: 20 });
    expect(order).toEqual(['save:20:undefined', 'sync']);

    await user.click(screen.getByRole('checkbox', { name: 'Liquid glass background' }));
    expect(setMathPreviewStyle).toHaveBeenCalledWith({ glass: true });
    expect(order).toEqual(['save:20:undefined', 'sync', 'save:undefined:true', 'sync']);
  });

  it('reflects the toolbar flag and saves it', async () => {
    const user = userEvent.setup();
    const setMathPreviewStyle = vi.fn(() => Promise.resolve());
    const syncWatch = vi.fn(() => Promise.resolve());
    render(
      <ProviderSettings
        consent={consent({
          load: () =>
            Promise.resolve(
              view(onChatgpt, onChatgpt, off, onChatgpt, {
                fontSizePx: 16,
                glass: false,
                toolbar: false,
              }),
            ),
          setMathPreviewStyle,
          syncWatch,
        })}
      />,
    );

    const appearance = await screen.findByRole('region', { name: 'Math preview appearance' });
    const checkbox = within(appearance).getByRole('checkbox', { name: 'Show math insert toolbar' });
    expect(checkbox).toHaveProperty('checked', false);
    await user.click(checkbox);
    expect(setMathPreviewStyle).toHaveBeenCalledWith({ toolbar: true });
    expect(syncWatch).toHaveBeenCalledTimes(1);
  });

  it('shows a save alert and does not sync when preview style cannot be saved', async () => {
    const user = userEvent.setup();
    const syncWatch = vi.fn(() => Promise.resolve());
    render(
      <ProviderSettings
        consent={consent({
          load: () => Promise.resolve(view(onChatgpt, onChatgpt, off, onChatgpt)),
          setMathPreviewStyle: () => Promise.reject(new Error('disk')),
          syncWatch,
        })}
      />,
    );

    await user.selectOptions(await screen.findByRole('combobox', { name: 'Font size' }), '20');
    const appearance = screen.getByRole('region', { name: 'Math preview appearance' });
    expect(await within(appearance).findByRole('alert')).toHaveProperty(
      'textContent',
      'Could not save preview style.',
    );
    expect(syncWatch).not.toHaveBeenCalled();
    expect(within(appearance).getByRole('combobox', { name: 'Font size' })).toHaveProperty(
      'value',
      '16',
    );
  });

  it('shows an open-tabs alert when watch sync fails after preview style is saved', async () => {
    const user = userEvent.setup();
    const setMathPreviewStyle = vi.fn(() => Promise.resolve());
    const syncWatch = vi.fn(() => Promise.reject(new Error('no listener')));
    render(
      <ProviderSettings
        consent={consent({
          load: () => Promise.resolve(view(onChatgpt, onChatgpt, off, onChatgpt)),
          setMathPreviewStyle,
          syncWatch,
        })}
      />,
    );

    await user.selectOptions(await screen.findByRole('combobox', { name: 'Font size' }), '20');
    const appearance = screen.getByRole('region', { name: 'Math preview appearance' });
    expect(await within(appearance).findByRole('alert')).toHaveProperty(
      'textContent',
      'Could not update open tabs.',
    );
    expect(setMathPreviewStyle).toHaveBeenCalledWith({ fontSizePx: 20 });
    expect(syncWatch).toHaveBeenCalledTimes(1);
    expect(within(appearance).getByRole('combobox', { name: 'Font size' })).toHaveProperty(
      'value',
      '20',
    );
  });

  it('asks for Gemini images only when capture is on and the image host is missing', async () => {
    const user = userEvent.setup();
    const allowImages = vi.fn<(provider: CaptureProvider) => Promise<boolean>>(() =>
      Promise.resolve(true),
    );
    const on = { chatgpt: true, claude: true, gemini: true };
    const images = { chatgpt: true, claude: true, gemini: false };
    const { rerender } = render(
      <ProviderSettings
        consent={consent({
          load: () => Promise.resolve(view(off, off, off, off, undefined, images)),
          allowImages,
        })}
      />,
    );
    expect(await screen.findByRole('button', { name: 'Enable Gemini' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Allow Gemini images' })).toBeNull();

    rerender(
      <ProviderSettings
        consent={consent({
          load: () =>
            Promise.resolve(view(on, { ...on, gemini: false }, off, off, undefined, images)),
          allowImages,
        })}
      />,
    );
    expect(await screen.findByRole('button', { name: 'Allow Gemini' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Allow Gemini images' })).toBeNull();

    rerender(
      <ProviderSettings
        consent={consent({
          load: () => Promise.resolve(view(on, on, off, off, undefined, images)),
          allowImages,
        })}
      />,
    );
    const button = await screen.findByRole('button', { name: 'Allow Gemini images' });
    expect(screen.queryByRole('button', { name: 'Allow ChatGPT images' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Allow Claude images' })).toBeNull();
    await user.click(button);
    expect(allowImages).toHaveBeenCalledTimes(1);
    expect(allowImages).toHaveBeenCalledWith('gemini');
    expect(screen.queryByRole('button', { name: 'Allow Gemini images' })).toBeNull();
  });

  it('hides Allow Gemini images after the combined enable grant', async () => {
    const user = userEvent.setup();
    const images = { chatgpt: true, claude: true, gemini: false };
    render(
      <ProviderSettings
        consent={consent({
          load: () => Promise.resolve(view(off, off, off, off, undefined, images)),
        })}
      />,
    );

    await user.click(await screen.findByRole('button', { name: 'Enable Gemini' }));

    expect(await screen.findByRole('button', { name: 'Turn off Gemini' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Allow Gemini images' })).toBeNull();
  });

  it('keeps Allow Gemini images and explains a refused image prompt', async () => {
    const user = userEvent.setup();
    const images = { chatgpt: true, claude: true, gemini: false };
    const on = { chatgpt: true, claude: true, gemini: true };
    const allowImages = vi
      .fn<(provider: CaptureProvider) => Promise<boolean>>()
      .mockResolvedValueOnce(false)
      .mockRejectedValueOnce(new Error('no gesture'));
    render(
      <ProviderSettings
        consent={consent({
          load: () => Promise.resolve(view(on, on, off, off, undefined, images)),
          allowImages,
        })}
      />,
    );

    await user.click(await screen.findByRole('button', { name: 'Allow Gemini images' }));
    expect(await screen.findByText('Permission was not granted.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Allow Gemini images' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Allow Gemini images' }));
    expect(await screen.findByText('Could not request permission.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Allow Gemini images' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Turn off Gemini' }));
    expect(await screen.findByRole('button', { name: 'Enable Gemini' })).toBeTruthy();
    expect(screen.queryByText('Could not request permission.')).toBeNull();
    expect(screen.queryByText('Permission was not granted.')).toBeNull();
  });
});

describe('library settings section', () => {
  it('renders provider controls only when consent is passed', async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <LibraryApp client={libraryClient()} now={() => 0} openUrl={() => Promise.resolve()} />,
    );
    await screen.findByText('No conversations yet.');
    await user.click(screen.getByRole('button', { name: 'Settings' }));
    expect(screen.getByText('Nothing here yet.')).toBeTruthy();

    rerender(
      <LibraryApp
        client={libraryClient()}
        now={() => 0}
        openUrl={() => Promise.resolve()}
        consent={consent()}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Settings' }));
    expect(await screen.findByRole('button', { name: 'Enable ChatGPT' })).toBeTruthy();
  });
});

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function libraryClient(): LibraryClient {
  return {
    listConversations: () => Promise.resolve([]),
    listProjects: () => Promise.resolve([]),
    listTags: () => Promise.resolve([]),
    loadSearchCorpus: () => Promise.resolve([]),
    readConversation: (id) => Promise.resolve({ id, messages: [], savedItems: [] }),
    renameConversation: (_id, title) => Promise.resolve({ title }),
    createProject: (input) => Promise.resolve({ id: 'project-1', name: input.name.trim() }),
    updateProject: (id, input) => Promise.resolve({ id, name: input.name.trim() }),
    deleteProject: () => Promise.resolve(),
    createTag: (name) => Promise.resolve({ id: 'tag-1', name: name.trim() }),
    renameTag: (id, name) => Promise.resolve({ id, name: name.trim() }),
    deleteTag: () => Promise.resolve(),
    setPinned: (_id, pinned) => Promise.resolve({ pinned }),
    setArchived: (_id, archived) => Promise.resolve({ archived }),
    setConversationProject: (_id, projectId) => Promise.resolve(projectId ? { projectId } : {}),
    assignTag: (_id, name) => Promise.resolve({ id: 'tag-1', name: name.trim() }),
    removeTag: () => Promise.resolve(),
    saveMessage: (input) =>
      Promise.resolve({
        id: 'saved-1',
        kind: 'message',
        exactText: 'saved',
        createdAt: '2026-10-24T08:23:00.000Z',
        messageId: input.messageId,
      }),
    saveExcerpt: (input) =>
      Promise.resolve({
        id: 'saved-1',
        kind: 'excerpt',
        exactText: input.exactText,
        createdAt: '2026-10-24T08:23:00.000Z',
      }),
    deleteSavedItem: () => Promise.resolve(),
    trashConversation: () => Promise.resolve({ trashedAt: '2026-10-24T08:23:00.000Z' }),
    restoreConversation: () => Promise.resolve(),
    deleteConversationForever: () => Promise.resolve(),
  };
}
