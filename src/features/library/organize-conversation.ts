import type { ArchiveRepositories } from '../../db/repositories.ts';
import { tagNameForStorage } from '../../domain/tag-name.ts';
import { LibraryOrganizeError, type LibraryTagView } from './library-sections.ts';
import { rethrowOrganize } from './organize-error.ts';

type OrganizeRepos = Pick<ArchiveRepositories, 'conversationTags'>;

export async function setConversationPinned(
  repositories: Pick<ArchiveRepositories, 'conversations'>,
  id: string,
  pinned: boolean,
): Promise<{ pinned: boolean }> {
  try {
    const updated = await repositories.conversations.setPinned(id, pinned);
    if (updated === undefined) throw new LibraryOrganizeError('conversation-missing');
    return { pinned: updated.pinned };
  } catch (error) {
    rethrowOrganize(error);
  }
}

export async function setConversationArchived(
  repositories: Pick<ArchiveRepositories, 'conversations'>,
  id: string,
  archived: boolean,
): Promise<{ archived: boolean }> {
  try {
    const updated = await repositories.conversations.setArchived(id, archived);
    if (updated === undefined) throw new LibraryOrganizeError('conversation-missing');
    return { archived: updated.archived };
  } catch (error) {
    rethrowOrganize(error);
  }
}

export async function trashConversation(
  repositories: Pick<ArchiveRepositories, 'conversations'>,
  id: string,
  trashedAt: string,
): Promise<{ trashedAt: string }> {
  try {
    const updated = await repositories.conversations.trash(id, trashedAt);
    if (updated?.trashedAt === undefined) throw new LibraryOrganizeError('conversation-missing');
    return { trashedAt: updated.trashedAt };
  } catch (error) {
    rethrowOrganize(error);
  }
}

export async function restoreConversation(
  repositories: Pick<ArchiveRepositories, 'conversations'>,
  id: string,
): Promise<void> {
  try {
    const updated = await repositories.conversations.restore(id);
    if (updated === undefined) throw new LibraryOrganizeError('conversation-missing');
  } catch (error) {
    rethrowOrganize(error);
  }
}

export async function deleteConversationForever(
  repositories: Pick<ArchiveRepositories, 'conversations'>,
  id: string,
): Promise<void> {
  try {
    const result = await repositories.conversations.deleteTrashed(id);
    if (result === 'missing') throw new LibraryOrganizeError('conversation-missing');
    if (result === 'not-in-trash') throw new LibraryOrganizeError('conversation-not-in-trash');
  } catch (error) {
    rethrowOrganize(error);
  }
}

export async function setConversationProject(
  repositories: Pick<ArchiveRepositories, 'conversations'>,
  id: string,
  projectId: string | undefined,
): Promise<{ projectId?: string }> {
  try {
    const updated = await repositories.conversations.setProject(id, projectId);
    if (updated === undefined) throw new LibraryOrganizeError('conversation-missing');
    return updated.projectId === undefined ? {} : { projectId: updated.projectId };
  } catch (error) {
    rethrowOrganize(error);
  }
}

export async function assignTag(
  repositories: OrganizeRepos,
  now: () => string,
  conversationId: string,
  name: string,
): Promise<LibraryTagView> {
  const parsed = tagNameForStorage(name.trim());
  if (!parsed.ok) throw new LibraryOrganizeError(parsed.code);
  try {
    const result = await repositories.conversationTags.assignByName(
      conversationId,
      parsed.name,
      now(),
    );
    switch (result.status) {
      case 'assigned':
        return { id: result.tag.id, name: result.tag.name };
      case 'already-assigned':
        throw new LibraryOrganizeError('tag-already-assigned');
      case 'conversation-missing':
        throw new LibraryOrganizeError('conversation-missing');
      case 'tag-name-empty':
        throw new LibraryOrganizeError('tag-name-empty');
      case 'tag-name-too-long':
        throw new LibraryOrganizeError('tag-name-too-long');
    }
  } catch (error) {
    rethrowOrganize(error);
  }
}

export async function removeTag(
  repositories: Pick<ArchiveRepositories, 'conversationTags'>,
  conversationId: string,
  tagId: string,
): Promise<void> {
  try {
    await repositories.conversationTags.remove(conversationId, tagId);
  } catch (error) {
    rethrowOrganize(error);
  }
}
