import type { ArchiveRepositories } from '../../db/repositories.ts';
import { toSearchDocuments } from '../../search/corpus.ts';
import type { SearchDocument } from '../../search/index.ts';

export async function loadSearchCorpus(
  repositories: Pick<
    ArchiveRepositories,
    'conversations' | 'messages' | 'projects' | 'tags' | 'conversationTags'
  >,
): Promise<SearchDocument[]> {
  const [conversations, messages, projects, tags, conversationTags] = await Promise.all([
    repositories.conversations.list(),
    repositories.messages.list(),
    repositories.projects.list(),
    repositories.tags.list(),
    repositories.conversationTags.list(),
  ]);
  return toSearchDocuments({ conversations, messages, projects, tags, conversationTags });
}
