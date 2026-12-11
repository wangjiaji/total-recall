import type { CaptureProvider } from '../../capture/provider-page.ts';

export interface ProviderConsentPorts {
  requestPermission(provider: CaptureProvider): Promise<boolean>;
  setEnabled(provider: CaptureProvider, enabled: boolean): Promise<void>;
  sendSync(): Promise<unknown>;
  hasPermission(provider: CaptureProvider): Promise<boolean>;
}

export type ProviderConsentResult =
  | { status: 'enabled' }
  | { status: 'disabled' }
  | { status: 'denied' }
  | { status: 'request-failed' }
  | { status: 'sync-failed' }
  | { status: 'disable-sync-failed' }
  | { status: 'synced' };

export async function enableProvider(
  ports: ProviderConsentPorts,
  provider: CaptureProvider,
): Promise<ProviderConsentResult> {
  let granted: boolean;
  try {
    granted = await ports.requestPermission(provider);
  } catch {
    return { status: 'request-failed' };
  }
  if (!granted) return { status: 'denied' };
  await ports.setEnabled(provider, true);
  try {
    await syncScripts(ports);
  } catch {
    return { status: 'sync-failed' };
  }
  return { status: 'enabled' };
}

export async function disableProvider(
  ports: ProviderConsentPorts,
  provider: CaptureProvider,
): Promise<ProviderConsentResult> {
  await ports.setEnabled(provider, false);
  try {
    await syncScripts(ports);
  } catch {
    return { status: 'disable-sync-failed' };
  }
  return { status: 'disabled' };
}

export async function retrySync(ports: ProviderConsentPorts): Promise<ProviderConsentResult> {
  try {
    await syncScripts(ports);
  } catch {
    return { status: 'sync-failed' };
  }
  return { status: 'synced' };
}

async function syncScripts(ports: ProviderConsentPorts): Promise<void> {
  const reply = await ports.sendSync();
  if (!isRecord(reply) || reply.ok !== true) {
    throw new Error('Could not sync capture scripts.');
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
