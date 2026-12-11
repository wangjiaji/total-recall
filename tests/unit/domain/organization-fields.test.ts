import { describe, expect, it } from 'vitest';
import { MAX_FIELD_CHARS, MAX_TEXT_CHARS } from '../../../src/domain/limits.ts';
import {
  descriptionForRepository,
  exactTextForStorage,
  excerptOffsetsMatch,
  projectFieldsForStorage,
  userNoteForStorage,
} from '../../../src/domain/organization-fields.ts';

describe('projectFieldsForStorage', () => {
  it('trims the name and omits a blank description', () => {
    expect(projectFieldsForStorage({ name: '  Phase 1  ', description: ' \n ' })).toEqual({
      ok: true,
      name: 'Phase 1',
      description: undefined,
    });
  });

  it('rejects an empty name', () => {
    expect(projectFieldsForStorage({ name: '  ', description: undefined })).toEqual({
      ok: false,
      code: 'project-name-empty',
    });
  });

  it('rejects a name longer than 2048 characters after trimming', () => {
    expect(projectFieldsForStorage({ name: 'a'.repeat(2049), description: undefined })).toEqual({
      ok: false,
      code: 'project-name-too-long',
    });
    expect(
      projectFieldsForStorage({ name: ` ${'a'.repeat(MAX_FIELD_CHARS)} `, description: undefined }),
    ).toEqual({ ok: true, name: 'a'.repeat(MAX_FIELD_CHARS), description: undefined });
  });

  it('accepts a description of 200,000 characters and rejects one more', () => {
    const description = 'd'.repeat(MAX_TEXT_CHARS);
    expect(projectFieldsForStorage({ name: 'Phase 1', description })).toEqual({
      ok: true,
      name: 'Phase 1',
      description,
    });
    expect(projectFieldsForStorage({ name: 'Phase 1', description: `${description}x` })).toEqual({
      ok: false,
      code: 'description-too-long',
    });
  });
});

describe('descriptionForRepository', () => {
  it('deletes a blank description and stores a non-blank description unchanged', () => {
    expect(descriptionForRepository(undefined)).toEqual({ ok: true, description: undefined });
    expect(descriptionForRepository(' \n ')).toEqual({ ok: true, description: undefined });
    expect(descriptionForRepository('  keep  ')).toEqual({ ok: true, description: '  keep  ' });
  });

  it('rejects a stored description longer than 200,000 characters', () => {
    const description = 'd'.repeat(MAX_TEXT_CHARS);
    expect(descriptionForRepository(description)).toEqual({ ok: true, description });
    expect(descriptionForRepository(` ${description}`)).toEqual({
      ok: false,
      code: 'description-too-long',
    });
  });
});

describe('userNoteForStorage', () => {
  it('omits a blank note', () => {
    expect(userNoteForStorage(undefined)).toEqual({ ok: true, userNote: undefined });
    expect(userNoteForStorage(' \n ')).toEqual({ ok: true, userNote: undefined });
  });

  it('accepts 200,000 characters and rejects one more', () => {
    const userNote = 'n'.repeat(MAX_TEXT_CHARS);
    expect(userNoteForStorage(` ${userNote} `)).toEqual({ ok: true, userNote });
    expect(userNoteForStorage(`${userNote}x`)).toEqual({ ok: false, code: 'note-too-long' });
  });
});

describe('exactTextForStorage', () => {
  it('rejects whitespace-only text and keeps surrounding spaces on real text', () => {
    expect(exactTextForStorage(' \n\t ')).toEqual({ ok: false, code: 'excerpt-empty' });
    expect(exactTextForStorage('  Hello  ')).toEqual({ ok: true, exactText: '  Hello  ' });
  });

  it('rejects text longer than 200,000 characters', () => {
    const exactText = 'e'.repeat(MAX_TEXT_CHARS);
    expect(exactTextForStorage(exactText)).toEqual({ ok: true, exactText });
    expect(exactTextForStorage(`${exactText}x`)).toEqual({
      ok: false,
      code: 'excerpt-too-long',
    });
  });
});

describe('excerptOffsetsMatch', () => {
  it('accepts a slice of the message plain text', () => {
    expect(excerptOffsetsMatch('Hello world', 'world', 6, 11)).toEqual({ ok: true });
  });

  it('rejects a slice that does not match, or offsets that are not integers', () => {
    expect(excerptOffsetsMatch('Hello world', 'world', 0, 5)).toEqual({
      ok: false,
      code: 'excerpt-offsets-invalid',
    });
    expect(excerptOffsetsMatch('Hello world', 'world', 6.5, 11)).toEqual({
      ok: false,
      code: 'excerpt-offsets-invalid',
    });
    expect(excerptOffsetsMatch('Hello', 'Hello', 0, 6)).toEqual({
      ok: false,
      code: 'excerpt-offsets-invalid',
    });
    expect(excerptOffsetsMatch('Hello world', 'Hello', -1, 5)).toEqual({
      ok: false,
      code: 'excerpt-offsets-invalid',
    });
    expect(excerptOffsetsMatch('Hello world', 'world', 11, 6)).toEqual({
      ok: false,
      code: 'excerpt-offsets-invalid',
    });
  });
});
