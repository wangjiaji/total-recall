import { browser } from 'wxt/browser';
import type { CaptureProvider } from '../../capture/provider-page.ts';
import { openArchiveDatabase } from '../../db/database.ts';
import { createRepositories } from '../../db/repositories.ts';
import type { MathPreviewStyle } from '../../domain/types.ts';
import {
  containsProviderPermission,
  providerImagePermissionQuery,
  requestProviderImagePermission,
  requestProviderPermission,
  type ProviderImagePermissionQuery,
  type ProviderPermissionQuery,
} from '../../platform/provider-permissions.ts';
import {
  disableProvider,
  enableProvider,
  retrySync,
  type ProviderConsentPorts,
  type ProviderConsentResult,
} from './provider-consent.ts';

export interface ProviderConsentView {
  enabled: Record<CaptureProvider, boolean>;
  granted: Record<CaptureProvider, boolean>;
  imagesGranted: Record<CaptureProvider, boolean>;
  autoCapture: Record<CaptureProvider, boolean>;
  mathPreview: Record<CaptureProvider, boolean>;
  previewStyle: MathPreviewStyle;
}

function permissionApi(): {
  contains(query: ProviderPermissionQuery | ProviderImagePermissionQuery): Promise<boolean>;
  request(query: ProviderPermissionQuery | ProviderImagePermissionQuery): Promise<boolean>;
} {
  return {
    contains: (query) => browser.permissions.contains(query),
    request: (query) => browser.permissions.request(query),
  };
}

function consentPorts(): ProviderConsentPorts {
  const api = permissionApi();
  return {
    requestPermission: (provider) => requestProviderPermission(api, provider),
    setEnabled: async (provider, enabled) => {
      const database = openArchiveDatabase();
      await createRepositories(database).settings.setProviderEnabled(
        provider,
        enabled,
        new Date().toISOString(),
      );
    },
    sendSync: () => browser.runtime.sendMessage({ type: 'consent/sync' }),
    hasPermission: (provider) => containsProviderPermission(api, provider),
  };
}

export function enableCaptureProvider(provider: CaptureProvider): Promise<ProviderConsentResult> {
  return enableProvider(consentPorts(), provider);
}

export function disableCaptureProvider(provider: CaptureProvider): Promise<ProviderConsentResult> {
  return disableProvider(consentPorts(), provider);
}

export function retryCaptureProvider(): Promise<ProviderConsentResult> {
  return retrySync(consentPorts());
}

export function allowProviderImages(provider: CaptureProvider): Promise<boolean> {
  return requestProviderImagePermission(permissionApi(), provider);
}

export async function loadProviderConsent(): Promise<ProviderConsentView> {
  const settings = await createRepositories(openArchiveDatabase()).settings.get();
  const api = permissionApi();
  const [chatgpt, claude, gemini, images] = await Promise.all([
    containsProviderPermission(api, 'chatgpt'),
    containsProviderPermission(api, 'claude'),
    containsProviderPermission(api, 'gemini'),
    imagesGrantedFor(api),
  ]);
  return {
    enabled: {
      chatgpt: settings.providers.chatgpt.enabled,
      claude: settings.providers.claude.enabled,
      gemini: settings.providers.gemini.enabled,
    },
    granted: { chatgpt, claude, gemini },
    imagesGranted: images,
    autoCapture: {
      chatgpt: settings.providers.chatgpt.autoCapture,
      claude: settings.providers.claude.autoCapture,
      gemini: settings.providers.gemini.autoCapture,
    },
    mathPreview: {
      chatgpt: settings.providers.chatgpt.mathPreview,
      claude: settings.providers.claude.mathPreview,
      gemini: settings.providers.gemini.mathPreview,
    },
    previewStyle: settings.mathPreviewStyle,
  };
}

export async function setCaptureAutoCapture(
  provider: CaptureProvider,
  autoCapture: boolean,
): Promise<void> {
  const database = openArchiveDatabase();
  await createRepositories(database).settings.setProviderAutoCapture(
    provider,
    autoCapture,
    new Date().toISOString(),
  );
}

export async function setCaptureMathPreview(
  provider: CaptureProvider,
  mathPreview: boolean,
): Promise<void> {
  const database = openArchiveDatabase();
  await createRepositories(database).settings.setProviderMathPreview(
    provider,
    mathPreview,
    new Date().toISOString(),
  );
}

export async function setCaptureMathPreviewStyle(patch: Partial<MathPreviewStyle>): Promise<void> {
  const database = openArchiveDatabase();
  await createRepositories(database).settings.setMathPreviewStyle(patch, new Date().toISOString());
}

async function imagesGrantedFor(api: {
  contains(query: ProviderImagePermissionQuery): Promise<boolean>;
}): Promise<Record<CaptureProvider, boolean>> {
  const providers = ['chatgpt', 'claude', 'gemini'] as const;
  const granted = await Promise.all(
    providers.map(async (provider) => {
      const query = providerImagePermissionQuery(provider);
      if (query === undefined) return true;
      return api.contains(query);
    }),
  );
  return { chatgpt: granted[0] ?? true, claude: granted[1] ?? true, gemini: granted[2] ?? true };
}

export function syncCaptureScripts(): Promise<unknown> {
  return browser.runtime.sendMessage({ type: 'consent/sync' });
}

export function syncCaptureWatch(): Promise<unknown> {
  return browser.runtime.sendMessage({ type: 'capture/watch-sync' });
}
