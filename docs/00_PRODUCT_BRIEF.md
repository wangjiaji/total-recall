# 00 — Product Brief

## 1. Problem

People use multiple AI assistants. Conversations on the same subject become scattered across providers, and the user cannot reliably search, connect, revisit, or reuse the knowledge. The problem is worse for long-running learning or research: a useful derivation, a correction, a question, and a later insight may live in different chats.

## 2. Product promise

A single, user-controlled knowledge library for AI conversations, with a staged path from retrieval to learning and research.

## 3. Primary user for the first release

An individual power user who:

- Uses two or more AI assistants regularly.
- Has enough history that the original platform's chat list is insufficient.
- Wants reliable local search and ownership of their archive.
- Studies technical topics or maintains ongoing projects.

The initial specialization is math/physics self-study, but the data model must remain domain-neutral.

## 4. Jobs to be done

1. “Find that explanation or detail I discussed several weeks ago, without remembering which model I used.”
2. “Keep conversations grouped by project or topic without manually maintaining many folders.”
3. “Save a specific passage or derivation and retain its source.”
4. “Turn material I choose into review notes, quizzes, and a history of my understanding.”
5. “Reconstruct what I worked on and why I made a decision.”

## 5. Product principles

- **Local-first:** core archive, search, tags, and export work without a server.
- **Explicit control:** automatic capture is opt-in per provider; AI processing is an explicit user action.
- **Provenance:** every extracted note, concept, answer, and claim should link back to source conversation/message IDs when applicable.
- **Portable data:** imports and exports must not depend on a proprietary account.
- **Provider neutrality:** a provider's website is a capture source; an API provider is a separate integration concept.
- **Truth over polish:** preserve uncertainty, source text, timestamps, and model disagreements rather than silently overwriting them.
- **Progressive sophistication:** deliver a reliable archive before learning features; deliver learning before research automation.
- **Graceful degradation:** unsupported provider DOM changes must show a visible capture error and never silently claim success.

## 6. Key differentiator

The long-term value is not merely folders. It is a user-owned, source-linked knowledge system that can:

- Retrieve passages across different AI providers.
- Track whether a concept has only been encountered or has been demonstrated as understood.
- Link concepts and projects across conversations.
- Preserve original reasoning, competing explanations, and unresolved questions.

## 7. Success metrics

### Phase 1
- A user can find a known passage from a past conversation in under 30 seconds.
- Capture is idempotent: refreshing or revisiting a conversation does not create duplicates.
- Imports produce a preview, clear error reporting, and an exportable archive.
- The user can use the archive with all AI features disabled and no account.

### Phase 2
- A user can create a source-linked note or flashcard from a selected conversation.
- Generated artifacts retain source references and can be edited/deleted by the user.
- The user can track review outcomes and distinguish “seen” from “mastered.”
- API usage is visible, opt-in, and attributable to the configured model.

### Phase 3
- Users can create a daily journal summary and a research question workspace from selected source material.
- Summaries and claims link to source records.
- The system makes it easier to resume a long-running investigation without relying on model memory.

Avoid vanity metrics such as number of AI calls or total captured tokens unless they correlate with meaningful retrieval/learning outcomes.

## 8. Non-goals for the initial release

- Replacing ChatGPT, Claude, Gemini, or other assistants.
- Sending or submitting prompts on the user's behalf.
- Using private, undocumented endpoints or bypassing provider access controls.
- A hosted multi-user service, team collaboration, or cloud synchronization.
- Training or fine-tuning models on users' archives.
- Automatically declaring concepts mastered based on a conversation alone.
- Guaranteed capture of every platform feature, hidden reasoning, deleted message, attachment, or conversation variant.
- A complete reference manager or full research paper editor.

## 9. Terminology

- **Capture source:** AI website where a conversation is displayed (e.g. ChatGPT website).
- **API provider:** service called by the app for AI tasks (e.g. OpenAI API, Anthropic API, Google API, DeepSeek API, compatible endpoint, or local server).
- **Conversation:** ordered transcript associated with a source URL/platform.
- **Message:** one user/assistant/tool/etc. item in the transcript.
- **Saved item:** a user-selected excerpt or a pointer to a source message.
- **Artifact:** a derived note, flashcard, quiz, research claim, or journal entry.
- **Provenance:** identifiers and links showing where an artifact came from.
