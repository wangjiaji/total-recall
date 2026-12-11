import { createGeminiAdapter } from './adapters/gemini.ts';
import { mapAdapterExtract, providerPageUrl } from './extract-reply.ts';
import type { ExtractReply } from './messages.ts';

const adapter = createGeminiAdapter();

export function extractGeminiPage(document: Document, href: string): ExtractReply {
  const url = providerPageUrl(href, 'gemini');
  if (!url) return { ok: false, code: 'adapter-unavailable' };
  return mapAdapterExtract(adapter.extract(document, url));
}
