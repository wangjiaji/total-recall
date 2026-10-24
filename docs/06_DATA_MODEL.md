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
  sourceMetadata?: Record<string, unknown>;
}
```

`sourceProvider` records the AI provider that produced the conversation; `captureMode` records how it entered the archive. A ChatGPT export import is `sourceProvider: 'chatgpt'`, `captureMode: 'import'`. Use `'other'` when the provider is unknown (e.g. a generic Markdown transcript without a recognizable source).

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
  | { type: 'attachment-ref'; label: string; url?: string; mediaType?: string }
  | { type: 'unsupported'; label: string; text?: string };
```

Do not assume the DOM adapter can reliably detect all content block types. A simple text block is acceptable when preserving exact visible text is the best available result.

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

A tag's `normalizedName` should be normalized consistently for uniqueness/search (trim, case-fold; preserve original display spelling). Enforce uniqueness with a unique index on `Tag.normalizedName` and a unique compound index on `ConversationTag.[conversationId+tagId]`, so repeated tag assignment, capture, or import cannot create duplicate links.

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

## 3. Key relationships

```text
Project 1 ---- N Conversation
Conversation 1 ---- N Message
Conversation N ---- N Tag (via ConversationTag)
Conversation 1 ---- N SavedItem
SavedItem N ---- 1 Message (optional)
```

Deleting a conversation must transactionally delete its messages, conversation-tag join records, and saved items. Deleting a project should either move its conversations to no project or ask the user; do not cascade-delete conversations.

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

Search index records are derived and rebuildable. At minimum map each indexed document to:
- `entityType` (`conversation` or `message`)
- `entityId`
- `conversationId`
- `title`
- `normalizedText`
- provider/date/project/tag metadata needed for filtering

Never use the search index as the sole source of a transcript or saved excerpt.

## 7. Schema migration policy

- Initial DB schema is version 1.
- Each schema change increments the Dexie version and includes a migration path.
- Migrations must be idempotent where practical, tolerate partially missing optional fields, and not call external APIs.
- Automated tests must create a database with the prior schema, run the migration, and assert both records and relationships survive.
- The versioned archive format has its own version; do not conflate it with the IndexedDB version.
