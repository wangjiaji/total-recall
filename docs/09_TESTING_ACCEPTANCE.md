# 09 — Testing Strategy and Release Gates

## 1. Test pyramid

### Unit tests
Pure domain logic and deterministic services:
- normalizers, hashing, source key generation, reconciliation;
- import parsers and validators;
- search query parsing, filtering, snippets, escaping;
- schema validation and migration helpers;
- export/import round trips;
- provider/API adapters with mocked responses;
- spaced repetition calculations (Phase 2);
- provenance and journal date logic (Phase 3).

### Integration tests
- Dexie transaction correctness and cascading deletion.
- Capture service receives a normalized snapshot and performs idempotent upsert.
- Import preview does not write; confirmed import does.
- Search cache rebuild matches canonical DB records.
- AI artifact generation writes artifact and provenance together.

### Browser smoke tests
- Extension installs/loads in Chrome development mode.
- Popup detects an unsupported page without errors.
- Library opens and persists data across reload.
- Optional permission flow works per provider.
- Content script sends typed snapshots to the runtime.
- Safari package can be built and loaded/tested in a development environment, with limitations recorded.

### Manual provider checks
Provider UIs change. Maintain a small checklist and re-run it after adapter edits or known website redesigns. Never assume fixture tests replace live checks.

## 2. Required commands

Choose exact scripts during scaffold and keep them stable. Expected equivalents:

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm build:chrome
pnpm build:safari
```

A developer should be able to run all non-browser tests from a clean checkout. Document any environment-specific Safari/Xcode command separately.

## 3. Test fixtures

- Use sanitized, synthetic, or consented fixture data only.
- Never commit a developer's full personal AI archive.
- Fixtures should cover long and short conversations, duplicate text, code, LaTeX, empty assistant messages, partial/streaming messages, unknown roles, missing timestamps, long titles, malformed input, unsafe URLs, and unusual Unicode.
- Provider DOM fixtures should have no cookies, account identifiers, or real personal conversation content unless carefully sanitized.

## 4. Phase 1 release gate

- [ ] `lint`, `typecheck`, unit tests, and integration tests pass.
- [ ] Chrome dev build installs and passes manual smoke test.
- [ ] Safari build/package smoke test attempted and gaps documented.
- [ ] User enables a provider before capture can occur.
- [ ] Live capture and refresh are idempotent.
- [ ] ChatGPT JSON and generic Markdown import preview/confirmation work.
- [ ] Search finds assistant-only text and returns correct context.
- [ ] Projects, tags, pin/archive, saved excerpts persist.
- [ ] JSON archive export/import round trip preserves canonical records/relations.
- [ ] Malformed import and unsupported capture cases fail safely.
- [ ] No API call, account, server, or telemetry required for core features.
- [ ] Permissions and privacy copy are reviewed.

## 5. Phase 2 release gate

- [ ] Selected-source preview and explicit confirm precede API requests.
- [ ] At least one direct provider and DeepSeek adapter work against mocked tests; remaining adapters follow the same contract.
- [ ] Provider errors/timeouts/rate limits show actionable UI.
- [ ] API secrets and raw prompts never appear in logs/exports.
- [ ] Generated notes/cards retain source refs and can be edited/deleted.
- [ ] Flashcard review events survive reload and scheduling is deterministic.
- [ ] No concept is automatically marked as mastered from exposure alone.

## 6. Phase 3 release gate

- [ ] Research claims are typed and source-linked.
- [ ] Generated synthesis distinguishes evidence, disagreement, uncertainty, and uncited claims.
- [ ] Journal entries are editable and linked to source activity.
- [ ] Timezone/date boundaries have tests.
- [ ] Export/import preserves research and journal relationships.
- [ ] Semantic search failure/deletion does not break full-text search.
- [ ] Sync is not shipped without a separate privacy/security design and consent.

## 7. Definition of done for each coding ticket

A ticket is complete only when:
- acceptance criteria are met;
- tests are added/updated;
- strict TypeScript checks pass;
- error/loading/empty states exist for relevant UI;
- no secret/content logging has been added;
- docs and schema migrations are updated if behavior or data changes;
- implementation does not pull in future-phase features without an explicit reason.
