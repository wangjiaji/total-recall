export const MAX_CAPTURE_MESSAGES = 2_000;

/** Composer text longer than this is not previewed and is not math context. */
export const MAX_COMPOSER_PREVIEW_CHARS = 20_000;
export const MAX_BLOCKS_PER_MESSAGE = 500;
export const MAX_TEXT_CHARS = 200_000;
export const MAX_SOURCE_METADATA_CHARS = 8_000;
export const MAX_FIELD_CHARS = 2_048;
export const MAX_URL_CHARS = 8_192;
export const MAX_WARNINGS = 100;

/** One stored attachment. Larger files stay a reference. */
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

/** Bytes accepted from a single capture, across every attachment. */
export const MAX_CAPTURE_ATTACHMENT_BYTES = 50 * 1024 * 1024;

/** Shown inline in the Library. SVG is stored, then offered as a file download. */
export const INLINE_IMAGE_MEDIA_TYPES = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
] as const;

export const ATTACHMENT_MEDIA_TYPES = [
  ...INLINE_IMAGE_MEDIA_TYPES,
  'image/svg+xml',
  'application/pdf',
  'text/plain',
  'text/csv',
  'text/markdown',
  'application/json',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
] as const;

export type AttachmentMediaType = (typeof ATTACHMENT_MEDIA_TYPES)[number];

/** One archive file. The search corpus is not required to fit in this cap. */
export const MAX_ARCHIVE_BYTES = 32 * 1024 * 1024;

/** Stored attachment rows in one ZIP. `archive.json` keeps its own record caps. */
export const MAX_ARCHIVE_ATTACHMENTS = 2_000;

/** Uncompressed attachment bytes in one ZIP, across every file. */
export const MAX_ARCHIVE_ATTACHMENT_BYTES = 512 * 1024 * 1024;

/** `attachments.json` inside the ZIP. `archive.json` uses `MAX_ARCHIVE_BYTES`. */
export const MAX_ATTACHMENT_MANIFEST_BYTES = 8 * 1024 * 1024;

/**
 * ZIP file the picker will read. The three byte caps, plus 4 MiB for local
 * headers and the central directory.
 */
export const MAX_ZIP_BYTES =
  MAX_ARCHIVE_BYTES +
  MAX_ATTACHMENT_MANIFEST_BYTES +
  MAX_ARCHIVE_ATTACHMENT_BYTES +
  4 * 1024 * 1024;
export const MAX_ARCHIVE_CONVERSATIONS = 10_000;
export const MAX_ARCHIVE_MESSAGES = 100_000;
export const MAX_ARCHIVE_PROJECTS = 2_000;
export const MAX_ARCHIVE_TAGS = 2_000;
export const MAX_ARCHIVE_CONVERSATION_TAGS = 20_000;
export const MAX_ARCHIVE_SAVED_ITEMS = 20_000;

export interface ArchiveLimits {
  maxArchiveBytes: number;
  maxConversations: number;
  maxMessages: number;
  maxProjects: number;
  maxTags: number;
  maxConversationTags: number;
  maxSavedItems: number;
  maxFieldChars: number;
  maxTextChars: number;
  maxUrlChars: number;
  maxBlocksPerMessage: number;
  maxSourceMetadataChars: number;
  maxWarnings: number;
}

export const DEFAULT_ARCHIVE_LIMITS: ArchiveLimits = {
  maxArchiveBytes: MAX_ARCHIVE_BYTES,
  maxConversations: MAX_ARCHIVE_CONVERSATIONS,
  maxMessages: MAX_ARCHIVE_MESSAGES,
  maxProjects: MAX_ARCHIVE_PROJECTS,
  maxTags: MAX_ARCHIVE_TAGS,
  maxConversationTags: MAX_ARCHIVE_CONVERSATION_TAGS,
  maxSavedItems: MAX_ARCHIVE_SAVED_ITEMS,
  maxFieldChars: MAX_FIELD_CHARS,
  maxTextChars: MAX_TEXT_CHARS,
  maxUrlChars: MAX_URL_CHARS,
  maxBlocksPerMessage: MAX_BLOCKS_PER_MESSAGE,
  maxSourceMetadataChars: MAX_SOURCE_METADATA_CHARS,
  maxWarnings: MAX_WARNINGS,
};
