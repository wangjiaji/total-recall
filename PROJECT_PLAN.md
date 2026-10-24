# Project Plan — Total Recall

> Working title only. This plan is the human-readable top-level map. Detailed coding-agent specifications are in `docs/`.

## Product goal

Build a local-first browser extension that brings conversations from ChatGPT, Claude, Gemini, and later providers into one searchable archive. Over time, the archive becomes a learning system and a source-linked research notebook.

## Architecture at a glance

```text
ChatGPT / Claude / Gemini webpages        User-supplied exports
              |                                     |
     Provider DOM adapters                    Import adapters
              |                                     |
              +------------ normalized records ------+
                                    |
                         Local IndexedDB / Dexie
                                    |
                +-------------------+------------------+
                |                   |                  |
             Search             Projects/tags       Saved excerpts
                |                   |                  |
                +-------------------+------------------+
                                    |
                       Phase 2: selected-content AI
                                    |
                 Notes / flashcards / quizzes / concepts
                                    |
                     Phase 3: research / journal / graph
```

## The three phases

### Phase 1 — Archive and retrieval

**Purpose:** reliable utility without requiring an API key, account, or backend.

Deliver: opt-in capture for supported providers; imports; full-text search; conversation reader; projects, tags, pin/archive; saved excerpts; versioned JSON and Markdown export; import/export round-trip tests; Chrome build plus early Safari packaging smoke test.

**Do not build yet:** LLM calls, flashcards, concept graph, journal, cloud sync, accounts, telemetry, or semantic search.

**Gate to Phase 2:** users can repeatedly capture/import/search/organize/export/restore without data loss, and unsupported pages fail clearly rather than corrupting records.

### Phase 2 — Learning workspace and LLM APIs

**Purpose:** turn selected content into editable, source-linked notes, concepts, flashcards, and quizzes.

Deliver: provider adapter interface; user-configured OpenAI, Anthropic, Gemini, DeepSeek, and compatible endpoint support; source preview and confirmation; cost/usage estimates where possible; validated structured outputs; LaTeX-safe notes; review history and spaced repetition.

**Gate to Phase 3:** generated artifacts preserve provenance, all AI processing is explicit, user edits are durable, and provider failures/secrets are handled safely.

### Phase 3 — Research workspace and journal

**Purpose:** support long-running investigations and a reliable timeline of what the user studied, decided, and still needs to resolve.

Deliver: research questions, claims/evidence/decisions, source-linked synthesis, editable daily/weekly journal, concept graph, optional semantic search. Sync remains a separate design decision, not an automatic Phase 3 requirement.

**Gate to wider release:** source claims are traceable, conflicts and uncertainty are visible, export/import remains full-fidelity, and the product remains useful with AI disabled.

## Technical defaults

- **Framework:** WXT + TypeScript + React.
- **DB:** IndexedDB via Dexie; no first-party backend in Phases 1–2.
- **Search:** local full-text index behind a replaceable interface.
- **UI:** full-tab Library and a small browser popup; avoid dependence on Chrome-only side panels.
- **Capture:** DOM adapters on supported websites, using optional host permissions and explicit per-provider opt-in. No private/undocumented endpoints.
- **AI API:** Phase 2; user chooses provider/model and only selected source content is sent after confirmation.
- **Data ownership:** versioned JSON archive plus Markdown export; API keys excluded from exports.
- **Testing:** pure parser tests, DB/integration tests, sanitized provider fixtures, and live smoke tests for current website UIs.

## Repository layout after scaffold

```text
total-recall/
├── .cursor/rules/project.mdc
├── docs/
│   ├── 00_PRODUCT_BRIEF.md
│   ├── 01_ROADMAP.md
│   ├── 02_ARCHITECTURE.md
│   ├── 03_PHASE_1_ARCHIVE_SPEC.md
│   ├── 04_PHASE_2_LEARNING_SPEC.md
│   ├── 05_PHASE_3_RESEARCH_JOURNAL_SPEC.md
│   ├── 06_DATA_MODEL.md
│   ├── 07_PROVIDER_ADAPTERS.md
│   ├── 08_SECURITY_PRIVACY.md
│   ├── 09_TESTING_ACCEPTANCE.md
│   ├── 10_CURSOR_AGENT_WORKFLOW.md
│   ├── DECISIONS_AND_OPEN_QUESTIONS.md
│   └── PROVIDER_COMPATIBILITY.md
└── tasks/PHASE_1_BACKLOG.md
```

Once the actual source repository exists, add implementation directories (`entrypoints/`, `src/domain/`, `src/db/`, `src/capture/`, `src/importers/`, `src/search/`, `src/features/`, `tests/`) according to `docs/02_ARCHITECTURE.md`.

## First implementation sequence

1. Create the repository and put this spec pack at its root.
2. Open it in Cursor.
3. Ask the agent to **inspect and plan only**, using the prompt in `README.md`.
4. Implement `P1-001` (scaffold and quality gates).
5. Work through `tasks/PHASE_1_BACKLOG.md` one ticket at a time.
6. Test Safari packaging early; Apple supports common WebExtension technologies but distribution still requires a Safari app-extension packaging workflow. Do not leave Safari validation until the end.
7. Do not start Phase 2 until the Phase 1 release checklist passes.

## Technical references

- [WXT](https://wxt.dev/)
- [WXT publishing and Safari packaging notes](https://github.com/wxt-dev/wxt/blob/main/docs/guide/essentials/publishing.md)
- [Apple Safari Web Extensions](https://developer.apple.com/documentation/SafariServices/safari-web-extensions)
- [Chrome content scripts](https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts)
- [Chrome extension storage](https://developer.chrome.com/docs/extensions/develop/concepts/storage-and-cookies)
- [Dexie](https://dexie.org/docs)
- [Cursor project rules](https://cursor.com/docs/rules)

Re-check official docs at implementation time because extension APIs, packaging commands, and provider export/API formats can change.
