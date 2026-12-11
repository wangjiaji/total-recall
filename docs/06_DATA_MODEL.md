# 06 — Data Model and Persistence Contract

This document defines logical entities. Translate them into strict TypeScript interfaces and a versioned Dexie schema. Keep the Phase 1 schema small; future entities are documented to guide IDs and provenance, not to justify implementing every table immediately.

## 1. Common rules

- Use app-generated UUIDs for primary IDs.
- Persist every timestamp as a UTC ISO-8601 string with millisecond precision and a `Z` suffix (`new Date().toISOString()`, e.g. `2026-10-24T08:23:00.000Z`). This format sorts correctly as a string in Dexie indexes and is used unchanged in the archive. Normalize source timestamps to this format at the adapter/importer boundary; if a source time cannot be parsed, omit it and emit a warning rather than guessing.
- Do not use mutable titles as IDs.
- Keep original source provider IDs separate from app IDs.
- Use normalized relationships rather than arrays that require rewriting many records, except for small immutable provenance arrays where transactionally appropriate.
- Runtime-validate imported JSON.
- All schema changes require a Dexie version migration and migration tests.
- Preserve unknown supported provider metadata in a bounded JSON field; never assume it is trusted HTML.

## 2. Phase 1 entities

### Conversation

```ts
interface Conversation {
  id: string;                    // app UUID
  sourceProvider: 'chatgpt' | 'claude' | 'gemini' | 'deepseek' | 'other';  // where it came from; how is `captureMode`
  sourceKey: string;             // unique lookup key; see below
  sourceConversationId?: string;
  sourceUrl?: string;
  title: string;                 // user-editable display title
  sourceTitle?: string;
  projectId?: string;
  createdAt?: string;             // source time if trustworthy
  updatedAt?: string;             // source activity time if trustworthy
  firstCapturedAt: string;
  lastCapturedAt: string;
  captureMode: 'live' | 'import' | 'manual';
  adapterId?: string;
  adapterVersion?: string;
  contentHash: string;
  messageCount: number;
  pinned: boolean;
  archived: boolean;
  trashedAt?: string;            // UTC ISO timestamp; absent means the chat is in the library
  lastCaptureStatus: 'ok' | 'diverged';
  lastCaptureIssue?: 'reconciliation-ambiguous';  // sanitized code only; omit when status is ok
  sourceMetadata?: Record<string, unknown>;
}
```

`sourceProvider` records the AI provider that produced the conversation; `captureMode` records how it entered the archive. A ChatGPT export import is `sourceProvider: 'chatgpt'`, `captureMode: 'import'`. Use `'other'` when the provider is unknown (e.g. a generic Markdown transcript without a recognizable source).

#### Conversation identity and capture status

`sourceKey` is required and unique.

- For `chatgpt`, `claude`, `gemini`, and `deepseek`: `${sourceProvider}:id:${sourceConversationId}`. A non-empty trimmed provider conversation id is required. These providers do not fall back to a URL key, so a conversation captured before the provider assigns an id (for example a new chat at `/`) cannot later duplicate under an id key.
- For `other` with a canonical URL and no content fingerprint: `${sourceProvider}:url:${canonicalUrl}`.
- For `other` with no URL and a fingerprint matching `fnv1a64:` plus 16 lowercase hex digits: `other:markdown:${fingerprint}`. That row also has `adapterId: 'markdown-transcript'` and omits `sourceUrl` and `sourceConversationId`. The fingerprint is not a Dexie column and is not required to equal the stored `contentHash`. A later Markdown import whose rollup differs from the stored hash is skipped inside the write transaction (`content-mismatch`) and does not touch `lastCapturedAt`. Supplying both a URL and a fingerprint is invalid. A fingerprint on any other provider is invalid.

When a row has a URL, it is stored as `sourceUrl`. A Markdown transcript row omits it. Canonicalization requires `http:` or `https:`, removes embedded credentials and the fragment, drops `utm_*`, `fbclid`, `gclid`, `mc_cid`, and `mc_eid`, sorts the remaining query, lowercases the host, and strips a trailing slash unless the path is `/`.

`lastCaptureStatus` is `ok` or `diverged`. Optional `lastCaptureIssue` is a sanitized code (`reconciliation-ambiguous` today). Never store page text in either field.

Reconciliation uses window alignment and tail growth, and it does not delete stored messages. Tail growth applies only to the last stored message; snapshot messages after the grown message are appended. A snapshot that does not begin with a stored message may grow the last stored message only when the snapshot contains that one message and the stored message has non-empty text. When alignment is ambiguous, set `lastCaptureStatus` to `diverged` and write no message rows. User-owned fields survive recapture: edited title, project, tags, pin, archive, and saved items.

Known limitation: a regenerated answer or an edited user message, including a provider branch switch, is recorded as diverged and is not merged until a later ticket defines variant handling.

`pinned` and `archived` are not indexed. Booleans are not valid IndexedDB keys, so those filters run in memory. A later migration may add a numeric 0/1 field if an index becomes necessary. `trashedAt` is an optional UTC string and is not indexed.

Optional `trashedAt` is the time the chat was moved to Trash. Absent means it is in the library. Pin, archive, project, tags, messages, excerpts, and attachments stay on the row. The `sourceKey` stays unique, so capture and import cannot create a second copy while the chat is in Trash. A found row with `trashedAt` is skipped before any content-hash check, import guard, stale check, divergence write, or message write. Permanent delete is allowed only while `trashedAt` is set, in the same transaction as the cascade. After that delete, the next capture of the source key saves a new chat. Dexie schema version 7 keeps the version 2 store map and does not rewrite rows. A version 6 database opens with every chat not in Trash and settings unchanged.

### Message

```ts
interface Message {
  id: string;
  conversationId: string;
  sourceMessageId?: string;
  sequence: number;
  role: 'system' | 'developer' | 'user' | 'assistant' | 'tool' | 'unknown';
  content: ContentBlock[];
  normalizedText: string;        // derived, searchable text; preserve exact text in content
  createdAt?: string;
  updatedAt?: string;
  contentHash: string;
  isPartial?: boolean;            // e.g. a streaming message snapshot
  sourceMetadata?: Record<string, unknown>;
}

type ContentBlock =
  | { type: 'text'; text: string }
  | { type: 'code'; text: string; language?: string }
  | { type: 'math'; text: string; displayMode?: 'inline' | 'block' }
  | { type: 'attachment-ref'; label: string; kind?: 'image' | 'file' | 'generated-image' | 'artifact'; mediaType?: string; sha256?: string; url?: string }
  | { type: 'unsupported'; label: string; text?: string };
```

Do not assume the DOM adapter can reliably detect all content block types. A simple text block is acceptable when preserving exact visible text is the best available result.

`kind` classifies an attachment when capture knows it. `sha256` is the lowercase hex SHA-256 of the stored bytes. Because it is computed from the bytes, the message hash stays stable when the same file is captured again. `url` remains optional and is only an `http` or `https` URL; blob URLs, data URLs, and URL signatures are not stored. A block may name a `sha256` with no `url`.

An attachment whose bytes are missing, whose media type is outside the allowlist, or whose size exceeds the cap stays a labelled reference. The cap is 10 MiB for one attachment and 50 MiB for every attachment in one capture. Allowed media types are `image/png`, `image/jpeg`, `image/gif`, `image/webp`, `image/svg+xml`, `application/pdf`, `text/plain`, `text/csv`, `text/markdown`, `application/json`, and `application/vnd.openxmlformats-officedocument.wordprocessingml.document`. PNG, JPEG, GIF, and WebP may be shown inline. SVG and every other allowed type are files.

### Attachment

```ts
interface Attachment {
  id: string;
  conversationId: string;
  sha256: string;
  mediaType: string;
  byteSize: number;
  label: string;
  data: Blob;
  capturedAt: string;
}
```

`data` is the bytes. The table's unique compound index is `[conversationId+sha256]`, so storing the same bytes for the same conversation again writes nothing. Attachment rows are local only. The JSON archive may copy `sha256` onto the message block and does not include `data`. The bytes travel in the ZIP, next to that same JSON.

### Project

```ts
interface Project {
  id: string;
  name: string;
  description?: string;
  createdAt: string;
  updatedAt: string;
}
```

### Tag and ConversationTag

```ts
interface Tag {
  id: string;
  name: string;
  normalizedName: string;
  colorToken?: string;
  createdAt: string;
}
interface ConversationTag {
  id: string;
  conversationId: string;
  tagId: string;
}
```

A tag's `normalizedName` should be normalized consistently for uniqueness/search (NFKC, trim, collapse internal whitespace, case-fold; preserve original display spelling). Enforce uniqueness with a unique index on `Tag.normalizedName` and a unique compound index on `ConversationTag.[conversationId+tagId]`, so repeated tag assignment, capture, or import cannot create duplicate links.

### SavedItem

```ts
interface SavedItem {
  id: string;
  kind: 'excerpt' | 'message' | 'note';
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
```

### ImportJob

```ts
interface ImportJob {
  id: string;
  sourceLabel: string;
  sourceFormat: string;
  status: 'preview' | 'running' | 'completed' | 'failed' | 'cancelled';
  startedAt?: string;
  finishedAt?: string;
  counts?: { conversations: number; messages: number; skipped: number; warnings: number };
  errors?: Array<{ code: string; summary: string; recordIndex?: number }>;
}
```

Do not persist full imported file contents in `ImportJob` or diagnostic records by default.

### Settings

Keep settings typed and versionable. Store provider capture enablement and user preferences. API keys are Phase 2 settings and must not be mixed into the exported archive. Separate secrets from ordinary preferences as far as the browser platform permits.

```ts
interface ProviderCapturePreference {
  enabled: boolean;
  autoCapture: boolean;
  mathPreview: boolean;
}
interface MathPreviewStyle {
  fontSizePx: number; // 12, 14, 16, 18, 20, 22, 24, 26, or 28
  glass: boolean;
  toolbar: boolean; // global toolbar visibility flag
}
type MathPreviewDock = 'float' | 'left' | 'right' | 'bottom';
interface MathPreviewLayout {
  dock: MathPreviewDock;
  minimized: boolean;
  sideWidthPx: number; // whole pixels, 240 to 720
  bottomHeightPx: number; // whole pixels, 120 to 720
  // Both null (the floating panel follows the composer) or both numbers.
  floatWidthPx: number | null; // whole pixels, 240 to 1600
  floatHeightPx: number | null; // whole pixels, 120 to 1200
}
interface Settings {
  id: 'app';
  settingsVersion: 5; // settings record shape version; unrelated to the Dexie schema version
  providers: Record<'chatgpt' | 'claude' | 'gemini' | 'deepseek', ProviderCapturePreference>;
  mathPreviewStyle: MathPreviewStyle;
  mathPreviewLayout: MathPreviewLayout;
  updatedAt: string;
}
```

One settings row uses `id: 'app'`. Defaults are `enabled: false`, `autoCapture: false`, and `mathPreview: false` for every provider, including DeepSeek, `mathPreviewStyle` of `{ fontSizePx: 16, glass: false, toolbar: true }`, and `mathPreviewLayout` of `{ dock: 'float', minimized: false, sideWidthPx: 360, bottomHeightPx: 240, floatWidthPx: null, floatHeightPx: null }`. The first read inserts that record when it is absent. Do not store API keys in this record. `settingsVersion` versions the settings record shape and is not the Dexie schema version. `mathPreview` is the opt-in composer preview. Turning a provider off keeps the stored value. `mathPreviewStyle` is the global preview font size and glass flag, shared by every provider. `toolbar` is the global toolbar visibility flag. Dark or light appearance is detected from the page and is not stored. `mathPreviewLayout` is the global dock, minimize flag, and panel sizes, also shared by every provider. The dragged floating position stays in memory per tab and is not stored.

## 3. Key relationships

```text
Project 1 ---- N Conversation
Conversation 1 ---- N Message
Conversation 1 ---- N Attachment
Conversation N ---- N Tag (via ConversationTag)
Conversation 1 ---- N SavedItem
SavedItem N ---- 1 Message (optional)
```

Moving a conversation to Trash sets only `trashedAt`. Permanent delete, and only from Trash, must transactionally delete its messages, attachments, conversation-tag join records, and saved items. A library chat is not deleted by that path. Deleting a project should either move its conversations to no project or ask the user; do not cascade-delete conversations.

## 4. Phase 2 entities — future only

- `LearningNote`: title, body (Markdown/LaTeX), source refs, AI-generation metadata, user edits.
- `Concept`: canonical label, definition, aliases, status, user confidence/notes.
- `ConceptRelation`: from/to concept, relation type, origin (`user`, `model`, `rule`), evidence refs, optional confidence.
- `Deck`, `Flashcard`, `ReviewEvent`, `Quiz`, `QuizQuestion`, `QuizAttempt`.
- `AiProviderConfig`: provider ID, model ID, base URL where applicable, non-secret preferences; secrets stored separately and excluded from exports.
- `AiUsageRecord`: provider/model, task, timestamps, token usage/cost estimate, outcome code, opaque request ID; no raw prompt by default.

Every generated entity must include explicit provenance, typically a join table such as `ArtifactSourceRef` with artifact type/ID, conversation ID, and optional message ID.

## 5. Phase 3 entities — future only

- `ResearchWorkspace`, `ResearchQuestion`, `Claim`, `EvidenceLink`, `ResearchSource`, `DecisionRecord`, `ActionItem`.
- `JournalEntry`, `JournalActivityLink`, `WeeklyReview`.
- Optional `EmbeddingRecord` with entity ref, provider/model, vector metadata and version; delete/rebuild behavior must be defined before use.

Do not create a generic untyped “everything” table for these entities. Use explicit types and references.

## 6. Search index

Search index records are derived and rebuildable. They are a session cache, not a Dexie table, and they are not part of the archive export. Each indexed document maps to a `conversationId`. A conversation document carries the title, project name, and tag display names from the build. A message document carries that message's normalized text. Provider, captured date, project, tag, pin, and archive filters are resolved from the current conversation records at query time. They are not copied into the index. Documents for chats in Trash, including their messages and tag links, are omitted. Search covers the library only, including while Trash is open.

Never use the search index as the sole source of a transcript or saved excerpt.

## 7. Schema migration policy

- Initial DB schema is version 1.
- Schema version 2 adds the `attachments` table. The upgrade creates that table and leaves version 1 rows in place.
- Schema version 3 keeps the version 2 store map. Its upgrade adds `mathPreview: false` to every provider entry that lacks it and sets `settingsVersion` to `2`. `enabled` and `autoCapture` stay as stored.
- Schema version 4 keeps the version 2 store map. Its upgrade sets `settingsVersion` to `3` and fills `mathPreviewStyle` field by field. A missing style, a non-object style, or a non-finite `fontSizePx` becomes 16. A finite `fontSizePx` is rounded to the nearest step from 12 through 28 and clamped. A non-boolean `glass` becomes `false`. `enabled`, `autoCapture`, and `mathPreview` stay as stored.
- Schema version 5 keeps the version 2 store map. Its upgrade sets `settingsVersion` to `4` and fills `mathPreviewLayout` field by field. An unknown or missing dock becomes `float`. A non-boolean `minimized` becomes `false`. A non-finite size becomes the default (`sideWidthPx` 360, `bottomHeightPx` 240). A finite size is rounded to a whole pixel and clamped (side width 240 to 720, bottom height 120 to 720, floating width 240 to 1600, floating height 120 to 1200). A half-set float pair, or a non-object layout, becomes `floatWidthPx: null` and `floatHeightPx: null` while the other fields are still repaired. Provider flags and `mathPreviewStyle` stay as stored.
- Schema version 6 keeps the version 2 store map. Its upgrade sets `settingsVersion` to `5` and fills `mathPreviewStyle.toolbar`. A boolean `toolbar` stays as stored. Anything else becomes `true`. `fontSizePx`, `glass`, provider flags, and `mathPreviewLayout` stay as stored.
- Schema version 7 keeps the version 2 store map. Its upgrade does not rewrite rows. Optional `trashedAt` is absent on existing conversations, so every chat stays out of Trash, and settings stay as stored.
- Each schema change increments the Dexie version and includes a migration path.
- Migrations must be idempotent where practical, tolerate partially missing optional fields, and not call external APIs.
- Automated tests must create a database with the prior schema, run the migration, and assert both records and relationships survive.
- The versioned archive format has its own version; do not conflate it with the IndexedDB version.
