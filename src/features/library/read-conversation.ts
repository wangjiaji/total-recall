import type { ArchiveRepositories } from '../../db/repositories.ts';
import { canonicalUrl } from '../../domain/source-key.ts';
import { visibleContentBlocks } from '../../domain/visible-content.ts';
import type { Message } from '../../domain/types.ts';
import {
  LibraryReadError,
  type LibraryAttachmentFile,
  type LibraryConversationDetail,
  type LibraryMessageView,
} from './library-sections.ts';
import { toSavedView } from './save-excerpt.ts';

export async function readConversation(
  repositories: Pick<
    ArchiveRepositories,
    'conversations' | 'messages' | 'savedItems' | 'attachments'
  >,
  id: string,
): Promise<LibraryConversationDetail> {
  try {
    const row = await repositories.conversations.get(id);
    if (!row) {
      throw new LibraryReadError('conversation-missing');
    }
    const [messages, savedItems, attachmentRows] = await Promise.all([
      repositories.messages.listByConversation(id),
      repositories.savedItems.listByConversation(id),
      repositories.attachments.listByConversation(id),
    ]);
    const sourceUrl = row.sourceUrl === undefined ? undefined : canonicalUrl(row.sourceUrl);
    const files = attachmentFiles(attachmentRows);
    const detail: LibraryConversationDetail = {
      id: row.id,
      messages: messages.map(toMessageView),
      savedItems: savedItems.map(toSavedView),
    };
    if (sourceUrl !== undefined) detail.sourceUrl = sourceUrl;
    if (files !== undefined) detail.files = files;
    return detail;
  } catch (error) {
    if (error instanceof LibraryReadError) throw error;
    throw new LibraryReadError('conversation-unavailable');
  }
}

function toMessageView(message: Message): LibraryMessageView {
  return {
    id: message.id,
    sequence: message.sequence,
    role: message.role,
    content: visibleContentBlocks(message.content),
    isPartial: message.isPartial === true,
  };
}

function attachmentFiles(
  rows: readonly {
    sha256: string;
    mediaType: string;
    byteSize: number;
    data: Blob;
  }[],
): Readonly<Record<string, LibraryAttachmentFile>> | undefined {
  if (rows.length === 0) return undefined;
  const files: Record<string, LibraryAttachmentFile> = {};
  for (const row of rows) {
    files[row.sha256] = { mediaType: row.mediaType, byteSize: row.byteSize, data: row.data };
  }
  return files;
}
