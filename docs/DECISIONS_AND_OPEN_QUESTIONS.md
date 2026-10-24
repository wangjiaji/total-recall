# Decisions and Open Questions

## Defaults already selected

| Question | Initial decision | Revisit when |
|---|---|---|
| First target | Individual power user / self-learner | After usability interviews |
| Storage | Local only, IndexedDB/Dexie | Sync is explicitly scoped in Phase 3 or later |
| Primary app UI | Full-tab Library | User testing shows a different interaction is materially better |
| Capture | Visible DOM, opt-in per provider | A provider offers a documented stable export/API that is better |
| First supported web captures | ChatGPT, Claude, Gemini | A test fixture proves another provider can be added reliably |
| First imports | Own JSON archive, generic Markdown, ChatGPT export JSON | Representative exports for other providers are available |
| Search | Local full-text first | Benchmark indicates real user need for semantic search |
| API calls | Phase 2, direct to user-selected provider | Requirements change through explicit decision |
| API key storage | Local, masked UI, honest security warning | A native companion app/OS credential storage is introduced |
| Sync | Out of scope | Threat model and encryption/recovery design approved |
| Product name | Undecided | Brand/domain/trademark research occurs |

## Product questions to answer through prototype use—not before starting

1. Is auto-capture on each enabled provider the default, or should a provider be manual-only until the user opts in again? Initial spec: per-provider opt-in followed by auto-capture.
2. Should a conversation belong to exactly one primary project, or multiple projects? Initial spec: zero or one project, multiple tags.
3. Is the saved item model sufficient, or do users need a separate first-class note in Phase 1? Initial spec: excerpts and a small user note; structured learning notes are Phase 2.
4. How much context should be included when a user saves one message? Initial spec: save exact message/excerpt with source pointer; add “include adjacent messages” later if needed.
5. Which Safari version/device is a release target? Initial spec: macOS Safari first, with Xcode packaging smoke test early; confirm the user's actual deployment target before App Store distribution.

## Technical validation tasks

- Verify WXT Safari build and package workflow against current WXT and Apple docs.
- Verify optional host-permission behavior and user experience in both Chrome and Safari.
- Benchmark search with realistic synthetic transcript volumes.
- Inspect current export formats before implementing provider-specific archive imports.
- Test API endpoint CORS behavior before deciding whether all direct API requests can originate from extension pages. Do not introduce a proxy server unless the product/privacy implications are separately approved.
