import { CAPTURE_PROVIDERS, type CaptureProvider } from '../capture/provider-page.ts';
import { compareCodeUnit } from '../domain/code-unit-order.ts';
import {
  descriptionForRepository,
  projectFieldsForStorage,
} from '../domain/organization-fields.ts';
import { tagNameForStorage } from '../domain/tag-name.ts';
import {
  clampPreviewBottomHeight,
  clampPreviewFloatHeight,
  clampPreviewFloatWidth,
  clampPreviewFontSize,
  clampPreviewSideWidth,
  createDefaultSettings,
  isMathPreviewDock,
  type Attachment,
  type Conversation,
  type ConversationTag,
  type ImportJob,
  type MathPreviewLayout,
  type MathPreviewStyle,
  type Message,
  type Project,
  type SavedItem,
  type Settings,
  type Tag,
} from '../domain/types.ts';
import type { ArchiveDatabase } from './database.ts';
import { ArchiveError } from './errors.ts';
import { runArchiveTransaction } from './transaction.ts';

const CAPTURE_PROVIDER_SET = new Set<string>(CAPTURE_PROVIDERS);

export type NewConversation = Omit<Conversation, 'id'> & { id?: string };
export type NewMessage = Omit<Message, 'id'> & { id?: string };
export type NewProject = Omit<Project, 'id'> & { id?: string };
export type NewTag = Omit<Tag, 'id' | 'normalizedName'> & { id?: string };
export type NewConversationTag = Omit<ConversationTag, 'id'> & { id?: string };
export type NewSavedItem = Omit<SavedItem, 'id'> & { id?: string };
export type NewImportJob = Omit<ImportJob, 'id'> & { id?: string };
export type NewAttachment = Omit<Attachment, 'id'> & { id?: string };

export interface ConversationRepository {
  create(input: NewConversation): Promise<Conversation>;
  get(id: string): Promise<Conversation | undefined>;
  findBySourceKey(sourceKey: string): Promise<Conversation | undefined>;
  list(): Promise<Conversation[]>;
  put(conversation: Conversation): Promise<void>;
  delete(id: string): Promise<void>;
  /** Sets only `title` in one archive transaction. Resolves `undefined` when the row is missing. */
  setTitle(id: string, title: string): Promise<Conversation | undefined>;
  /** Sets only `pinned`. Resolves `undefined` when the row is missing. */
  setPinned(id: string, pinned: boolean): Promise<Conversation | undefined>;
  /** Sets only `archived`. Resolves `undefined` when the row is missing. */
  setArchived(id: string, archived: boolean): Promise<Conversation | undefined>;
  /**
   * Sets only `trashedAt`. A chat already in Trash keeps its first timestamp.
   * Resolves `undefined` when the row is missing.
   */
  trash(id: string, trashedAt: string): Promise<Conversation | undefined>;
  /**
   * Removes `trashedAt`. A chat that is not in Trash is returned unchanged.
   * Resolves `undefined` when the row is missing.
   */
  restore(id: string): Promise<Conversation | undefined>;
  /**
   * Deletes a trashed chat and its messages, tag joins, saved items, and
   * attachments. Projects and tag records stay. Writes nothing unless the
   * row is in Trash in the same transaction.
   */
  deleteTrashed(id: string): Promise<'deleted' | 'missing' | 'not-in-trash'>;
  /**
   * Sets only `projectId`. Resolves `undefined` when the conversation is missing.
   * Throws `project-missing` when the project id is set and that project is gone.
   */
  setProject(id: string, projectId: string | undefined): Promise<Conversation | undefined>;
}

export interface MessageRepository {
  create(input: NewMessage): Promise<Message>;
  get(id: string): Promise<Message | undefined>;
  listByConversation(conversationId: string): Promise<Message[]>;
  /** Every message, ordered by `conversationId` then `sequence`. */
  list(): Promise<Message[]>;
  put(message: Message): Promise<void>;
}

export interface ProjectUpdate {
  name: string;
  description: string | undefined;
  updatedAt: string;
}

export interface ProjectRepository {
  create(input: NewProject): Promise<Project>;
  get(id: string): Promise<Project | undefined>;
  list(): Promise<Project[]>;
  /** Resolves `undefined` when the project is missing. Throws before writing on an invalid name or description. */
  update(id: string, input: ProjectUpdate): Promise<Project | undefined>;
  delete(id: string): Promise<void>;
}

export interface TagRepository {
  create(input: NewTag): Promise<Tag>;
  get(id: string): Promise<Tag | undefined>;
  list(): Promise<Tag[]>;
  /** Resolves `undefined` when the tag is missing. */
  rename(id: string, name: string): Promise<Tag | undefined>;
  delete(id: string): Promise<void>;
}

export type AssignTagByNameResult =
  | {
      status: 'tag-name-empty' | 'tag-name-too-long' | 'conversation-missing' | 'already-assigned';
    }
  | { status: 'assigned'; tag: Tag; join: ConversationTag };

export interface ConversationTagRepository {
  create(input: NewConversationTag): Promise<ConversationTag>;
  get(id: string): Promise<ConversationTag | undefined>;
  list(): Promise<ConversationTag[]>;
  remove(conversationId: string, tagId: string): Promise<void>;
  assignByName(
    conversationId: string,
    name: string,
    createdAt: string,
  ): Promise<AssignTagByNameResult>;
}

export type CreateLinkedSavedItemResult =
  { status: 'conversation-missing' | 'source-missing' } | { status: 'created'; item: SavedItem };

export interface SavedItemRepository {
  create(input: NewSavedItem): Promise<SavedItem>;
  createLinked(input: NewSavedItem): Promise<CreateLinkedSavedItemResult>;
  get(id: string): Promise<SavedItem | undefined>;
  listByConversation(conversationId: string): Promise<SavedItem[]>;
  delete(id: string): Promise<void>;
}

export interface ImportJobRepository {
  create(input: NewImportJob): Promise<ImportJob>;
  get(id: string): Promise<ImportJob | undefined>;
  update(job: ImportJob): Promise<void>;
}

export interface SettingsRepository {
  get(): Promise<Settings>;
  /**
   * Sets one capture provider's `enabled` flag. `autoCapture` and the other
   * providers stay as they are. DeepSeek and any other name are rejected
   * before the settings row is read or written.
   */
  setProviderEnabled(
    provider: CaptureProvider,
    enabled: boolean,
    updatedAt: string,
  ): Promise<Settings>;
  /**
   * Sets one capture provider's `autoCapture` flag. `enabled` and the other
   * providers stay as they are. DeepSeek and any other name are rejected
   * before the settings row is read or written.
   */
  setProviderAutoCapture(
    provider: CaptureProvider,
    autoCapture: boolean,
    updatedAt: string,
  ): Promise<Settings>;
  /**
   * Sets one capture provider's `mathPreview` flag. `enabled`, `autoCapture`,
   * and the other providers stay as they are. DeepSeek and any other name are
   * rejected before the settings row is read or written.
   */
  setProviderMathPreview(
    provider: CaptureProvider,
    mathPreview: boolean,
    updatedAt: string,
  ): Promise<Settings>;
  /**
   * Merges the global math preview style. Provider flags stay as they are.
   * Throws before the settings row is read or written when the patch is empty,
   * `fontSizePx` is not a finite number, or `glass` is not a boolean.
   */
  setMathPreviewStyle(patch: Partial<MathPreviewStyle>, updatedAt: string): Promise<Settings>;
  /**
   * Merges the global math preview layout. Provider flags and
   * `mathPreviewStyle` stay as they are. Throws before the settings row is
   * read or written when the patch is empty, a value has the wrong type, a
   * number is not finite, or the float pair is only half set.
   */
  setMathPreviewLayout(patch: Partial<MathPreviewLayout>, updatedAt: string): Promise<Settings>;
}

export type AttachmentPutResult =
  { status: 'stored'; attachment: Attachment } | { status: 'skipped' };

export interface AttachmentRepository {
  /**
   * Stores bytes for one conversation. A second call with the same
   * conversation and sha256 returns the existing row and writes nothing.
   * A missing conversation, or one in Trash, writes nothing and is skipped.
   */
  put(input: NewAttachment): Promise<AttachmentPutResult>;
  listByConversation(conversationId: string): Promise<Attachment[]>;
}

export interface ArchiveRepositories {
  conversations: ConversationRepository;
  messages: MessageRepository;
  projects: ProjectRepository;
  tags: TagRepository;
  conversationTags: ConversationTagRepository;
  savedItems: SavedItemRepository;
  importJobs: ImportJobRepository;
  settings: SettingsRepository;
  attachments: AttachmentRepository;
}

export function createRepositories(db: ArchiveDatabase): ArchiveRepositories {
  return {
    conversations: {
      async create(input) {
        const conversation = conversationFromInput(input);
        await runArchiveTransaction(db, async () => {
          await db.conversations.add(conversation);
        });
        return conversation;
      },
      async get(id) {
        return db.conversations.get(id);
      },
      async findBySourceKey(sourceKey) {
        return db.conversations.where('sourceKey').equals(sourceKey).first();
      },
      async list() {
        return db.conversations.orderBy('lastCapturedAt').reverse().toArray();
      },
      async put(conversation) {
        await runArchiveTransaction(db, async () => {
          const current = await db.conversations.get(conversation.id);
          // Capture reads the row, then writes it back. Trash can land in
          // between. Ignore that write so the chat stays in Trash, unchanged.
          if (current?.trashedAt !== undefined && conversation.trashedAt === undefined) return;
          await db.conversations.put(conversation);
        });
      },
      async delete(id) {
        await runArchiveTransaction(db, async () => {
          await db.messages.where('conversationId').equals(id).delete();
          await db.conversationTags.where('conversationId').equals(id).delete();
          await db.savedItems.where('conversationId').equals(id).delete();
          await db.attachments.where('conversationId').equals(id).delete();
          await db.conversations.delete(id);
        });
      },
      async setTitle(id, title) {
        return runArchiveTransaction(db, async () => {
          const row = await db.conversations.get(id);
          if (!row) return undefined;
          if (row.title === title) return row;
          const next: Conversation = { ...row, title };
          await db.conversations.put(next);
          return next;
        });
      },
      async setPinned(id, pinned) {
        return setConversationFlag(db, id, 'pinned', pinned);
      },
      async setArchived(id, archived) {
        return setConversationFlag(db, id, 'archived', archived);
      },
      async trash(id, trashedAt) {
        return runArchiveTransaction(db, async () => {
          const row = await db.conversations.get(id);
          if (!row) return undefined;
          if (row.trashedAt !== undefined) return row;
          const next: Conversation = { ...row, trashedAt };
          await db.conversations.put(next);
          return next;
        });
      },
      async restore(id) {
        return runArchiveTransaction(db, async () => {
          const row = await db.conversations.get(id);
          if (!row) return undefined;
          if (row.trashedAt === undefined) return row;
          const next: Conversation = { ...row };
          delete next.trashedAt;
          await db.conversations.put(next);
          return next;
        });
      },
      async deleteTrashed(id) {
        return runArchiveTransaction(db, async () => {
          const row = await db.conversations.get(id);
          if (!row) return 'missing' as const;
          if (row.trashedAt === undefined) return 'not-in-trash' as const;
          await db.messages.where('conversationId').equals(id).delete();
          await db.conversationTags.where('conversationId').equals(id).delete();
          await db.savedItems.where('conversationId').equals(id).delete();
          await db.attachments.where('conversationId').equals(id).delete();
          await db.conversations.delete(id);
          return 'deleted' as const;
        });
      },
      async setProject(id, projectId) {
        const outcome = await runArchiveTransaction(db, async () => {
          const row = await db.conversations.get(id);
          if (!row) return { status: 'missing-conversation' as const };
          if (projectId !== undefined && (await db.projects.get(projectId)) === undefined) {
            return { status: 'missing-project' as const };
          }
          if (row.projectId === projectId) return { status: 'kept' as const, row };
          const next: Conversation = { ...row };
          if (projectId === undefined) delete next.projectId;
          else next.projectId = projectId;
          await db.conversations.put(next);
          return { status: 'updated' as const, row: next };
        });
        if (outcome.status === 'missing-project') {
          throw new ArchiveError('project-missing', 'That project is no longer available.');
        }
        if (outcome.status === 'missing-conversation') return undefined;
        return outcome.row;
      },
    },
    messages: {
      async create(input) {
        const message = messageFromInput(input);
        await runArchiveTransaction(db, async () => {
          await db.messages.add(message);
        });
        return message;
      },
      async get(id) {
        return db.messages.get(id);
      },
      async listByConversation(conversationId) {
        return db.messages.where('conversationId').equals(conversationId).sortBy('sequence');
      },
      async list() {
        return db.messages.orderBy('[conversationId+sequence]').toArray();
      },
      async put(message) {
        await runArchiveTransaction(db, async () => {
          await db.messages.put(message);
        });
      },
    },
    projects: {
      async create(input) {
        const project = projectFromInput(input);
        await runArchiveTransaction(db, async () => {
          await db.projects.add(project);
        });
        return project;
      },
      async get(id) {
        return db.projects.get(id);
      },
      async list() {
        const rows = await db.projects.toArray();
        return rows.sort(
          (left, right) =>
            compareCodeUnit(left.name, right.name) || compareCodeUnit(left.id, right.id),
        );
      },
      async update(id, input) {
        const fields = projectFieldsForStorage({
          name: input.name,
          description: undefined,
        });
        if (!fields.ok) {
          throw new ArchiveError(fields.code, projectFieldMessage(fields.code));
        }
        const description = descriptionForRepository(input.description);
        if (!description.ok) {
          throw new ArchiveError(description.code, projectFieldMessage(description.code));
        }
        return runArchiveTransaction(db, async () => {
          const row = await db.projects.get(id);
          if (!row) return undefined;
          const next: Project = {
            id: row.id,
            name: fields.name,
            createdAt: row.createdAt,
            updatedAt: input.updatedAt,
          };
          if (description.description !== undefined) next.description = description.description;
          await db.projects.put(next);
          return next;
        });
      },
      async delete(id) {
        await runArchiveTransaction(db, async () => {
          const conversations = await db.conversations.where('projectId').equals(id).toArray();
          for (const conversation of conversations) {
            const next: Conversation = { ...conversation };
            delete next.projectId;
            await db.conversations.put(next);
          }
          await db.projects.delete(id);
        });
      },
    },
    tags: {
      async create(input) {
        const parsed = tagNameForStorage(input.name);
        if (!parsed.ok) {
          throw new ArchiveError(parsed.code, tagNameMessage(parsed.code));
        }
        const tag = tagFromInput({ ...input, name: parsed.name }, parsed.normalizedName);
        // Throwing inside a nested Dexie transaction aborts the caller's outer transaction,
        // so the typed error is raised only after the nested scope resolves.
        const outcome = await runArchiveTransaction(db, async () => {
          const existing = await db.tags
            .where('normalizedName')
            .equals(parsed.normalizedName)
            .first();
          if (existing) {
            return 'taken' as const;
          }
          await db.tags.add(tag);
          return 'created' as const;
        });
        if (outcome === 'taken') {
          throw new ArchiveError('tag-name-taken', 'A tag with this name already exists.');
        }
        return tag;
      },
      async get(id) {
        return db.tags.get(id);
      },
      async list() {
        const rows = await db.tags.toArray();
        return rows.sort(
          (left, right) =>
            compareCodeUnit(left.normalizedName, right.normalizedName) ||
            compareCodeUnit(left.id, right.id),
        );
      },
      async rename(id, name) {
        const parsed = tagNameForStorage(name);
        if (!parsed.ok) {
          throw new ArchiveError(parsed.code, tagNameMessage(parsed.code));
        }
        const outcome = await runArchiveTransaction(db, async () => {
          const row = await db.tags.get(id);
          if (!row) return { status: 'missing' as const };
          const existing = await db.tags
            .where('normalizedName')
            .equals(parsed.normalizedName)
            .first();
          if (existing && existing.id !== id) return { status: 'taken' as const };
          const next: Tag = {
            id: row.id,
            name: parsed.name,
            normalizedName: parsed.normalizedName,
            createdAt: row.createdAt,
          };
          if (row.colorToken !== undefined) next.colorToken = row.colorToken;
          await db.tags.put(next);
          return { status: 'renamed' as const, tag: next };
        });
        if (outcome.status === 'taken') {
          throw new ArchiveError('tag-name-taken', 'A tag with this name already exists.');
        }
        if (outcome.status === 'missing') return undefined;
        return outcome.tag;
      },
      async delete(id) {
        await runArchiveTransaction(db, async () => {
          await db.conversationTags.where('tagId').equals(id).delete();
          await db.tags.delete(id);
        });
      },
    },
    conversationTags: {
      async create(input) {
        const join = conversationTagFromInput(input);
        const outcome = await runArchiveTransaction(db, async () => {
          const existing = await db.conversationTags
            .where('[conversationId+tagId]')
            .equals([input.conversationId, input.tagId])
            .first();
          if (existing) {
            return 'exists' as const;
          }
          await db.conversationTags.add(join);
          return 'created' as const;
        });
        if (outcome === 'exists') {
          throw new ArchiveError(
            'conversation-tag-exists',
            'This tag is already assigned to the conversation.',
          );
        }
        return join;
      },
      async get(id) {
        return db.conversationTags.get(id);
      },
      async list() {
        return db.conversationTags.toArray();
      },
      async remove(conversationId, tagId) {
        await runArchiveTransaction(db, async () => {
          await db.conversationTags
            .where('[conversationId+tagId]')
            .equals([conversationId, tagId])
            .delete();
        });
      },
      async assignByName(conversationId, name, createdAt) {
        const parsed = tagNameForStorage(name);
        if (!parsed.ok) return { status: parsed.code };
        return runArchiveTransaction(db, async () => {
          const conversation = await db.conversations.get(conversationId);
          if (!conversation) return { status: 'conversation-missing' as const };
          const found = await db.tags.where('normalizedName').equals(parsed.normalizedName).first();
          const tag =
            found ?? tagFromInput({ name: parsed.name, createdAt }, parsed.normalizedName);
          if (!found) await db.tags.add(tag);
          const existing = await db.conversationTags
            .where('[conversationId+tagId]')
            .equals([conversationId, tag.id])
            .first();
          if (existing) return { status: 'already-assigned' as const };
          const join = conversationTagFromInput({ conversationId, tagId: tag.id });
          await db.conversationTags.add(join);
          return { status: 'assigned' as const, tag, join };
        });
      },
    },
    savedItems: {
      async create(input) {
        const saved = savedItemFromInput(input);
        await runArchiveTransaction(db, async () => {
          await db.savedItems.add(saved);
        });
        return saved;
      },
      async createLinked(input) {
        const saved = savedItemFromInput(input);
        return runArchiveTransaction(db, async () => {
          const conversation = await db.conversations.get(saved.conversationId);
          if (!conversation) return { status: 'conversation-missing' as const };
          if (saved.messageId !== undefined) {
            const message = await db.messages.get(saved.messageId);
            if (!message || message.conversationId !== saved.conversationId) {
              return { status: 'source-missing' as const };
            }
          }
          await db.savedItems.add(saved);
          return { status: 'created' as const, item: saved };
        });
      },
      async get(id) {
        return db.savedItems.get(id);
      },
      async listByConversation(conversationId) {
        const rows = await db.savedItems.where('conversationId').equals(conversationId).toArray();
        return rows.sort(
          (left, right) =>
            compareCodeUnit(left.createdAt, right.createdAt) || compareCodeUnit(left.id, right.id),
        );
      },
      async delete(id) {
        await runArchiveTransaction(db, async () => {
          await db.savedItems.delete(id);
        });
      },
    },
    importJobs: {
      async create(input) {
        const job = importJobFromInput(input);
        await runArchiveTransaction(db, async () => {
          await db.importJobs.add(job);
        });
        return job;
      },
      async get(id) {
        return db.importJobs.get(id);
      },
      async update(job) {
        await runArchiveTransaction(db, async () => {
          await db.importJobs.put(job);
        });
      },
    },
    settings: {
      async get() {
        return runArchiveTransaction(db, async () => {
          const existing = await db.settings.get('app');
          if (existing) {
            return existing;
          }
          const created = createDefaultSettings(new Date().toISOString());
          await db.settings.add(created);
          return created;
        });
      },
      async setProviderEnabled(provider, enabled, updatedAt) {
        if (!CAPTURE_PROVIDER_SET.has(provider)) {
          throw new Error('That provider cannot be enabled.');
        }
        return runArchiveTransaction(db, async () => {
          const existing = (await db.settings.get('app')) ?? createDefaultSettings(updatedAt);
          const preference = existing.providers[provider];
          const next: Settings = {
            ...existing,
            providers: {
              ...existing.providers,
              [provider]: { ...preference, enabled },
            },
            updatedAt,
          };
          await db.settings.put(next);
          return next;
        });
      },
      async setProviderAutoCapture(provider, autoCapture, updatedAt) {
        if (!CAPTURE_PROVIDER_SET.has(provider)) {
          throw new Error('That provider cannot be updated.');
        }
        return runArchiveTransaction(db, async () => {
          const existing = (await db.settings.get('app')) ?? createDefaultSettings(updatedAt);
          const preference = existing.providers[provider];
          const next: Settings = {
            ...existing,
            providers: {
              ...existing.providers,
              [provider]: { ...preference, autoCapture },
            },
            updatedAt,
          };
          await db.settings.put(next);
          return next;
        });
      },
      async setProviderMathPreview(provider, mathPreview, updatedAt) {
        if (!CAPTURE_PROVIDER_SET.has(provider)) {
          throw new Error('That provider cannot be updated.');
        }
        return runArchiveTransaction(db, async () => {
          const existing = (await db.settings.get('app')) ?? createDefaultSettings(updatedAt);
          const preference = existing.providers[provider];
          const next: Settings = {
            ...existing,
            providers: {
              ...existing.providers,
              [provider]: { ...preference, mathPreview },
            },
            updatedAt,
          };
          await db.settings.put(next);
          return next;
        });
      },
      async setMathPreviewStyle(patch, updatedAt) {
        const fontSizePx: unknown = patch.fontSizePx;
        const glass: unknown = patch.glass;
        const toolbar: unknown = patch.toolbar;
        if (fontSizePx === undefined && glass === undefined && toolbar === undefined) {
          throw new Error('Preview style is empty.');
        }
        if (
          fontSizePx !== undefined &&
          (typeof fontSizePx !== 'number' || !Number.isFinite(fontSizePx))
        ) {
          throw new Error('Preview font size is invalid.');
        }
        if (glass !== undefined && typeof glass !== 'boolean') {
          throw new Error('Preview glass flag is invalid.');
        }
        if (toolbar !== undefined && typeof toolbar !== 'boolean') {
          throw new Error('Preview toolbar flag is invalid.');
        }
        const nextFont = fontSizePx === undefined ? undefined : clampPreviewFontSize(fontSizePx);
        const nextGlass = glass === undefined ? undefined : glass;
        const nextToolbar = toolbar === undefined ? undefined : toolbar;
        return runArchiveTransaction(db, async () => {
          const existing = (await db.settings.get('app')) ?? createDefaultSettings(updatedAt);
          const next: Settings = {
            ...existing,
            mathPreviewStyle: {
              fontSizePx: nextFont ?? existing.mathPreviewStyle.fontSizePx,
              glass: nextGlass ?? existing.mathPreviewStyle.glass,
              toolbar: nextToolbar ?? existing.mathPreviewStyle.toolbar,
            },
            updatedAt,
          };
          await db.settings.put(next);
          return next;
        });
      },
      async setMathPreviewLayout(patch, updatedAt) {
        const nextLayout = layoutPatch(patch);
        return runArchiveTransaction(db, async () => {
          const existing = (await db.settings.get('app')) ?? createDefaultSettings(updatedAt);
          const next: Settings = {
            ...existing,
            mathPreviewLayout: {
              dock: nextLayout.dock ?? existing.mathPreviewLayout.dock,
              minimized: nextLayout.minimized ?? existing.mathPreviewLayout.minimized,
              sideWidthPx: nextLayout.sideWidthPx ?? existing.mathPreviewLayout.sideWidthPx,
              bottomHeightPx:
                nextLayout.bottomHeightPx ?? existing.mathPreviewLayout.bottomHeightPx,
              floatWidthPx:
                nextLayout.floatWidthPx === undefined
                  ? existing.mathPreviewLayout.floatWidthPx
                  : nextLayout.floatWidthPx,
              floatHeightPx:
                nextLayout.floatHeightPx === undefined
                  ? existing.mathPreviewLayout.floatHeightPx
                  : nextLayout.floatHeightPx,
            },
            updatedAt,
          };
          await db.settings.put(next);
          return next;
        });
      },
    },
    attachments: {
      async put(input) {
        return runArchiveTransaction(db, async () => {
          const conversation = await db.conversations.get(input.conversationId);
          if (!conversation || conversation.trashedAt !== undefined) {
            return { status: 'skipped' as const };
          }
          const existing = await db.attachments
            .where('[conversationId+sha256]')
            .equals([input.conversationId, input.sha256])
            .first();
          if (existing) return { status: 'stored' as const, attachment: existing };
          const row: Attachment = {
            id: input.id ?? crypto.randomUUID(),
            conversationId: input.conversationId,
            sha256: input.sha256,
            mediaType: input.mediaType,
            byteSize: input.byteSize,
            label: input.label,
            data: input.data,
            capturedAt: input.capturedAt,
          };
          await db.attachments.add(row);
          return { status: 'stored' as const, attachment: row };
        });
      },
      async listByConversation(conversationId) {
        return db.attachments.where('conversationId').equals(conversationId).toArray();
      },
    },
  };
}

function layoutPatch(patch: Partial<MathPreviewLayout>): {
  dock?: MathPreviewLayout['dock'];
  minimized?: boolean;
  sideWidthPx?: number;
  bottomHeightPx?: number;
  floatWidthPx?: number | null;
  floatHeightPx?: number | null;
} {
  const dock: unknown = patch.dock;
  const minimized: unknown = patch.minimized;
  const sideWidthPx: unknown = patch.sideWidthPx;
  const bottomHeightPx: unknown = patch.bottomHeightPx;
  const floatWidthPx: unknown = patch.floatWidthPx;
  const floatHeightPx: unknown = patch.floatHeightPx;
  if (
    dock === undefined &&
    minimized === undefined &&
    sideWidthPx === undefined &&
    bottomHeightPx === undefined &&
    floatWidthPx === undefined &&
    floatHeightPx === undefined
  ) {
    throw new Error('Preview layout is empty.');
  }
  if (dock !== undefined && !isMathPreviewDock(dock)) {
    throw new Error('Preview dock is invalid.');
  }
  if (minimized !== undefined && typeof minimized !== 'boolean') {
    throw new Error('Preview minimized flag is invalid.');
  }
  if (!isFiniteSize(sideWidthPx) || !isFiniteSize(bottomHeightPx)) {
    throw new Error('Preview size is invalid.');
  }
  const widthSet = floatWidthPx !== undefined;
  const heightSet = floatHeightPx !== undefined;
  if (widthSet !== heightSet) {
    throw new Error('Preview float size is incomplete.');
  }
  if (widthSet && heightSet) {
    const widthOk = isFiniteSizeOrNull(floatWidthPx);
    const heightOk = isFiniteSizeOrNull(floatHeightPx);
    if (!widthOk || !heightOk) {
      throw new Error('Preview float size is invalid.');
    }
    if ((floatWidthPx === null) !== (floatHeightPx === null)) {
      throw new Error('Preview float size is incomplete.');
    }
  }

  return {
    ...(isMathPreviewDock(dock) ? { dock } : {}),
    ...(typeof minimized === 'boolean' ? { minimized } : {}),
    ...(typeof sideWidthPx === 'number' ? { sideWidthPx: clampPreviewSideWidth(sideWidthPx) } : {}),
    ...(typeof bottomHeightPx === 'number'
      ? { bottomHeightPx: clampPreviewBottomHeight(bottomHeightPx) }
      : {}),
    ...(floatWidthPx === null && floatHeightPx === null
      ? { floatWidthPx: null, floatHeightPx: null }
      : {}),
    ...(typeof floatWidthPx === 'number' && typeof floatHeightPx === 'number'
      ? {
          floatWidthPx: clampPreviewFloatWidth(floatWidthPx),
          floatHeightPx: clampPreviewFloatHeight(floatHeightPx),
        }
      : {}),
  };
}

function isFiniteSize(value: unknown): boolean {
  return value === undefined || (typeof value === 'number' && Number.isFinite(value));
}

function isFiniteSizeOrNull(value: unknown): boolean {
  return value === null || (typeof value === 'number' && Number.isFinite(value));
}

function setConversationFlag(
  db: ArchiveDatabase,
  id: string,
  field: 'pinned' | 'archived',
  value: boolean,
): Promise<Conversation | undefined> {
  return runArchiveTransaction(db, async () => {
    const row = await db.conversations.get(id);
    if (!row) return undefined;
    if (row[field] === value) return row;
    const next: Conversation = { ...row, [field]: value };
    await db.conversations.put(next);
    return next;
  });
}

function projectFieldMessage(
  code: 'project-name-empty' | 'project-name-too-long' | 'description-too-long',
): string {
  switch (code) {
    case 'project-name-empty':
      return 'Project name is empty.';
    case 'project-name-too-long':
      return 'Project name must be 2048 characters or fewer.';
    case 'description-too-long':
      return 'Description must be 200000 characters or fewer.';
  }
}

function tagNameMessage(code: 'tag-name-empty' | 'tag-name-too-long'): string {
  switch (code) {
    case 'tag-name-empty':
      return 'Tag name is empty.';
    case 'tag-name-too-long':
      return 'Tag name must be 2048 characters or fewer.';
  }
}

function conversationFromInput(input: NewConversation): Conversation {
  const conversation: Conversation = {
    id: input.id ?? crypto.randomUUID(),
    sourceProvider: input.sourceProvider,
    sourceKey: input.sourceKey,
    title: input.title,
    firstCapturedAt: input.firstCapturedAt,
    lastCapturedAt: input.lastCapturedAt,
    captureMode: input.captureMode,
    contentHash: input.contentHash,
    messageCount: input.messageCount,
    pinned: input.pinned,
    archived: input.archived,
    lastCaptureStatus: input.lastCaptureStatus,
  };
  if (input.sourceConversationId !== undefined) {
    conversation.sourceConversationId = input.sourceConversationId;
  }
  if (input.sourceUrl !== undefined) conversation.sourceUrl = input.sourceUrl;
  if (input.sourceTitle !== undefined) conversation.sourceTitle = input.sourceTitle;
  if (input.projectId !== undefined) conversation.projectId = input.projectId;
  if (input.createdAt !== undefined) conversation.createdAt = input.createdAt;
  if (input.updatedAt !== undefined) conversation.updatedAt = input.updatedAt;
  if (input.adapterId !== undefined) conversation.adapterId = input.adapterId;
  if (input.adapterVersion !== undefined) conversation.adapterVersion = input.adapterVersion;
  if (input.lastCaptureIssue !== undefined) conversation.lastCaptureIssue = input.lastCaptureIssue;
  if (input.sourceMetadata !== undefined) conversation.sourceMetadata = input.sourceMetadata;
  if (input.trashedAt !== undefined) conversation.trashedAt = input.trashedAt;
  return conversation;
}

function messageFromInput(input: NewMessage): Message {
  const message: Message = {
    id: input.id ?? crypto.randomUUID(),
    conversationId: input.conversationId,
    sequence: input.sequence,
    role: input.role,
    content: input.content,
    normalizedText: input.normalizedText,
    contentHash: input.contentHash,
  };
  if (input.sourceMessageId !== undefined) message.sourceMessageId = input.sourceMessageId;
  if (input.createdAt !== undefined) message.createdAt = input.createdAt;
  if (input.updatedAt !== undefined) message.updatedAt = input.updatedAt;
  if (input.isPartial !== undefined) message.isPartial = input.isPartial;
  if (input.sourceMetadata !== undefined) message.sourceMetadata = input.sourceMetadata;
  return message;
}

function projectFromInput(input: NewProject): Project {
  const project: Project = {
    id: input.id ?? crypto.randomUUID(),
    name: input.name,
    createdAt: input.createdAt,
    updatedAt: input.updatedAt,
  };
  if (input.description !== undefined) project.description = input.description;
  return project;
}

function tagFromInput(input: NewTag, normalizedName: string): Tag {
  const tag: Tag = {
    id: input.id ?? crypto.randomUUID(),
    name: input.name,
    normalizedName,
    createdAt: input.createdAt,
  };
  if (input.colorToken !== undefined) tag.colorToken = input.colorToken;
  return tag;
}

function conversationTagFromInput(input: NewConversationTag): ConversationTag {
  return {
    id: input.id ?? crypto.randomUUID(),
    conversationId: input.conversationId,
    tagId: input.tagId,
  };
}

function savedItemFromInput(input: NewSavedItem): SavedItem {
  const saved: SavedItem = {
    id: input.id ?? crypto.randomUUID(),
    kind: input.kind,
    conversationId: input.conversationId,
    exactText: input.exactText,
    createdAt: input.createdAt,
    updatedAt: input.updatedAt,
  };
  if (input.messageId !== undefined) saved.messageId = input.messageId;
  if (input.title !== undefined) saved.title = input.title;
  if (input.startOffset !== undefined) saved.startOffset = input.startOffset;
  if (input.endOffset !== undefined) saved.endOffset = input.endOffset;
  if (input.userNote !== undefined) saved.userNote = input.userNote;
  return saved;
}

function importJobFromInput(input: NewImportJob): ImportJob {
  const job: ImportJob = {
    id: input.id ?? crypto.randomUUID(),
    sourceLabel: input.sourceLabel,
    sourceFormat: input.sourceFormat,
    status: input.status,
  };
  if (input.startedAt !== undefined) job.startedAt = input.startedAt;
  if (input.finishedAt !== undefined) job.finishedAt = input.finishedAt;
  if (input.counts !== undefined) job.counts = input.counts;
  if (input.errors !== undefined) job.errors = input.errors;
  return job;
}
