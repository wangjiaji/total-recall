# Phase 2 Backlog — The Learning Engine

**Project:** Total Recall  
**Phase:** 2  
**Status:** Proposed implementation backlog  
**Primary objective:** Turn the conversations and attachments collected in Phase 1 into structured, source-linked knowledge and repeatable learning workflows.

---

## Working rules

1. Implement one ticket at a time. Check its acceptance criteria before starting the next ticket.
2. Read the relevant product, architecture, data-model, privacy, and testing specifications before changing code.
3. Do not implement Phase 3 features as part of Phase 2.
4. Preserve Phase 1 behavior. Every Dexie schema change must include migration tests for all supported prior versions.
5. Keep the application local-first. No account, backend, telemetry service, or synchronization service is required for Phase 2.
6. Never send archived content to an LLM automatically. A user must explicitly select the source material and initiate the AI action. Show which content will be sent and to which provider before submission.
7. Treat model-generated notes, cards, questions, and grading as drafts or assistance—not as authoritative facts. Keep source provenance and allow user correction.
8. Keep provider-specific API code behind the provider gateway. Feature modules must not call provider SDKs or endpoints directly.
9. Do not log API keys, full prompts, private conversation content, or unsent composer text.
10. Do not combine more than one or two tightly coupled tickets in a Cursor prompt. If implementation reveals a necessary architecture change, update this backlog and the relevant specs before broad refactoring.

## Phase 2 scope

### In scope

- A configurable LLM provider gateway with bring-your-own-key support.
- Explicit source selection and context assembly for AI tasks.
- Structured knowledge-note extraction and editing.
- Concepts and user-confirmed concept relationships.
- Flashcard decks, generation, editing, and review.
- Quizzes, answer submission, and advisory evaluation.
- Review scheduling and learning progress.
- Local, source-grounded question answering over the archive.
- Versioned import/export for Phase 2 learning data.
- Privacy, migration, performance, accessibility, and release hardening.

### Explicitly out of scope

- Daily journal, weekly reflections, goals, and life-activity timeline (Phase 3).
- Research projects, literature management, bibliographies, and claim/evidence tracking (Phase 3).
- Automatic textbook or monograph generation.
- Autonomous agents that perform actions without user initiation.
- Multi-model debate workflows.
- Cloud accounts, remote databases, cross-device synchronization, or hosted user-data storage.
- A graph visualization engine. Phase 2 stores concepts and relationships; visual exploration can be considered later.
- A mandatory vector database or cloud embedding service. Initial archive retrieval uses the existing local full-text search infrastructure.
- Automatic upload of all archived attachments. Attachment content is sent only when the user explicitly selects it for an AI task and the chosen provider supports the relevant input type.

## Dependencies and Phase 1 entry gate

Phase 2 assumes Phase 1 has a stable local archive, repository boundaries, normalized conversation/message records, full-text search, import/export, and source references that can be used by later features.

Before P2-001:

- Run the Phase 1 release checklist.
- Confirm that capture, import, export, search, rendering, and database migrations pass.
- Confirm whether later archive work still treats JSON as metadata only. P1-021 is complete: JSON export still has no attachment bytes, and the ZIP package does. Phase 2 must not assume attachment bytes are included in the JSON export.
- Record known browser/provider limitations. Phase 2 must not silently depend on unsupported capture behavior.
- Make a clean backup of a representative Phase 1 database and archive export for migration testing.

---

# Foundation

## P2-001 — Phase 1 audit and Phase 2 contracts

**Goal:** Establish a verified baseline before introducing AI and learning features.

**Depends on:** Phase 1 release gate.

**Tasks:**
- Review the current repository against the Phase 1 specifications and the implemented backlog.
- Document actual Dexie schema versions, repository interfaces, entity IDs, source-reference format, archive export format, and search APIs.
- Identify the supported runtime contexts for provider API calls, including Chrome and Safari constraints.
- Identify which attachment types can be read locally and which cannot.
- Define stable interfaces between the LLM gateway, context builder, knowledge features, and repositories.
- Record unresolved decisions in architecture decision records rather than hiding them in implementation details.

**Acceptance criteria:**
- A checked-in Phase 2 architecture note describes the actual Phase 1 state, not an assumed state.
- Existing Phase 1 tests and release checks pass before Phase 2 changes begin.
- Every planned Phase 2 feature has an identified repository boundary and source-reference strategy.
- The Phase 2 data-model changes are listed with proposed migration order.
- Known limitations and deferred Phase 1 work are documented.
- No application behavior is changed by this ticket.

## P2-002 — LLM provider gateway and common contracts

**Goal:** Provide one provider-independent interface for all AI features.

**Depends on:** P2-001.

**Tasks:**
- Define common request, response, streaming event, error, cancellation, and usage types.
- Define a provider adapter interface for model listing/configuration where supported, text generation, streaming, and multimodal capability declarations.
- Implement provider registration and adapter resolution.
- Support native adapters for the initial providers selected in the Phase 2 provider matrix and an OpenAI-compatible custom endpoint adapter.
- Keep provider SDKs, HTTP details, and provider-specific request formats inside adapters.
- Define capability flags so features can determine whether a model supports streaming, structured output, image input, or other required capabilities.
- Do not silently substitute a different model when a configured model is unavailable.

**Acceptance criteria:**
- Feature code can invoke a model through one typed gateway without importing a provider SDK.
- At least one native provider adapter and one OpenAI-compatible adapter pass contract tests.
- Adapter tests cover successful responses, malformed responses, provider errors, timeouts, cancellation, and unsupported capabilities.
- Provider-specific response formats are normalized into the common response type without discarding relevant usage metadata.
- Unsupported features fail with an actionable error rather than silently degrading.
- Mock adapters allow deterministic tests without network access or real API keys.

## P2-003 — Provider settings and credential management

**Goal:** Let users configure providers, API credentials, endpoints, and models.

**Depends on:** P2-002.

**Tasks:**
- Add provider configuration UI for enabled status, display name, endpoint where applicable, selected model, and API credential.
- Support adding, editing, testing, disabling, and removing provider configurations.
- Add a safe connection-test action that sends a minimal test request only after explicit user action.
- Keep credentials out of archive exports, diagnostic output, logs, and ordinary settings displays.
- Do not sync credentials through browser sync storage.
- Document the security boundary of storing a user-supplied key in a browser extension: local storage is not equivalent to an OS credential vault and cannot protect a key from a compromised browser profile or malicious local code.
- Make it possible to remove a credential and clear the related provider configuration.

**Acceptance criteria:**
- A user can configure and remove a provider without editing code.
- Credentials are never rendered back into the UI after saving; the UI shows only a masked/connected state.
- Credentials do not appear in JSON/Markdown exports, logs, thrown errors, or test snapshots.
- Provider settings survive application restart and database upgrade.
- A failed connection test reports a useful error without exposing the key.
- Disabling or removing a provider prevents new requests to it.
- The UI clearly explains that API calls send selected content to the configured third-party provider under that provider's terms and retention policies.

## P2-004 — Request lifecycle, task routing, usage, and cost tracking

**Goal:** Make AI requests controllable, observable, and cost-conscious.

**Depends on:** P2-002, P2-003.

**Tasks:**
- Implement request lifecycle states: queued, running, completed, failed, cancelled.
- Support timeout, cancellation, bounded retry for retryable failures, and user-visible error reporting.
- Implement task profiles so users can select a default model for summarization, extraction, flashcard generation, quiz generation, and archive Q&A.
- Permit a feature to override a task profile when the user explicitly chooses another model.
- Record provider, model, task type, timestamp, duration, and usage metadata when supplied by the provider.
- Estimate cost only when a known pricing configuration exists. Mark estimates as estimates and retain the price configuration/version used for the calculation.
- Provide user-configurable warning thresholds and an optional local request budget. Do not imply that a local budget can enforce provider-side billing limits.

**Acceptance criteria:**
- Requests can be cancelled and cancellation reaches the adapter where supported.
- Timeout and retry behavior is covered by deterministic tests; non-retryable errors are not retried.
- A request is not silently rerouted to a different provider or model.
- Usage records are stored locally and can be queried by provider, model, task, and date.
- Unknown token counts or prices are represented as unavailable, not fabricated as zero.
- Estimated costs are visibly labelled and use the recorded pricing configuration.
- Budget warnings appear before a request when the configured local threshold would be exceeded, where a reliable estimate is available.
- Sensitive prompts, credentials, and response bodies are not written to diagnostic logs.

## P2-005 — Explicit source selection and AI context builder

**Goal:** Let users choose exactly what information an AI feature may process.

**Depends on:** P2-001, P2-002.

**Tasks:**
- Provide a reusable source picker for conversations, individual messages, saved excerpts, knowledge notes, and supported local attachments.
- Show selected source titles, providers, dates, and approximate content size before submission.
- Build a context object from selected sources, preserving source IDs and message boundaries.
- Apply configurable context limits and deterministic truncation/chunking rules.
- Keep source URLs and internal IDs as metadata; do not include private URLs or attachment fetch signatures unless strictly needed by a provider request.
- Allow the user to review the material that will be sent before confirming the AI action.
- Support removing individual sources from the selection.
- Keep the context builder independent of any particular LLM provider.

**Acceptance criteria:**
- No archived content is sent to a provider unless the user explicitly initiates an AI action with selected content.
- The review step accurately lists the selected sources and the target provider/model.
- The request context contains only selected material and required task instructions.
- Truncation is visible and deterministic; the system never silently implies that omitted content was considered.
- Each context segment retains a source reference that downstream output can cite.
- Unsupported attachment types are clearly identified and are not silently converted into empty content.
- Unit tests prove that unselected conversations and messages cannot enter the request context.

---

# Knowledge notes and concepts

## P2-006 — Knowledge note data model and repositories

**Goal:** Introduce a durable, editable knowledge-note entity with provenance.

**Depends on:** P2-001.

**Tasks:**
- Define `KnowledgeNote` with a stable ID, title, structured content, status, created/updated timestamps, and optional user-selected project/topic metadata.
- Define structured note sections such as definition, intuition, formal statement, derivation/proof, examples, misconceptions, related concepts, and open questions. Sections are optional and extensible.
- Define `NoteSource` links from notes/sections to conversation messages, saved excerpts, or other supported source records.
- Preserve original source identity when a conversation title or message content is later updated.
- Add repository interfaces and transactional operations for create, update, duplicate, archive, and delete.
- Add a Dexie migration without breaking prior Phase 1 entities or settings.

**Acceptance criteria:**
- Notes can be created, retrieved, updated, archived, and deleted through repositories.
- Notes and source links persist across reloads.
- A note can cite multiple source messages and a source message can support multiple notes.
- Deleting or archiving a source follows a documented policy; it does not silently erase the note text.
- Migrations from every supported Phase 1 database version preserve existing records and settings.
- Repository tests cover transactions, relationship cleanup, malformed data, and persistent reopen.

## P2-007 — Structured knowledge extraction

**Goal:** Convert explicitly selected source material into an editable knowledge-note draft.

**Depends on:** P2-004, P2-005, P2-006.

**Tasks:**
- Define a versioned structured output schema for knowledge-note drafts.
- Create task prompts for extracting definitions, intuition, formal statements, derivations, examples, misconceptions, related concepts, and open questions.
- Require source references for claims extracted from selected content; do not allow the model to invent message IDs.
- Validate model output at runtime and handle missing, extra, malformed, or oversized fields.
- Provide a repair/retry path only when it is bounded and visible to the user.
- Preserve mathematical text and LaTeX source without attempting to silently rewrite equations.
- Clearly label generated content as a draft requiring user review.

**Acceptance criteria:**
- Valid model output maps to the local note draft schema.
- Invalid output cannot be persisted as a complete note without user review or correction.
- Every returned source reference is checked against the selected context; unknown references are discarded and reported.
- The extraction prompt and schema are versioned so later changes are traceable.
- Tests cover incomplete JSON, invalid section types, unknown source IDs, long content, Unicode, and LaTeX.
- The user can cancel generation and discard the draft without creating a note.

## P2-008 — Knowledge note editor and source provenance

**Goal:** Make extracted notes useful as living documents rather than frozen AI output.

**Depends on:** P2-006, P2-007.

**Tasks:**
- Build a note editor and reader with structured sections and an editable title.
- Support plain text, Markdown-compatible formatting, code blocks, and LaTeX source using the existing safe math-rendering approach.
- Display source references at note or section level and allow opening the original conversation/message in the Library.
- Support manual note creation, editing, and duplication without an LLM.
- Distinguish generated draft content from user-edited content where practical.
- Preserve note content if a source conversation is deleted; show a source-unavailable indicator.

**Acceptance criteria:**
- Users can create and edit a note without an API key.
- LaTeX and code render safely and consistently with the Phase 1 Library.
- Every displayed source link opens the correct original conversation and message context when available.
- A missing/deleted source is indicated rather than silently removed from provenance.
- Editing one note does not mutate its source conversation or another note.
- XSS, malformed Markdown, broken links, long content, and Unicode fixtures do not crash the editor or execute raw HTML.

## P2-009 — Concepts and user-confirmed relationships

**Goal:** Create reusable concept records that connect related notes and conversations.

**Depends on:** P2-006, P2-008.

**Tasks:**
- Define a `Concept` entity with name, optional description, aliases, user-controlled status, and source references.
- Define typed relations such as `related`, `prerequisite`, `part_of`, and `contrasts_with`.
- Support linking notes to concepts and concepts to other concepts.
- Allow users to create, edit, merge, and remove concepts and relations.
- Allow an LLM to suggest candidate concepts and relations from selected notes, but require user confirmation before creating durable relationships.
- Detect likely duplicate names/aliases and present merge suggestions without automatic destructive merging.

**Acceptance criteria:**
- Concepts and relations persist locally and can be edited without an API key.
- Relations have validated types and cannot reference missing concepts.
- AI-suggested concepts/relations remain proposals until accepted.
- Merging concepts preserves note links, source references, and relation integrity.
- Duplicate suggestions do not create duplicate concepts automatically.
- Tests cover relation cycles, self-relations, deletion, merge behavior, and migration.
- No graph visualization is required in this ticket.

---

# Flashcards

## P2-010 — Flashcard and deck data model

**Goal:** Add durable decks and cards linked to their learning sources.

**Depends on:** P2-001, P2-006.

**Tasks:**
- Define `FlashcardDeck` and `Flashcard` entities.
- Support card types including definition, conceptual, mathematical statement, derivation, comparison, and user-defined.
- Store front, back, optional explanation/hint, tags/concepts, source references, origin (manual or generated), and timestamps.
- Define review-state fields separately from card content so editing a card does not erase review history.
- Add repositories, indexes, and Dexie migration.

**Acceptance criteria:**
- Users can create, rename, archive, and delete decks through repositories.
- Cards can be created, edited, moved between decks, and deleted.
- Cards retain source references and origin metadata.
- Card edits preserve review history unless the user explicitly resets it.
- Migrations preserve all Phase 1 and prior Phase 2 data.
- Repository tests cover CRUD, relationships, duplicate IDs, and persistent reopen.

## P2-011 — Flashcard generation and deck management

**Goal:** Generate editable flashcards from explicitly selected material.

**Depends on:** P2-004, P2-005, P2-010.

**Tasks:**
- Add generation from selected conversations/messages, knowledge notes, or concepts.
- Allow the user to specify deck, card count, difficulty, card types, and language.
- Generate concise fronts and backs with one learning objective per card.
- Validate output, deduplicate near-identical cards within a generation batch, and preserve available source references.
- Provide a preview/edit screen where users can accept, edit, or discard individual cards before saving.
- Support manual card creation and bulk actions.

**Acceptance criteria:**
- Flashcard generation requires an explicit source selection and user action.
- No card is saved until the user confirms it.
- Generated cards pass schema and length validation; invalid cards are shown for correction or discarded with an explanation.
- Each card's source references resolve to the selected context.
- Users can edit or discard individual cards before saving the remainder.
- Manual flashcard creation works without a configured LLM provider.
- Tests cover duplicate detection, LaTeX content, Unicode, invalid output, cancellation, and partial acceptance.

## P2-012 — Flashcard review interface

**Goal:** Provide a focused, keyboard-accessible review experience.

**Depends on:** P2-010, P2-011.

**Tasks:**
- Build deck selection and review-session setup.
- Display the front, reveal the back, and let users rate their recall.
- Support keyboard navigation and accessible focus handling.
- Show progress within the current session without implying mastery from a single session.
- Allow opening the card's source note or original conversation.
- Keep review state updates separate from card-content edits.

**Acceptance criteria:**
- A user can review a deck from beginning to end and leave/re-enter without corrupting card state.
- Front/back reveal and rating work with mouse and keyboard.
- Review results are persisted only after an explicit rating.
- Source links open the correct note or conversation.
- Empty decks, deleted cards, and interrupted sessions have defined behavior.
- Accessibility tests cover focus order, labels, keyboard controls, and reduced-motion preferences.

---

# Quizzes and assessment

## P2-013 — Quiz data model and question generation

**Goal:** Store structured assessments and questions generated from selected learning material.

**Depends on:** P2-004, P2-005, P2-006.

**Tasks:**
- Define `Quiz`, `QuizQuestion`, and question-type schemas.
- Support multiple choice, short answer, conceptual explanation, derivation reconstruction, problem solving, and error identification.
- Store expected answer, optional rubric, hints, difficulty, source references, and generation metadata.
- Generate questions from selected notes/concepts/conversations.
- Validate that questions have sufficient answer/rubric content to be assessed.
- Permit manual question creation and editing.

**Acceptance criteria:**
- Quiz and question records can be created, edited, duplicated, archived, and deleted through repositories.
- Generated questions are previewed and editable before saving.
- Each question retains valid source references where source material exists.
- A derivation or problem-solving question cannot be saved as assessable without an expected answer or rubric.
- Manual quiz creation works without an API key.
- Tests cover each question type, malformed output, long math expressions, and migration.

## P2-014 — Quiz sessions and advisory answer evaluation

**Goal:** Let users answer questions and receive structured, appropriately qualified feedback.

**Depends on:** P2-004, P2-013.

**Tasks:**
- Define `QuizAttempt` and per-question response records.
- Build a quiz-taking interface that supports all implemented question types.
- Support saved/in-progress sessions and explicit submission.
- Evaluate free-text, conceptual, derivation, and problem-solving answers using a rubric and selected LLM.
- Keep multiple-choice evaluation local and deterministic when an answer key exists.
- Store the user's original answer separately from generated feedback.
- Present feedback as advisory, with rubric criteria and source material visible where possible.
- Let the user flag grading as incorrect and override the result.

**Acceptance criteria:**
- Users can start, pause, resume, submit, and review quiz attempts.
- The original user answer is preserved exactly as submitted.
- LLM feedback is stored separately from the answer and is clearly identified as model-generated.
- The evaluation request includes the question, rubric, relevant selected source context, and user answer—but no unrelated archive content.
- The user can override an evaluation without losing the original model feedback.
- A provider failure does not lose an answer or prevent the attempt from being saved.
- Tests cover deterministic multiple-choice grading, model timeout, malformed rubric feedback, cancellation, and attempt recovery.

---

# Review scheduling and progress

## P2-015 — Review scheduling and review history

**Goal:** Schedule flashcard reviews and retain a transparent history of learning activity.

**Depends on:** P2-010, P2-012.

**Tasks:**
- Define a `ReviewEvent` record containing card, timestamp, rating, prior schedule state, and resulting due date/interval.
- Implement a documented, deterministic first-version scheduling algorithm. Use a well-specified SM-2-style interval policy unless an architecture decision record approves another algorithm.
- Support ratings such as Again, Hard, Good, and Easy, mapped explicitly to the algorithm.
- Store due dates in a consistent timestamp/date representation and define local-time display behavior.
- Support manual rescheduling and suspension of a card.
- Keep the algorithm behind an interface so it can be changed without rewriting review UI or history.

**Acceptance criteria:**
- The scheduling algorithm has a written specification and deterministic unit tests with fixed input/output examples.
- Each rating produces a predictable next due date and interval.
- Review events are append-only; changing a card does not rewrite past review records.
- Manual rescheduling is recorded distinctly from algorithm-generated scheduling.
- Suspended cards do not appear as due until resumed.
- Timezone and daylight-saving boundary tests cover due-date display and review selection.
- No claim of scientifically validated mastery is made from scheduling data alone.

## P2-016 — Learning progress and dashboard

**Goal:** Give users a clear overview of study activity and review priorities.

**Depends on:** P2-012, P2-014, P2-015.

**Tasks:**
- Build a dashboard showing due cards, upcoming reviews, recent quiz attempts, recently edited notes, and study activity.
- Show progress by deck, concept, and question type where enough data exists.
- Distinguish self-reported status from performance-derived indicators.
- Support user-controlled learning statuses such as Encountered, Studying, Practiced, Demonstrated, and Needs review.
- Provide a basic "What should I study next?" view using due reviews and user-confirmed prerequisite relationships.
- Explain why an item is recommended.

**Acceptance criteria:**
- Dashboard values are derived from persisted review and quiz records, not fabricated model judgments.
- The interface distinguishes activity counts, review outcomes, and user-declared learning status.
- The system does not mark a concept Demonstrated merely because it appeared in a conversation or generated note.
- Recommendations cite the due item, weak assessment, or prerequisite relationship that caused the recommendation.
- Empty and low-data states are useful and do not show misleading percentages.
- Dashboard queries remain responsive on a representative large local archive.

---

# Ask Your Archive

## P2-017 — Local retrieval and source-grounded archive answers

**Goal:** Let users ask questions over selected parts of their archive and receive answers linked to supporting messages and notes.

**Depends on:** P2-002, P2-004, P2-005, P2-006, P2-008.

**Tasks:**
- Reuse the Phase 1 local full-text index as the first retrieval mechanism.
- Add a retrieval interface that searches conversations, messages, saved excerpts, and knowledge notes.
- Allow the user to constrain retrieval by provider, project, tag, date, or selected sources where those filters exist.
- Show retrieved passages and let the user remove irrelevant results before sending context to a model.
- Build a bounded context from the selected/retrieved passages and preserve their source IDs.
- Require the generated answer to cite supporting source references and distinguish sourced statements from inference.
- If evidence is insufficient, instruct the model to say so rather than inventing a prior discussion.
- Do not add a remote vector database. Semantic/local embedding retrieval can be evaluated later as a separate decision.

**Acceptance criteria:**
- Search and retrieval work locally without an API key.
- The user can inspect and edit the evidence set before submitting an AI request.
- Only evidence in the confirmed context is sent to the provider.
- Every displayed citation resolves to the correct source conversation/message or note.
- Unknown or fabricated citation IDs are rejected or displayed as uncited claims, never linked to an unrelated source.
- Answers identify when the archive contains insufficient evidence.
- Retrieval is evaluated against a fixture set containing exact-term searches, paraphrased questions, overlapping conversations, and irrelevant distractors.
- The UI makes clear that the answer is a model synthesis, not a verbatim archive record.

---

# Portability and release

## P2-018 — Phase 2 archive import/export

**Goal:** Extend portability to learning data without exporting secrets.

**Depends on:** P2-006, P2-009, P2-010, P2-013, P2-015.

**Tasks:**
- Version the archive schema to include notes, note sources, concepts, relations, decks, cards, quizzes, attempts, and review history.
- Extend JSON export/import with validation, preview, collision handling, progress, and safe failure semantics.
- Define whether generated provider usage records are included; API credentials must never be included.
- Preserve references to conversations/messages and report when a referenced source is absent from an imported archive.
- JSON export still has no attachment bytes. The P1-021 ZIP does. Do not imply bytes are present in the JSON if only attachment metadata or `sha256` is exported.
- Add round-trip and backward-compatibility fixtures.

**Acceptance criteria:**
- A complete Phase 2 archive can be exported and imported into a clean test profile.
- Notes, concept relationships, decks, cards, quizzes, attempts, and review history retain their IDs and relationships where no collision exists.
- Import collisions follow a documented deterministic policy and do not silently overwrite user data.
- Invalid or unsupported archive data is reported before writes; failed imports do not leave partial inconsistent records.
- API keys, secrets, and authorization headers are never exported.
- Older Phase 1 archives still import successfully.
- Missing source conversations are reported while preserving the imported note/card content.

## P2-019 — Privacy, performance, accessibility, and release hardening

**Goal:** Verify that Phase 2 is safe, reliable, and useful as a local-first application.

**Depends on:** P2-001 through P2-018 as applicable.

**Tasks:**
- Review all network paths and ensure only explicit provider requests transmit user-selected content.
- Review credential storage, export paths, logs, diagnostics, error reporting, and provider settings.
- Verify Content Security Policy and extension permissions; do not introduce broad host permissions for AI functionality.
- Test large archives, long notes, large decks, long quiz attempts, and cancelled requests.
- Test all Dexie migrations from supported Phase 1 database versions.
- Test Chrome and Safari compatibility for the Phase 2 UI and request lifecycle.
- Check accessibility, keyboard navigation, focus management, readable error states, and responsive layouts.
- Update documentation, known limitations, privacy disclosures, and release notes.

**Acceptance criteria:**
- The Phase 2 regression suite passes, along with the Phase 1 release suite.
- No archived content is transmitted without an explicit AI action and confirmed source selection.
- No API key, prompt, private message, or answer is leaked through logs, exports, or unhandled errors.
- Provider failures, cancellation, offline state, and malformed model output do not corrupt local data.
- Migrations pass from every supported database version using representative fixtures.
- Chrome and Safari smoke tests are completed; unsupported behavior is documented rather than assumed to work.
- Large local archives remain usable within documented performance targets.
- User-facing copy explains provider data handling, model-generated content limitations, and local credential-storage limitations.
- The release checklist and known-issues list are updated.

---

# Recommended implementation order and dependencies

Implement in ticket order unless a dependency explicitly requires otherwise. The high-level dependency chain is:

```text
P2-001 Phase 1 audit
  ├── P2-002 LLM gateway
  │     ├── P2-003 Provider settings
  │     │     └── P2-004 Request lifecycle / usage / routing
  │     └── P2-005 Context builder
  │
  ├── P2-006 Knowledge note model
  │     ├── P2-007 Extraction
  │     │     └── P2-008 Note editor / provenance
  │     │           └── P2-009 Concepts / relationships
  │     ├── P2-010 Flashcard model
  │     │     └── P2-011 Generation
  │     │           └── P2-012 Review interface
  │     │                 └── P2-015 Scheduling
  │     │                       └── P2-016 Progress dashboard
  │     └── P2-013 Quiz model / generation
  │           └── P2-014 Quiz sessions / evaluation
  │                 └── P2-016 Progress dashboard
  │
  ├── P2-017 Ask Your Archive (requires gateway + context + source-aware retrieval)
  ├── P2-018 Phase 2 import/export
  └── P2-019 Release hardening
```

P2-018 should be revisited whenever a new persistent entity is added; do not leave export/import until the very end if schema changes are accumulating. P2-019 is the final release gate, but security and regression tests should be added throughout development.

# Definition of done for every ticket

A ticket is complete only when:

- Its acceptance criteria are checked against the implementation.
- Unit/integration tests cover normal, error, boundary, and migration behavior relevant to the ticket.
- Type checking, linting, and the relevant browser build pass.
- No unrelated Phase 1 behavior regresses.
- User-facing loading, empty, success, and failure states exist where applicable.
- Documentation and data-model specifications are updated if the implementation changes a contract.
- The Cursor agent summarizes changed files, decisions, tests run, and remaining limitations.

# Cursor prompt template

Use this template for one ticket at a time:

```text
Implement Total Recall backlog ticket [TICKET-ID] from PHASE_2_BACKLOG.md.

Before editing:
1. Read the ticket and all referenced project specifications.
2. Inspect the existing implementation and identify the exact files and contracts involved.
3. Summarize the implementation plan, migration impact, risks, and tests.
4. Do not expand scope beyond this ticket. Do not implement Phase 3 features.

Implementation requirements:
- Preserve the local-first architecture and Phase 1 behavior.
- Keep provider-specific code inside the LLM gateway adapters.
- Never transmit archived content without explicit source selection and user initiation.
- Preserve source provenance for generated learning material.
- Add or update tests for success, failure, boundary, and migration cases.
- Update the relevant spec if a contract must change; do not silently diverge from it.

After implementation:
1. Run the relevant tests, typecheck, lint, and browser build.
2. Check every acceptance criterion and report pass/fail.
3. Summarize changed files, schema changes, design decisions, and known limitations.
4. Do not start the next ticket.
```

---

# Phase 2 release gate — End-to-end learning scenario

Use the following scenario to decide whether Phase 2 is genuinely complete:

1. The user has several Phase 1 conversations about cotangent bundles, differential forms, and the canonical 1-form across different AI providers.
2. The user explicitly selects those conversations and asks Total Recall to extract knowledge notes.
3. Generated notes preserve mathematical notation and link back to the exact source messages.
4. The user edits the notes and links the concepts together.
5. The user generates flashcards and a quiz from selected notes.
6. The user reviews cards, answers quiz questions, and receives clearly labelled advisory feedback.
7. Review events schedule future cards and update progress records without claiming mastery merely because content was encountered.
8. Weeks later, the user asks a question about the previous discussions. Total Recall retrieves relevant passages, shows the evidence, and produces an answer with working source links.
9. The archive can be exported and imported into a clean profile without losing learning data or exporting API credentials.
10. The entire workflow remains locally usable for browsing, editing, reviewing, and searching when no LLM provider is configured or available.

**Phase 2 is complete when this workflow is reliable, source-traceable, privacy-conscious, and useful—not merely when every screen has been implemented.**
