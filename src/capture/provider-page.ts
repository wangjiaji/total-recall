import { CAPTURE_PROVIDERS, PROVIDER_BY_HOSTNAME, type CaptureProvider } from './provider-hosts.ts';

export { CAPTURE_PROVIDERS, type CaptureProvider };

export type ProviderPage =
  { page: 'provider'; provider: CaptureProvider } | { page: 'unsupported' };

const CAPTURE_PROVIDER_SET = new Set<string>(CAPTURE_PROVIDERS);

export function isCaptureProvider(value: unknown): value is CaptureProvider {
  return typeof value === 'string' && CAPTURE_PROVIDER_SET.has(value);
}

export function detectProviderPage(url: string): ProviderPage {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return { page: 'unsupported' };
    const provider = PROVIDER_BY_HOSTNAME[parsed.hostname];
    if (!provider) return { page: 'unsupported' };
    return { page: 'provider', provider };
  } catch {
    return { page: 'unsupported' };
  }
}
