# Total Recall — Coding-Agent Starter Pack

> Working title only. Product naming is intentionally undecided.

This repository specification describes a local-first browser extension that captures and organizes conversations from multiple AI websites, then turns selected conversations into durable learning and research assets.

## Start here

Read in this order:

1. `docs/00_PRODUCT_BRIEF.md` — problem, target user, product principles, non-goals.
2. `docs/01_ROADMAP.md` — the three phases and the gates between them.
3. `docs/02_ARCHITECTURE.md` — selected stack, boundaries, runtime architecture.
4. `docs/03_PHASE_1_ARCHIVE_SPEC.md` — the only phase to implement first.
5. `docs/06_DATA_MODEL.md` and `docs/07_PROVIDER_ADAPTERS.md` — domain and integration contracts.
6. `docs/08_SECURITY_PRIVACY.md` and `docs/09_TESTING_ACCEPTANCE.md` — mandatory constraints.
7. `docs/10_CURSOR_AGENT_WORKFLOW.md` and `.cursor/rules/project.mdc` — instructions for Cursor and other coding agents.
8. `tasks/PHASE_1_BACKLOG.md` — small implementation tickets in dependency order.

## Product in one sentence

**A private, local-first library for AI conversations that helps people find what they said, retain what they learned, and build connected knowledge over time.**

## Implementation strategy

Build one end-to-end vertical slice at a time. Phase 1 is a useful archive without an API key or backend. Do not implement the learning engine, research workspace, daily journal, sync, or semantic search before Phase 1 acceptance criteria pass.

Recommended first agent prompt:

> Read `README.md` and the referenced project specs. Do not implement features yet. Inspect the repository, report the current state, identify conflicts with the specs, and propose the smallest Phase 1 vertical slice with files to change and tests. Wait for approval before broad changes.

For a greenfield repository, the first implementation task is `P1-001` in `tasks/PHASE_1_BACKLOG.md`.

## Development

Requires Node 22+ and pnpm (version pinned in `package.json` via `packageManager`; run `corepack enable`, or prefix commands with `corepack`).

```bash
pnpm install          # also runs `wxt prepare` to generate .wxt/ types
pnpm lint             # ESLint (strict, type-checked) + Prettier check
pnpm typecheck        # tsc --noEmit, strict mode
pnpm test             # Vitest unit/integration tests (no browser needed)
pnpm test:chrome      # local macOS Chrome smoke against installed Google Chrome
pnpm build            # both targets
pnpm build:chrome     # .output/chrome-mv3 — load unpacked at chrome://extensions
pnpm build:safari     # .output/safari-mv3 — web extension files only
pnpm dev              # Chrome dev mode with reload
```

All browsers build as Manifest V3 (WXT defaults Safari to MV2) so the optional-host-permission model is the same everywhere. `pnpm package:safari` builds `.output/safari-mv3`, checks its manifest, and wraps it into an Xcode project under `.output/safari-macos`. The unpacked Chrome directory is not a loadable Safari extension. The Xcode build and Safari load steps are in `docs/09_TESTING_ACCEPTANCE.md`.

`pnpm test:chrome` is the local macOS command for the Chrome procedure in `docs/09_TESTING_ACCEPTANCE.md`. It builds `.output/chrome-mv3`, then launches the installed Google Chrome at `/Applications/Google Chrome.app` with a temporary profile. It does not download Chrome for Testing, and passing it does not check off the Phase 1 release-gate smoke item.

## Decisions at a glance

- Browser extension: WXT + TypeScript + React.
- Database: IndexedDB via Dexie; local-only in Phases 1 and 2.
- Primary UI: full-tab Library page; small toolbar popup for quick capture/open-library actions.
- Capture: provider-specific DOM adapters, behind explicit user opt-in and optional host permissions. No private/undocumented provider APIs.
- Search: local full-text search first; semantic search is deferred.
- AI API use: introduced in Phase 2; user chooses the provider/model and explicitly selects what content to send.
- Browser target: Chrome is the primary development target; validate Safari packaging and API compatibility early, and maintain a shared codebase.
- No mandatory account, backend, telemetry, or cloud sync in the initial product.

## Official technical references

- [WXT](https://wxt.dev/)
- [WXT Safari packaging guidance](https://github.com/wxt-dev/wxt/blob/main/docs/guide/essentials/publishing.md)
- [Chrome content scripts](https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts)
- [Chrome extension storage](https://developer.chrome.com/docs/extensions/develop/concepts/storage-and-cookies)
- [Apple Safari Web Extensions](https://developer.apple.com/documentation/SafariServices/safari-web-extensions)
- [Dexie documentation](https://dexie.org/docs)
- [MiniSearch documentation](https://lucaong.github.io/minisearch/)

Confirm current browser and framework docs at implementation time; extension APIs and packaging procedures can change.
