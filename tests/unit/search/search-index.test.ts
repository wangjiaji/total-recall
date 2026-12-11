import { describe, expect, it } from 'vitest';
import { RECENT_WINDOW_MS } from '../../../src/domain/recent.ts';
import {
  buildSearchIndex,
  createSearchIndex,
  SEARCH_FIELDS,
  type SearchConversationDocument,
  type SearchConversationFacts,
  type SearchDocument,
  type SearchMessageDocument,
} from '../../../src/search/index.ts';

const plus480 = (year: number, monthIndex: number, day: number): number =>
  Date.UTC(year, monthIndex, day) - 8 * 60 * 60 * 1000;

describe('search index', () => {
  it('indexes the field contract and finds a folded tag without stringifying objects', async () => {
    const index = createSearchIndex();
    expect(index.fields).toEqual(SEARCH_FIELDS);
    const built = await buildSearchIndex(
      [
        conversation('c1', {
          title: 'CAFÉ notes',
          tagNames: [{ id: 'tag-1', name: 'physics' }],
        }),
      ],
      () => Promise.resolve(),
    );
    expect(built.fields).toEqual([...SEARCH_FIELDS]);
    const facts = factsOf(fact('c1'));
    expect(built.search('café', facts).hits.map((hit) => hit.field)).toContain('title');
    expect(built.search('physics', facts).hits).toEqual([
      expect.objectContaining({ field: 'tag', tagId: 'tag-1', key: 'conversation:c1:tag:tag-1' }),
    ]);
    expect(built.search('object', facts).total).toBe(0);
  });

  it('finds an assistant-only term and keeps each source string separate', async () => {
    const built = await buildSearchIndex(
      [
        conversation('c1', { title: 'Gravity' }),
        message('m-user', 'c1', 0, 'user', 'hello'),
        message('m-assistant', 'c1', 1, 'assistant', 'Christoffel symbols'),
        message('m-hodge', 'c1', 2, 'assistant', 'Only Hodge appears here'),
        message('m-split', 'c2', 0, 'assistant', 'T and M stay apart'),
        message('m-manifold', 'c2', 1, 'assistant', 'See T^*M in the chart'),
        conversation('c2', { title: 'Manifold', tagNames: [] }),
        conversation('c3', { title: 'black', tagNames: [{ id: 'hole', name: 'hole' }] }),
        conversation('c4', {
          title: 'black hole',
          tagNames: [
            { id: 'tag-b', name: 'black hole' },
            { id: 'tag-a', name: 'black hole' },
          ],
        }),
        conversation('c5', {
          title: 'other',
          tagNames: [
            { id: 'black', name: 'black' },
            { id: 'hole', name: 'hole' },
          ],
        }),
      ],
      () => Promise.resolve(),
    );
    const known = factsOf(fact('c1'), fact('c2'), fact('c3'), fact('c4'), fact('c5'));

    expect(built.search('Christoffel', known).hits.map((hit) => hit.messageId)).toEqual([
      'm-assistant',
    ]);
    expect(built.search('Hodge star', known).total).toBe(0);
    expect(built.search('"T^*M"', known).hits.map((hit) => hit.messageId)).toEqual(['m-manifold']);
    expect(built.search('"black hole"', factsOf(fact('c3'), fact('c5'))).total).toBe(0);
    expect(built.search('black hole', factsOf(fact('c3'), fact('c5'))).total).toBe(0);

    const hits = built.search('black hole', factsOf(fact('c4')));
    expect(hits.hits.map((hit) => hit.key)).toEqual([
      'conversation:c4:title',
      'conversation:c4:tag:tag-a',
      'conversation:c4:tag:tag-b',
    ]);
    expect(hits.hits.map((hit) => hit.field)).toEqual(['title', 'tag', 'tag']);
  });

  it('applies each widget filter from the current facts, including a text query', async () => {
    const built = await buildSearchIndex(
      [
        conversation('early', { title: 'Notes', projectName: 'Geometry' }),
        message('early-message', 'early', 0, 'assistant', 'sharedterm lives here'),
        conversation('late', { title: 'Notes' }),
        message('late-extra', 'late', 0, 'assistant', 'filler'),
        message('late-message', 'late', 1, 'user', 'sharedterm lives here'),
        message('late-more', 'late', 2, 'assistant', 'more filler'),
      ],
      () => Promise.resolve(),
    );
    const rows = factsOf(
      fact('early', {
        sourceProvider: 'chatgpt',
        projectId: 'project-1',
        tagIds: ['tag-1'],
        pinned: true,
        archived: false,
        lastCapturedAt: '2026-10-25T00:30:00.000Z',
      }),
      fact('late', {
        sourceProvider: 'claude',
        tagIds: ['tag-2'],
        pinned: false,
        archived: true,
        lastCapturedAt: '2026-10-27T00:30:00.000Z',
      }),
    );
    const dates = { localMidnightMs: plus480 };

    expect(built.search('', rows, { provider: 'claude' }).hits).toHaveLength(1);
    expect(ids(built.search('', rows, { provider: 'chatgpt' }))).toEqual(['early']);
    expect(built.search('', rows, { provider: 'chatgpt' }).hits[0]).toEqual({
      key: 'conversation:early',
      conversationId: 'early',
      score: 0,
      snippet: '',
    });
    expect(ids(built.search('sharedterm', rows, { provider: 'chatgpt' }))).toEqual(['early']);
    expect(built.search('sharedterm', rows, { provider: 'chatgpt' }).hits[0]?.messageId).toBe(
      'early-message',
    );
    expect(ids(built.search('', rows, { projectId: 'project-1' }))).toEqual(['early']);
    expect(ids(built.search('sharedterm', rows, { projectId: 'project-1' }))).toEqual(['early']);
    expect(ids(built.search('', rows, { tagId: 'tag-2' }))).toEqual(['late']);
    expect(ids(built.search('sharedterm', rows, { tagId: 'tag-2' }))).toEqual(['late']);
    expect(ids(built.search('', rows, { pinnedOnly: true }))).toEqual(['early']);
    expect(ids(built.search('sharedterm', rows, { pinnedOnly: true }))).toEqual(['early']);
    expect(ids(built.search('', rows, { archivedOnly: true }))).toEqual(['late']);
    expect(ids(built.search('sharedterm', rows, { archivedOnly: true }))).toEqual(['late']);
    expect(ids(built.search('', rows, { ...dates, fromDate: '2026-10-26' }))).toEqual(['late']);
    expect(ids(built.search('sharedterm', rows, { ...dates, toDate: '2026-10-25' }))).toEqual([
      'early',
    ]);
    expect(
      built.search('sharedterm', rows, { ...dates, fromDate: '2026-10-27', toDate: '2026-10-25' })
        .total,
    ).toBe(0);

    const unpinned = factsOf(fact('early', { pinned: false }));
    expect(built.search('sharedterm', unpinned, { pinnedOnly: true }).total).toBe(0);
    const pinned = factsOf(fact('early', { pinned: true }));
    expect(built.search('sharedterm', pinned, { pinnedOnly: true }).total).toBe(1);
    expect(built.search('sharedterm', new Map(), {}).total).toBe(0);
  });

  it('walks facts for an empty query with a widget filter and ignores a section-only constraint', () => {
    const index = createSearchIndex();
    const rows = factsOf(
      fact('b', { sourceProvider: 'claude', lastCapturedAt: '2026-10-24T00:00:00.000Z' }),
      fact('a', { sourceProvider: 'chatgpt', lastCapturedAt: '2026-10-24T00:00:00.000Z' }),
      fact('c', { sourceProvider: 'chatgpt', lastCapturedAt: '2026-10-20T00:00:00.000Z' }),
    );
    const page = index.search('', rows, { provider: 'chatgpt' });
    expect(page.total).toBe(2);
    expect(page.hits.map((hit) => hit.conversationId)).toEqual(['a', 'c']);
    expect(
      page.hits.every(
        (hit) => hit.score === 0 && hit.snippet === '' && hit.messageId === undefined,
      ),
    ).toBe(true);
    expect(
      index.search('', rows, {
        section: { kind: 'recent' },
        nowMs: Date.parse('2026-10-24T12:00:00.000Z'),
      }).total,
    ).toBe(0);
    expect(index.search('', rows, { fromDate: '2026-02-30', localMidnightMs: plus480 }).total).toBe(
      0,
    );
  });

  it('applies Recent from nowMs before the result cap', async () => {
    const nowMs = Date.parse('2026-10-24T12:00:00.000Z');
    const boundary = new Date(nowMs - RECENT_WINDOW_MS).toISOString();
    const outside = new Date(nowMs - RECENT_WINDOW_MS - 1).toISOString();
    const future = new Date(nowMs + 60_000).toISOString();
    const docs: SearchDocument[] = [
      conversation('boundary'),
      message('boundary-message', 'boundary', 0, 'assistant', 'zephyr'),
      conversation('outside'),
      message('outside-message', 'outside', 0, 'assistant', 'zephyr'),
      conversation('future'),
      message('future-message', 'future', 0, 'assistant', 'zephyr'),
      conversation('broken'),
      message('broken-message', 'broken', 0, 'assistant', 'zephyr'),
    ];
    for (let index = 0; index < 101; index += 1) {
      const id = `out-${String(index).padStart(3, '0')}`;
      docs.push(conversation(id), message(`${id}-message`, id, 0, 'assistant', 'zephyr'));
    }
    docs.push(
      conversation('inside'),
      message('inside-message', 'inside', 0, 'assistant', `zephyr ${'word '.repeat(400)}`),
    );
    const built = await buildSearchIndex(docs, () => Promise.resolve());
    const recentFacts = factsOf(
      fact('boundary', { lastCapturedAt: boundary }),
      fact('outside', { lastCapturedAt: outside }),
      fact('future', { lastCapturedAt: future }),
      fact('broken', { lastCapturedAt: 'not-a-date' }),
    );
    const recent = built.search('zephyr', recentFacts, { section: { kind: 'recent' }, nowMs });
    expect(recent.hits.map((hit) => hit.conversationId).sort()).toEqual(['boundary', 'future']);

    const cappedFacts = new Map(recentFacts);
    for (let index = 0; index < 101; index += 1) {
      cappedFacts.set(
        `out-${String(index).padStart(3, '0')}`,
        fact(`out-${String(index).padStart(3, '0')}`, {
          pinned: false,
          lastCapturedAt: '2026-10-24T12:00:00.000Z',
        }),
      );
    }
    cappedFacts.set(
      'inside',
      fact('inside', { pinned: true, lastCapturedAt: '2020-01-01T00:00:00.000Z' }),
    );
    const unfiltered = built.search('zephyr', cappedFacts, {});
    expect(unfiltered.total).toBe(106);
    expect(unfiltered.hits.some((hit) => hit.conversationId === 'inside')).toBe(false);
    const filtered = built.search('zephyr', cappedFacts, { section: { kind: 'pinned' } });
    expect(filtered.total).toBe(1);
    expect(filtered.hits[0]?.conversationId).toBe('inside');
  });

  it('snippets at most 100 hits when a common token matches more', async () => {
    const docs: SearchDocument[] = [];
    const known = new Map<string, SearchConversationFacts>();
    for (let index = 0; index < 101; index += 1) {
      const id = `c-${String(index)}`;
      docs.push(message(`m-${String(index)}`, id, 0, 'assistant', 'the topic'));
      docs.push(conversation(id));
      known.set(id, fact(id));
    }
    const built = await buildSearchIndex(docs, () => Promise.resolve());
    const page = built.search('the', known);
    expect(page.hits).toHaveLength(100);
    expect(page.total).toBe(101);
    expect(page.hits.every((hit) => hit.snippet.includes('the'))).toBe(true);
  });

  it('awaits the injected yield before the next batch', async () => {
    const calls: string[] = [];
    let release: (() => void) | undefined;
    const pending = buildSearchIndex(batchDocuments(501, 'batch'), () => {
      calls.push('yield');
      return new Promise((resolve) => {
        release = resolve;
      });
    });
    await Promise.resolve();
    expect(calls).toEqual(['yield']);
    let settled = false;
    void pending.then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    release?.();
    await pending;
    expect(calls).toEqual(['yield']);
    await buildSearchIndex(batchDocuments(500, 'single'), () => {
      calls.push('extra');
      return Promise.resolve();
    });
    expect(calls).toEqual(['yield']);
  });

  it('publishes only the latest successful build', async () => {
    const index = createSearchIndex();
    const alpha = factsOf(fact('alpha'));
    await index.publishSearchIndex([conversation('alpha', { title: 'alpha term' })], () =>
      Promise.resolve(),
    );
    let releaseBuild: (() => void) | undefined;
    const building = index.publishSearchIndex(batchDocuments(501, 'beta term'), () => {
      return new Promise((resolve) => {
        releaseBuild = resolve;
      });
    });
    expect(index.search('beta', factsOf(fact('beta-0'))).total).toBe(0);
    expect(index.search('alpha', alpha).hits[0]?.conversationId).toBe('alpha');
    releaseBuild?.();
    await building;
    expect(index.search('beta', factsForPrefix('beta', 501)).total).toBeGreaterThan(0);

    await expect(
      index.publishSearchIndex(batchDocuments(501, 'gamma term'), () =>
        Promise.reject(new Error('boom')),
      ),
    ).rejects.toThrow('boom');
    expect(index.search('beta', factsForPrefix('beta', 501)).total).toBeGreaterThan(0);
    expect(index.search('gamma', factsOf(fact('gamma-0'))).total).toBe(0);

    let rejectOlder: ((error: Error) => void) | undefined;
    const older = index.publishSearchIndex(batchDocuments(501, 'delta term'), () => {
      return new Promise((_resolve, reject) => {
        rejectOlder = reject;
      });
    });
    await index.publishSearchIndex([conversation('epsilon', { title: 'epsilon term' })], () =>
      Promise.resolve(),
    );
    rejectOlder?.(new Error('old'));
    await older;
    expect(index.search('epsilon', factsOf(fact('epsilon'))).total).toBe(1);
    expect(index.search('delta', factsOf(fact('delta-0'))).total).toBe(0);
  });

  it('keeps a newer build when an older build succeeds later', async () => {
    const index = createSearchIndex();
    let releaseOlder: (() => void) | undefined;
    const older = index.publishSearchIndex(batchDocuments(501, 'delta term'), () => {
      return new Promise((resolve) => {
        releaseOlder = resolve;
      });
    });
    await index.publishSearchIndex([conversation('epsilon', { title: 'epsilon term' })], () =>
      Promise.resolve(),
    );
    releaseOlder?.();
    await older;
    expect(index.search('epsilon', factsOf(fact('epsilon'))).total).toBe(1);
    expect(index.search('delta', factsOf(fact('delta-0'))).total).toBe(0);
  });
});

function conversation(
  id: string,
  overrides: Partial<Omit<SearchConversationDocument, 'kind' | 'id'>> = {},
): SearchConversationDocument {
  const document: SearchConversationDocument = {
    kind: 'conversation',
    id,
    title: overrides.title ?? id,
    tagNames: overrides.tagNames ?? [],
  };
  if (overrides.projectName !== undefined)
    return { ...document, projectName: overrides.projectName };
  return document;
}

function message(
  id: string,
  conversationId: string,
  sequence: number,
  role: SearchMessageDocument['role'],
  normalizedText: string,
): SearchMessageDocument {
  return { kind: 'message', id, conversationId, sequence, role, normalizedText };
}

function fact(
  id: string,
  overrides: Partial<Omit<SearchConversationFacts, 'id'>> = {},
): SearchConversationFacts {
  return {
    id,
    sourceProvider: overrides.sourceProvider ?? 'chatgpt',
    lastCapturedAt: overrides.lastCapturedAt ?? '2026-10-24T08:00:00.000Z',
    pinned: overrides.pinned ?? false,
    archived: overrides.archived ?? false,
    tagIds: overrides.tagIds ?? [],
    ...(overrides.projectId !== undefined ? { projectId: overrides.projectId } : {}),
  };
}

function factsOf(...rows: SearchConversationFacts[]): Map<string, SearchConversationFacts> {
  return new Map(rows.map((row) => [row.id, row]));
}

function ids(page: { hits: readonly { conversationId: string }[] }): string[] {
  return page.hits.map((hit) => hit.conversationId);
}

function batchDocuments(count: number, term: string): SearchDocument[] {
  const documents: SearchDocument[] = [];
  for (let index = 0; index < count; index += 1) {
    const id = `${term.split(' ')[0] ?? 'row'}-${String(index)}`;
    documents.push(conversation(id, { title: term }));
  }
  return documents;
}

function factsForPrefix(prefix: string, count: number): Map<string, SearchConversationFacts> {
  const known = new Map<string, SearchConversationFacts>();
  for (let index = 0; index < count; index += 1) {
    const id = `${prefix}-${String(index)}`;
    known.set(id, fact(id));
  }
  return known;
}
