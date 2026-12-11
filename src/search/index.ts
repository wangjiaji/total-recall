import MiniSearch, { type SearchResult } from 'minisearch';
import { compareCodeUnit } from '../domain/code-unit-order.ts';
import { isRecent } from '../domain/recent.ts';
import type { MessageRole, SourceProvider } from '../domain/types.ts';
import { localDayBounds, type LocalMidnightMs } from './bounds.ts';
import {
  parseSearchQuery,
  searchTokenize,
  sourceMatches,
  type ParsedSearchQuery,
} from './query.ts';
import { searchSnippet } from './snippet.ts';

export const SEARCH_FIELDS = ['title', 'projectName', 'tagNames', 'normalizedText'] as const;

const RESULT_LIMIT = 100;
const BATCH_SIZE = 500;

export interface SearchTagName {
  readonly id: string;
  readonly name: string;
}

export interface SearchConversationDocument {
  readonly kind: 'conversation';
  readonly id: string;
  readonly title: string;
  readonly projectName?: string;
  readonly tagNames: readonly SearchTagName[];
}

export interface SearchMessageDocument {
  readonly kind: 'message';
  readonly id: string;
  readonly conversationId: string;
  readonly role: MessageRole;
  readonly sequence: number;
  readonly normalizedText: string;
}

export type SearchDocument = SearchConversationDocument | SearchMessageDocument;

export interface SearchConversationFacts {
  readonly id: string;
  readonly sourceProvider: SourceProvider;
  readonly lastCapturedAt: string;
  readonly pinned: boolean;
  readonly archived: boolean;
  readonly projectId?: string;
  readonly tagIds: readonly string[];
}

export type SearchSectionConstraint =
  | { readonly kind: 'recent' }
  | { readonly kind: 'pinned' }
  | { readonly kind: 'project'; readonly projectId: string }
  | { readonly kind: 'tag'; readonly tagId: string };

export interface SearchFilters {
  readonly provider?: SourceProvider;
  readonly projectId?: string;
  readonly tagId?: string;
  readonly pinnedOnly?: boolean;
  readonly archivedOnly?: boolean;
  readonly fromDate?: string;
  readonly toDate?: string;
  readonly section?: SearchSectionConstraint;
  readonly nowMs?: number;
  readonly localMidnightMs?: LocalMidnightMs;
}

export type SearchHitField = 'title' | 'project' | 'tag' | 'message';

export interface SearchHit {
  readonly key: string;
  readonly conversationId: string;
  readonly score: number;
  readonly snippet: string;
  readonly field?: SearchHitField;
  readonly messageId?: string;
  readonly tagId?: string;
}

export interface SearchPage {
  readonly hits: readonly SearchHit[];
  readonly total: number;
}

export interface BuiltSearchIndex {
  readonly fields: typeof SEARCH_FIELDS;
  search(
    rawQuery: string,
    facts: ReadonlyMap<string, SearchConversationFacts>,
    filters?: SearchFilters,
  ): SearchPage;
}

export interface SearchIndex {
  readonly fields: typeof SEARCH_FIELDS;
  search(
    rawQuery: string,
    facts: ReadonlyMap<string, SearchConversationFacts>,
    filters?: SearchFilters,
  ): SearchPage;
  publishSearchIndex(
    documents: readonly SearchDocument[],
    yieldToMain: () => Promise<void>,
  ): Promise<void>;
}

interface MiniDocument {
  readonly id: string;
  readonly title: string;
  readonly projectName: string;
  readonly tagNames: string;
  readonly normalizedText: string;
}

interface ConversationSide {
  readonly kind: 'conversation';
  readonly conversationId: string;
  readonly title: string;
  readonly projectName?: string;
  readonly tagNames: readonly SearchTagName[];
}

interface MessageSide {
  readonly kind: 'message';
  readonly conversationId: string;
  readonly messageId: string;
  readonly role: MessageRole;
  readonly sequence: number;
  readonly normalizedText: string;
}

type SideRecord = ConversationSide | MessageSide;

interface RankedHit {
  readonly key: string;
  readonly conversationId: string;
  readonly score: number;
  readonly sequence: number;
  readonly lastCapturedAt: string;
  readonly tie: string;
  readonly source: string;
  readonly field?: SearchHitField;
  readonly messageId?: string;
  readonly tagId?: string;
}

const FIELD_RANK: Record<SearchHitField, number> = {
  title: 0,
  project: 1,
  tag: 2,
  message: 3,
};

export function createSearchIndex(): SearchIndex {
  let published: BuiltSearchIndex | null = null;
  let latestGeneration = 0;
  return {
    fields: SEARCH_FIELDS,
    search(rawQuery, facts, filters) {
      if (!published) return runQuery(null, new Map(), rawQuery, facts, filters ?? {});
      return published.search(rawQuery, facts, filters);
    },
    async publishSearchIndex(documents, yieldToMain) {
      const generation = ++latestGeneration;
      try {
        const built = await buildSearchIndex(documents, yieldToMain);
        if (generation === latestGeneration) published = built;
      } catch (error) {
        if (generation === latestGeneration) throw error;
      }
    },
  };
}

export async function buildSearchIndex(
  documents: readonly SearchDocument[],
  yieldToMain: () => Promise<void>,
): Promise<BuiltSearchIndex> {
  const engine = createEngine();
  const side = new Map<string, SideRecord>();
  for (let offset = 0; offset < documents.length; offset += BATCH_SIZE) {
    if (offset > 0) await yieldToMain();
    const batch = documents.slice(offset, offset + BATCH_SIZE);
    const indexed: MiniDocument[] = [];
    for (const document of batch) {
      const row = toIndexed(document);
      indexed.push(row.mini);
      side.set(row.mini.id, row.side);
    }
    if (indexed.length > 0) engine.addAll(indexed);
  }
  return {
    fields: SEARCH_FIELDS,
    search(rawQuery, facts, filters) {
      return runQuery(engine, side, rawQuery, facts, filters ?? {});
    },
  };
}

export function isSearchResultListOpen(rawQuery: string, filters: SearchFilters = {}): boolean {
  if (parseSearchQuery(rawQuery).kind !== 'empty') return true;
  return hasWidgetFilter(filters);
}

function createEngine(): MiniSearch<MiniDocument> {
  return new MiniSearch<MiniDocument>({
    fields: [...SEARCH_FIELDS],
    storeFields: [],
    searchOptions: {
      combineWith: 'AND',
      prefix: false,
      fuzzy: false,
    },
    tokenize: (text) => searchTokenize(text),
    processTerm: (term) => term,
    extractField: (document, fieldName) => extractIndexedField(document, fieldName),
    logger: () => {},
  });
}

function extractIndexedField(document: MiniDocument, fieldName: string): string {
  switch (fieldName) {
    case 'id':
      return document.id;
    case 'title':
      return document.title;
    case 'projectName':
      return document.projectName;
    case 'tagNames':
      return document.tagNames;
    case 'normalizedText':
      return document.normalizedText;
    default:
      return '';
  }
}

function toIndexed(document: SearchDocument): { mini: MiniDocument; side: SideRecord } {
  if (document.kind === 'conversation') {
    const id = `conversation:${document.id}`;
    const side: ConversationSide = {
      kind: 'conversation',
      conversationId: document.id,
      title: document.title,
      tagNames: document.tagNames,
    };
    if (document.projectName !== undefined) {
      return {
        mini: {
          id,
          title: document.title,
          projectName: document.projectName,
          tagNames: document.tagNames.map((tag) => tag.name).join('\n'),
          normalizedText: '',
        },
        side: { ...side, projectName: document.projectName },
      };
    }
    return {
      mini: {
        id,
        title: document.title,
        projectName: '',
        tagNames: document.tagNames.map((tag) => tag.name).join('\n'),
        normalizedText: '',
      },
      side,
    };
  }
  const id = `message:${document.id}`;
  return {
    mini: {
      id,
      title: '',
      projectName: '',
      tagNames: '',
      normalizedText: document.normalizedText,
    },
    side: {
      kind: 'message',
      conversationId: document.conversationId,
      messageId: document.id,
      role: document.role,
      sequence: document.sequence,
      normalizedText: document.normalizedText,
    },
  };
}

function runQuery(
  engine: MiniSearch<MiniDocument> | null,
  side: ReadonlyMap<string, SideRecord>,
  rawQuery: string,
  facts: ReadonlyMap<string, SearchConversationFacts>,
  filters: SearchFilters,
): SearchPage {
  const parsed = parseSearchQuery(rawQuery);
  if (parsed.kind === 'empty') {
    if (!hasWidgetFilter(filters)) return { hits: [], total: 0 };
    return cap(filterOnlyHits(facts, filters), parsed);
  }
  if (!engine) return { hits: [], total: 0 };
  const dates = dateWindow(filters);
  const ranked: RankedHit[] = [];
  const results = engine.search(rawQuery, {
    combineWith: 'AND',
    prefix: false,
    fuzzy: false,
  });
  for (const result of results) {
    const id = readResultId(result);
    if (id === undefined) continue;
    const record = side.get(id);
    if (!record) continue;
    const fact = facts.get(record.conversationId);
    if (!fact) continue;
    if (!passes(fact, filters, dates)) continue;
    ranked.push(...hitsForRecord(id, result.score, record, fact, parsed));
  }
  ranked.sort(compareRanked);
  return cap(ranked, parsed);
}

function filterOnlyHits(
  facts: ReadonlyMap<string, SearchConversationFacts>,
  filters: SearchFilters,
): RankedHit[] {
  const dates = dateWindow(filters);
  const ranked: RankedHit[] = [];
  for (const fact of facts.values()) {
    if (!passes(fact, filters, dates)) continue;
    ranked.push({
      key: `conversation:${fact.id}`,
      conversationId: fact.id,
      score: 0,
      sequence: -1,
      lastCapturedAt: fact.lastCapturedAt,
      tie: '',
      source: '',
    });
  }
  ranked.sort(compareRanked);
  return ranked;
}

function hitsForRecord(
  id: string,
  score: number,
  record: SideRecord,
  fact: SearchConversationFacts,
  parsed: ParsedSearchQuery,
): RankedHit[] {
  if (record.kind === 'message') {
    if (!sourceMatches(record.normalizedText, parsed)) return [];
    return [
      {
        key: id,
        conversationId: record.conversationId,
        score,
        sequence: record.sequence,
        lastCapturedAt: fact.lastCapturedAt,
        tie: record.messageId,
        source: record.normalizedText,
        field: 'message',
        messageId: record.messageId,
      },
    ];
  }
  const hits: RankedHit[] = [];
  if (sourceMatches(record.title, parsed)) {
    hits.push(conversationHit(`${id}:title`, score, fact, record.title, 'title'));
  }
  if (record.projectName !== undefined && sourceMatches(record.projectName, parsed)) {
    hits.push(conversationHit(`${id}:project`, score, fact, record.projectName, 'project'));
  }
  for (const tag of record.tagNames) {
    if (!sourceMatches(tag.name, parsed)) continue;
    hits.push({
      key: `${id}:tag:${tag.id}`,
      conversationId: record.conversationId,
      score,
      sequence: -1,
      lastCapturedAt: fact.lastCapturedAt,
      tie: tag.id,
      source: tag.name,
      field: 'tag',
      tagId: tag.id,
    });
  }
  return hits;
}

function conversationHit(
  key: string,
  score: number,
  fact: SearchConversationFacts,
  source: string,
  field: SearchHitField,
): RankedHit {
  return {
    key,
    conversationId: fact.id,
    score,
    sequence: -1,
    lastCapturedAt: fact.lastCapturedAt,
    tie: '',
    source,
    field,
  };
}

function cap(ranked: readonly RankedHit[], parsed: ParsedSearchQuery): SearchPage {
  const shown = ranked.slice(0, RESULT_LIMIT);
  return {
    total: ranked.length,
    hits: shown.map((hit) => toPublic(hit, parsed)),
  };
}

function toPublic(hit: RankedHit, parsed: ParsedSearchQuery): SearchHit {
  const snippet =
    parsed.kind === 'empty' || hit.source === '' ? '' : searchSnippet(hit.source, parsed);
  const publicHit: SearchHit = {
    key: hit.key,
    conversationId: hit.conversationId,
    score: hit.score,
    snippet,
  };
  if (hit.field !== undefined) return { ...publicHit, field: hit.field, ...optionalIds(hit) };
  return publicHit;
}

function optionalIds(hit: RankedHit): Pick<SearchHit, 'messageId' | 'tagId'> {
  return {
    ...(hit.messageId === undefined ? {} : { messageId: hit.messageId }),
    ...(hit.tagId === undefined ? {} : { tagId: hit.tagId }),
  };
}

function compareRanked(left: RankedHit, right: RankedHit): number {
  if (left.score !== right.score) return right.score - left.score;
  const byDate = compareCodeUnit(right.lastCapturedAt, left.lastCapturedAt);
  if (byDate !== 0) return byDate;
  const byConversation = compareCodeUnit(left.conversationId, right.conversationId);
  if (byConversation !== 0) return byConversation;
  if (left.sequence !== right.sequence) return left.sequence - right.sequence;
  const byField = fieldRank(left.field) - fieldRank(right.field);
  if (byField !== 0) return byField;
  return compareCodeUnit(left.tie, right.tie);
}

function fieldRank(field: SearchHitField | undefined): number {
  if (field === undefined) return -1;
  return FIELD_RANK[field];
}

interface DateWindow {
  readonly fromStartMs?: number;
  readonly toEndExclusiveMs?: number;
}

function passes(
  fact: SearchConversationFacts,
  filters: SearchFilters,
  dates: DateWindow | undefined,
): boolean {
  if (filters.provider !== undefined && fact.sourceProvider !== filters.provider) return false;
  if (filters.projectId !== undefined && fact.projectId !== filters.projectId) return false;
  if (filters.tagId !== undefined && !fact.tagIds.includes(filters.tagId)) return false;
  if (filters.pinnedOnly === true && !fact.pinned) return false;
  if (filters.archivedOnly === true && !fact.archived) return false;
  if (!passesDates(fact, dates)) return false;
  return passesSection(fact, filters);
}

function dateWindow(filters: SearchFilters): DateWindow | undefined {
  const midnight = filters.localMidnightMs;
  if (midnight === undefined) return undefined;
  const from =
    filters.fromDate === undefined ? undefined : localDayBounds(filters.fromDate, midnight);
  const to = filters.toDate === undefined ? undefined : localDayBounds(filters.toDate, midnight);
  if (from !== undefined && to !== undefined) {
    return { fromStartMs: from.startMs, toEndExclusiveMs: to.endExclusiveMs };
  }
  if (from !== undefined) return { fromStartMs: from.startMs };
  if (to !== undefined) return { toEndExclusiveMs: to.endExclusiveMs };
  return undefined;
}

function passesDates(fact: SearchConversationFacts, dates: DateWindow | undefined): boolean {
  if (dates === undefined) return true;
  const parsed = Date.parse(fact.lastCapturedAt);
  if (Number.isNaN(parsed)) return false;
  if (dates.fromStartMs !== undefined && parsed < dates.fromStartMs) return false;
  if (dates.toEndExclusiveMs !== undefined && parsed >= dates.toEndExclusiveMs) return false;
  return true;
}

function passesSection(fact: SearchConversationFacts, filters: SearchFilters): boolean {
  const section = filters.section;
  if (!section) return true;
  switch (section.kind) {
    case 'recent':
      return isRecent(fact.lastCapturedAt, filters.nowMs ?? Number.NaN);
    case 'pinned':
      return fact.pinned;
    case 'project':
      return fact.projectId === section.projectId;
    case 'tag':
      return fact.tagIds.includes(section.tagId);
  }
}

function hasWidgetFilter(filters: SearchFilters): boolean {
  if (filters.provider !== undefined) return true;
  if (filters.projectId !== undefined) return true;
  if (filters.tagId !== undefined) return true;
  if (filters.pinnedOnly === true) return true;
  if (filters.archivedOnly === true) return true;
  return dateWindow(filters) !== undefined;
}

function readResultId(result: SearchResult): string | undefined {
  const id: unknown = result.id;
  return typeof id === 'string' ? id : undefined;
}
