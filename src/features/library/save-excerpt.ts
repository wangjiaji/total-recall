import type { ArchiveRepositories, NewSavedItem } from '../../db/repositories.ts';
import { messagePlainText } from '../../domain/message-plain-text.ts';
import {
  exactTextForStorage,
  excerptOffsetsMatch,
  userNoteForStorage,
} from '../../domain/organization-fields.ts';
import type { SavedItem } from '../../domain/types.ts';
import { LibraryOrganizeError, type LibrarySavedItemView } from './library-sections.ts';
import { rethrowOrganize } from './organize-error.ts';

type SaveRepos = Pick<ArchiveRepositories, 'messages' | 'savedItems'>;

export async function saveMessage(
  repositories: SaveRepos,
  now: () => string,
  input: { conversationId: string; messageId: string; userNote?: string },
): Promise<LibrarySavedItemView> {
  const note = userNoteForStorage(input.userNote);
  if (!note.ok) throw new LibraryOrganizeError(note.code);
  try {
    const message = await repositories.messages.get(input.messageId);
    if (!message || message.conversationId !== input.conversationId) {
      throw new LibraryOrganizeError('saved-source-missing');
    }
    const exact = exactTextForStorage(messagePlainText(message.content));
    if (!exact.ok) throw new LibraryOrganizeError(exact.code);
    return await insertSaved(repositories, now, {
      kind: 'message',
      conversationId: input.conversationId,
      messageId: input.messageId,
      exactText: exact.exactText,
      ...(note.userNote !== undefined ? { userNote: note.userNote } : {}),
    });
  } catch (error) {
    rethrowOrganize(error);
  }
}

export async function saveExcerpt(
  repositories: SaveRepos,
  now: () => string,
  input: {
    conversationId: string;
    exactText: string;
    messageId?: string;
    startOffset?: number;
    endOffset?: number;
    userNote?: string;
  },
): Promise<LibrarySavedItemView> {
  const note = userNoteForStorage(input.userNote);
  if (!note.ok) throw new LibraryOrganizeError(note.code);
  const exact = exactTextForStorage(input.exactText);
  if (!exact.ok) throw new LibraryOrganizeError(exact.code);
  const hasMessage = input.messageId !== undefined;
  const hasStart = input.startOffset !== undefined;
  const hasEnd = input.endOffset !== undefined;
  if (hasStart !== hasEnd || hasMessage !== hasStart) {
    throw new LibraryOrganizeError('excerpt-offsets-invalid');
  }
  const messageId = input.messageId;
  const startOffset = input.startOffset;
  const endOffset = input.endOffset;
  try {
    if (messageId !== undefined && startOffset !== undefined && endOffset !== undefined) {
      const message = await repositories.messages.get(messageId);
      if (!message || message.conversationId !== input.conversationId) {
        throw new LibraryOrganizeError('saved-source-missing');
      }
      const offsets = excerptOffsetsMatch(
        messagePlainText(message.content),
        exact.exactText,
        startOffset,
        endOffset,
      );
      if (!offsets.ok) throw new LibraryOrganizeError(offsets.code);
    }
    return await insertSaved(repositories, now, {
      kind: 'excerpt',
      conversationId: input.conversationId,
      exactText: exact.exactText,
      ...(messageId !== undefined ? { messageId } : {}),
      ...(startOffset !== undefined ? { startOffset } : {}),
      ...(endOffset !== undefined ? { endOffset } : {}),
      ...(note.userNote !== undefined ? { userNote: note.userNote } : {}),
    });
  } catch (error) {
    rethrowOrganize(error);
  }
}

export async function deleteSavedItem(
  repositories: Pick<ArchiveRepositories, 'savedItems'>,
  id: string,
): Promise<void> {
  try {
    await repositories.savedItems.delete(id);
  } catch (error) {
    rethrowOrganize(error);
  }
}

async function insertSaved(
  repositories: SaveRepos,
  now: () => string,
  input: Omit<NewSavedItem, 'createdAt' | 'updatedAt'>,
): Promise<LibrarySavedItemView> {
  try {
    const timestamp = now();
    const created = await repositories.savedItems.createLinked({
      ...input,
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    if (created.status !== 'created') {
      throw new LibraryOrganizeError(
        created.status === 'conversation-missing' ? 'conversation-missing' : 'saved-source-missing',
      );
    }
    return toSavedView(created.item);
  } catch (error) {
    rethrowOrganize(error);
  }
}

export function toSavedView(item: SavedItem): LibrarySavedItemView {
  const view: LibrarySavedItemView = {
    id: item.id,
    kind: item.kind,
    exactText: item.exactText,
    createdAt: item.createdAt,
  };
  if (item.messageId !== undefined) view.messageId = item.messageId;
  if (item.startOffset !== undefined) view.startOffset = item.startOffset;
  if (item.endOffset !== undefined) view.endOffset = item.endOffset;
  if (item.userNote !== undefined) view.userNote = item.userNote;
  return view;
}
