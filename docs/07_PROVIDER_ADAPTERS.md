# 07 — Provider and Import Adapter Contracts

## 1. Keep provider-specific details at the edge

There are two different adapter families:

1. **Capture adapters** read visible content from an AI website using DOM access.
2. **AI API adapters** send user-approved selected content to an API for a learning/research operation (Phase 2).

Do not merge these abstractions. A person may capture from the Claude website but use DeepSeek's API for flashcard generation.

## 2. Capture adapter contract

Conceptual interface:

```ts
interface CaptureSnapshot {
  sourceProvider: Conversation['sourceProvider'];
  sourceConversationId?: string;
  sourceUrl: string;
  sourceTitle?: string;
  messages: Array<{
    sourceMessageId?: string;
    role: Message['role'];
    content: ContentBlock[];
    sourceCreatedAt?: string;
    isPartial?: boolean;
  }>;
  capturedAt: string;
  adapterId: string;
  adapterVersion: string;
  warnings: Array<{ code: string; message: string }>;
}

interface CaptureAdapter {
  id: string;
  provider: Conversation['sourceProvider'];
  matches(url: URL): boolean;
  extract(document: Document, url: URL): CaptureSnapshot | CaptureFailure;
}
```

The real contract may differ but must preserve the core responsibilities.

### Rules
- Pure parsing functions should accept `Document`/DOM fixture input and return normalized results; do not call browser APIs inside parsers.
- Keep selectors small and centrally documented per provider.
- Use role/structure cues where stable; avoid a single brittle CSS selector whenever alternatives can be combined safely.
- Do not infer message roles from color alone if an accessible label or stable structural cue exists.
- Return structured parse errors when no messages are found; never return an empty “successful” transcript for a provider page that has content the parser could not understand.
- Test every adapter against saved, sanitized HTML fixtures and variations such as code blocks, equations, regenerated answers, deleted/edited messages where visible, and streamed text.
- A fixture test proves parser behavior against that fixture, not compatibility with every production UI variation. Maintain a manual smoke-test checklist.
- Adapter updates require a version bump and regression tests.

## 3. Capture lifecycle

0. The content script is injected only because the background registered it at runtime after the user enabled the provider and granted its optional host permission (see `docs/02_ARCHITECTURE.md` §3). It is never listed in the static manifest.
1. On provider page load/SPA navigation, check per-provider enabled setting and host permission.
2. Run a light detection pass to determine whether the page contains a conversation.
3. If auto-capture is enabled, schedule a debounced extraction after visible content changes.
4. Send the normalized snapshot through runtime messaging.
5. Validate message shape at the receiving boundary.
6. Upsert conversation/messages inside a transaction.
7. Update/rebuild search index asynchronously without blocking capture success.
8. Show the capture result in popup/Library; do not expose transcript text in logs.

For “Capture now,” run extraction immediately and return a structured success/error response. Make repeated capture safe.

## 4. Importer contract

```ts
interface ImportPreview {
  formatId: string;
  label: string;
  valid: boolean;
  conversations: number;
  messages: number;
  warnings: ImportWarning[];
  possibleDuplicates: DuplicateCandidate[];
  parseErrors: ImportParseError[];
}

interface Importer {
  id: string;
  label: string;
  canParse(fileName: string, mimeType: string, sample?: unknown): boolean;
  preview(input: ArrayBuffer | string): Promise<ImportPreview>;
  parse(input: ArrayBuffer | string): Promise<NormalizedImport>;
}
```

Reading a browser `File` (and checking its size before reading) happens at the UI/platform boundary; importers receive bytes or text so they stay testable without browser APIs.

- Parse into normalized records; the import service handles persistence.
- Never write to the database during preview.
- Enforce file size/count bounds and validate data shapes.
- Isolate malformed records and report indices/codes where possible.
- Do not execute scripts or render arbitrary HTML from import files.
- Keep each importer tested using representative fixtures and malformed cases.

## 5. API adapter contract (Phase 2)

See `docs/04_PHASE_2_LEARNING_SPEC.md`. Additional requirements:
- Adapter returns normalized text/structured data plus usage metadata when available.
- Provider-specific schema conversion stays inside the adapter.
- Use `AbortSignal`/timeout semantics where the API supports them.
- API keys must be supplied at call time from the settings/secret service and never included in error logs.
- Base URLs for compatible endpoints require validation and clear user confirmation; do not allow arbitrary URLs to be fetched in an unbounded way without protecting against local-network/private-address risks.
- Mock `fetch` for unit tests and never commit real API credentials.

## 6. Provider compatibility matrix

Track this in `docs/PROVIDER_COMPATIBILITY.md` or an equivalent maintained table in the code repository:

| Provider surface | Initial status | Verification required |
|---|---|---|
| ChatGPT web capture | Phase 1 target | Permission flow, current DOM fixture, SPA navigation, code/math messages |
| Claude web capture | Phase 1 target | Same |
| Gemini web capture | Phase 1 target | Same |
| DeepSeek web capture | Later adapter | Add only after a tested fixture and permission review |
| ChatGPT archive import | Phase 1 target | Verify against a real export fixture supplied by developer; sanitize data before storing in tests |
| Generic Markdown import | Phase 1 target | Deterministic role parsing and warnings |
| Own versioned JSON archive import/export | Phase 1 target | Round-trip IDs and relations; runtime validation |
| OpenAI API | Phase 2 | Current official API schema and error behavior |
| Anthropic API | Phase 2 | Current official API schema and error behavior |
| Gemini API | Phase 2 | Current official API schema and error behavior |
| DeepSeek API | Phase 2 | Current official API schema/pricing; do not hard-code price assumptions |
| OpenAI-compatible endpoint | Phase 2 | Capability differences, base URL safety, structured output fallback |

Use public/official docs at implementation time for API behavior. Do not treat website capture support as endorsement or guarantee by the provider.
