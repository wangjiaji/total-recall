import { createClaudeAdapter } from './adapters/claude.ts';
import { mapAdapterExtract, providerPageUrl } from './extract-reply.ts';
import type { ExtractReply } from './messages.ts';

const adapter = createClaudeAdapter();

export function extractClaudePage(document: Document, href: string): ExtractReply {
  const url = providerPageUrl(href, 'claude');
  if (!url) return { ok: false, code: 'adapter-unavailable' };
  return mapAdapterExtract(adapter.extract(document, url));
}
