import type { ArchiveRepositories } from '../../db/repositories.ts';
import { normalizeConversationTitle } from '../../domain/conversation-title.ts';
import { LibraryRenameError } from './library-sections.ts';

export async function renameConversation(
  repositories: Pick<ArchiveRepositories, 'conversations'>,
  id: string,
  title: string,
): Promise<{ title: string }> {
  const normalized = normalizeConversationTitle(title);
  if (!normalized.ok) {
    throw new LibraryRenameError('title-too-long');
  }

  let updated: Awaited<ReturnType<ArchiveRepositories['conversations']['setTitle']>>;
  try {
    updated = await repositories.conversations.setTitle(id, normalized.title);
  } catch (error) {
    if (error instanceof LibraryRenameError) throw error;
    throw new LibraryRenameError('rename-failed');
  }
  if (updated === undefined) {
    throw new LibraryRenameError('conversation-missing');
  }
  return { title: normalized.title };
}
