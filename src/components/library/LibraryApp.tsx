import {
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { compareCodeUnit } from '../../domain/code-unit-order.ts';
import { normalizeTagName } from '../../domain/tag-name.ts';
import { SOURCE_PROVIDERS, type SourceProvider } from '../../domain/types.ts';
import {
  LibraryReadError,
  conversationsForSection,
  type LibraryClient,
  type LibraryConversationDetail,
  type LibraryConversationSummary,
  type LibraryProjectView,
  type LibrarySection,
  type LibrarySectionSelection,
  type LibraryTagView,
} from '../../features/library/library-sections.ts';
import { yieldToMain } from '../../platform/yield-to-main.ts';
import {
  createSearchIndex,
  isSearchResultListOpen,
  type SearchConversationFacts,
  type SearchFilters,
  type SearchHit,
  type SearchIndex,
  type SearchSectionConstraint,
} from '../../search/index.ts';
import { parseSearchQuery } from '../../search/query.ts';
import type { ChatGptImportPort } from '../../importers/chatgpt-import.ts';
import type { MarkdownImportPort } from '../../importers/markdown-import.ts';
import type { ArchiveTransferPort } from '../../features/library/archive-transfer-port.ts';
import { ArchiveTransfer } from './ArchiveTransfer.tsx';
import { ChatGptImport } from './ChatGptImport.tsx';
import { ConversationList } from './ConversationList.tsx';
import { LibraryNav } from './LibraryNav.tsx';
import { MarkdownImport } from './MarkdownImport.tsx';
import { ProjectPanel, TagPanel, ConfirmDelete } from './OrganizerPanels.tsx';
import { ProviderSettings, type LibraryConsent } from './ProviderSettings.tsx';
import { ReaderPane, type MessageFocusRequest, type ReaderModel } from './ReaderPane.tsx';
import { SearchResultList } from './SearchResultList.tsx';
import styles from './library.module.css';

export type { LibraryConsent };

type LoadState =
  | { phase: 'loading' }
  | { phase: 'error' }
  | {
      phase: 'ready';
      summaries: readonly LibraryConversationSummary[];
      projects: readonly LibraryProjectView[];
      tags: readonly LibraryTagView[];
      nowMs: number;
    };

type ReadState =
  | { status: 'idle' }
  | { status: 'loading'; id: string }
  | { status: 'ready'; id: string; detail: LibraryConversationDetail }
  | {
      status: 'error';
      id: string;
      code: 'conversation-missing' | 'conversation-unavailable';
    };

export function LibraryApp({
  client,
  now,
  openUrl,
  consent,
  watchArchive,
  chatGptImport,
  markdownImport,
  archiveTransfer,
}: {
  client: LibraryClient;
  now: () => number;
  openUrl: (url: string) => Promise<void>;
  consent?: LibraryConsent;
  watchArchive?: (onChange: () => void) => () => void;
  chatGptImport?: ChatGptImportPort;
  markdownImport?: MarkdownImportPort;
  archiveTransfer?: ArchiveTransferPort;
}) {
  const [loadState, setLoadState] = useState<LoadState>({ phase: 'loading' });
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [section, setSection] = useState<LibrarySection>('all');
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [selectedTagId, setSelectedTagId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [trackedReadId, setTrackedReadId] = useState<string | null>(null);
  const [readState, setReadState] = useState<ReadState>({ status: 'idle' });
  const [openFailedId, setOpenFailedId] = useState<string | null>(null);
  const requestSeq = useRef(0);
  const readSeq = useRef(0);
  const readyRef = useRef<Extract<LoadState, { phase: 'ready' }> | null>(null);
  const sectionRef = useRef<LibrarySection>('all');
  const projectIdRef = useRef<string | null>(null);
  const tagIdRef = useRef<string | null>(null);
  const clientRef = useRef(client);
  const selectedIdRef = useRef<string | null>(null);
  const readStateRef = useRef<ReadState>({ status: 'idle' });
  const reloadListRef = useRef<() => void>(() => {});
  const listColumnRef = useRef<HTMLDivElement>(null);
  const drillBackRef = useRef<HTMLButtonElement>(null);
  const pendingFocus = useRef<'list' | 'drill' | null>(null);
  const serviceRef = useRef<SearchIndex | null>(null);
  const hasIndexRef = useRef(false);
  const reloadSearchRef = useRef<() => void>(() => {});
  const searchGenerationRef = useRef(0);
  const resultsOpenRef = useRef(false);
  const focusNonce = useRef(0);
  const [searchPhase, setSearchPhase] = useState<SearchPhase>('preparing');
  const [searchEpoch, setSearchEpoch] = useState(0);
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [widget, setWidget] = useState<WidgetState>(EMPTY_WIDGET);
  const [selectedHitKey, setSelectedHitKey] = useState<string | null>(null);
  const [messageFocus, setMessageFocus] = useState<MessageFocusRequest | null>(null);

  const failLoad = useCallback((requestId: number) => {
    if (requestId !== requestSeq.current) return;
    setLoadState({ phase: 'error' });
  }, []);

  const finishLoad = useCallback(
    (
      requestId: number,
      summaries: readonly LibraryConversationSummary[],
      projects: readonly LibraryProjectView[],
      tags: readonly LibraryTagView[],
    ) => {
      if (requestId !== requestSeq.current) return;
      const capturedNow = now();
      const ready = {
        phase: 'ready' as const,
        summaries,
        projects,
        tags,
        nowMs: capturedNow,
      };
      readyRef.current = ready;
      setRefreshFailed(false);
      setLoadState(ready);
      setSelectedId((current) => {
        if (current === null) return null;
        return selectionSurvives(
          current,
          ready,
          sectionRef.current,
          projectIdRef.current,
          tagIdRef.current,
          resultsOpenRef.current,
        )
          ? current
          : null;
      });
    },
    [now],
  );

  useEffect(() => {
    clientRef.current = client;
    selectedIdRef.current = selectedId;
    readStateRef.current = readState;
    projectIdRef.current = selectedProjectId;
    tagIdRef.current = selectedTagId;
  });

  useEffect(() => {
    const target = pendingFocus.current;
    if (target === null) return;
    pendingFocus.current = null;
    (target === 'drill' ? drillBackRef.current : listColumnRef.current)?.focus();
  });

  useEffect(() => {
    if (selectedId === null) {
      readSeq.current += 1;
      return;
    }
    const requestId = ++readSeq.current;
    const id = selectedId;
    const current = readStateRef.current;
    if (current.status !== 'ready' || current.id !== id) {
      const loading: ReadState = { status: 'loading', id };
      readStateRef.current = loading;
      setReadState(loading);
    }
    void clientRef.current.readConversation(id).then(
      (detail) => {
        if (requestId !== readSeq.current) return;
        const ready: ReadState = { status: 'ready', id, detail };
        readStateRef.current = ready;
        setReadState(ready);
      },
      (error: unknown) => {
        if (requestId !== readSeq.current) return;
        const failed: ReadState = { status: 'error', id, code: readErrorCode(error) };
        readStateRef.current = failed;
        setReadState(failed);
      },
    );
  }, [selectedId]);

  useEffect(() => {
    let active = true;
    let inFlight = false;
    let trailing = false;
    const isActive = (): boolean => active;

    function startTrailing(): void {
      inFlight = false;
      if (!isActive() || !trailing) return;
      trailing = false;
      begin();
    }

    function applyRead(readId: number, id: string, detail: LibraryConversationDetail): void {
      if (readId !== readSeq.current) return;
      const current = readStateRef.current;
      if (current.status !== 'ready' && current.status !== 'loading') return;
      if (current.id !== id) return;
      const ready: ReadState = { status: 'ready', id, detail };
      readStateRef.current = ready;
      setReadState(ready);
    }

    function applyReadError(readId: number, id: string, error: unknown): void {
      if (readId !== readSeq.current) return;
      const current = readStateRef.current;
      if (current.status === 'idle' || current.id !== id) return;
      if (current.status === 'ready') return;
      if (current.status !== 'loading') return;
      const failed: ReadState = { status: 'error', id, code: readErrorCode(error) };
      readStateRef.current = failed;
      setReadState(failed);
    }

    async function run(
      requestId: number,
      readId: number | null,
      readTarget: string | null,
    ): Promise<void> {
      try {
        const [summaries, projects, tags] = await Promise.all([
          client.listConversations(),
          client.listProjects(),
          client.listTags(),
        ]);
        if (!isActive()) return;
        if (requestId !== requestSeq.current) {
          startTrailing();
          return;
        }
        finishLoad(requestId, summaries, projects, tags);
        if (readId !== null && readTarget !== null) {
          try {
            const detail = await client.readConversation(readTarget);
            if (!isActive()) return;
            applyRead(readId, readTarget, detail);
          } catch (error) {
            if (!isActive()) return;
            applyReadError(readId, readTarget, error);
          }
        }
        if (!isActive()) return;
        if (requestId !== requestSeq.current) {
          startTrailing();
          return;
        }
        inFlight = false;
      } catch {
        if (!isActive()) return;
        if (requestId !== requestSeq.current) {
          startTrailing();
          return;
        }
        if (readyRef.current === null) failLoad(requestId);
        else setRefreshFailed(true);
        inFlight = false;
      }
    }

    function begin(): void {
      if (!isActive()) return;
      if (inFlight) {
        trailing = true;
        requestSeq.current += 1;
        readSeq.current += 1;
        return;
      }
      inFlight = true;
      const requestId = ++requestSeq.current;
      const readTarget = selectedIdRef.current;
      const readId = readTarget === null ? null : ++readSeq.current;
      void run(requestId, readId, readTarget);
    }

    reloadListRef.current = begin;
    begin();
    const unsubscribe = watchArchive?.(() => {
      begin();
    });
    return () => {
      active = false;
      requestSeq.current += 1;
      unsubscribe?.();
      reloadListRef.current = () => {};
    };
  }, [client, failLoad, finishLoad, watchArchive]);

  if (serviceRef.current === null) serviceRef.current = createSearchIndex();

  useEffect(() => {
    const service = serviceRef.current;
    if (service === null) return;
    const start = (refresh: boolean): void => {
      const generation = ++searchGenerationRef.current;
      if (!refresh) setSearchPhase('preparing');
      void client.loadSearchCorpus().then(
        async (documents) => {
          if (generation !== searchGenerationRef.current) {
            settle(generation);
            return;
          }
          try {
            await service.publishSearchIndex(documents, yieldToMain);
            if (generation !== searchGenerationRef.current) {
              settle(generation);
              return;
            }
            hasIndexRef.current = true;
            setSearchPhase('ready');
            setSearchEpoch((value) => value + 1);
            settle(generation);
          } catch {
            if (generation !== searchGenerationRef.current) {
              settle(generation);
              return;
            }
            setSearchPhase(hasIndexRef.current ? 'stale' : 'unavailable');
            settle(generation);
          }
        },
        () => {
          if (generation !== searchGenerationRef.current) {
            settle(generation);
            return;
          }
          setSearchPhase(hasIndexRef.current ? 'stale' : 'unavailable');
          settle(generation);
        },
      );
    };
    let active = true;
    let inFlight = false;
    let trailing = false;

    function settle(generation: number): void {
      inFlight = false;
      if (generation === searchGenerationRef.current) return;
      if (!active || !trailing) return;
      trailing = false;
      request();
    }

    function request(): void {
      if (!active) return;
      if (inFlight) {
        trailing = true;
        searchGenerationRef.current += 1;
        return;
      }
      inFlight = true;
      start(hasIndexRef.current);
    }

    reloadSearchRef.current = request;
    request();
    const unsubscribe = watchArchive?.(() => {
      request();
    });
    return () => {
      active = false;
      searchGenerationRef.current += 1;
      unsubscribe?.();
    };
  }, [client, watchArchive]);

  function retryRead(): void {
    if (selectedId === null) return;
    const requestId = ++readSeq.current;
    const id = selectedId;
    setOpenFailedId(null);
    const loading: ReadState = { status: 'loading', id };
    readStateRef.current = loading;
    setReadState(loading);
    void client.readConversation(id).then(
      (detail) => {
        if (requestId !== readSeq.current) return;
        const ready: ReadState = { status: 'ready', id, detail };
        readStateRef.current = ready;
        setReadState(ready);
      },
      (error: unknown) => {
        if (requestId !== readSeq.current) return;
        const failed: ReadState = { status: 'error', id, code: readErrorCode(error) };
        readStateRef.current = failed;
        setReadState(failed);
      },
    );
  }

  async function rename(id: string, title: string): Promise<{ title: string }> {
    const result = await client.renameConversation(id, title);
    setLoadState((current) => {
      if (current.phase !== 'ready') return current;
      if (!current.summaries.some((row) => row.id === id)) return current;
      return {
        ...current,
        summaries: current.summaries.map((row) =>
          row.id === id ? { ...row, title: result.title } : row,
        ),
      };
    });
    refreshSearch();
    return result;
  }

  async function openOriginal(url: string): Promise<void> {
    const id = selectedId;
    setOpenFailedId(null);
    try {
      await openUrl(url);
    } catch {
      if (selectedIdRef.current === id) setOpenFailedId(id);
    }
  }

  function refreshSearch(): void {
    reloadSearchRef.current();
  }

  function selectConversation(id: string): void {
    if (id !== selectedId) setOpenFailedId(null);
    setSelectedId(id);
    setSelectedHitKey(null);
    setMessageFocus(null);
  }

  function openHit(hit: SearchHit, focus: boolean): void {
    if (hit.conversationId !== selectedId) setOpenFailedId(null);
    setSelectedId(hit.conversationId);
    setSelectedHitKey(hit.key);
    const nonce = focusNonce.current + 1;
    focusNonce.current = nonce;
    setMessageFocus(
      hit.messageId === undefined ? { nonce, focus } : { nonce, focus, messageId: hit.messageId },
    );
  }

  function onRetry(): void {
    if (loadState.phase !== 'ready') setLoadState({ phase: 'loading' });
    reloadListRef.current();
  }

  function changeSection(next: LibrarySection): void {
    sectionRef.current = next;
    projectIdRef.current = null;
    tagIdRef.current = null;
    setSection(next);
    setSelectedProjectId(null);
    setSelectedTagId(null);
    if (loadState.phase !== 'ready') {
      if (selectedId !== null) setOpenFailedId(null);
      setSelectedId(null);
      return;
    }
    const kept =
      selectedId !== null &&
      selectionSurvives(selectedId, loadState, next, null, null, resultsOpenRef.current)
        ? selectedId
        : null;
    if (kept !== selectedId) setOpenFailedId(null);
    setSelectedId(kept);
  }

  if (selectedId !== trackedReadId) {
    setTrackedReadId(selectedId);
    if (selectedId !== null) {
      setReadState({ status: 'loading', id: selectedId });
    }
  }

  const selection = sectionSelection(section, selectedProjectId, selectedTagId);
  const summaries = loadState.phase === 'ready' ? loadState.summaries : EMPTY_SUMMARIES;
  const facts = useMemo(() => toFacts(summaries), [summaries]);
  const widgetFilters = useMemo(() => toWidgetFilters(widget), [widget]);
  const textBlocked =
    parseSearchQuery(deferredQuery).kind !== 'empty' &&
    (searchPhase === 'preparing' || searchPhase === 'unavailable');
  const searchQuery = textBlocked ? '' : deferredQuery;
  const showResultList =
    loadState.phase === 'ready' && isSearchResultListOpen(searchQuery, widgetFilters);
  useLayoutEffect(() => {
    resultsOpenRef.current = showResultList;
  }, [showResultList]);
  const nowMs = loadState.phase === 'ready' ? loadState.nowMs : 0;
  const page = useMemo(() => {
    if (!showResultList) return null;
    const service = serviceRef.current;
    if (!service) return { hits: [], total: 0 };
    const constraint = constraintFor(section, selectedProjectId, selectedTagId);
    return service.search(searchQuery, facts, {
      ...widgetFilters,
      nowMs,
      ...(constraint === undefined ? {} : { section: constraint }),
    });
    // searchEpoch republishes into the service ref, which this memo reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    facts,
    nowMs,
    searchEpoch,
    searchQuery,
    section,
    selectedProjectId,
    selectedTagId,
    showResultList,
    widgetFilters,
  ]);
  const visible =
    loadState.phase === 'ready'
      ? conversationsForSection(loadState.summaries, section, loadState.nowMs, selection)
      : [];
  const summariesById = useMemo(() => {
    const rows = new Map<string, LibraryConversationSummary>();
    for (const row of summaries) rows.set(row.id, row);
    return rows;
  }, [summaries]);
  const selected =
    loadState.phase !== 'ready' || selectedId === null
      ? null
      : showResultList
        ? (summariesById.get(selectedId) ?? null)
        : (visible.find((row) => row.id === selectedId) ?? null);
  const resultRows = useMemo(() => {
    if (page === null) return [];
    const rows: { hit: SearchHit; summary: LibraryConversationSummary }[] = [];
    for (const hit of page.hits) {
      const summary = summariesById.get(hit.conversationId);
      if (summary !== undefined) rows.push({ hit, summary });
    }
    return rows;
  }, [page, summariesById]);
  const overflow =
    page !== null && page.total > 100 ? `Showing 100 of ${String(page.total)} matches.` : null;
  const hint = searchHint(searchPhase);
  const projects = loadState.phase === 'ready' ? loadState.projects : [];
  const tags = loadState.phase === 'ready' ? loadState.tags : [];
  const showProjects =
    loadState.phase === 'ready' && section === 'projects' && selectedProjectId === null;
  const showTags = loadState.phase === 'ready' && section === 'tags' && selectedTagId === null;
  const settingsOpen =
    consent !== undefined && loadState.phase === 'ready' && section === 'settings';
  const importOpen = loadState.phase === 'ready' && section === 'import-export';
  const openProject = projects.find((project) => project.id === selectedProjectId) ?? null;
  const openTag = tags.find((tag) => tag.id === selectedTagId) ?? null;

  function rememberSummaries(
    update: (
      current: Extract<LoadState, { phase: 'ready' }>,
    ) => Extract<LoadState, { phase: 'ready' }>,
  ): void {
    setLoadState((current) => {
      if (current.phase !== 'ready') return current;
      const next = update(current);
      readyRef.current = next;
      return next;
    });
    setSelectedId((current) => {
      const ready = readyRef.current;
      if (!ready || current === null) return current;
      return selectionSurvives(
        current,
        ready,
        sectionRef.current,
        projectIdRef.current,
        tagIdRef.current,
        resultsOpenRef.current,
      )
        ? current
        : null;
    });
  }

  async function createProject(input: { name: string; description?: string }): Promise<void> {
    const created = await client.createProject(input);
    rememberSummaries((current) => ({
      ...current,
      projects: sortProjects([...current.projects, created]),
    }));
  }

  async function updateProject(
    id: string,
    input: { name: string; description?: string },
  ): Promise<void> {
    const updated = await client.updateProject(id, input);
    rememberSummaries((current) => ({
      ...current,
      projects: sortProjects(
        current.projects.map((project) => (project.id === id ? updated : project)),
      ),
      summaries: current.summaries.map((row) =>
        row.projectId === id ? { ...row, projectName: updated.name } : row,
      ),
    }));
    refreshSearch();
  }

  async function removeProject(id: string): Promise<void> {
    await client.deleteProject(id);
    pendingFocus.current = 'list';
    if (projectIdRef.current === id) {
      projectIdRef.current = null;
      setSelectedProjectId(null);
      setOpenFailedId(null);
      setSelectedId(null);
    }
    rememberSummaries((current) => ({
      ...current,
      projects: current.projects.filter((project) => project.id !== id),
      summaries: current.summaries.map((row) => clearProject(row, id)),
    }));
    refreshSearch();
  }

  async function createTag(name: string): Promise<void> {
    const created = await client.createTag(name);
    rememberSummaries((current) => ({
      ...current,
      tags: sortTags([...current.tags, created]),
    }));
  }

  async function updateTag(id: string, name: string): Promise<void> {
    const renamed = await client.renameTag(id, name);
    rememberSummaries((current) => {
      const tags = sortTags(current.tags.map((tag) => (tag.id === id ? renamed : tag)));
      return {
        ...current,
        tags,
        summaries: current.summaries.map((row) => ({
          ...row,
          tags: tagsForSummary(row.tags, tags),
        })),
      };
    });
    refreshSearch();
  }

  async function removeTagRecord(id: string): Promise<void> {
    await client.deleteTag(id);
    pendingFocus.current = 'list';
    if (tagIdRef.current === id) {
      tagIdRef.current = null;
      setSelectedTagId(null);
      setOpenFailedId(null);
      setSelectedId(null);
    }
    rememberSummaries((current) => ({
      ...current,
      tags: current.tags.filter((tag) => tag.id !== id),
      summaries: current.summaries.map((row) => ({
        ...row,
        tags: row.tags.filter((tag) => tag.id !== id),
      })),
    }));
    refreshSearch();
  }

  function chooseProject(id: string): void {
    projectIdRef.current = id;
    pendingFocus.current = 'drill';
    setSelectedProjectId(id);
    setOpenFailedId(null);
    setSelectedId(null);
  }

  function chooseTag(id: string): void {
    tagIdRef.current = id;
    pendingFocus.current = 'drill';
    setSelectedTagId(id);
    setOpenFailedId(null);
    setSelectedId(null);
  }

  function showProjectsPanel(): void {
    projectIdRef.current = null;
    pendingFocus.current = 'list';
    setSelectedProjectId(null);
    setOpenFailedId(null);
    setSelectedId(null);
  }

  function showTagsPanel(): void {
    tagIdRef.current = null;
    pendingFocus.current = 'list';
    setSelectedTagId(null);
    setOpenFailedId(null);
    setSelectedId(null);
  }

  async function pinConversation(id: string, pinned: boolean): Promise<void> {
    const result = await client.setPinned(id, pinned);
    rememberSummaries((current) => ({
      ...current,
      summaries: current.summaries.map((row) =>
        row.id === id ? { ...row, pinned: result.pinned } : row,
      ),
    }));
  }

  async function archiveConversation(id: string, archived: boolean): Promise<void> {
    const result = await client.setArchived(id, archived);
    rememberSummaries((current) => ({
      ...current,
      summaries: current.summaries.map((row) =>
        row.id === id ? { ...row, archived: result.archived } : row,
      ),
    }));
  }

  async function moveConversationToTrash(id: string): Promise<void> {
    const result = await client.trashConversation(id);
    rememberSummaries((current) => ({
      ...current,
      summaries: current.summaries.map((row) =>
        row.id === id ? { ...row, trashedAt: result.trashedAt } : row,
      ),
    }));
    refreshSearch();
  }

  async function restoreTrashedConversation(id: string): Promise<void> {
    await client.restoreConversation(id);
    rememberSummaries((current) => ({
      ...current,
      summaries: current.summaries.map((row) => {
        if (row.id !== id) return row;
        const next = { ...row };
        delete next.trashedAt;
        return next;
      }),
    }));
    refreshSearch();
  }

  async function deleteConversationForever(id: string): Promise<void> {
    await client.deleteConversationForever(id);
    rememberSummaries((current) => ({
      ...current,
      summaries: current.summaries.filter((row) => row.id !== id),
    }));
    refreshSearch();
  }

  async function assignProject(id: string, projectId: string | undefined): Promise<void> {
    const result = await client.setConversationProject(id, projectId);
    rememberSummaries((current) => {
      const projectName = current.projects.find((project) => project.id === result.projectId)?.name;
      return {
        ...current,
        summaries: current.summaries.map((row) =>
          row.id === id ? withProject(row, result.projectId, projectName) : row,
        ),
      };
    });
    refreshSearch();
  }

  async function assignConversationTag(id: string, name: string): Promise<void> {
    const tag = await client.assignTag(id, name);
    rememberSummaries((current) => {
      const tags = sortTags(
        current.tags.some((item) => item.id === tag.id)
          ? current.tags.map((item) => (item.id === tag.id ? tag : item))
          : [...current.tags, tag],
      );
      return {
        ...current,
        tags,
        summaries: current.summaries.map((row) => {
          if (row.id !== id) return { ...row, tags: tagsForSummary(row.tags, tags) };
          const assigned = row.tags.some((item) => item.id === tag.id)
            ? row.tags
            : [...row.tags, tag];
          return { ...row, tags: tagsForSummary(assigned, tags) };
        }),
      };
    });
    refreshSearch();
  }

  async function unassignConversationTag(conversationId: string, tagId: string): Promise<void> {
    await client.removeTag(conversationId, tagId);
    rememberSummaries((current) => ({
      ...current,
      summaries: current.summaries.map((row) =>
        row.id === conversationId
          ? { ...row, tags: row.tags.filter((tag) => tag.id !== tagId) }
          : row,
      ),
    }));
    refreshSearch();
  }

  async function saveConversationMessage(input: {
    conversationId: string;
    messageId: string;
    userNote?: string;
  }): Promise<void> {
    const saved = await client.saveMessage(input);
    addSavedItem(input.conversationId, saved);
  }

  async function saveConversationExcerpt(input: {
    conversationId: string;
    exactText: string;
    messageId?: string;
    startOffset?: number;
    endOffset?: number;
    userNote?: string;
  }): Promise<void> {
    const saved = await client.saveExcerpt(input);
    addSavedItem(input.conversationId, saved);
  }

  function addSavedItem(
    conversationId: string,
    saved: LibraryConversationDetail['savedItems'][number],
  ): void {
    setReadState((current) => {
      if (current.status !== 'ready' || current.id !== conversationId) return current;
      const next: ReadState = {
        ...current,
        detail: {
          ...current.detail,
          savedItems: [...current.detail.savedItems, saved].sort(
            (left, right) =>
              compareCodeUnit(left.createdAt, right.createdAt) ||
              compareCodeUnit(left.id, right.id),
          ),
        },
      };
      readStateRef.current = next;
      return next;
    });
  }

  async function removeSavedItem(id: string): Promise<void> {
    await client.deleteSavedItem(id);
    setReadState((current) => {
      if (current.status !== 'ready') return current;
      const next: ReadState = {
        ...current,
        detail: {
          ...current.detail,
          savedItems: current.detail.savedItems.filter((item) => item.id !== id),
        },
      };
      readStateRef.current = next;
      return next;
    });
  }

  return (
    <main className={styles.shell}>
      <div className={styles.searchRow}>
        <input
          type="search"
          className={styles.search}
          aria-label="Search"
          aria-describedby={hint === null ? undefined : 'library-search-hint'}
          disabled={searchPhase === 'unavailable'}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
          }}
        />
        {hint === null ? null : (
          <p id="library-search-hint" className={styles.hint}>
            {hint}
          </p>
        )}
        {searchPhase === 'unavailable' || searchPhase === 'stale' ? (
          <button
            type="button"
            onClick={() => {
              reloadSearchRef.current();
            }}
          >
            Try again
          </button>
        ) : null}
        <div className={styles.filters}>
          <label>
            Provider
            <select
              aria-label="Provider"
              value={widget.provider}
              onChange={(event) => {
                const value = event.target.value;
                setWidget((current) => ({
                  ...current,
                  provider: isProvider(value) ? value : '',
                }));
              }}
            >
              <option value="">Any</option>
              {SOURCE_PROVIDERS.map((provider) => (
                <option key={provider} value={provider}>
                  {PROVIDER_LABELS[provider]}
                </option>
              ))}
            </select>
          </label>
          <label>
            From
            <input
              type="date"
              aria-label="From"
              value={widget.fromDate}
              onChange={(event) => {
                setWidget((current) => ({ ...current, fromDate: event.target.value }));
              }}
            />
          </label>
          <label>
            To
            <input
              type="date"
              aria-label="To"
              value={widget.toDate}
              onChange={(event) => {
                setWidget((current) => ({ ...current, toDate: event.target.value }));
              }}
            />
          </label>
          <label>
            Project
            <select
              aria-label="Project"
              value={widget.projectId}
              onChange={(event) => {
                setWidget((current) => ({ ...current, projectId: event.target.value }));
              }}
            >
              <option value="">Any</option>
              {projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Tag
            <select
              aria-label="Tag"
              value={widget.tagId}
              onChange={(event) => {
                setWidget((current) => ({ ...current, tagId: event.target.value }));
              }}
            >
              <option value="">Any</option>
              {tags.map((tag) => (
                <option key={tag.id} value={tag.id}>
                  {tag.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            <input
              type="checkbox"
              checked={widget.pinnedOnly}
              onChange={(event) => {
                setWidget((current) => ({ ...current, pinnedOnly: event.target.checked }));
              }}
            />
            Pinned only
          </label>
          <label>
            <input
              type="checkbox"
              checked={widget.archivedOnly}
              onChange={(event) => {
                setWidget((current) => ({ ...current, archivedOnly: event.target.checked }));
              }}
            />
            Archived only
          </label>
        </div>
      </div>
      <LibraryNav section={section} onSection={changeSection} />
      <div ref={listColumnRef} className={styles.list} tabIndex={-1}>
        {showResultList && page !== null ? (
          <SearchResultList
            rows={resultRows}
            selectedHitKey={selectedHitKey}
            overflow={overflow}
            onHighlight={(hit) => {
              openHit(hit, false);
            }}
            onOpen={(hit) => {
              openHit(hit, true);
            }}
          />
        ) : showProjects ? (
          <ProjectPanel
            projects={projects}
            onCreate={createProject}
            onUpdate={updateProject}
            onDelete={removeProject}
            onOpen={chooseProject}
          />
        ) : null}
        {showTags && !showResultList ? (
          <TagPanel
            tags={tags}
            onCreate={createTag}
            onRename={updateTag}
            onDelete={removeTagRecord}
            onOpen={chooseTag}
          />
        ) : null}
        {settingsOpen ? (
          <div hidden={showResultList}>
            <ProviderSettings consent={consent} />
          </div>
        ) : null}
        {importOpen ? (
          <div hidden={showResultList}>
            {archiveTransfer !== undefined ? (
              <ArchiveTransfer port={archiveTransfer} />
            ) : (
              <ArchiveTransfer />
            )}
            {markdownImport !== undefined ? (
              <MarkdownImport port={markdownImport} />
            ) : (
              <MarkdownImport />
            )}
            {chatGptImport !== undefined ? (
              <ChatGptImport port={chatGptImport} />
            ) : (
              <ChatGptImport />
            )}
          </div>
        ) : null}
        {showResultList || showProjects || showTags || settingsOpen || importOpen ? null : (
          <>
            {openProject ? (
              <div className={styles.drill}>
                <button ref={drillBackRef} type="button" onClick={showProjectsPanel}>
                  All projects
                </button>
                <p>{openProject.name}</p>
                <ConfirmDelete
                  label="Delete project"
                  confirm="Delete this project? Its conversations stay in the library with no project."
                  onDelete={() => removeProject(openProject.id)}
                />
              </div>
            ) : null}
            {openTag ? (
              <div className={styles.drill}>
                <button ref={drillBackRef} type="button" onClick={showTagsPanel}>
                  All tags
                </button>
                <p>{openTag.name}</p>
                <ConfirmDelete
                  label="Delete tag"
                  confirm="Delete this tag? It will be removed from every conversation."
                  onDelete={() => removeTagRecord(openTag.id)}
                />
              </div>
            ) : null}
            <ConversationList
              phase={loadState.phase}
              section={section}
              rows={visible}
              selectedId={selectedId}
              onSelect={selectConversation}
              onRetry={onRetry}
              refreshFailed={refreshFailed}
              onRefreshRetry={() => {
                reloadListRef.current();
              }}
            />
          </>
        )}
      </div>
      <ReaderPane
        summary={selected}
        projects={projects}
        model={readerModel(selected, readState)}
        openFailed={openFailedId !== null && openFailedId === selected?.id}
        onRetryRead={retryRead}
        onRename={(id, title) => rename(id, title)}
        onOpenUrl={(url) => openOriginal(url)}
        onSetPinned={(id, pinned) => pinConversation(id, pinned)}
        onSetArchived={(id, archived) => archiveConversation(id, archived)}
        onSetProject={(id, projectId) => assignProject(id, projectId)}
        onAssignTag={(id, name) => assignConversationTag(id, name)}
        onRemoveTag={(conversationId, tagId) => unassignConversationTag(conversationId, tagId)}
        onSaveMessage={(input) => saveConversationMessage(input)}
        onSaveExcerpt={(input) => saveConversationExcerpt(input)}
        onDeleteSavedItem={(id) => removeSavedItem(id)}
        onTrash={(id) => moveConversationToTrash(id)}
        onRestore={(id) => restoreTrashedConversation(id)}
        onDeleteForever={(id) => deleteConversationForever(id)}
        messageFocus={messageFocus}
      />
    </main>
  );
}

const EMPTY_SUMMARIES: readonly LibraryConversationSummary[] = [];

const EMPTY_WIDGET: WidgetState = {
  provider: '',
  projectId: '',
  tagId: '',
  pinnedOnly: false,
  archivedOnly: false,
  fromDate: '',
  toDate: '',
};

const PROVIDER_LABELS: Record<SourceProvider, string> = {
  chatgpt: 'ChatGPT',
  claude: 'Claude',
  gemini: 'Gemini',
  deepseek: 'DeepSeek',
  other: 'Other',
};

type SearchPhase = 'preparing' | 'ready' | 'unavailable' | 'stale';

interface WidgetState {
  provider: SourceProvider | '';
  projectId: string;
  tagId: string;
  pinnedOnly: boolean;
  archivedOnly: boolean;
  fromDate: string;
  toDate: string;
}

function localMidnightMs(year: number, monthIndex: number, day: number): number {
  const date = new Date(0);
  date.setFullYear(year, monthIndex, day);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

function toFacts(
  summaries: readonly LibraryConversationSummary[],
): ReadonlyMap<string, SearchConversationFacts> {
  const facts = new Map<string, SearchConversationFacts>();
  for (const summary of summaries) {
    if (summary.trashedAt !== undefined) continue;
    const fact: SearchConversationFacts = {
      id: summary.id,
      sourceProvider: summary.sourceProvider,
      lastCapturedAt: summary.lastCapturedAt,
      pinned: summary.pinned,
      archived: summary.archived,
      tagIds: summary.tags.map((tag) => tag.id),
    };
    if (summary.projectId !== undefined)
      facts.set(summary.id, { ...fact, projectId: summary.projectId });
    else facts.set(summary.id, fact);
  }
  return facts;
}

function toWidgetFilters(widget: WidgetState): SearchFilters {
  return {
    localMidnightMs,
    ...(widget.provider === '' ? {} : { provider: widget.provider }),
    ...(widget.projectId === '' ? {} : { projectId: widget.projectId }),
    ...(widget.tagId === '' ? {} : { tagId: widget.tagId }),
    ...(widget.pinnedOnly ? { pinnedOnly: true } : {}),
    ...(widget.archivedOnly ? { archivedOnly: true } : {}),
    ...(widget.fromDate === '' ? {} : { fromDate: widget.fromDate }),
    ...(widget.toDate === '' ? {} : { toDate: widget.toDate }),
  };
}

function constraintFor(
  section: LibrarySection,
  projectId: string | null,
  tagId: string | null,
): SearchSectionConstraint | undefined {
  switch (section) {
    case 'recent':
      return { kind: 'recent' };
    case 'pinned':
      return { kind: 'pinned' };
    case 'projects':
      return projectId === null ? undefined : { kind: 'project', projectId };
    case 'tags':
      return tagId === null ? undefined : { kind: 'tag', tagId };
    default:
      return undefined;
  }
}

function searchHint(phase: SearchPhase): string | null {
  switch (phase) {
    case 'preparing':
      return 'Preparing search.';
    case 'unavailable':
      return 'Search could not be prepared.';
    case 'stale':
      return 'Search could not be refreshed.';
    case 'ready':
      return null;
  }
}

function isProvider(value: string): value is SourceProvider {
  return SOURCE_PROVIDERS.some((provider) => provider === value);
}

function selectionSurvives(
  id: string,
  ready: Extract<LoadState, { phase: 'ready' }>,
  section: LibrarySection,
  projectId: string | null,
  tagId: string | null,
  resultsOpen: boolean,
): boolean {
  if (resultsOpen) {
    const row = ready.summaries.find((item) => item.id === id);
    if (row === undefined) return false;
    const inTrash = row.trashedAt !== undefined;
    return section === 'trash' ? inTrash : !inTrash;
  }
  return conversationsForSection(
    ready.summaries,
    section,
    ready.nowMs,
    sectionSelection(section, projectId, tagId),
  ).some((row) => row.id === id);
}

function readerModel(
  selected: LibraryConversationSummary | null,
  readState: ReadState,
): ReaderModel {
  if (!selected) return { phase: 'hidden' };
  if (readState.status === 'idle' || readState.id !== selected.id) return { phase: 'loading' };
  if (readState.status === 'loading') return { phase: 'loading' };
  if (readState.status === 'error') return { phase: 'error', code: readState.code };
  return { phase: 'ready', detail: readState.detail };
}

function readErrorCode(error: unknown): 'conversation-missing' | 'conversation-unavailable' {
  if (error instanceof LibraryReadError && error.code === 'conversation-missing') {
    return 'conversation-missing';
  }
  return 'conversation-unavailable';
}

function sectionSelection(
  section: LibrarySection,
  projectId: string | null,
  tagId: string | null,
): LibrarySectionSelection {
  if (section === 'projects' && projectId !== null) return { projectId };
  if (section === 'tags' && tagId !== null) return { tagId };
  return {};
}

function sortProjects(projects: readonly LibraryProjectView[]): LibraryProjectView[] {
  return [...projects].sort(
    (left, right) => compareCodeUnit(left.name, right.name) || compareCodeUnit(left.id, right.id),
  );
}

function sortTags(tags: readonly LibraryTagView[]): LibraryTagView[] {
  return [...tags].sort(
    (left, right) =>
      compareCodeUnit(normalizeTagName(left.name), normalizeTagName(right.name)) ||
      compareCodeUnit(left.id, right.id),
  );
}

function tagsForSummary(
  assigned: readonly LibraryTagView[],
  all: readonly LibraryTagView[],
): LibraryTagView[] {
  const ids = new Set(assigned.map((tag) => tag.id));
  return all.filter((tag) => ids.has(tag.id)).map((tag) => ({ id: tag.id, name: tag.name }));
}

function clearProject(
  summary: LibraryConversationSummary,
  projectId: string,
): LibraryConversationSummary {
  if (summary.projectId !== projectId) return summary;
  const next: LibraryConversationSummary = { ...summary };
  delete next.projectId;
  delete next.projectName;
  return next;
}

function withProject(
  summary: LibraryConversationSummary,
  projectId: string | undefined,
  projectName: string | undefined,
): LibraryConversationSummary {
  const next: LibraryConversationSummary = { ...summary };
  if (projectId === undefined) {
    delete next.projectId;
    delete next.projectName;
    return next;
  }
  next.projectId = projectId;
  if (projectName !== undefined) next.projectName = projectName;
  else delete next.projectName;
  return next;
}
