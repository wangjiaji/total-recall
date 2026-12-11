import { expect, test } from 'vitest';
import { yieldToMain } from '../../src/platform/yield-to-main.ts';
import {
  buildSearchIndex,
  type SearchConversationFacts,
  type SearchDocument,
  type SearchPage,
} from '../../src/search/index.ts';

const CONVERSATIONS = 5_000;
const MESSAGES_PER_CONVERSATION = 10;
const DOT_MESSAGE_ID = 'c1-m0';
const CHRISTOFFEL_MESSAGE_ID = 'c2-m3';

function corpus(): {
  documents: SearchDocument[];
  facts: ReadonlyMap<string, SearchConversationFacts>;
} {
  const documents: SearchDocument[] = [];
  const facts = new Map<string, SearchConversationFacts>();
  for (let conversation = 0; conversation < CONVERSATIONS; conversation += 1) {
    const id = `c${String(conversation)}`;
    const title = conversation === 0 ? 'Café notes' : `Conversation ${String(conversation)}`;
    documents.push({ kind: 'conversation', id, title, tagNames: [] });
    facts.set(id, {
      id,
      sourceProvider: 'chatgpt',
      lastCapturedAt: '2026-10-24T08:00:00.000Z',
      pinned: false,
      archived: false,
      tagIds: [],
    });
    for (let sequence = 0; sequence < MESSAGES_PER_CONVERSATION; sequence += 1) {
      documents.push({
        kind: 'message',
        id: `${id}-m${String(sequence)}`,
        conversationId: id,
        role: conversation === 2 && sequence === 3 ? 'assistant' : 'user',
        sequence,
        normalizedText: messageText(conversation, sequence),
      });
    }
  }
  return { documents, facts };
}

function withGraphemeText(documents: readonly SearchDocument[]): SearchDocument[] {
  return documents.map((document) => {
    if (document.kind === 'message') {
      return { ...document, normalizedText: `${document.normalizedText} café` };
    }
    return { ...document, title: `${document.title} café` };
  });
}

function messageText(conversation: number, sequence: number): string {
  if (conversation === 1 && sequence === 0) return 'the \\dot{q} term';
  if (conversation === 2 && sequence === 3) return 'the Christoffel symbol';
  if (conversation === 3 && sequence === 0) return 'the ﬁeld equation';
  return `the local note ${String(sequence)} for conversation ${String(conversation)}`;
}

test(
  'search index at 5,000 conversations and 50,000 messages',
  { timeout: 180_000 },
  async ({ bench }) => {
    const { documents, facts } = corpus();
    expect(documents).toHaveLength(CONVERSATIONS + CONVERSATIONS * MESSAGES_PER_CONVERSATION);

    const started = performance.now();
    const index = await buildSearchIndex(documents, yieldToMain);
    const buildMs = performance.now() - started;

    const dot = index.search('\\dot{q}', facts);
    const christoffel = index.search('Christoffel', facts);
    const common = index.search('the', facts);
    expect(hitMessage(dot, DOT_MESSAGE_ID)).toBe(true);
    expect(dot.hits).toHaveLength(1);
    expect(dot.total).toBe(1);
    expect(christoffel.total).toBe(1);
    expect(hitMessage(christoffel, CHRISTOFFEL_MESSAGE_ID)).toBe(true);
    expect(common.hits).toHaveLength(100);
    expect(common.total).toBe(CONVERSATIONS * MESSAGES_PER_CONVERSATION);

    const nonAsciiStarted = performance.now();
    await buildSearchIndex(withGraphemeText(documents), yieldToMain);
    const nonAsciiBuildMs = performance.now() - nonAsciiStarted;
    expect(nonAsciiBuildMs).toBeGreaterThan(0);
    console.warn(
      `search bench build ${buildMs.toFixed(0)} ms; non-ascii build ${nonAsciiBuildMs.toFixed(0)} ms; dot ${String(dot.hits.length)}/${String(dot.total)}; christoffel ${String(christoffel.total)}; the ${String(common.hits.length)}/${String(common.total)}`,
    );

    const yieldedBuild = bench('yielded build', async () => {
      await buildSearchIndex(documents, yieldToMain);
    });
    const rareNeedle = bench('rare needle', () => {
      index.search('\\dot{q}', facts);
    });
    const commonToken = bench('common token', () => {
      index.search('the', facts);
    });

    const buildResult = await yieldedBuild.run({
      warmup: false,
      warmupIterations: 0,
      iterations: 1,
      time: 0,
    });
    const rareResult = await rareNeedle.run({ warmupIterations: 2, iterations: 8, time: 500 });
    const commonResult = await commonToken.run({ warmupIterations: 2, iterations: 8, time: 500 });

    expect(buildResult.period).toBeGreaterThan(0);
    expect(buildMs).toBeGreaterThan(0);
    expect(rareResult.period).toBeLessThan(1000);
    expect(commonResult.period).toBeLessThan(1000);
  },
);

function hitMessage(page: SearchPage, messageId: string): boolean {
  return page.hits.some((hit) => hit.messageId === messageId);
}
