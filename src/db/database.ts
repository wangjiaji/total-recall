import Dexie, { type Table } from 'dexie';
import {
  clampPreviewBottomHeight,
  clampPreviewFloatHeight,
  clampPreviewFloatWidth,
  clampPreviewFontSize,
  clampPreviewSideWidth,
  DEFAULT_MATH_PREVIEW_LAYOUT,
  DEFAULT_MATH_PREVIEW_STYLE,
  isMathPreviewDock,
  type Attachment,
  type Conversation,
  type ConversationTag,
  type ImportJob,
  type Message,
  type Project,
  type SavedItem,
  type Settings,
  type Tag,
} from '../domain/types.ts';

export const ARCHIVE_DATABASE_NAME = 'total-recall';

/**
 * IndexedDB schema version 1. Kept so a database created before attachments
 * can be opened and upgraded. Do not add tables here.
 */
export const ARCHIVE_STORES_V1 = {
  conversations: 'id, &sourceKey, projectId, lastCapturedAt, sourceProvider',
  messages: 'id, conversationId, &[conversationId+sequence]',
  projects: 'id',
  tags: 'id, &normalizedName',
  conversationTags: 'id, conversationId, tagId, &[conversationId+tagId]',
  savedItems: 'id, conversationId, messageId',
  importJobs: 'id, status',
  settings: 'id',
} as const;

/** Schema version 2 adds attachments. `[conversationId+sha256]` is unique. */
export const ARCHIVE_STORES_V2 = {
  ...ARCHIVE_STORES_V1,
  attachments: 'id, conversationId, &[conversationId+sha256]',
} as const;

interface LegacyProviderPreference {
  mathPreview?: boolean;
}

interface LegacySettingsRow {
  settingsVersion?: number;
  providers?: Record<string, unknown>;
  mathPreviewStyle?: unknown;
  mathPreviewLayout?: unknown;
}

function isProviderPreference(value: unknown): value is LegacyProviderPreference {
  return typeof value === 'object' && value !== null;
}

/** Adds the settings-record flag without changing indexes. */
function backfillMathPreview(row: LegacySettingsRow): void {
  const providers = row.providers;
  if (providers !== undefined) {
    for (const preference of Object.values(providers)) {
      if (!isProviderPreference(preference)) continue;
      if (preference.mathPreview === undefined) {
        preference.mathPreview = false;
      }
    }
  }
  row.settingsVersion = 2;
}

/** Fills the global preview style without changing provider flags. */
function backfillMathPreviewStyle(row: LegacySettingsRow): void {
  const style = row.mathPreviewStyle;
  const record = typeof style === 'object' && style !== null ? style : undefined;
  const fontSizePx = record !== undefined && 'fontSizePx' in record ? record.fontSizePx : undefined;
  const glass = record !== undefined && 'glass' in record ? record.glass : undefined;
  row.mathPreviewStyle = {
    fontSizePx:
      typeof fontSizePx === 'number' && Number.isFinite(fontSizePx)
        ? clampPreviewFontSize(fontSizePx)
        : DEFAULT_MATH_PREVIEW_STYLE.fontSizePx,
    glass: typeof glass === 'boolean' ? glass : DEFAULT_MATH_PREVIEW_STYLE.glass,
  };
  row.settingsVersion = 3;
}

function finiteSize(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/**
 * Fills the global preview layout without changing provider flags or style.
 * A half-set float pair, including one finite size beside null or a non-finite
 * size, becomes both null.
 */
function backfillMathPreviewLayout(row: LegacySettingsRow): void {
  const layout = row.mathPreviewLayout;
  const record = typeof layout === 'object' && layout !== null ? layout : undefined;
  const dock = record !== undefined && 'dock' in record ? record.dock : undefined;
  const minimized = record !== undefined && 'minimized' in record ? record.minimized : undefined;
  const sideWidthPx = finiteSize(
    record !== undefined && 'sideWidthPx' in record ? record.sideWidthPx : undefined,
  );
  const bottomHeightPx = finiteSize(
    record !== undefined && 'bottomHeightPx' in record ? record.bottomHeightPx : undefined,
  );
  const width = finiteSize(
    record !== undefined && 'floatWidthPx' in record ? record.floatWidthPx : undefined,
  );
  const height = finiteSize(
    record !== undefined && 'floatHeightPx' in record ? record.floatHeightPx : undefined,
  );
  const floatPair =
    width !== undefined && height !== undefined
      ? {
          floatWidthPx: clampPreviewFloatWidth(width),
          floatHeightPx: clampPreviewFloatHeight(height),
        }
      : { floatWidthPx: null, floatHeightPx: null };
  row.mathPreviewLayout = {
    dock: isMathPreviewDock(dock) ? dock : DEFAULT_MATH_PREVIEW_LAYOUT.dock,
    minimized: typeof minimized === 'boolean' ? minimized : DEFAULT_MATH_PREVIEW_LAYOUT.minimized,
    sideWidthPx:
      sideWidthPx === undefined
        ? DEFAULT_MATH_PREVIEW_LAYOUT.sideWidthPx
        : clampPreviewSideWidth(sideWidthPx),
    bottomHeightPx:
      bottomHeightPx === undefined
        ? DEFAULT_MATH_PREVIEW_LAYOUT.bottomHeightPx
        : clampPreviewBottomHeight(bottomHeightPx),
    ...floatPair,
  };
  row.settingsVersion = 4;
}

/**
 * Adds the toolbar flag without changing provider flags, font size, glass, or layout.
 * A boolean `toolbar` stays. Anything else becomes true.
 */
function backfillMathPreviewToolbar(row: LegacySettingsRow): void {
  const style = row.mathPreviewStyle;
  const record = typeof style === 'object' && style !== null ? style : undefined;
  const toolbar = record !== undefined && 'toolbar' in record ? record.toolbar : undefined;
  row.mathPreviewStyle =
    record === undefined
      ? { toolbar: true }
      : { ...record, toolbar: typeof toolbar === 'boolean' ? toolbar : true };
  row.settingsVersion = 5;
}

export class ArchiveDatabase extends Dexie {
  readonly conversations: Table<Conversation, string>;
  readonly messages: Table<Message, string>;
  readonly projects: Table<Project, string>;
  readonly tags: Table<Tag, string>;
  readonly conversationTags: Table<ConversationTag, string>;
  readonly savedItems: Table<SavedItem, string>;
  readonly importJobs: Table<ImportJob, string>;
  readonly settings: Table<Settings, string>;
  readonly attachments: Table<Attachment, string>;

  constructor(name = ARCHIVE_DATABASE_NAME) {
    super(name);
    this.version(1).stores({ ...ARCHIVE_STORES_V1 });
    this.version(2)
      .stores({ ...ARCHIVE_STORES_V2 })
      .upgrade(() => {
        // The attachments table is created from the version 2 store map.
        // Rows already in the version 1 tables stay where they are.
      });
    this.version(3)
      .stores({ ...ARCHIVE_STORES_V2 })
      .upgrade((tx) =>
        tx
          .table('settings')
          .toCollection()
          .modify((row: LegacySettingsRow) => {
            backfillMathPreview(row);
          }),
      );
    this.version(4)
      .stores({ ...ARCHIVE_STORES_V2 })
      .upgrade((tx) =>
        tx
          .table('settings')
          .toCollection()
          .modify((row: LegacySettingsRow) => {
            backfillMathPreviewStyle(row);
          }),
      );
    this.version(5)
      .stores({ ...ARCHIVE_STORES_V2 })
      .upgrade((tx) =>
        tx
          .table('settings')
          .toCollection()
          .modify((row: LegacySettingsRow) => {
            backfillMathPreviewLayout(row);
          }),
      );
    this.version(6)
      .stores({ ...ARCHIVE_STORES_V2 })
      .upgrade((tx) =>
        tx
          .table('settings')
          .toCollection()
          .modify((row: LegacySettingsRow) => {
            backfillMathPreviewToolbar(row);
          }),
      );
    this.version(7)
      .stores({ ...ARCHIVE_STORES_V2 })
      .upgrade(() => {
        // Optional trashedAt is absent on every existing row, which means the
        // chat is not in Trash. The store map is unchanged, so it is not indexed.
      });
    this.conversations = this.table('conversations');
    this.messages = this.table('messages');
    this.projects = this.table('projects');
    this.tags = this.table('tags');
    this.conversationTags = this.table('conversationTags');
    this.savedItems = this.table('savedItems');
    this.importJobs = this.table('importJobs');
    this.settings = this.table('settings');
    this.attachments = this.table('attachments');
  }
}

let singleton: ArchiveDatabase | undefined;

export function openArchiveDatabase(): ArchiveDatabase {
  singleton ??= new ArchiveDatabase();
  return singleton;
}
