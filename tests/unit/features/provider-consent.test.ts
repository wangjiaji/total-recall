import { describe, expect, it, vi } from 'vitest';
import {
  disableProvider,
  enableProvider,
  retrySync,
  type ProviderConsentPorts,
} from '../../../src/features/settings/provider-consent.ts';

function harness(overrides: Partial<ProviderConsentPorts> = {}): {
  consent: ProviderConsentPorts;
  requestPermission: ReturnType<typeof vi.fn>;
  setEnabled: ReturnType<typeof vi.fn>;
  sendSync: ReturnType<typeof vi.fn>;
  hasPermission: ReturnType<typeof vi.fn>;
} {
  const requestPermission = vi.fn(() => Promise.resolve(true));
  const setEnabled = vi.fn(() => Promise.resolve());
  const sendSync = vi.fn(() => Promise.resolve({ ok: true }));
  const hasPermission = vi.fn(() => Promise.resolve(true));
  return {
    consent: {
      requestPermission,
      setEnabled,
      sendSync,
      hasPermission,
      ...overrides,
    },
    requestPermission,
    setEnabled,
    sendSync,
    hasPermission,
  };
}

describe('provider consent', () => {
  it('does not write or sync when the request is denied', async () => {
    const { consent, setEnabled, sendSync } = harness({
      requestPermission: vi.fn(() => Promise.resolve(false)),
    });

    await expect(enableProvider(consent, 'chatgpt')).resolves.toEqual({ status: 'denied' });

    expect(setEnabled).not.toHaveBeenCalled();
    expect(sendSync).not.toHaveBeenCalled();
  });

  it('does not write when the permission request throws', async () => {
    const { consent, setEnabled, sendSync } = harness({
      requestPermission: vi.fn(() => Promise.reject(new Error('prompt secret'))),
    });

    await expect(enableProvider(consent, 'claude')).resolves.toEqual({ status: 'request-failed' });

    expect(setEnabled).not.toHaveBeenCalled();
    expect(sendSync).not.toHaveBeenCalled();
  });

  it('writes enabled and then syncs after a grant', async () => {
    const order: string[] = [];
    const setEnabled = vi.fn(() => {
      order.push('write');
      return Promise.resolve();
    });
    const sendSync = vi.fn(() => {
      order.push('sync');
      return Promise.resolve({ ok: true });
    });
    const { consent } = harness({ setEnabled, sendSync });

    await expect(enableProvider(consent, 'gemini')).resolves.toEqual({ status: 'enabled' });

    expect(setEnabled).toHaveBeenCalledWith('gemini', true);
    expect(order).toEqual(['write', 'sync']);
  });

  it('leaves enabled true when sync throws after the grant', async () => {
    const setEnabled = vi.fn(() => Promise.resolve());
    const { consent } = harness({
      setEnabled,
      sendSync: vi.fn(() => Promise.reject(new Error('sync secret'))),
    });

    await expect(enableProvider(consent, 'chatgpt')).resolves.toEqual({ status: 'sync-failed' });

    expect(setEnabled).toHaveBeenCalledWith('chatgpt', true);
    expect(setEnabled).toHaveBeenCalledTimes(1);
  });

  it('treats an ok false reply as a failed sync', async () => {
    const setEnabled = vi.fn(() => Promise.resolve());
    const { consent } = harness({
      setEnabled,
      sendSync: vi.fn(() => Promise.resolve({ ok: false })),
    });

    await expect(enableProvider(consent, 'chatgpt')).resolves.toEqual({ status: 'sync-failed' });
    expect(setEnabled).toHaveBeenCalledWith('chatgpt', true);
  });

  it('leaves enabled false when sync throws after turn off', async () => {
    const requestPermission = vi.fn(() => Promise.resolve(true));
    const setEnabled = vi.fn(() => Promise.resolve());
    const { consent } = harness({
      requestPermission,
      setEnabled,
      sendSync: vi.fn(() => Promise.reject(new Error('sync secret'))),
    });

    await expect(disableProvider(consent, 'chatgpt')).resolves.toEqual({
      status: 'disable-sync-failed',
    });

    expect(requestPermission).not.toHaveBeenCalled();
    expect(setEnabled).toHaveBeenCalledWith('chatgpt', false);
    expect(setEnabled).toHaveBeenCalledTimes(1);
  });

  it('turns a provider off while the origin grant remains', async () => {
    const hasPermission = vi.fn(() => Promise.resolve(true));
    const requestPermission = vi.fn(() => Promise.resolve(true));
    const setEnabled = vi.fn(() => Promise.resolve());
    const sendSync = vi.fn(() => Promise.resolve({ ok: true }));
    const { consent } = harness({ hasPermission, requestPermission, setEnabled, sendSync });

    await expect(disableProvider(consent, 'claude')).resolves.toEqual({ status: 'disabled' });

    expect(hasPermission).not.toHaveBeenCalled();
    expect(requestPermission).not.toHaveBeenCalled();
    expect(setEnabled).toHaveBeenCalledWith('claude', false);
    expect(sendSync).toHaveBeenCalledTimes(1);
  });

  it('retries sync without requesting permission or writing settings', async () => {
    const { consent, requestPermission, setEnabled, sendSync } = harness();

    await expect(retrySync(consent)).resolves.toEqual({ status: 'synced' });

    expect(requestPermission).not.toHaveBeenCalled();
    expect(setEnabled).not.toHaveBeenCalled();
    expect(sendSync).toHaveBeenCalledTimes(1);
  });

  it('reports sync-failed when retry gets ok false', async () => {
    const setEnabled = vi.fn(() => Promise.resolve());
    const { consent } = harness({
      setEnabled,
      sendSync: vi.fn(() => Promise.resolve({ ok: false })),
    });

    await expect(retrySync(consent)).resolves.toEqual({ status: 'sync-failed' });
    expect(setEnabled).not.toHaveBeenCalled();
  });
});
