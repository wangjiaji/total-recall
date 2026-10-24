# 08 — Security, Privacy, and Data Handling

These requirements are mandatory, not optional product polish.

## 1. Data-handling defaults

- Canonical archive stored locally in the extension's origin database.
- No first-party server, account, telemetry, analytics, or background sync in Phases 1–2.
- No API calls required for archive/search/organization/export.
- Capture is off until the user explicitly enables a supported provider.
- AI requests operate only on user-selected content after a preview/confirmation.
- API usage logs omit raw prompts and responses by default.

## 2. Permissions

- Request the smallest permission set possible.
- Prefer optional host permissions for provider domains and request one provider at a time.
- Explain why each permission is required before/at the request point.
- Do not add broad `https://*/*` access as a shortcut.
- Do not collect browsing history, cookies, tabs across unrelated sites, or form input.
- Browser-specific code lives behind a small platform abstraction.

## 3. Untrusted content

Treat website text, imported files, model output, and source metadata as untrusted:
- Never use `innerHTML` with raw archive/model content.
- Sanitize Markdown rendering and block dangerous URL schemes.
- Do not execute imported scripts or remote code.
- Validate runtime messages between content scripts and extension pages.
- Apply size limits to imports, message bodies, model output, and attachments.
- Prevent prompt injection in archived text from triggering hidden tool use or unauthorized API calls. Archived content is data, not authority.

## 4. API credentials (Phase 2)

- Never include secrets in source code, repository fixtures, logs, exports, crash reports, or AI prompts.
- Keep keys in the extension's local settings store only after explaining limitations. Browser-local storage is not equivalent to a dedicated secure enclave or OS keychain; do not market it as such.
- Display key fields masked; do not reveal a stored key on reopening settings.
- Provide delete/replace actions.
- Avoid sending keys to a first-party server. Direct API requests should go to the configured provider endpoint only.
- Validate API-compatible base URLs and reject unexpected schemes. Consider SSRF-like risks from user-configured local endpoints; restrict behavior to explicit user-configured URLs and do not silently probe private network ranges.
- Ensure errors do not echo authorization headers or full request objects.

## 5. Import/export

- Show exactly which data types are included in exports.
- Exclude API keys, local secret material, and transient diagnostics.
- Version the archive format and validate on import.
- Warn users that an exported archive may contain sensitive conversation contents.
- Never send imported files anywhere without an explicit AI task and source preview.

## 6. Future sync

Sync is out of scope until separately designed. Before implementation, define threat model, encryption at rest/in transit, key recovery, device loss handling, conflict resolution, deletion propagation, metadata leakage, and whether the server can decrypt content. “Encrypted” must not be claimed without a reviewed protocol and tested key management.

## 7. Diagnostics

Safe diagnostics may include provider ID, adapter version, error code, elapsed time, record counts, and app version. Do not log transcript text, source message text, full URLs containing sensitive IDs unless necessary and consented, API keys, or full API payloads.

## 8. Security acceptance checklist

- Search the repository for accidental secrets before commit.
- Confirm the package manifest asks only for expected permissions.
- Confirm no analytics/network call occurs on app startup.
- Confirm disabled providers do not capture content.
- Confirm prompt composer text is not stored by live capture.
- Verify malicious Markdown/HTML and `javascript:` URLs render safely.
- Verify imported giant/malformed inputs fail without freezing or corrupting DB.
- Verify export contains no provider keys or secret settings.
- Verify API errors and debug logs do not contain authorization headers or conversation content.
