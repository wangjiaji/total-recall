# 02 — Architecture and Technical Decisions

## 1. Selected stack

| Concern | Default | Rationale |
|---|---|---|
| Browser extension framework | WXT | Shared WebExtension codebase, TypeScript, build targets for Chrome and Safari; Safari still needs separate packaging/testing. |
| Language | TypeScript, strict mode | Domain contracts and provider adapters benefit from explicit types. |
| UI | React | Familiar component model; main Library runs as an extension page. |
| Styling | CSS modules or a small utility layer | Keep UI dependencies modest; accessible system should not depend on a large design system. |
| Local database | IndexedDB through Dexie | Structured local records, migrations, transactional writes. |
| Search | MiniSearch behind a `SearchIndex` interface | Local full-text index; rebuildable cache; replaceable after benchmarking. |
| Unit tests | Vitest | Fast pure-function and service tests. |
| Browser-level tests | DevTools pipe plus `Extensions.loadUnpacked` for Chrome extension pages (`docs/09_TESTING_ACCEPTANCE.md`). Manual smoke tests for provider sites and Safari packaging. | Branded Chrome 137+ ignores `--load-extension`. Playwright MCP cannot load an unpacked extension. |
| Package manager | pnpm | Reproducible workspace and script commands. |

Versions must be selected as current stable versions at project initialization and committed in the lockfile. Do not guess versions from this specification.

## 2. Repository layout

Recommended structure after the initial scaffold (adapt to WXT conventions, but preserve the boundaries):

```text
total-recall/
├── .cursor/rules/project.mdc
├── docs/
├── tasks/
├── entrypoints/
│   ├── background.ts
│   ├── popup/                 # compact capture/status/open-library UI
│   ├── library/               # full-tab application
│   ├── chatgpt.content.ts     # DOM adapter entry point (runtime-registered, see §3)
│   ├── claude.content.ts
│   └── gemini.content.ts
├── src/
│   ├── domain/                # pure types and invariants
│   ├── db/                    # Dexie schema, migrations, repositories
│   ├── capture/               # common capture contracts and orchestration
│   │   └── adapters/
│   ├── importers/             # archive parsers and import preview
│   ├── search/                # index, query parser, snippets
│   ├── features/              # feature-oriented use cases
│   ├── components/            # shared UI components
│   ├── platform/               # browser API wrappers
│   └── utils/
├── tests/
│   ├── fixtures/              # sanitized export JSON and saved DOM fixtures
│   ├── unit/
│   └── integration/
├── wxt.config.ts
├── package.json
├── tsconfig.json
└── README.md
```

WXT entrypoint discovery has its own conventions. Before adding files, the coding agent must check the current WXT docs and configure entrypoints accordingly. The tree is a logical target, not an instruction to fight the framework.

## 3. Runtime components

### Content scripts

- Run only on explicitly supported hostnames, after the user grants the relevant optional host permission.
- Never declare provider content scripts statically in the manifest: `content_scripts` match patterns grant host access at install time. Define them with WXT `registration: 'runtime'`, list provider hosts only in `optional_host_permissions`, and register the script with `scripting.registerContentScripts` after the user enables the provider and grants permission. Unregister on disable or permission removal, and re-check registrations on startup.
- Extract only the visible rendered conversation content from the page DOM.
- Do not use undocumented provider endpoints, page-internal stores, cookies, or authentication tokens.
- Never store, transmit, or log unsent composer text. The opt-in math preview may read it in-page to render a local preview.
- Normalize data with a provider adapter, then send a typed snapshot to the extension runtime.
- Use debounced DOM observation and SPA URL-change detection; disconnect observers when no longer applicable.

### Background/service worker

- Route typed messages between content scripts and extension pages.
- Coordinate capture jobs, optional permission requests, and archive operations.
- Never assume the service worker stays alive; every action must be restart-safe and persist durable work before completing.
- Keep it small. Business logic belongs in testable modules, not a long-lived in-memory singleton.

### Library page

- The primary UX: conversation list, search, filters, conversation reader, project/tag management, saved excerpts, import/export, settings.
- May be open in a tab. Do not make core features depend on a Chrome-only side panel API.

### Popup

- Current-site/provider status.
- Capture current conversation / refresh capture.
- Show last capture result and missing-permission instructions.
- Open Library.
- Avoid putting the full archive UI in the popup.

### Database and repositories

- All application data reads/writes go through repositories or use-case services.
- UI components must not write directly to Dexie tables.
- Database changes must use Dexie version migrations and tests.
- Search indexes are derived caches and can be rebuilt from canonical DB records.

## 4. Data flow

```text
Provider webpage
  -> provider-specific DOM adapter
  -> normalized CaptureSnapshot
  -> typed runtime message
  -> capture service
  -> transactional conversation/message upsert
  -> search index update/rebuild queue
  -> Library UI
```

For AI jobs in Phase 2:

```text
User-selected source records
  -> preview/consent/cost estimate
  -> task builder with token/size limits
  -> API provider adapter
  -> structured output validation
  -> editable artifact + provenance record
```

## 5. Core architectural rules

1. Domain code must not import React, browser APIs, or provider-specific DOM selectors.
2. Provider DOM adapters must output common domain snapshots; they do not write to the DB directly.
3. Importers must parse into the same normalized representation as live capture. Provider importers produce a capture snapshot; the app’s own versioned archive restores canonical rows, as specified in §7 of `docs/03_PHASE_1_ARCHIVE_SPEC.md`.
4. IDs are stable UUIDs generated by the app unless a source provider has a trustworthy stable ID; provider IDs are stored separately.
5. All captures and imports must be idempotent.
6. Do not store rendered HTML as the canonical transcript. Store normalized text/content blocks and limited safe metadata. Keep raw source only when justified and explicitly versioned.
7. Store source URL and capture timestamp even when provider timestamps are unavailable.
8. Use migrations for any schema change. Never silently drop fields during an import or migration.
9. Treat all imported content and all LLM output as untrusted data; render as text/Markdown with sanitization, never inject arbitrary HTML.
10. No network call should be required to open, search, tag, or export the archive.

## 6. Search design

- Implement `SearchIndex` as a replaceable service, initially backed by MiniSearch or another maintained local library selected after a small benchmark.
- Index conversation title and each message's normalized plain text; preserve the exact original text for display.
- Return conversation ID, matching message ID, match ranges/snippet, and score.
- Search exact terms including technical words and symbols as well as ordinary prose. Add tests for `\dot{q}`, `Christoffel`, `T^*M`, `Hodge star`, and punctuation-heavy input.
- Filters (provider/date/project/tag/pinned/archived) should compose with text queries.
- The index is a cache: database content remains canonical; rebuild must be safe.
- If indexing is in progress, show status and allow basic library browsing; do not display a false “no results” state.

## 7. Browser compatibility

- Use the WebExtension `browser` abstraction supported by the selected WXT setup; isolate any Chrome-specific APIs behind `src/platform`.
- Request only required permissions. Prefer optional host permissions to blanket access to every website.
- Build every target as Manifest V3 (`manifestVersion: 3` in `wxt.config.ts`). WXT defaults Safari to MV2, which has no `optional_host_permissions`. Safari support for MV3 optional host permissions and runtime content-script registration must be verified in P1-018; record gaps in `docs/PROVIDER_COMPATIBILITY.md`.
- Make a Chrome development build the primary iterative target, but create an early Safari package/smoke-test milestone. Safari needs Xcode-based packaging/wrapping for distribution, even when most source code is shared.
- No core business logic may depend on Chrome-specific side panel, storage, or scripting APIs without a fallback.

## 8. Architecture decision records

### ADR-001: Local-first, no backend in Phases 1–2

**Decision:** archive and user settings remain local. AI API calls go directly from the extension to the selected provider where technically supported. No first-party server is required.

**Trade-off:** users manage their own backups and API credentials; multi-device synchronization is deferred.

### ADR-002: Browser-page capture instead of private APIs

**Decision:** use supported extension DOM access to extract visibly rendered conversations. Build importers separately.

**Trade-off:** provider DOM changes can break capture; mitigated by fixtures, graceful errors, small adapters, and manual capture.

### ADR-003: Full-tab Library instead of browser-specific side panel

**Decision:** the full Library page is the canonical app surface; popup is only a quick entry point.

**Trade-off:** one extra tab, but better Chrome/Safari portability and more space for search/reading.

### ADR-004: Pluggable full-text search

**Decision:** search through an abstraction, use a client-side local index initially, benchmark with realistic archives, and permit replacement.

**Trade-off:** no database-native FTS; index rebuilds and performance need tests.
