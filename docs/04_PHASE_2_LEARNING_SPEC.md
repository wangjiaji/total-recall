# 04 — Phase 2 Specification: Learning Workspace and LLM APIs

> Design contract for Phase 2. Do not implement before Phase 1 passes its exit gate.

## 1. Goal

Convert selected conversation material into editable, source-linked learning artifacts and use review outcomes to support durable learning.

## 2. Core user journeys

### Journey A — Turn a conversation into notes
1. User opens a conversation and selects one or more messages.
2. Chooses “Create learning note.”
3. UI displays provider/model, selected source text, expected operation, estimated token/cost range where possible, and destination data policy.
4. User confirms.
5. App calls the configured provider adapter.
6. Structured output is schema-validated.
7. User edits and saves the note; every note keeps conversation/message provenance.

### Journey B — Create and review flashcards
1. User selects a conversation, project, or set of messages.
2. Chooses topic, difficulty, card count, and card style (definition, conceptual, derivation step, application).
3. Preview the exact source selection and model destination.
4. Generate, edit, and approve a deck.
5. Review cards; record “knew it” / “missed it” plus timestamp and review duration if available.
6. Scheduler chooses the next due date according to a simple, tested algorithm.

### Journey C — Generate an active-recall quiz
- User selects source scope and quiz type.
- App creates one question at a time or a quiz batch.
- Answers and feedback are stored separately from the source transcript.
- A question must link to its source materials and include a rationale or expected answer.
- User can flag a defective question and edit/delete it.

### Journey D — Track concept understanding
- Extracted concepts can be accepted, renamed, merged, or rejected by the user.
- Status values: `unseen`, `encountered`, `learning`, `can_explain`, `can_apply`, `needs_review`.
- Never auto-mark `can_explain` or `can_apply` merely because a concept appeared in a chat.
- Suggested prerequisite edges require evidence or user confirmation and may be marked uncertain.

## 3. API provider architecture

### Required interface

Implement a common interface with provider-specific adapters, conceptually:

```ts
export type AiTask =
  | 'summarize'
  | 'extract-concepts'
  | 'create-note'
  | 'generate-flashcards'
  | 'generate-quiz'
  | 'compare-explanations';

export interface AiRequest {
  task: AiTask;
  model: string;
  systemInstruction?: string;
  input: Array<{ role: 'user' | 'assistant'; content: string }>;
  responseSchema?: unknown;
  maxOutputTokens?: number;
  temperature?: number;
}

export interface AiResponse {
  text: string;
  structured?: unknown;
  provider: string;
  model: string;
  usage?: { inputTokens?: number; outputTokens?: number };
  requestId?: string;
}

export interface AiProviderAdapter {
  id: string;
  label: string;
  capabilities: Set<string>;
  validateConfig(config: unknown): Promise<{ ok: boolean; message?: string }>;
  complete(request: AiRequest, config: unknown): Promise<AiResponse>;
}
```

Treat the sample as a design contract, not copy-paste code; finalize the shape and types in `src/domain/ai`.

### Initial adapters
- OpenAI API.
- Anthropic API.
- Google Gemini API.
- DeepSeek API.
- Generic OpenAI-compatible endpoint with explicit base URL and model ID.
- Local endpoints can be added if CORS, authentication, and browser security constraints are correctly handled.

Do not assume the same API request schema, structured-output feature, model name, pricing, or token limits across providers. Keep each adapter independently testable with mocked `fetch` responses. No live API key is needed in automated tests.

### Configuration UX
- User manually enters provider and model ID or selects from a fetched list if supported.
- API key is entered in a password field and never displayed again in clear text.
- Test connection is explicit.
- Settings clearly state that calls go directly to the selected provider and that provider data-handling policies apply.
- Store key locally only after informed consent. Do not claim local browser storage is a hardware-backed secure vault. A later companion app could use OS credential storage.
- User can delete keys and usage history.
- Use optional model metadata/pricing cache; gracefully handle missing or stale pricing.

### Cost and content controls
- Never upload the complete archive silently.
- Each action starts from a user-chosen selection and shows a preview before request submission.
- Provide a configurable input-size/token limit and truncation warning.
- Estimate cost when token counts and current pricing are known. Clearly label estimates and unknowns.
- Record provider/model, task, timestamp, token usage if returned, estimated cost, success/failure, and opaque request ID where safe. Do not store the full request/response body in operational logs by default.
- Respect cancellation where supported and surface timeout/rate-limit/invalid-key/provider errors.
- Do not retry non-idempotent generation indefinitely. Retry rules must be explicit.

## 4. Structured generation

- Use runtime schemas (e.g. Zod) to validate model output.
- If structured output is invalid, allow one bounded repair attempt that is visible in status; then show the raw response for manual recovery rather than silently discarding it.
- Keep generated text as untrusted plain text/Markdown. Sanitize rendering.
- Model-generated equations must preserve source notation and be editable.
- Generated artifact records include source IDs, generation metadata, prompt/template version, provider/model, createdAt, and user edit timestamp.
- Distinguish exact quotes from paraphrases; retain message-level provenance wherever possible.

## 5. Flashcards and spaced repetition

### Card fields
- `id`, `deckId`, `front`, `back`, `cardType`, `sourceRefs`, `createdAt`, `updatedAt`, `status`, optional tags.
- Card text should be concise but must not erase necessary mathematical conditions.
- User can edit both sides, suspend, delete, or regenerate with explicit confirmation.

### Review record
- `id`, `cardId`, `reviewedAt`, `rating` (`again`, `hard`, `good`, `easy`), optional elapsed milliseconds, scheduler version, nextDueAt.
- Preserve review history when editing card text.
- Implement one simple scheduler first; make it deterministic and unit-tested. Avoid premature complexity or claiming scientifically optimal scheduling.

## 6. Mathematical-content handling

- Treat LaTeX as first-class text, not HTML.
- Render with a maintained math renderer in a safe configuration; test inline and display math, multiline equations, align environments, escaped delimiters, and malformed syntax.
- Never convert all equations to images.
- Keep source text immutable; generated notes are separate records.
- Optional symbolic checking can be proposed later, but an LLM response alone is not mathematical verification.

## 7. Acceptance criteria

1. Configure one provider with a test/mock endpoint and verify its adapter contract.
2. Attempt a request with a missing key and receive actionable error feedback.
3. Select message excerpts; verify only selected content is sent, after confirmation.
4. Generate a note, inspect its source links, edit it, reload, and confirm persistence.
5. Generate a flashcard deck with valid and malformed model output fixtures; schema validation behaves correctly.
6. Review cards and verify review events/next-due dates are deterministic under tests.
7. Simulate 401, 429, 500, timeout, cancellation, and malformed JSON responses.
8. Ensure logs do not contain API keys or raw prompts.
9. Verify no AI action runs in the background unless the user explicitly initiated that action.
