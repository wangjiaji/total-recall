# 01 — Three-Phase Roadmap

This roadmap is gate-based, not date-based. Do not start the next phase until the previous phase is usable and its acceptance criteria have passed.

## Phase 1 — Archive and retrieval

### Goal
Make the product valuable without any LLM API key: reliably capture/import, organize, search, inspect, and export conversations locally.

### Included
- Chrome extension build with a shared WebExtension codebase.
- Early Safari build/packaging smoke test to expose compatibility blockers.
- Library page and small popup.
- Opt-in capture for selected AI websites, starting with ChatGPT, Claude, and Gemini.
- Manual capture action plus opt-in live updates for supported pages.
- Import from the app's own versioned JSON archive, generic Markdown transcripts, and ChatGPT's user-export JSON format (verify against real, user-provided test fixtures); provider importers remain modular. There is no "generic JSON" importer in Phase 1.
- Local full-text search across conversation titles and message text.
- Provider/date/project/tag filters.
- Projects, tags, pin/archive, saved excerpts, original source links.
- Export and restore using a versioned archive format; Markdown export is also supported.
- Status/error UI for unsupported pages, missing permissions, parse failures, and duplicate imports.

### Excluded
- LLM calls, embeddings, flashcards, quiz engine, daily journal, research graph, cloud sync, accounts, collaboration.

### Exit gate
All Phase 1 acceptance criteria in `docs/03_PHASE_1_ARCHIVE_SPEC.md` and `docs/09_TESTING_ACCEPTANCE.md` pass. At least one full capture → search → save excerpt → export → reimport path works.

## Phase 2 — Learning workspace and model APIs

### Goal
Turn selected archived material into editable and source-linked learning assets.

### Included
- API provider settings and adapter interface.
- Initial adapters: OpenAI, Anthropic, Google Gemini API, DeepSeek, and generic OpenAI-compatible endpoint where compatible.
- User-configurable model ID; no hard-coded assumption that all providers share identical features.
- API key entry, local storage, test-connection action, per-task model selection, token/cost estimates where possible, and usage records without logging prompt content.
- User-triggered operations on selected conversations/messages: summarize, extract concepts, create notes, create flashcards, generate quizzes, and compare explanations.
- Concept records, prerequisite/link edges, self-assessed understanding state, quiz sessions, review history, and spaced-repetition scheduling.
- LaTeX-safe note and card editing/rendering.
- Source references on all generated artifacts.

### Guardrails
- No silent upload of the entire archive.
- Preview the source content and disclose destination provider before sending it.
- Never label generated mathematical content “verified” unless a separate verification procedure actually ran.
- User can edit every generated artifact.

### Exit gate
A user can select source text, choose an API provider/model, preview what will be sent, generate a note and a flashcard deck, edit them, review a card, and trace every artifact back to source messages. Tests cover provider failures, invalid keys, timeouts, and cost/usage accounting.

## Phase 3 — Research workspace and personal journal

### Goal
Support long-running investigations and reconstruct the user's work over time.

### Included
- Daily activity timeline and editable daily/weekly journal entries.
- Explicit activity capture from saved conversations, manual entries, and user-selected actions; no stealth browser-wide surveillance.
- Research workspaces organized around questions or projects.
- Claims, evidence, sources, decisions, open questions, and next actions, all source-linked.
- Cross-conversation synthesis and model comparison with traceable source passages.
- Concept graph visualization and evidence-aware concept relationships.
- Optional semantic search; prefer local embeddings where quality/performance is adequate, with explicit opt-in if remote embedding APIs are used.
- Optional sync/backups only as a separately designed and threat-modeled feature. Do not infer that “local-first” implies sync is in scope.

### Exit gate
A user can ask a research question, gather evidence from multiple archived conversations and imported sources, distinguish sources from model-generated claims, record a decision, and later reconstruct the investigation through its history. Daily summaries are editable and linked to their source activities.

## Dependencies and phase boundaries

- Phase 1 establishes IDs, normalized messages, source links, archive versioning, and local database migrations. Phase 2 and 3 depend on these foundations.
- Phase 2 should add tables through forward-only migrations; do not redesign Phase 1 records without a migration.
- Phase 3 should reuse the same provenance model rather than storing unsupported summaries in an unrelated format.
- Keep APIs behind interfaces so future providers can be added without changing domain code.

## Explicit prioritization rule

If time is constrained, prioritize this order: data integrity → reliable capture/import → search → export/restore → organization UX → Safari validation → learning artifacts → research automation. Never sacrifice archive portability or provenance for a faster demo.
