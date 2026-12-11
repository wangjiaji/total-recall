import { MAX_FIELD_CHARS, MAX_TEXT_CHARS } from './limits.ts';

export type ProjectFieldCode =
  'project-name-empty' | 'project-name-too-long' | 'description-too-long';

export function projectFieldsForStorage(input: {
  name: string;
  description: string | undefined;
}):
  | { ok: true; name: string; description: string | undefined }
  | { ok: false; code: ProjectFieldCode } {
  const name = input.name.trim();
  if (name.length === 0) return { ok: false, code: 'project-name-empty' };
  if (name.length > MAX_FIELD_CHARS) return { ok: false, code: 'project-name-too-long' };
  if (input.description === undefined) return { ok: true, name, description: undefined };
  const description = input.description.trim();
  if (description.length === 0) return { ok: true, name, description: undefined };
  if (description.length > MAX_TEXT_CHARS) return { ok: false, code: 'description-too-long' };
  return { ok: true, name, description };
}

/**
 * Repository update stores a non-blank description unchanged.
 * A blank value (trim is empty) deletes the field. The length cap applies to the stored string.
 */
export function descriptionForRepository(
  description: string | undefined,
): { ok: true; description: string | undefined } | { ok: false; code: 'description-too-long' } {
  if (description === undefined || description.trim().length === 0) {
    return { ok: true, description: undefined };
  }
  if (description.length > MAX_TEXT_CHARS) return { ok: false, code: 'description-too-long' };
  return { ok: true, description };
}

export function userNoteForStorage(
  note: string | undefined,
): { ok: true; userNote: string | undefined } | { ok: false; code: 'note-too-long' } {
  if (note === undefined) return { ok: true, userNote: undefined };
  const userNote = note.trim();
  if (userNote.length === 0) return { ok: true, userNote: undefined };
  if (userNote.length > MAX_TEXT_CHARS) return { ok: false, code: 'note-too-long' };
  return { ok: true, userNote };
}

export function exactTextForStorage(
  exactText: string,
): { ok: true; exactText: string } | { ok: false; code: 'excerpt-empty' | 'excerpt-too-long' } {
  if (exactText.trim().length === 0) return { ok: false, code: 'excerpt-empty' };
  if (exactText.length > MAX_TEXT_CHARS) return { ok: false, code: 'excerpt-too-long' };
  return { ok: true, exactText };
}

export function excerptOffsetsMatch(
  plainText: string,
  exactText: string,
  startOffset: number,
  endOffset: number,
): { ok: true } | { ok: false; code: 'excerpt-offsets-invalid' } {
  if (!Number.isInteger(startOffset) || !Number.isInteger(endOffset)) {
    return { ok: false, code: 'excerpt-offsets-invalid' };
  }
  if (startOffset < 0 || endOffset < startOffset || endOffset > plainText.length) {
    return { ok: false, code: 'excerpt-offsets-invalid' };
  }
  if (plainText.slice(startOffset, endOffset) !== exactText) {
    return { ok: false, code: 'excerpt-offsets-invalid' };
  }
  return { ok: true };
}
