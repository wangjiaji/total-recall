export type ArchiveErrorCode =
  | 'tag-name-empty'
  | 'tag-name-taken'
  | 'tag-name-too-long'
  | 'conversation-tag-exists'
  | 'project-missing'
  | 'project-name-empty'
  | 'project-name-too-long'
  | 'description-too-long';

export class ArchiveError extends Error {
  readonly code: ArchiveErrorCode;

  constructor(code: ArchiveErrorCode, message: string) {
    super(message);
    this.name = 'ArchiveError';
    this.code = code;
  }
}
