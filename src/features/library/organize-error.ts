import { ArchiveError } from '../../db/errors.ts';
import { LibraryOrganizeError, ORGANIZE_CODES, type OrganizeCode } from './library-sections.ts';

export function rethrowOrganize(error: unknown): never {
  if (error instanceof LibraryOrganizeError) throw error;
  if (error instanceof ArchiveError && isOrganizeCode(error.code)) {
    throw new LibraryOrganizeError(error.code);
  }
  throw new LibraryOrganizeError('organize-failed');
}

function isOrganizeCode(code: string): code is OrganizeCode {
  return ORGANIZE_CODES.some((known) => known === code);
}
