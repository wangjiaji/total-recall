# 10 — Working with Cursor and Coding Agents

## 1. General strategy

Treat the agent as a developer working against a specification—not as an autonomous product manager. Ask for small, testable vertical slices. Review diffs. Do not ask one prompt to build all three phases.

## 2. Recommended loop

1. Pick the next unchecked ticket in `tasks/PHASE_1_BACKLOG.md`.
2. Ask the agent to read the ticket plus referenced specs and inspect the current repo.
3. Require a brief plan: files to change, data flow, tests, risks, unresolved questions.
4. Implement only that ticket. Avoid unrelated refactors.
5. Run lint, typecheck, tests, and relevant build.
6. Ask for a self-review focused on data integrity, permissions, error paths, privacy, and acceptance criteria.
7. Review the diff manually; run the app in the browser for UI/capture changes.
8. Mark the task complete only after acceptance criteria pass.

## 3. Prompts to reuse

### Plan a ticket

> Read `README.md`, `docs/02_ARCHITECTURE.md`, and the target task. Inspect the existing repository before proposing changes. Return a concise implementation plan with files, data flow, tests, risks, and scope boundaries. Do not modify files yet. Do not implement Phase 2 or 3 features.

### Implement a ticket

> Implement only ticket `<ID>`. Follow `.cursor/rules/project.mdc` and the linked specs. Keep domain logic separate from UI/browser adapters. Add or update tests. Do not change unrelated files or expand scope. Run lint, typecheck, tests, and the relevant build; report exact results and any failures. Do not claim tests passed unless they actually ran.

### Review a ticket

> Review the diff for correctness, duplicate capture/import behavior, destructive database operations, permission scope, user-data leakage, unsafe rendering, missing tests, accessibility, and violations of the spec. Report findings by severity with file/line references. Do not edit code until I approve the findings.

### Debug a failed test

> Reproduce the failing test, identify the smallest root cause, and propose a minimal fix. Do not delete or weaken the test merely to make the suite green. Add a regression test if the failure reveals a missing invariant.

## 4. Do not allow the agent to

- Implement all roadmap phases in one pass.
- Add a backend/account/sync/telemetry without a new approved spec.
- request broad all-sites host permissions by default.
- call undocumented/private APIs on AI websites.
- store, transmit, or log unsent prompt-composer text, or store provider authentication data. The opt-in math preview may read composer text in-page to render a local preview.
- upload the archive to an LLM without explicit user selection and confirmation.
- hard-code provider pricing as permanent truth.
- store raw prompts and responses in logs.
- bypass TypeScript errors using broad `any`, blanket casts, or disabled compiler checks.
- silently delete/migrate data, catch and ignore errors, or report false success.
- replace a failed parser with “return empty array” behavior.
- add dependencies without explaining the need and verifying maintenance/license.

## 5. Code quality expectations

- Strict TypeScript.
- Small functions and explicit interfaces.
- Pure parsing and normalization functions where possible.
- Validate data at boundaries (DOM, runtime message, import, API response).
- Typed error objects/codes suitable for UI; no raw internal stack traces to users.
- Accessible labels, keyboard navigation, visible focus, and adequate contrast.
- No console logging of conversation content, keys, or full request objects.
- Use migrations for schema changes.
- Tests should assert user-visible/product invariants, not implementation trivia.

## 6. Before asking the agent to build

Ensure the project has:
- committed lockfile;
- sample sanitized fixtures;
- `.env.example` only if a later test harness needs it (no real secrets);
- stable scripts for lint/typecheck/test/build;
- a current `TASKS.md` or the backlog in this pack;
- a clear definition of the single ticket currently in scope.
