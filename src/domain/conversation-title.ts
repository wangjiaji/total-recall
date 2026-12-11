import { MAX_FIELD_CHARS } from './limits.ts';

export function normalizeConversationTitle(
  input: string,
): { ok: true; title: string } | { ok: false; code: 'title-too-long' } {
  const title = input.trim();
  if (title.length > MAX_FIELD_CHARS) {
    return { ok: false, code: 'title-too-long' };
  }
  return { ok: true, title };
}
