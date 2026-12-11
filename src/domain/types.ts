export const SETTINGS_PROVIDERS = ['chatgpt', 'claude', 'gemini', 'deepseek'] as const;

export type SettingsProvider = (typeof SETTINGS_PROVIDERS)[number];

export const SOURCE_PROVIDERS = [...SETTINGS_PROVIDERS, 'other'] as const;

export type SourceProvider = (typeof SOURCE_PROVIDERS)[number];

export const CAPTURE_STATUSES = ['ok', 'diverged'] as const;

export type CaptureStatus = (typeof CAPTURE_STATUSES)[number];

export const CAPTURE_ISSUES = ['reconciliation-ambiguous'] as const;

export type CaptureIssue = (typeof CAPTURE_ISSUES)[number];

export type CaptureMode = 'live' | 'import' | 'manual';

export type MessageRole = 'system' | 'developer' | 'user' | 'assistant' | 'tool' | 'unknown';

export const ATTACHMENT_KINDS = ['image', 'file', 'generated-image', 'artifact'] as const;

export type AttachmentKind = (typeof ATTACHMENT_KINDS)[number];

export type ContentBlock =
  | { type: 'text'; text: string }
  | { type: 'code'; text: string; language?: string }
  | { type: 'math'; text: string; displayMode?: 'inline' | 'block' }
  | {
      type: 'attachment-ref';
      label: string;
      kind?: AttachmentKind;
      mediaType?: string;
      /** Lowercase hex SHA-256 of the stored bytes. Stable across recapture. */
      sha256?: string;
      url?: string;
    }
  | { type: 'unsupported'; label: string; text?: string };

export interface Attachment {
  id: string;
  conversationId: string;
  sha256: string;
  mediaType: string;
  byteSize: number;
  label: string;
  data: Blob;
  capturedAt: string;
}

export interface Conversation {
  id: string;
  sourceProvider: SourceProvider;
  /**
   * Unique lookup key.
   * Known providers use `${sourceProvider}:id:${sourceConversationId}` and require a
   * non-empty trimmed provider conversation id. Only `other` may use
   * `${sourceProvider}:url:${canonicalUrl}` or `other:markdown:${contentFingerprint}`.
   * The fingerprint is `fnv1a64:` plus 16 hex digits. It is not required to equal
   * the stored conversation `contentHash`.
   */
  sourceKey: string;
  sourceConversationId?: string;
  sourceUrl?: string;
  /** User-editable display title. */
  title: string;
  sourceTitle?: string;
  projectId?: string;
  /** Source time if trustworthy. */
  createdAt?: string;
  /** Source activity time if trustworthy. */
  updatedAt?: string;
  firstCapturedAt: string;
  lastCapturedAt: string;
  captureMode: CaptureMode;
  adapterId?: string;
  adapterVersion?: string;
  contentHash: string;
  messageCount: number;
  pinned: boolean;
  archived: boolean;
  /** UTC ISO timestamp. Absent means the chat is in the library, not Trash. */
  trashedAt?: string;
  /** Sanitized capture outcome. Never page text. */
  lastCaptureStatus: CaptureStatus;
  /** Sanitized divergence code. Omit when the last capture was ok. */
  lastCaptureIssue?: CaptureIssue;
  sourceMetadata?: Record<string, unknown>;
}

export interface Message {
  id: string;
  conversationId: string;
  sourceMessageId?: string;
  sequence: number;
  role: MessageRole;
  content: ContentBlock[];
  /** Derived searchable text. Exact text stays in `content`. */
  normalizedText: string;
  createdAt?: string;
  updatedAt?: string;
  contentHash: string;
  /** Set when the snapshot is a streaming or otherwise incomplete message. */
  isPartial?: boolean;
  sourceMetadata?: Record<string, unknown>;
}

export interface Project {
  id: string;
  name: string;
  description?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Tag {
  id: string;
  name: string;
  normalizedName: string;
  colorToken?: string;
  createdAt: string;
}

export interface ConversationTag {
  id: string;
  conversationId: string;
  tagId: string;
}

export type SavedItemKind = 'excerpt' | 'message' | 'note';

export interface SavedItem {
  id: string;
  kind: SavedItemKind;
  conversationId: string;
  messageId?: string;
  title?: string;
  exactText: string;
  startOffset?: number;
  endOffset?: number;
  userNote?: string;
  createdAt: string;
  updatedAt: string;
}

export type ImportJobStatus = 'preview' | 'running' | 'completed' | 'failed' | 'cancelled';

export interface ImportJob {
  id: string;
  sourceLabel: string;
  sourceFormat: string;
  status: ImportJobStatus;
  startedAt?: string;
  finishedAt?: string;
  counts?: { conversations: number; messages: number; skipped: number; warnings: number };
  errors?: Array<{ code: string; summary: string; recordIndex?: number }>;
}

export interface ProviderCapturePreference {
  enabled: boolean;
  autoCapture: boolean;
  mathPreview: boolean;
}

/** Global composer-preview appearance. Shared by every provider. */
export interface MathPreviewStyle {
  fontSizePx: number;
  glass: boolean;
  /** Global toolbar visibility flag. */
  toolbar: boolean;
}

export const MATH_PREVIEW_FONT_MIN = 12;
export const MATH_PREVIEW_FONT_MAX = 28;
export const MATH_PREVIEW_FONT_STEP = 2;

export const DEFAULT_MATH_PREVIEW_STYLE: MathPreviewStyle = {
  fontSizePx: 16,
  glass: false,
  toolbar: true,
};

/**
 * Rounds a finite font size to the nearest preview step, then clamps it to
 * 12, 14, …, 28. Callers must not pass NaN or Infinity.
 */
export function clampPreviewFontSize(fontSizePx: number): number {
  const stepped = Math.round(fontSizePx / MATH_PREVIEW_FONT_STEP) * MATH_PREVIEW_FONT_STEP;
  return Math.min(MATH_PREVIEW_FONT_MAX, Math.max(MATH_PREVIEW_FONT_MIN, stepped));
}

export type MathPreviewDock = 'float' | 'left' | 'right' | 'bottom';

/** Global composer-preview dock, minimize flag, and sizes. Shared by every provider. */
export interface MathPreviewLayout {
  dock: MathPreviewDock;
  minimized: boolean;
  sideWidthPx: number;
  bottomHeightPx: number;
  /** Both null (follow the composer) or both numbers. */
  floatWidthPx: number | null;
  floatHeightPx: number | null;
}

export const MATH_PREVIEW_SIDE_MIN = 240;
export const MATH_PREVIEW_SIDE_MAX = 720;
export const MATH_PREVIEW_BOTTOM_MIN = 120;
export const MATH_PREVIEW_BOTTOM_MAX = 720;
export const MATH_PREVIEW_FLOAT_WIDTH_MIN = 240;
export const MATH_PREVIEW_FLOAT_WIDTH_MAX = 1600;
export const MATH_PREVIEW_FLOAT_HEIGHT_MIN = 120;
export const MATH_PREVIEW_FLOAT_HEIGHT_MAX = 1200;

export const DEFAULT_MATH_PREVIEW_LAYOUT: MathPreviewLayout = {
  dock: 'float',
  minimized: false,
  sideWidthPx: 360,
  bottomHeightPx: 240,
  floatWidthPx: null,
  floatHeightPx: null,
};

const MATH_PREVIEW_DOCKS: readonly MathPreviewDock[] = ['float', 'left', 'right', 'bottom'];

export function isMathPreviewDock(value: unknown): value is MathPreviewDock {
  return typeof value === 'string' && MATH_PREVIEW_DOCKS.some((dock) => dock === value);
}

/**
 * Rounds a finite size to a whole pixel, then clamps it. Callers must not
 * pass NaN or Infinity.
 */
function clampWholePixel(px: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(px)));
}

export function clampPreviewSideWidth(px: number): number {
  return clampWholePixel(px, MATH_PREVIEW_SIDE_MIN, MATH_PREVIEW_SIDE_MAX);
}

export function clampPreviewBottomHeight(px: number): number {
  return clampWholePixel(px, MATH_PREVIEW_BOTTOM_MIN, MATH_PREVIEW_BOTTOM_MAX);
}

export function clampPreviewFloatWidth(px: number): number {
  return clampWholePixel(px, MATH_PREVIEW_FLOAT_WIDTH_MIN, MATH_PREVIEW_FLOAT_WIDTH_MAX);
}

export function clampPreviewFloatHeight(px: number): number {
  return clampWholePixel(px, MATH_PREVIEW_FLOAT_HEIGHT_MIN, MATH_PREVIEW_FLOAT_HEIGHT_MAX);
}

export interface Settings {
  id: 'app';
  /** Settings record shape version. Unrelated to the Dexie schema version. */
  settingsVersion: 5;
  providers: Record<SettingsProvider, ProviderCapturePreference>;
  mathPreviewStyle: MathPreviewStyle;
  mathPreviewLayout: MathPreviewLayout;
  updatedAt: string;
}

export function createDefaultSettings(updatedAt: string): Settings {
  return {
    id: 'app',
    settingsVersion: 5,
    providers: {
      chatgpt: { enabled: false, autoCapture: false, mathPreview: false },
      claude: { enabled: false, autoCapture: false, mathPreview: false },
      gemini: { enabled: false, autoCapture: false, mathPreview: false },
      deepseek: { enabled: false, autoCapture: false, mathPreview: false },
    },
    mathPreviewStyle: { ...DEFAULT_MATH_PREVIEW_STYLE },
    mathPreviewLayout: { ...DEFAULT_MATH_PREVIEW_LAYOUT },
    updatedAt,
  };
}
