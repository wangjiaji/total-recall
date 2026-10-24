# 03 — Phase 1 Specification: Archive and Retrieval

## 1. Scope and release definition

Phase 1 is complete when a user can capture/import conversations, search and inspect them, organize them into projects/tags, save selected passages, export the archive, and restore it on the same or another compatible installation. It works without an LLM API key, user account, backend, or network connection (except visiting AI sites to capture new conversations).

## 2. Navigation and screens

### 2.1 Popup

Displays:
- Current provider detected, or “Unsupported page.”
- Capture status: not enabled, permission missing, captured, capture failed, or no conversation detected.
- “Capture/refresh current conversation” action.
- “Open Library” action.
- A brief privacy status: local archive; no AI API configured in Phase 1.

Never claim the conversation was saved until the database write succeeds.

### 2.2 Library

Primary layout:
- Top search field.
- Left navigation: All conversations, Recent, Pinned, Projects, Tags, Import/Export, Settings.
- Results list with title, provider, date, message count, project/tag indicators, and a useful match snippet.
- Reader pane/page with ordered messages and source URL.
- Actions: edit title, assign project, assign/remove tags, pin, archive, delete, save excerpt, open original URL.
- Empty/loading/error states.

### 2.3 Import/Export

- Choose file(s); validate format and file size before parsing.
- Show a preview: detected source, number of conversations/messages, parse warnings, collisions/duplicates, and records that will be skipped.
- Require explicit confirmation before import writes.
- Import job shows progress and supports a clear failure report. Partial import must be transactional per conversation or recoverable; do not leave half-written message sets.
- Export options: versioned JSON archive and Markdown files. A future zip container can package multiple Markdown files and manifest.
- Restore must support archive versions emitted by the same major app release and provide a migration path for older supported versions.

## 3. Capture behavior

### 3.1 Supported live capture sources

Initial adapters: ChatGPT, Claude, and Gemini web UIs. Treat DeepSeek and other sites as later adapter additions unless fixtures and permission behavior are verified. The adapter interface must make adding them straightforward.

### 3.2 Consent and permissions

- Each provider has an explicit enable/disable setting.
- On first enable, explain that the extension reads visible conversation text on that provider's website and saves it locally.
- Request only that provider's optional host permission.
- Capture must not run on non-supported websites.
- Disabled providers must not be observed or captured.
- Never collect unsent composer contents, passwords, cookies, hidden page data, or authentication tokens.

### 3.3 User actions

- **Capture now:** parse the currently visible conversation and upsert it.
- **Auto-capture:** when enabled for a provider, capture displayed messages after page navigation or DOM changes settle. Use a debounce and ensure streaming responses can be updated after completion.
- **Refresh capture:** re-read the current page and reconcile messages without duplication.
- **Open original:** open stored source URL in a new tab.

### 3.4 Idempotency and reconciliation

- Determine a provider-specific stable conversation key where possible; otherwise use a canonicalized source URL.
- Preserve app-generated conversation UUID when an existing conversation is recognized.
- Stable message keys: provider message ID if available; otherwise compute a fingerprint from role + normalized content + position/context. Do not assume two identical consecutive messages are always the same message.
- Update messages that are still streaming/incomplete when a later snapshot has more complete content.
- Do not overwrite user-authored title, project, tags, saved items, or notes during a recapture.
- Store `lastCapturedAt`, capture status, source URL, adapter version, and content hash.
- When reconciliation is ambiguous, prefer a visible warning or duplicate candidate over destructive merge.

### 3.5 Unsupported/change handling

If an adapter can no longer find the expected transcript, show “Could not read this conversation—provider layout may have changed.” Do not save an empty conversation over previously captured content. Store sanitized diagnostic codes, not page text, in diagnostics.

## 4. Data-management behavior

### Conversations
- Sort newest activity first by default.
- Detail view preserves message order and code blocks.
- Title can be edited independently of provider title.
- Pinning and archiving are reversible.
- Deletion requires confirmation and deletes linked messages, saved excerpts, and other Phase 1 relations in a transaction.
- Bulk delete is out of MVP unless implemented with the same safeguards.

### Projects and tags
- One conversation may belong to zero or one primary project initially, and multiple tags.
- Projects have name, optional description, creation/update timestamps.
- Tags have normalized unique name and optional color/token.
- Renaming a tag updates associations; deleting a tag removes associations but does not delete conversations.

### Saved excerpts
- Save a selected range of text or a selected message.
- Save source conversation ID, message ID if available, exact excerpt, offsets when reliable, createdAt, and optional user note.
- The reader should link back to the original message when offsets or message IDs are stable; otherwise link to the conversation and show the excerpt.

## 5. Search requirements

- Search title, message text, project name, and tag name.
- Full-text search across all archived conversation messages.
- Search is local and works offline.
- Filters: provider, date range, project, tag, pinned, archived.
- Search result shows title, provider, date, match snippet, and matching-message context.
- Query clear returns the normal conversation list.
- Empty result state suggests checking filters or spelling; it must not confuse index-not-ready with zero matches.
- Search results must not rely on an LLM call.

## 6. Import requirements

Required initial formats:
1. App's own versioned JSON archive.
2. Generic Markdown transcript file(s), with best-effort parsing of role headings.
3. ChatGPT user-export JSON, based on sanitized fixtures from a real export format available at implementation time.

Claude/Gemini provider-specific export support is desirable but not a Phase 1 release blocker until their downloadable export schema is verified. Do not invent a parser from a guessed format. The importer registry must allow independent parsers.

Import safety:
- Limit maximum file size and record counts to reasonable configurable values.
- Validate shape and reject unexpected structures without crashing.
- Show parse warnings for missing timestamps, unknown roles, attachments, or unsupported blocks.
- Preserve unknown fields in a versioned `sourceMetadata` field only if size/safety constraints are met; do not store arbitrary executable HTML.
- De-duplicate by source provider ID where trustworthy, otherwise by normalized URL/content fingerprint; let the user resolve ambiguous collisions.

## 7. Archive file format

Export a JSON envelope:

```json
{
  "format": "total-recall-archive",
  "formatVersion": 1,
  "exportedAt": "ISO-8601 timestamp",
  "appVersion": "semver",
  "conversations": [],
  "messages": [],
  "projects": [],
  "tags": [],
  "conversationTags": [],
  "savedItems": []
}
```

This is illustrative; implement full typed schemas and runtime validation. UUIDs remain stable across export/import. Import should preserve IDs when they do not collide with unrelated local entities; on collision, offer safe remapping and update all references.

## 8. Reliability and performance targets

- UI shows success/failure for every capture and import operation.
- A repeat capture of unchanged content does not create duplicate records.
- A failed parse never destroys a previously stored good snapshot.
- After the search index is warm, target under 1 second for a typical query on a test archive of 5,000 conversations / 50,000 messages on a mid-range recent laptop. Treat this as a benchmark target, not an assumed guarantee.
- Export and restore must round-trip the canonical fields and relations.
- Large imports should not freeze the UI; process in batches and expose progress.

## 9. Acceptance criteria

1. Install the extension in Chrome as an unpacked development build.
2. On a supported AI conversation page, explicitly enable its provider and capture a conversation.
3. Revisit/refresh the page; the existing conversation is updated rather than duplicated.
4. Disable the provider; subsequent navigation is not captured.
5. Search for a term that appears only in an assistant message and open the exact matching conversation/message.
6. Create a project and tag, assign them, filter the library, and verify that data persists after browser restart.
7. Save an excerpt and navigate from it to its source conversation.
8. Import an archive with preview, confirm, and verify records and relations.
9. Export and reimport to a fresh test profile; compare canonical record counts and content hashes.
10. Trigger malformed import and unsupported-page scenarios; receive clear errors without database corruption.
11. Run the Safari packaging smoke test and record known gaps before Phase 1 release.
