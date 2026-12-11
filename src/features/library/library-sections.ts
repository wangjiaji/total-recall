import { compareCodeUnit } from '../../domain/code-unit-order.ts';
import { isRecent, RECENT_WINDOW_MS } from '../../domain/recent.ts';
import type {
  ContentBlock,
  MessageRole,
  SavedItemKind,
  SourceProvider,
} from '../../domain/types.ts';
import type { SearchDocument } from '../../search/index.ts';

export { isRecent, RECENT_WINDOW_MS };

export interface LibraryTagView {
  id: string;
  name: string;
}

export interface LibraryConversationSummary {
  id: string;
  title: string;
  sourceProvider: SourceProvider;
  lastCapturedAt: string;
  messageCount: number;
  pinned: boolean;
  archived: boolean;
  trashedAt?: string;
  projectId?: string;
  projectName?: string;
  tags: readonly LibraryTagView[];
}

export const LIBRARY_SECTIONS = [
  'all',
  'recent',
  'pinned',
  'projects',
  'tags',
  'trash',
  'import-export',
  'settings',
] as const;

export type LibrarySection = (typeof LIBRARY_SECTIONS)[number];

export interface LibrarySectionSelection {
  projectId?: string;
  tagId?: string;
}

export function conversationsForSection(
  summaries: readonly LibraryConversationSummary[],
  section: LibrarySection,
  nowMs: number,
  selection: LibrarySectionSelection = {},
): readonly LibraryConversationSummary[] {
  const library = summaries.filter((summary) => summary.trashedAt === undefined);
  switch (section) {
    case 'all':
      return library;
    case 'recent':
      return library.filter((summary) => isRecent(summary.lastCapturedAt, nowMs));
    case 'pinned':
      return library.filter((summary) => summary.pinned);
    case 'projects':
      return selection.projectId === undefined
        ? []
        : library.filter((summary) => summary.projectId === selection.projectId);
    case 'tags':
      return selection.tagId === undefined
        ? []
        : library.filter((summary) => summary.tags.some((tag) => tag.id === selection.tagId));
    case 'trash':
      return summaries
        .filter((summary) => summary.trashedAt !== undefined)
        .sort(
          (left, right) =>
            compareCodeUnit(right.trashedAt ?? '', left.trashedAt ?? '') ||
            compareCodeUnit(left.id, right.id),
        );
    case 'import-export':
    case 'settings':
      return [];
  }
}

export class LibrarySearchError extends Error {
  readonly code: 'search-unavailable';

  constructor() {
    super('Could not prepare search.');
    this.name = 'LibrarySearchError';
    this.code = 'search-unavailable';
  }
}

export class LibraryLoadError extends Error {
  readonly code: 'library-unavailable';

  constructor() {
    super('Could not load the library.');
    this.name = 'LibraryLoadError';
    this.code = 'library-unavailable';
  }
}

export interface LibraryAttachmentFile {
  mediaType: string;
  byteSize: number;
  data: Blob;
}

export interface LibraryMessageView {
  id: string;
  sequence: number;
  role: MessageRole;
  content: ContentBlock[];
  isPartial: boolean;
}

export interface LibraryConversationDetail {
  id: string;
  sourceUrl?: string;
  messages: readonly LibraryMessageView[];
  savedItems: readonly LibrarySavedItemView[];
  files?: Readonly<Record<string, LibraryAttachmentFile>>;
}

export interface LibrarySavedItemView {
  id: string;
  kind: SavedItemKind;
  exactText: string;
  createdAt: string;
  messageId?: string;
  startOffset?: number;
  endOffset?: number;
  userNote?: string;
}

export interface LibraryProjectView {
  id: string;
  name: string;
  description?: string;
}

export class LibraryReadError extends Error {
  readonly code: 'conversation-missing' | 'conversation-unavailable';

  constructor(code: 'conversation-missing' | 'conversation-unavailable') {
    super(readErrorMessage(code));
    this.name = 'LibraryReadError';
    this.code = code;
  }
}

export class LibraryRenameError extends Error {
  readonly code: 'conversation-missing' | 'title-too-long' | 'rename-failed';

  constructor(code: 'conversation-missing' | 'title-too-long' | 'rename-failed') {
    super(renameErrorMessage(code));
    this.name = 'LibraryRenameError';
    this.code = code;
  }
}

export const ORGANIZE_CODES = [
  'project-missing',
  'project-name-empty',
  'project-name-too-long',
  'description-too-long',
  'tag-name-empty',
  'tag-name-too-long',
  'tag-name-taken',
  'tag-missing',
  'tag-already-assigned',
  'conversation-missing',
  'conversation-not-in-trash',
  'excerpt-empty',
  'excerpt-too-long',
  'note-too-long',
  'excerpt-offsets-invalid',
  'saved-source-missing',
  'organize-failed',
] as const;

export type OrganizeCode = (typeof ORGANIZE_CODES)[number];

export class LibraryOrganizeError extends Error {
  readonly code: OrganizeCode;

  constructor(code: OrganizeCode) {
    super(organizeErrorMessage(code));
    this.name = 'LibraryOrganizeError';
    this.code = code;
  }
}

export interface LibraryClient {
  listConversations(): Promise<LibraryConversationSummary[]>;
  loadSearchCorpus(): Promise<SearchDocument[]>;
  listProjects(): Promise<LibraryProjectView[]>;
  listTags(): Promise<LibraryTagView[]>;
  readConversation(id: string): Promise<LibraryConversationDetail>;
  renameConversation(id: string, title: string): Promise<{ title: string }>;
  createProject(input: { name: string; description?: string }): Promise<LibraryProjectView>;
  updateProject(
    id: string,
    input: { name: string; description?: string },
  ): Promise<LibraryProjectView>;
  deleteProject(id: string): Promise<void>;
  createTag(name: string): Promise<LibraryTagView>;
  renameTag(id: string, name: string): Promise<LibraryTagView>;
  deleteTag(id: string): Promise<void>;
  setPinned(id: string, pinned: boolean): Promise<{ pinned: boolean }>;
  setArchived(id: string, archived: boolean): Promise<{ archived: boolean }>;
  setConversationProject(
    id: string,
    projectId: string | undefined,
  ): Promise<{ projectId?: string }>;
  assignTag(id: string, name: string): Promise<LibraryTagView>;
  removeTag(conversationId: string, tagId: string): Promise<void>;
  saveMessage(input: {
    conversationId: string;
    messageId: string;
    userNote?: string;
  }): Promise<LibrarySavedItemView>;
  saveExcerpt(input: {
    conversationId: string;
    exactText: string;
    messageId?: string;
    startOffset?: number;
    endOffset?: number;
    userNote?: string;
  }): Promise<LibrarySavedItemView>;
  deleteSavedItem(id: string): Promise<void>;
  trashConversation(id: string): Promise<{ trashedAt: string }>;
  restoreConversation(id: string): Promise<void>;
  deleteConversationForever(id: string): Promise<void>;
}

function readErrorMessage(code: LibraryReadError['code']): string {
  switch (code) {
    case 'conversation-missing':
      return 'This conversation is no longer available.';
    case 'conversation-unavailable':
      return 'Could not load this conversation.';
  }
}

function renameErrorMessage(code: LibraryRenameError['code']): string {
  switch (code) {
    case 'conversation-missing':
      return 'This conversation is no longer available.';
    case 'title-too-long':
      return 'Title must be 2048 characters or fewer.';
    case 'rename-failed':
      return 'Could not save the title.';
  }
}

function organizeErrorMessage(code: OrganizeCode): string {
  switch (code) {
    case 'project-missing':
      return 'That project is no longer available.';
    case 'project-name-empty':
      return 'Project name is empty.';
    case 'project-name-too-long':
      return 'Project name must be 2048 characters or fewer.';
    case 'description-too-long':
      return 'Description must be 200000 characters or fewer.';
    case 'tag-name-empty':
      return 'Tag name is empty.';
    case 'tag-name-too-long':
      return 'Tag name must be 2048 characters or fewer.';
    case 'tag-name-taken':
      return 'A tag with this name already exists.';
    case 'tag-missing':
      return 'That tag is no longer available.';
    case 'tag-already-assigned':
      return 'This tag is already on the conversation.';
    case 'conversation-missing':
      return 'This conversation is no longer available.';
    case 'conversation-not-in-trash':
      return 'This conversation is no longer in Trash.';
    case 'excerpt-empty':
      return 'The excerpt is empty.';
    case 'excerpt-too-long':
      return 'The excerpt must be 200000 characters or fewer.';
    case 'note-too-long':
      return 'The note must be 200000 characters or fewer.';
    case 'excerpt-offsets-invalid':
      return 'The selection does not match the message.';
    case 'saved-source-missing':
      return 'The source message is no longer available.';
    case 'organize-failed':
      return 'Could not save that change.';
  }
}
