import type { Conversation, ConversationTag, Message, Project, Tag } from '../domain/types.ts';
import type { SearchDocument } from './index.ts';

export function toSearchDocuments(input: {
  conversations: readonly Conversation[];
  messages: readonly Message[];
  projects: readonly Project[];
  tags: readonly Tag[];
  conversationTags: readonly ConversationTag[];
}): SearchDocument[] {
  const visible = input.conversations.filter(
    (conversation) => conversation.trashedAt === undefined,
  );
  const conversationIds = new Set(visible.map((conversation) => conversation.id));
  const projectsById = new Map(input.projects.map((project) => [project.id, project]));
  const tagsById = new Map(input.tags.map((tag) => [tag.id, tag]));
  const tagsByConversation = new Map<string, { id: string; name: string }[]>();
  for (const join of input.conversationTags) {
    if (!conversationIds.has(join.conversationId)) continue;
    const tag = tagsById.get(join.tagId);
    if (!tag) continue;
    const assigned = tagsByConversation.get(join.conversationId) ?? [];
    assigned.push({ id: tag.id, name: tag.name });
    tagsByConversation.set(join.conversationId, assigned);
  }

  const documents: SearchDocument[] = [];
  for (const conversation of visible) {
    const tagNames = tagsByConversation.get(conversation.id) ?? [];
    const project =
      conversation.projectId === undefined ? undefined : projectsById.get(conversation.projectId);
    if (project) {
      documents.push({
        kind: 'conversation',
        id: conversation.id,
        title: conversation.title,
        projectName: project.name,
        tagNames,
      });
    } else {
      documents.push({
        kind: 'conversation',
        id: conversation.id,
        title: conversation.title,
        tagNames,
      });
    }
  }
  for (const message of input.messages) {
    if (!conversationIds.has(message.conversationId)) continue;
    documents.push({
      kind: 'message',
      id: message.id,
      conversationId: message.conversationId,
      role: message.role,
      sequence: message.sequence,
      normalizedText: message.normalizedText,
    });
  }
  return documents;
}
