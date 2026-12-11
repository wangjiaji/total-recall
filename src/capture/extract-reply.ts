import type { ExtractReply } from './messages.ts';
import { detectProviderPage, type CaptureProvider } from './provider-page.ts';

export function mapAdapterExtract(result: object): ExtractReply {
  if (
    'code' in result &&
    (result.code === 'no-conversation' ||
      result.code === 'layout-changed' ||
      result.code === 'adapter-unavailable')
  ) {
    return { ok: false, code: result.code };
  }
  return { ok: true, snapshot: result };
}

export function providerPageUrl(href: string, provider: CaptureProvider): URL | undefined {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return undefined;
  }
  const detected = detectProviderPage(href);
  if (detected.page !== 'provider' || detected.provider !== provider) return undefined;
  return url;
}
