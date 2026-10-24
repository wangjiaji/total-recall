# 05 — Phase 3 Specification: Research Workspace and Journal

> Design contract for Phase 3. Do not implement before Phase 2 is stable and the learning artifacts retain reliable provenance.

## 1. Goal

Help users resume long-running intellectual projects and keep an accurate, editable record of what they studied, investigated, decided, and still need to resolve.

## 2. Research workspace

Each workspace is organized around a question, project, or investigation and may contain:
- Objective and scope.
- Research questions and subquestions.
- Archived conversations and selected messages.
- Imported references/links and user notes.
- Claims, evidence, counterarguments, assumptions, and unresolved issues.
- Decisions with rationale and date.
- Tasks/next actions.
- Generated syntheses and change history.

### Claim/evidence model

A claim must have a type (`user-asserted`, `source-quoted`, `model-generated`, `verified`, `disputed`, `open`) and one or more source refs where possible. `verified` may only be applied when a documented human or machine verification procedure exists; never set it merely because multiple models agree.

The user can record contradictory claims. The system should show the conflict and its sources instead of silently merging them.

### Research synthesis

- User chooses a research workspace and source scope.
- UI previews which sources will be sent to an API and shows the selected provider/model.
- Synthesis separates: key findings, evidence, disagreements, assumptions, unknowns, and next questions.
- Each bullet links to specific source passages.
- If a model cannot supply a valid source reference, mark the item as uncited rather than inventing a link.

## 3. Journal and timeline

### Inputs
- Captured conversation activity.
- User-created manual journal notes.
- User-selected completed tasks or study sessions.
- Explicitly accepted activity summaries from source data.

### Daily entry
- Date and locale/timezone metadata.
- Editable narrative summary.
- Activities grouped by learning, research, building, reading, personal/admin, or user-defined category.
- Key ideas and decisions.
- Open loops / next actions.
- Source references to conversations/messages/notes.
- User feedback on summary accuracy.

### Weekly review
- Progress against user-set goals.
- Topics revisited and concepts needing review.
- Decisions made and open questions.
- Work that stalled, based only on available evidence and user confirmation when uncertain.
- Proposed next actions (not silently scheduled or executed).

No stealth activity tracking. Do not infer user activity from every browser page. Only use product records, explicitly connected sources, or manually entered content.

## 4. Concept graph

Nodes may include concepts, conversations, notes, research questions, sources, and projects. Edge types include `related-to`, `prerequisite-of`, `supports`, `contradicts`, `derived-from`, `part-of`, and `answered-by`.

- Store why an edge exists: user-authored, model-suggested, or rule-derived.
- Confidence is optional and must not be presented as objective truth.
- User can accept, reject, or edit suggested edges.
- Graph view is optional visualization; every relationship must also be inspectable in a list accessible to keyboard/screen-reader users.

## 5. Semantic search

- Remains optional; exact full-text search must continue to work independently.
- Prefer local embeddings where feasible and quality is sufficient.
- Remote embeddings require the same explicit consent and source preview as other API calls.
- Store embedding model ID/version and allow index rebuild/removal.
- Results show matched evidence and source provenance; never present an embedding score as truth or relevance certainty.

## 6. Export and portability

- Extend the versioned archive format through migrations.
- Export research workspaces and journals to Markdown with source links; export structured JSON for full-fidelity restore.
- Do not silently include API keys, usage secrets, or private provider configuration in exports.
- If graph relationships are exported, preserve stable IDs and edge types.

## 7. Acceptance criteria

1. Create a research question and attach multiple conversations and notes.
2. Record a claim with multiple source refs; inspect each source.
3. Save conflicting claims and verify the UI presents both, rather than silently choosing one.
4. Generate a synthesis from a user-approved scope and verify cited passages resolve.
5. Create/edit a daily journal entry from selected activities; verify provenance and date handling.
6. Export/import a research workspace and journal without losing references.
7. Search semantically when enabled and verify full-text search still works if embeddings are absent or deleted.
8. Disable AI processing and verify existing archive/research data remain fully accessible.
