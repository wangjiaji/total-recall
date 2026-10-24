# Phase 1 Backlog — Implement in Order

Use one task at a time. Task acceptance criteria must be checked before proceeding. IDs are stable references for Cursor prompts.

## Foundation

### P1-001 — Scaffold and quality gates
- Create WXT + TypeScript + React project using current stable compatible versions.
- Add pnpm scripts for lint, typecheck, unit tests, Chrome build, Safari build.
- Add Vitest and a minimal test proving the setup works.
- Configure strict TypeScript and basic formatting/lint rules.
- Add `.cursor/rules/project.mdc` and link specs in the root README.
- Acceptance: clean install; commands run; Chrome build works; Safari build target exists or an explicit documented blocker is recorded.

### P1-002 — Domain types and Dexie v1 schema
- Define Conversation, Message, Project, Tag, ConversationTag, SavedItem, ImportJob, Settings types from `docs/06_DATA_MODEL.md`.
- Add Dexie schema version 1 and repository interfaces.
- Add tests for creation, retrieval, transactions, relation cleanup, and persistent reopen.
- Acceptance: repository tests pass; UI has no direct table writes.

### P1-003 — Archive import/export core
- Define versioned archive schema and runtime validator.
- Implement JSON archive exporter/importer, without UI initially.
- Add round-trip tests, ID collision tests, malformed-input tests.
- Acceptance: fixture round-trip preserves all Phase 1 entities/relationships; invalid files do not write data.

### P1-004 — Normalization and idempotent upsert
- Implement normalized snapshot validation, canonical URL/source keys, content hashes, message reconciliation, and transactional upsert.
- Add tests for unchanged repeated capture, changed streaming message, identical consecutive messages, updated title, and preserved tags/project/pinned state.
- Acceptance: repeated snapshots update existing records without losing user data.

## Library experience

### P1-005 — Library shell and navigation
- Add full-tab Library page, list/reader layout, popup shell, and open-library action.
- Add empty/loading/error states and accessible keyboard interactions.
- Acceptance: user can open Library, navigate to empty state, and see test fixture conversation data via repository.

### P1-006 — Conversation list and reader
- Render conversation metadata and ordered messages safely.
- Add open-original URL action and edit title.
- Render code and plain-text blocks safely; avoid raw HTML.
- Acceptance: long messages, code, LaTeX delimiters, Unicode, and malformed links render without crash or injection.

### P1-007 — Projects, tags, pin/archive, saved excerpts
- Add CRUD UI and repositories for projects/tags.
- Add pin/archive actions and excerpt/message saving with source references.
- Acceptance: relations persist; deletion behavior follows specs; excerpt links to source.

### P1-008 — Local full-text search
- Benchmark/select MiniSearch or another maintained local full-text library.
- Implement rebuildable search index, snippets, result navigation, filters.
- Test math/technical terms, Unicode, punctuation, exact search, filters, and index rebuild.
- Acceptance: search finds assistant-only content and provides the matching message context; search needs no network.

## Capture integrations

### P1-009 — Capture message contract and popup status
- Add typed runtime message contracts and structured capture status/errors.
- Add popup status and manual capture action with a stub adapter.
- Acceptance: success is shown only after persistence; errors are actionable.

### P1-010 — ChatGPT DOM adapter
- Create pure DOM parser and sanitized saved fixtures for ChatGPT.
- Handle SPA navigation, user/assistant roles, code/LaTeX text, partial messages, unsupported DOM.
- Acceptance: fixture tests pass; no unsent composer or auth data is captured.

### P1-011 — Claude DOM adapter
- Implement same contract and test suite with sanitized fixtures.
- Acceptance: fixture tests pass; unsupported layout fails safely.

### P1-012 — Gemini DOM adapter
- Implement same contract and test suite with sanitized fixtures.
- Acceptance: fixture tests pass; unsupported layout fails safely.

### P1-013 — Consent and optional host permissions
- Add per-provider enable/disable setting, permission requests, explanation UI.
- Register provider content scripts at runtime only after opt-in and permission grant; unregister on disable/permission removal (see `docs/02_ARCHITECTURE.md` §3).
- Ensure disabled providers cannot capture.
- Acceptance: provider permission and opt-in behavior works in Chrome; no blanket host permission.

### P1-014 — Auto-capture lifecycle and reconciliation
- Add debounced DOM mutation observer and SPA URL detection per adapter.
- Avoid excessive reads/writes; handle streaming and duplicate snapshots.
- Acceptance: updating an open conversation updates saved messages; navigation does not cross-capture the prior conversation.

## Import UX and finishing

### P1-015 — Generic Markdown importer
- Parse common role headings and warn on ambiguous format.
- Add preview UI before writes.
- Acceptance: valid, partial, and malformed fixtures produce useful preview/warnings.

### P1-016 — ChatGPT archive importer
- Verify parser against a real export format fixture available to the developer; sanitize before committing.
- Add preview, collision handling, progress, cancellation or safe abort semantics.
- Acceptance: imports supported records; unsupported fields are warned about, not silently fabricated.

### P1-017 — Import/export UI and restore
- Wire archive JSON and Markdown exports into UI; support export file name and result feedback.
- Implement confirmed import job and failure recovery.
- Acceptance: user can export, open a fresh test profile, import, and compare counts/content.

### P1-018 — Safari compatibility smoke test
- Build Safari target and package with the current supported Xcode workflow.
- Load/test extension in Safari development environment; record manifest/API and permission differences.
- Acceptance: documented Safari status and blocker list; no assumption that Chrome build equals distributable Safari app.

### P1-019 — Hardening and release checklist
- Run entire release checklist in `docs/09_TESTING_ACCEPTANCE.md`.
- Test large import responsiveness, export/import round trip, bad files, permissions, safe rendering.
- Review privacy copy and repository for secrets/logging.
- Acceptance: Phase 1 release gate is checked and known limitations are documented.

## Working rule

Do not combine more than one or two tightly coupled tickets in a Cursor prompt. If a ticket reveals a necessary architecture change, update this spec and tests before implementing a broad refactor.
