import { MAX_FIELD_CHARS } from './limits.ts';

export function normalizeTagName(name: string): string {
  return name.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();
}

export type TagNameCode = 'tag-name-empty' | 'tag-name-too-long';

/**
 * Checks the display name that will be stored. Callers that trim do so before this.
 * `normalizeTagName` stays the uniqueness key and is not changed here.
 */
export function tagNameForStorage(
  name: string,
): { ok: true; name: string; normalizedName: string } | { ok: false; code: TagNameCode } {
  const normalizedName = normalizeTagName(name);
  if (name.length > MAX_FIELD_CHARS || normalizedName.length > MAX_FIELD_CHARS) {
    return { ok: false, code: 'tag-name-too-long' };
  }
  if (normalizedName.length === 0) {
    return { ok: false, code: 'tag-name-empty' };
  }
  return { ok: true, name, normalizedName };
}
