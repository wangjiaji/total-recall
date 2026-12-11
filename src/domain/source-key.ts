import type { SourceProvider } from './types.ts';

const TRACKING_PARAMS = new Set(['fbclid', 'gclid', 'mc_cid', 'mc_eid']);

export const MARKDOWN_FINGERPRINT = /^fnv1a64:[0-9a-f]{16}$/u;

const MARKDOWN_KEY_PREFIX = 'other:markdown:';

export function contentFingerprintFromSourceKey(sourceKey: string): string | undefined {
  if (!sourceKey.startsWith(MARKDOWN_KEY_PREFIX)) return undefined;
  const fingerprint = sourceKey.slice(MARKDOWN_KEY_PREFIX.length);
  return MARKDOWN_FINGERPRINT.test(fingerprint) ? fingerprint : undefined;
}

function isTrackingParam(key: string): boolean {
  return key.startsWith('utm_') || TRACKING_PARAMS.has(key);
}

export function canonicalUrl(input: string): string | undefined {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return undefined;
  }

  url.username = '';
  url.password = '';
  url.hash = '';
  const kept = [...url.searchParams.entries()].filter(([key]) => !isTrackingParam(key));
  kept.sort((left, right) => {
    if (left[0] < right[0]) return -1;
    if (left[0] > right[0]) return 1;
    if (left[1] < right[1]) return -1;
    if (left[1] > right[1]) return 1;
    return 0;
  });
  url.search = '';
  for (const [key, value] of kept) {
    url.searchParams.append(key, value);
  }
  if (url.pathname.length > 1) {
    url.pathname = url.pathname.replace(/\/+$/u, '');
  }
  if (url.pathname.length === 0) {
    url.pathname = '/';
  }
  return url.toString();
}

export function sourceKeyFor(input: {
  sourceProvider: SourceProvider;
  sourceConversationId?: string;
  canonicalUrl?: string;
  contentFingerprint?: string;
}): string | undefined {
  if (input.sourceProvider !== 'other') {
    const id = input.sourceConversationId?.trim();
    if (!id) {
      return undefined;
    }
    return `${input.sourceProvider}:id:${id}`;
  }
  const hasUrl = input.canonicalUrl !== undefined && input.canonicalUrl.length > 0;
  const fingerprint = input.contentFingerprint;
  if (fingerprint !== undefined && hasUrl) return undefined;
  if (fingerprint !== undefined) {
    return MARKDOWN_FINGERPRINT.test(fingerprint)
      ? `${MARKDOWN_KEY_PREFIX}${fingerprint}`
      : undefined;
  }
  if (!hasUrl || input.canonicalUrl === undefined) return undefined;
  return `other:url:${input.canonicalUrl}`;
}
