import { createChatGptAdapter } from './adapters/chatgpt.ts';
import { mapAdapterExtract, providerPageUrl } from './extract-reply.ts';
import type { ExtractReply } from './messages.ts';

const adapter = createChatGptAdapter();

export function extractChatGptPage(document: Document, href: string): ExtractReply {
  const url = providerPageUrl(href, 'chatgpt');
  if (!url) return { ok: false, code: 'adapter-unavailable' };
  return mapAdapterExtract(adapter.extract(document, url));
}
