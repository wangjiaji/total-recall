# Provider Compatibility Tracker

Update this table as implementations are tested. “Target” is not the same as “verified.” Never claim live compatibility based on type-checking alone.

| Surface | Status | Fixture | Manual smoke test | Last checked | Known issues |
|---|---|---|---|---|---|
| ChatGPT web capture | Not implemented | Missing | Not run | — | DOM selectors TBD |
| Claude web capture | Not implemented | Missing | Not run | — | DOM selectors TBD |
| Gemini web capture | Not implemented | Missing | Not run | — | DOM selectors TBD |
| DeepSeek web capture | Deferred | Missing | Not run | — | Add after Phase 1 baseline |
| ChatGPT JSON import | Not implemented | Missing | Not run | — | Must validate against real export fixture |
| Generic Markdown import | Not implemented | Missing | Not run | — | Role heading ambiguity |
| Own archive JSON import/export | Not implemented | Synthetic fixture needed | Not run | — | Must round-trip IDs and relations |
| Safari packaging | MV3 web-extension build succeeds; Xcode packaging not attempted | N/A | Not run | 2026-10-24 | Xcode wrapper/package required (P1-018); MV3 `optional_host_permissions` and runtime content-script registration unverified in Safari |

## Status definitions

- **Not implemented:** no code yet.
- **Implemented, fixture-tested:** parser tests pass against committed sanitized fixtures.
- **Smoke-tested:** current live provider UI was checked manually in the named target browser/date.
- **Release-supported:** fixture tests, manual smoke tests, permissions, failure UX, and a maintenance note all pass.
- **Blocked:** known technical or policy issue prevents release; record details.
