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
- Extension installs/loads in Chrome by the automation method below.
- Popup detects an unsupported page without errors.
- Library opens and persists data across reload.
- Optional permission flow works per provider.
- Content script sends typed snapshots to the runtime.
- Safari package can be built and loaded/tested in a development environment, with limitations recorded.

### Chrome extension automation

Branded Google Chrome 137 and later ignores `--load-extension`. This was confirmed on Chrome 156. Developer mode on an already-open `chrome://extensions` page does not open a debugging port, so that window cannot be attached to or clicked through by an agent.

Load `.output/chrome-mv3` in a separate Chrome process, then drive the extension pages over the DevTools pipe:

1. `pnpm build:chrome` writes the unpacked build to `.output/chrome-mv3`.
2. Launch Google Chrome with a fresh `--user-data-dir`, `--remote-debugging-pipe`, `--no-first-run`, and `--no-default-browser-check`. Do not pass `--disable-extensions`. Do not reuse the daily profile; a fresh profile is an empty archive and leaves the user's Chrome data alone.
3. Chrome reads DevTools messages from file descriptor 3 and writes them to file descriptor 4. Each message is one JSON object followed by a NUL byte.
4. Send `Extensions.loadUnpacked` with the absolute path of `.output/chrome-mv3`. The result `id` is the extension id. This succeeds on a fresh profile; the Developer mode toggle is not required for this command. `--enable-unsafe-extension-debugging` is not present in Chrome 156 and is not required.
5. Open `chrome-extension://<id>/popup.html` and `chrome-extension://<id>/library.html` with `Target.createTarget`. Attach with `Target.attachToTarget` and `flatten: true`. Use `Runtime.evaluate` and `Input.dispatchKeyEvent` for clicks, text, and keyboard checks.
6. Terminate that Chrome process and delete the temporary profile.

These do not load the extension:

- `--load-extension` and `--disable-extensions-except` on branded Google Chrome. Chrome for Testing and Chromium still accept `--load-extension`.
- Playwright MCP and the Cursor IDE browser. Both drive a browser that is already running. Neither accepts Chrome launch flags nor exposes `Extensions.loadUnpacked`.
- Connecting to the user's already-open Chrome. That process is not listening on a debugging pipe or port.

`pnpm test` does not launch a browser. Provider-page checks and the Safari packaging check stay manual.

Extension-page checks (popup, library, and other `chrome-extension://` pages) use the Chrome procedure below. Provider-site checks stay manual. Playwright MCP and the Cursor IDE browser cannot load this extension: they control a browser that is already running, and neither accepts a launch flag or an unpacked path.

### Automating Chrome extension smoke tests

Verified on Google Chrome 156.0.8078.48 (macOS arm64). Branded Chrome 137 and later ignores `--load-extension` and `--disable-extensions-except`. Chrome for Testing and Chromium still honor `--load-extension`; the procedure below uses the installed branded Chrome instead, with no extra browser download.

On macOS, `pnpm test:chrome` is the local command for this procedure. It builds the unpacked Chrome extension, then runs `tests/chrome/run.mjs` with Node's test runner. It uses the installed Google Chrome and does not download Chrome for Testing. Passing that command does not check off the Phase 1 release-gate smoke item.

Developer mode on an already-open `chrome://extensions` page does not start a debugging port, and that profile has no `DevToolsActivePort` file. Do not attach to the daily profile. Launch a separate Chrome process with a fresh `--user-data-dir` so the run cannot read or write the developer’s archive.

1. Build with `pnpm build:chrome`. The unpacked directory is `.output/chrome-mv3`.
2. Spawn `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome` with a temporary `--user-data-dir`, `--remote-debugging-pipe`, `--no-first-run`, `--no-default-browser-check`, and `about:blank`. Leave the process attached. In Node, `stdio: ['ignore', 'pipe', 'pipe', 'pipe', 'pipe']` assigns the pipe: the parent writes Chrome DevTools Protocol messages to fd 3 (`stdio[3]`) and reads from fd 4 (`stdio[4]`). Each message is one JSON object followed by a `NUL` byte.
3. On that browser session, send `Extensions.loadUnpacked` with `path` set to the absolute `.output/chrome-mv3` directory. The result `id` is the extension id. This does not require the extensions-page Developer mode toggle. `--enable-unsafe-extension-debugging` is not present in the Chrome 156 binary and is not required.
4. Open pages with `Target.createTarget` at `chrome-extension://<id>/popup.html` and `chrome-extension://<id>/library.html`. Attach with `Target.attachToTarget` and `flatten: true`, then use `Runtime.evaluate` and `Input.dispatchKeyEvent` on that session. `browser.tabs.create` from the popup page is what opens the library tab.
5. Terminate that Chrome process and delete the temporary profile. Do not log conversation text, prompts, or source URLs from the session.

### Safari packaging

`pnpm package:safari` is the macOS command for this procedure. It is not part of `pnpm test`, and running it does not check the Phase 1 release-gate box by itself.

Prerequisite: `xcode-select -p` prints a path inside `Xcode.app`. Command Line Tools alone do not ship the packager.

1. On macOS, run `pnpm package:safari`. It builds `.output/safari-mv3`, checks that manifest, and wraps it into an Xcode project under `.output/safari-macos`. The packager warns `manifest.json is missing icons`. That warning is expected and recorded, not fixed.
2. Find the `.xcodeproj` under `.output/safari-macos` (currently `Total Recall/Total Recall.xcodeproj`) and run `xcodebuild -list -project <path>`. Quote every path that contains `Total Recall`. Build the app scheme it lists (currently `Total Recall`) with `-configuration Debug -destination 'platform=macOS' -derivedDataPath .output/safari-macos/DerivedData`, so the built `.app` stays in that child.
3. Sign with no development team. First try ad-hoc: `CODE_SIGN_STYLE=Manual CODE_SIGN_IDENTITY=- DEVELOPMENT_TEAM=`. If that fails, try `CODE_SIGNING_ALLOWED=NO`. If Safari still refuses the built app, quote the refusal and stop.
4. Open `DerivedData/Build/Products/Debug/Total Recall.app` once so macOS registers the extension. In Safari Settings > Advanced, turn on "Show features for web developers". Then, under Settings > Developer, turn on "Allow unsigned extensions". Safari turns that switch off again on every quit. Finally, enable Total Recall under Settings > Extensions. If this Safari version labels those settings differently, record the actual labels.

On 2026-11-13, Xcode 27.2 (build 27B52) built the scheme `Total Recall` with this command and printed `** BUILD SUCCEEDED **`. `CODE_SIGNING_ALLOWED=NO` was not used. `codesign -dv` reported `Signature=adhoc` for the app and the `.appex`. The checklist result is the Safari row in `docs/PROVIDER_COMPATIBILITY.md`.

```bash
xcodebuild -project ".output/safari-macos/Total Recall/Total Recall.xcodeproj" -scheme "Total Recall" -configuration Debug -destination 'platform=macOS' -derivedDataPath .output/safari-macos/DerivedData CODE_SIGN_STYLE=Manual CODE_SIGN_IDENTITY=- DEVELOPMENT_TEAM=
```

The checklist below is recorded later as pass, fail, or not observed. Visible sentences are the evidence. The popup does not show status codes.

Popup:

- On an ordinary `https` page, the popup shows `Unsupported page.` It does not show `Enable ChatGPT`. That button exists only when the active tab is already a provider page.
- On `about:blank` or a Safari-internal page, the popup shows both `Unsupported page.` and `Total Recall can't see this tab. Open it from the page you want to capture.`
- `activeTab` failing looks like that second sentence, or `Could not check this page.`
- Open Library from the popup. Import [tests/fixtures/archive/v1-round-trip.json](../tests/fixtures/archive/v1-round-trip.json), reload the library page, and confirm the rows are still there.

Library settings, in [src/components/library/ProviderSettings.tsx](../src/components/library/ProviderSettings.tsx). Enable ChatGPT here. Do not enable it from the popup on a normal page.

- Before enable, the ChatGPT row is `Off` with button `Enable ChatGPT`.
- `Enable ChatGPT` requests the optional host and `scripting` without opening a provider thread. Record whether Safari shows those prompts.
- A row of `On` with `Turn off ChatGPT` means enable plus sync returned. It does not prove `scripting.getRegisteredContentScripts()` ran. That call is not on screen. If the background worker cannot be inspected (Safari Develop menu > Web Extension Background Content), record that as the blocker for the registration check.
- `Could not start capture.` with button `Retry` means sync failed. The status still says `On`. Record it as a sync failure.
- While the row is `On`, the detail text is still `Capture stops. Chrome's site permission stays granted until you remove it in Chrome's extension settings.` Record that string. Do not edit it.
- Turn the provider off. The row returns to `Off` and `Enable ChatGPT`, with that same detail sentence.
- If Safari settings can revoke the host permission, do that and reload the library. `Permission missing` together with `Allow ChatGPT` means the stored `enabled` flag is still true and the grant is gone. That is the `permissions.onRemoved` invariant. `Off` together with `Enable ChatGPT` means the flag was cleared, which is a failure.

Leave these two checks unobserved unless the named event happens. Do not mark either passed because of a library import, and do not replace the "unverified in Safari" sentence in the decisions doc with a pass.

- `capture/watch-changed` is `tabs.sendMessage`. It is observed only when a content script actually receives it.
- The library refresh hop is Dexie `storagemutated`. It is observed only when a service-worker write updates an already-open library page.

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
pnpm test:chrome
```

`pnpm test:chrome` is the local macOS command for the Chrome procedure above. A developer should be able to run all non-browser tests from a clean checkout. Document any environment-specific Safari/Xcode command separately.

## 3. Test fixtures

- Use sanitized, synthetic, or consented fixture data only.
- Never commit a developer's full personal AI archive.
- Fixtures should cover long and short conversations, duplicate text, code, LaTeX, empty assistant messages, partial/streaming messages, unknown roles, missing timestamps, long titles, malformed input, unsafe URLs, and unusual Unicode.
- Provider DOM fixtures should have no cookies, account identifiers, or real personal conversation content unless carefully sanitized.

## 4. Phase 1 release gate

- [ ] `lint`, `typecheck`, unit tests, and integration tests pass.
- [ ] Chrome dev build loads through the extension automation method and passes the smoke test.
- [x] Safari build/package smoke test attempted and gaps documented.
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
