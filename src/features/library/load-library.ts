import { openArchiveDatabase } from '../../db/database.ts';
import { createRepositories, type ArchiveRepositories } from '../../db/repositories.ts';
import { compareCodeUnit } from '../../domain/code-unit-order.ts';
import type { Conversation, Project } from '../../domain/types.ts';
import {
  assignTag,
  removeTag,
  deleteConversationForever,
  restoreConversation,
  setConversationArchived,
  setConversationPinned,
  setConversationProject,
  trashConversation,
} from './organize-conversation.ts';
import { createProject, deleteProject, listProjects, updateProject } from './projects.ts';
import { readConversation } from './read-conversation.ts';
import { renameConversation } from './rename-conversation.ts';
import { deleteSavedItem, saveExcerpt, saveMessage } from './save-excerpt.ts';
import { rethrowOrganize } from './organize-error.ts';
import { createTag, deleteTag, listTags, renameTag } from './tags.ts';
import { loadSearchCorpus } from './search-library.ts';
import {
  LibraryLoadError,
  LibraryReadError,
  LibraryRenameError,
  LibrarySearchError,
  type LibraryClient,
  type LibraryConversationSummary,
  type LibraryTagView,
} from './library-sections.ts';

type LibraryRepositories = Pick<
  ArchiveRepositories,
  | 'conversations'
  | 'messages'
  | 'projects'
  | 'tags'
  | 'conversationTags'
  | 'savedItems'
  | 'attachments'
>;

export async function loadLibraryConversations(
  repositories: Pick<
    ArchiveRepositories,
    'conversations' | 'projects' | 'tags' | 'conversationTags'
  >,
): Promise<LibraryConversationSummary[]> {
  const [conversations, projects, tags, joins] = await Promise.all([
    repositories.conversations.list(),
    repositories.projects.list(),
    repositories.tags.list(),
    repositories.conversationTags.list(),
  ]);
  const projectsById = new Map(projects.map((project) => [project.id, project]));
  const tagsById = new Map(tags.map((tag) => [tag.id, tag]));
  const tagsByConversation = new Map<string, LibraryTagView[]>();
  for (const join of joins) {
    const tag = tagsById.get(join.tagId);
    if (!tag) continue;
    const current = tagsByConversation.get(join.conversationId) ?? [];
    current.push({ id: tag.id, name: tag.name });
    tagsByConversation.set(join.conversationId, current);
  }
  for (const assigned of tagsByConversation.values()) {
    assigned.sort(
      (left, right) =>
        compareCodeUnit(
          tagsById.get(left.id)?.normalizedName ?? left.name,
          tagsById.get(right.id)?.normalizedName ?? right.name,
        ) || compareCodeUnit(left.id, right.id),
    );
  }
  return conversations.map((conversation) =>
    toSummary(conversation, projectsById, tagsByConversation.get(conversation.id) ?? []),
  );
}

export function createLibraryClient(
  getRepositories: () => LibraryRepositories = () => createRepositories(openArchiveDatabase()),
  now: () => string = () => new Date().toISOString(),
): LibraryClient {
  return {
    async listConversations() {
      try {
        return await loadLibraryConversations(getRepositories());
      } catch {
        throw new LibraryLoadError();
      }
    },
    async loadSearchCorpus() {
      try {
        return await loadSearchCorpus(getRepositories());
      } catch (error) {
        if (error instanceof LibrarySearchError) throw error;
        throw new LibrarySearchError();
      }
    },
    async listProjects() {
      try {
        return await listProjects(getRepositories());
      } catch {
        throw new LibraryLoadError();
      }
    },
    async listTags() {
      try {
        return await listTags(getRepositories());
      } catch {
        throw new LibraryLoadError();
      }
    },
    async readConversation(id) {
      try {
        return await readConversation(getRepositories(), id);
      } catch (error) {
        if (error instanceof LibraryReadError) throw error;
        throw new LibraryReadError('conversation-unavailable');
      }
    },
    async renameConversation(id, title) {
      try {
        return await renameConversation(getRepositories(), id, title);
      } catch (error) {
        if (error instanceof LibraryRenameError) throw error;
        throw new LibraryRenameError('rename-failed');
      }
    },
    createProject(input) {
      return organize(() => createProject(getRepositories(), now, input));
    },
    updateProject(id, input) {
      return organize(() => updateProject(getRepositories(), now, id, input));
    },
    deleteProject(id) {
      return organize(() => deleteProject(getRepositories(), id));
    },
    createTag(name) {
      return organize(() => createTag(getRepositories(), now, name));
    },
    renameTag(id, name) {
      return organize(() => renameTag(getRepositories(), id, name));
    },
    deleteTag(id) {
      return organize(() => deleteTag(getRepositories(), id));
    },
    setPinned(id, pinned) {
      return organize(() => setConversationPinned(getRepositories(), id, pinned));
    },
    setArchived(id, archived) {
      return organize(() => setConversationArchived(getRepositories(), id, archived));
    },
    setConversationProject(id, projectId) {
      return organize(() => setConversationProject(getRepositories(), id, projectId));
    },
    assignTag(id, name) {
      return organize(() => assignTag(getRepositories(), now, id, name));
    },
    removeTag(conversationId, tagId) {
      return organize(() => removeTag(getRepositories(), conversationId, tagId));
    },
    saveMessage(input) {
      return organize(() => saveMessage(getRepositories(), now, input));
    },
    saveExcerpt(input) {
      return organize(() => saveExcerpt(getRepositories(), now, input));
    },
    deleteSavedItem(id) {
      return organize(() => deleteSavedItem(getRepositories(), id));
    },
    trashConversation(id) {
      return organize(() => trashConversation(getRepositories(), id, now()));
    },
    restoreConversation(id) {
      return organize(() => restoreConversation(getRepositories(), id));
    },
    deleteConversationForever(id) {
      return organize(() => deleteConversationForever(getRepositories(), id));
    },
  };
}

async function organize<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    rethrowOrganize(error);
  }
}

function toSummary(
  conversation: Conversation,
  projectsById: ReadonlyMap<string, Project>,
  tags: readonly LibraryTagView[],
): LibraryConversationSummary {
  const summary: LibraryConversationSummary = {
    id: conversation.id,
    title: conversation.title,
    sourceProvider: conversation.sourceProvider,
    lastCapturedAt: conversation.lastCapturedAt,
    messageCount: conversation.messageCount,
    pinned: conversation.pinned,
    archived: conversation.archived,
    tags,
  };
  if (conversation.trashedAt !== undefined) summary.trashedAt = conversation.trashedAt;
  const project = conversation.projectId ? projectsById.get(conversation.projectId) : undefined;
  if (project) {
    summary.projectId = project.id;
    summary.projectName = project.name;
  }
  return summary;
}
