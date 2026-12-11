// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { LibraryApp, type LibraryConsent } from '../../../src/components/library/LibraryApp.tsx';
import type { LibraryMessageView } from '../../../src/features/library/library-sections.ts';
import {
  type LibraryClient,
  type LibraryConversationSummary,
  type LibraryProjectView,
  type LibraryTagView,
} from '../../../src/features/library/library-sections.ts';
import type { SearchDocument } from '../../../src/search/index.ts';

const nowMs = Date.parse('2026-10-24T12:00:00.000Z');
const now = (): number => nowMs;
const openUrl = (): Promise<void> => Promise.resolve();

let scrollIntoView: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  scrollIntoView = vi
    .spyOn(HTMLElement.prototype, 'scrollIntoView')
    .mockImplementation(() => undefined);
});

function summary(overrides: Partial<LibraryConversationSummary> = {}): LibraryConversationSummary {
  return {
    id: 'conversation-1',
    title: 'Alpha',
    sourceProvider: 'chatgpt',
    lastCapturedAt: '2026-10-24T08:00:00.000Z',
    messageCount: 2,
    pinned: false,
    archived: false,
    tags: [],
    ...overrides,
  };
}

function conversationDocument(row: LibraryConversationSummary): SearchDocument {
  const document: SearchDocument = {
    kind: 'conversation',
    id: row.id,
    title: row.title,
    tagNames: row.tags.map((tag) => ({ id: tag.id, name: tag.name })),
  };
  if (row.projectName === undefined) return document;
  return { ...document, projectName: row.projectName };
}

function messageDocument(
  id: string,
  conversationId: string,
  sequence: number,
  normalizedText: string,
): SearchDocument {
  return { kind: 'message', id, conversationId, role: 'assistant', sequence, normalizedText };
}

function messageView(id: string, text: string, sequence: number): LibraryMessageView {
  return {
    id,
    sequence,
    role: 'assistant',
    content: [{ type: 'text', text }],
    isPartial: false,
  };
}

function clientFor(options: {
  rows: readonly LibraryConversationSummary[];
  documents?: readonly SearchDocument[];
  projects?: readonly LibraryProjectView[];
  tags?: readonly LibraryTagView[];
  loadSearchCorpus?: LibraryClient['loadSearchCorpus'];
  readConversation?: LibraryClient['readConversation'];
  renameConversation?: LibraryClient['renameConversation'];
  setPinned?: LibraryClient['setPinned'];
}): { client: LibraryClient; loadSearchCorpus: ReturnType<typeof vi.fn> } {
  const documents = options.documents ?? options.rows.map(conversationDocument);
  const loadSearchCorpus = vi.fn(
    options.loadSearchCorpus ?? (() => Promise.resolve([...documents])),
  );
  const client: LibraryClient = {
    listConversations: () => Promise.resolve([...options.rows]),
    listProjects: () => Promise.resolve([...(options.projects ?? [])]),
    listTags: () => Promise.resolve([...(options.tags ?? [])]),
    loadSearchCorpus,
    readConversation:
      options.readConversation ?? ((id) => Promise.resolve({ id, messages: [], savedItems: [] })),
    renameConversation: options.renameConversation ?? ((_id, title) => Promise.resolve({ title })),
    createProject: (input) => Promise.resolve({ id: 'project-1', name: input.name.trim() }),
    updateProject: (id, input) => Promise.resolve({ id, name: input.name.trim() }),
    deleteProject: () => Promise.resolve(),
    createTag: (name) => Promise.resolve({ id: 'tag-1', name: name.trim() }),
    renameTag: (id, name) => Promise.resolve({ id, name: name.trim() }),
    deleteTag: () => Promise.resolve(),
    setPinned: options.setPinned ?? ((_id, pinned) => Promise.resolve({ pinned })),
    setArchived: (_id, archived) => Promise.resolve({ archived }),
    setConversationProject: (_id, projectId) => Promise.resolve(projectId ? { projectId } : {}),
    assignTag: (_id, name) => Promise.resolve({ id: 'tag-1', name: name.trim() }),
    removeTag: () => Promise.resolve(),
    saveMessage: (input) =>
      Promise.resolve({
        id: 'saved-1',
        kind: 'message',
        exactText: 'saved',
        createdAt: '2026-10-24T08:23:00.000Z',
        messageId: input.messageId,
      }),
    saveExcerpt: (input) =>
      Promise.resolve({
        id: 'saved-1',
        kind: 'excerpt',
        exactText: input.exactText,
        createdAt: '2026-10-24T08:23:00.000Z',
      }),
    deleteSavedItem: () => Promise.resolve(),
    trashConversation: () => Promise.resolve({ trashedAt: '2026-10-24T08:23:00.000Z' }),
    restoreConversation: () => Promise.resolve(),
    deleteConversationForever: () => Promise.resolve(),
  };
  return { client, loadSearchCorpus };
}

function renderLibrary(client: LibraryClient, consent?: LibraryConsent) {
  return render(
    <LibraryApp
      client={client}
      now={now}
      openUrl={openUrl}
      {...(consent === undefined ? {} : { consent })}
    />,
  );
}

function settingsConsent(): LibraryConsent {
  const off = { chatgpt: false, claude: false, gemini: false };
  return {
    load: () =>
      Promise.resolve({
        enabled: off,
        granted: off,
        autoCapture: off,
        mathPreview: off,
        previewStyle: { fontSizePx: 16, glass: false, toolbar: true },
        imagesGranted: { chatgpt: true, claude: true, gemini: true },
      }),
    enable: () => Promise.resolve({ status: 'enabled' }),
    disable: () => Promise.resolve({ status: 'disabled' }),
    retry: () => Promise.resolve({ status: 'synced' }),
    syncScripts: () => Promise.resolve(),
    setAutoCapture: () => Promise.resolve(),
    syncWatch: () => Promise.resolve(),
    setMathPreview: () => Promise.resolve(),
    setMathPreviewStyle: () => Promise.resolve(),
    allowImages: () => Promise.resolve(true),
  };
}

function reader(): HTMLElement {
  return screen.getByRole('region', { name: 'Reader' });
}

async function searchBox(): Promise<HTMLInputElement> {
  const field = await screen.findByRole('searchbox', { name: 'Search' });
  await waitFor(() => {
    expect(screen.queryByText('Preparing search.')).toBeNull();
  });
  return field as HTMLInputElement;
}

describe('library search', () => {
  it('keeps both rows while search is preparing and still filters by provider', async () => {
    const user = userEvent.setup();
    let resolveCorpus: (documents: SearchDocument[]) => void = () => {};
    const alpha = summary({ id: 'alpha', title: 'Alpha' });
    const beta = summary({ id: 'beta', title: 'Beta', sourceProvider: 'claude' });
    const { client } = clientFor({
      rows: [alpha, beta],
      loadSearchCorpus: () =>
        new Promise((resolve) => {
          resolveCorpus = resolve;
        }),
    });

    renderLibrary(client);

    await screen.findByRole('listbox', { name: 'Conversations' });
    expect(screen.getByText('Preparing search.')).toBeTruthy();
    expect(screen.queryAllByRole('status')).toHaveLength(0);

    const field = screen.getByRole('searchbox', { name: 'Search' });
    await user.type(field, 'Beta');

    expect(screen.queryByText('No matches. Check the spelling or the filters.')).toBeNull();
    expect(screen.getByRole('option', { name: /Alpha/ })).toBeTruthy();
    expect(screen.getByRole('option', { name: /Beta/ })).toBeTruthy();
    expect(screen.queryByRole('listbox', { name: 'Search results' })).toBeNull();

    await user.clear(field);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Provider' }), 'chatgpt');

    const results = await screen.findByRole('listbox', { name: 'Search results' });
    expect(within(results).getByRole('option', { name: /Alpha/ })).toBeTruthy();
    expect(within(results).queryByRole('option', { name: /Beta/ })).toBeNull();
    expect(screen.getByText('Preparing search.')).toBeTruthy();
    resolveCorpus([]);
  });

  it('applies a provider filter while typed text is still waiting on search', async () => {
    const user = userEvent.setup();
    let resolveCorpus: (documents: SearchDocument[]) => void = () => {};
    const alpha = summary({ id: 'alpha', title: 'Alpha' });
    const beta = summary({ id: 'beta', title: 'Beta', sourceProvider: 'claude' });
    const { client } = clientFor({
      rows: [alpha, beta],
      loadSearchCorpus: () =>
        new Promise((resolve) => {
          resolveCorpus = resolve;
        }),
    });

    renderLibrary(client);
    await screen.findByRole('listbox', { name: 'Conversations' });
    await user.type(screen.getByRole('searchbox', { name: 'Search' }), 'Beta');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Provider' }), 'chatgpt');

    const results = await screen.findByRole('listbox', { name: 'Search results' });
    expect(within(results).getByRole('option', { name: /Alpha/ })).toBeTruthy();
    expect(within(results).queryByRole('option', { name: /Beta/ })).toBeNull();
    expect(screen.getByText('Preparing search.')).toBeTruthy();
    expect(screen.queryByText('No matches. Check the spelling or the filters.')).toBeNull();
    resolveCorpus([]);
  });

  it('filters by provider after preparation fails with text still in the box', async () => {
    const user = userEvent.setup();
    let rejectCorpus: (error: Error) => void = () => {};
    const alpha = summary({ id: 'alpha', title: 'Alpha' });
    const beta = summary({ id: 'beta', title: 'Beta', sourceProvider: 'claude' });
    const { client } = clientFor({
      rows: [alpha, beta],
      loadSearchCorpus: () =>
        new Promise((_resolve, reject) => {
          rejectCorpus = reject;
        }),
    });

    renderLibrary(client);
    await screen.findByRole('listbox', { name: 'Conversations' });
    const field = screen.getByRole('searchbox', { name: 'Search' });
    if (!(field instanceof HTMLInputElement)) throw new Error('missing search field');
    await user.type(field, 'Beta');
    rejectCorpus(new Error('offline'));

    expect(await screen.findByText('Search could not be prepared.')).toBeTruthy();
    expect(field.disabled).toBe(true);
    expect(field.value).toBe('Beta');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Provider' }), 'chatgpt');

    const results = await screen.findByRole('listbox', { name: 'Search results' });
    expect(within(results).getByRole('option', { name: /Alpha/ })).toBeTruthy();
    expect(within(results).queryByRole('option', { name: /Beta/ })).toBeNull();
  });

  it('narrows a ready query and restores the section list when cleared', async () => {
    const user = userEvent.setup();
    const { client } = clientFor({
      rows: [summary({ id: 'alpha', title: 'Alpha' }), summary({ id: 'beta', title: 'Beta' })],
    });
    renderLibrary(client);

    const field = await searchBox();
    expect(field.hasAttribute('readonly')).toBe(false);
    expect(field.hasAttribute('disabled')).toBe(false);
    await user.type(field, 'Beta');

    const results = await screen.findByRole('listbox', { name: 'Search results' });
    expect(within(results).queryByRole('option', { name: /Alpha/ })).toBeNull();
    expect(within(results).getByRole('option', { name: /Beta/ })).toBeTruthy();

    await user.clear(field);

    const conversations = await screen.findByRole('listbox', { name: 'Conversations' });
    expect(within(conversations).getByRole('option', { name: /Alpha/ })).toBeTruthy();
    expect(within(conversations).getByRole('option', { name: /Beta/ })).toBeTruthy();
  });

  it('keeps Recent and Pinned on the section list until a query or widget filter is set', async () => {
    const user = userEvent.setup();
    const { client } = clientFor({
      rows: [
        summary({
          id: 'alpha',
          title: 'Alpha hole',
          projectId: 'geometry',
          projectName: 'Geometry',
          tags: [{ id: 'hodge', name: 'Hodge' }],
        }),
        summary({ id: 'old', title: 'Old hole', lastCapturedAt: '2020-01-01T00:00:00.000Z' }),
        summary({ id: 'pinned', title: 'Pinned note', pinned: true }),
      ],
      projects: [{ id: 'geometry', name: 'Geometry' }],
      tags: [{ id: 'hodge', name: 'Hodge' }],
    });
    renderLibrary(client);
    await searchBox();

    await user.click(screen.getByRole('button', { name: 'Recent' }));
    const recent = screen.getByRole('listbox', { name: 'Conversations' });
    expect(within(recent).getByRole('option', { name: /Alpha hole/ })).toBeTruthy();
    expect(within(recent).queryByRole('option', { name: /Old hole/ })).toBeNull();
    expect(screen.queryByRole('listbox', { name: 'Search results' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Pinned' }));
    expect(screen.getByRole('listbox', { name: 'Conversations' })).toBeTruthy();
    expect(screen.queryByRole('listbox', { name: 'Search results' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Projects' }));
    await user.click(screen.getByRole('button', { name: 'Geometry' }));
    expect(screen.getByRole('listbox', { name: 'Conversations' })).toBeTruthy();
    expect(screen.queryByRole('listbox', { name: 'Search results' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Tags' }));
    await user.click(screen.getByRole('button', { name: 'Hodge' }));
    expect(screen.getByRole('listbox', { name: 'Conversations' })).toBeTruthy();
    expect(screen.queryByRole('listbox', { name: 'Search results' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Recent' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search' }), 'hole');
    const results = await screen.findByRole('listbox', { name: 'Search results' });
    expect(within(results).getByRole('option', { name: /Alpha hole/ })).toBeTruthy();
    expect(within(results).queryByRole('option', { name: /Old hole/ })).toBeNull();
  });

  it('shows the zero-match copy', async () => {
    const user = userEvent.setup();
    const { client } = clientFor({ rows: [summary()] });
    renderLibrary(client);
    await user.type(await searchBox(), 'zzzz');

    expect(await screen.findByText('No matches. Check the spelling or the filters.')).toBeTruthy();
  });

  it('shows how many matches were left out of the first 100', async () => {
    const user = userEvent.setup();
    const rows = Array.from({ length: 101 }, (_, index) =>
      summary({ id: `conversation-${String(index)}`, title: `common ${String(index)}` }),
    );
    const { client } = clientFor({ rows });
    renderLibrary(client);
    await user.type(await searchBox(), 'common');

    const results = await screen.findByRole('listbox', { name: 'Search results' });
    expect(screen.getByText('Showing 100 of 101 matches.')).toBeTruthy();
    expect(within(results).getAllByRole('option')).toHaveLength(100);
  });

  it('lists one row per matching conversation for an empty provider or archived filter', async () => {
    const user = userEvent.setup();
    const live = summary({ id: 'live', title: 'Live chat' });
    const archived = summary({
      id: 'old',
      title: 'Old chat',
      archived: true,
      sourceProvider: 'claude',
    });
    const { client } = clientFor({
      rows: [live, archived],
      documents: [
        conversationDocument(live),
        conversationDocument(archived),
        messageDocument('m1', 'old', 0, 'first note'),
        messageDocument('m2', 'old', 1, 'second note'),
        messageDocument('m3', 'old', 2, 'third note'),
      ],
    });
    renderLibrary(client);
    await searchBox();

    await user.selectOptions(screen.getByRole('combobox', { name: 'Provider' }), 'claude');
    let results = await screen.findByRole('listbox', { name: 'Search results' });
    expect(within(results).getAllByRole('option')).toHaveLength(1);
    expect(within(results).getByRole('option', { name: /Old chat/ })).toBeTruthy();

    await user.selectOptions(screen.getByRole('combobox', { name: 'Provider' }), '');
    await screen.findByRole('listbox', { name: 'Conversations' });
    await user.click(screen.getByRole('checkbox', { name: 'Archived only' }));
    results = await screen.findByRole('listbox', { name: 'Search results' });
    expect(within(results).getAllByRole('option')).toHaveLength(1);
    expect(within(results).getByRole('option', { name: /Old chat/ })).toBeTruthy();
  });

  it('shows a newly pinned conversation under Pinned only without rebuilding search', async () => {
    const user = userEvent.setup();
    const row = summary({ id: 'alpha', title: 'Alpha' });
    const { client, loadSearchCorpus } = clientFor({ rows: [row] });
    renderLibrary(client);
    await searchBox();
    await waitFor(() => {
      expect(loadSearchCorpus).toHaveBeenCalledTimes(1);
    });

    await user.click(screen.getByRole('option', { name: /Alpha/ }));
    expect(within(reader()).getByText('Alpha')).toBeTruthy();
    await user.click(screen.getByRole('checkbox', { name: 'Pinned only' }));
    expect(await screen.findByText('No matches. Check the spelling or the filters.')).toBeTruthy();
    expect(within(reader()).getByText('Alpha')).toBeTruthy();

    await user.click(within(reader()).getByRole('button', { name: 'Pin' }));

    const results = await screen.findByRole('listbox', { name: 'Search results' });
    expect(within(results).getByRole('option', { name: /Alpha/ })).toBeTruthy();
    expect(loadSearchCorpus).toHaveBeenCalledTimes(1);
  });

  it('reloads the corpus after a title rename', async () => {
    const user = userEvent.setup();
    const { client, loadSearchCorpus } = clientFor({
      rows: [summary({ id: 'alpha', title: 'Alpha' })],
    });
    renderLibrary(client);
    await user.type(await searchBox(), 'Alpha');
    await screen.findByRole('option', { name: /Alpha/ });
    await user.click(screen.getByRole('option', { name: /Alpha/ }));
    await user.click(within(reader()).getByRole('button', { name: 'Edit title' }));
    const title = within(reader()).getByRole('textbox', { name: 'Title' });
    await user.clear(title);
    await user.type(title, 'Renamed');
    await user.click(within(reader()).getByRole('button', { name: 'Save title' }));

    await waitFor(() => {
      expect(loadSearchCorpus).toHaveBeenCalledTimes(2);
    });
  });

  it('selects one hit at a time and focuses the second message without reading twice', async () => {
    const user = userEvent.setup();
    const row = summary({ id: 'chat', title: 'Chat' });
    const readConversation = vi.fn(() =>
      Promise.resolve({
        id: 'chat',
        messages: [messageView('m1', 'alpha one', 0), messageView('m2', 'alpha two', 1)],
        savedItems: [],
      }),
    );
    const { client } = clientFor({
      rows: [row],
      documents: [
        conversationDocument(row),
        messageDocument('m1', 'chat', 0, 'alpha one'),
        messageDocument('m2', 'chat', 1, 'alpha two'),
      ],
      readConversation,
    });
    renderLibrary(client);
    await user.type(await searchBox(), 'alpha');

    const results = await screen.findByRole('listbox', { name: 'Search results' });
    const options = within(results).getAllByRole('option');
    expect(options.map((option) => option.id)).toEqual([
      'library-hit-message:m1',
      'library-hit-message:m2',
    ]);
    results.focus();
    await user.keyboard('{ArrowDown}');
    expect(options[0]?.getAttribute('aria-selected')).toBe('true');
    expect(options[1]?.getAttribute('aria-selected')).toBe('false');
    expect(results.getAttribute('aria-activedescendant')).toBe('library-hit-message:m1');

    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(results);
    expect(options[0]?.getAttribute('aria-selected')).toBe('false');
    expect(options[1]?.getAttribute('aria-selected')).toBe('true');
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });

    await user.keyboard('{Enter}');
    expect(document.activeElement?.id).toBe('library-message-m2');
    expect(readConversation).toHaveBeenCalledTimes(1);
  });

  it('replaces an empty projects panel and the import and settings placeholders', async () => {
    const user = userEvent.setup();
    const { client } = clientFor({ rows: [summary({ id: 'alpha', title: 'Alpha' })] });
    renderLibrary(client, settingsConsent());
    await searchBox();

    await user.click(screen.getByRole('button', { name: 'Projects' }));
    expect(screen.getByText('No projects yet.')).toBeTruthy();
    await user.type(screen.getByRole('searchbox', { name: 'Search' }), 'Alpha');
    const results = await screen.findByRole('listbox', { name: 'Search results' });
    expect(screen.queryByText('No projects yet.')).toBeNull();
    await user.click(within(results).getByRole('option', { name: /Alpha/ }));
    expect(within(reader()).getByText('Alpha')).toBeTruthy();
    await user.clear(screen.getByRole('searchbox', { name: 'Search' }));
    expect(await screen.findByText('No projects yet.')).toBeTruthy();
    expect(within(reader()).getByText('Select a conversation.')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Import/Export' }));
    await user.upload(
      screen.getByLabelText('Markdown transcript'),
      new File(
        [readFileSync(join(process.cwd(), 'tests/fixtures/markdown/valid-roles.md'), 'utf8')],
        'valid-roles.md',
        { type: 'text/markdown' },
      ),
    );
    expect(await screen.findByText('Orbit notes')).toBeTruthy();
    await user.type(screen.getByRole('searchbox', { name: 'Search' }), 'Alpha');
    expect(await screen.findByRole('listbox', { name: 'Search results' })).toBeTruthy();
    expect(screen.getByText('Orbit notes').closest('[hidden]')).not.toBeNull();
    await user.clear(screen.getByRole('searchbox', { name: 'Search' }));
    expect(screen.getByText('Orbit notes').closest('[hidden]')).toBeNull();
    expect(within(reader()).getByText('Select a conversation.')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Settings' }));
    expect(await screen.findByRole('button', { name: 'Enable ChatGPT' })).toBeTruthy();
    await user.type(screen.getByRole('searchbox', { name: 'Search' }), 'Alpha');
    expect(await screen.findByRole('listbox', { name: 'Search results' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Enable ChatGPT' })).toBeNull();
  });

  it('keeps an out-of-section selection only while results are showing', async () => {
    const user = userEvent.setup();
    const rows = [summary({ id: 'alpha', title: 'Alpha' })];
    const first = clientFor({ rows });
    const view = renderLibrary(first.client);
    await searchBox();
    await user.click(screen.getByRole('button', { name: 'Import/Export' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search' }), 'Alpha');
    await user.click(await screen.findByRole('option', { name: /Alpha/ }));
    expect(within(reader()).getByText('Alpha')).toBeTruthy();

    view.rerender(<LibraryApp client={clientFor({ rows }).client} now={now} openUrl={openUrl} />);
    expect(await screen.findByRole('option', { name: /Alpha/ })).toBeTruthy();
    expect(within(reader()).getByText('Alpha')).toBeTruthy();

    await user.clear(screen.getByRole('searchbox', { name: 'Search' }));
    expect(within(reader()).getByText('Select a conversation.')).toBeTruthy();

    view.rerender(<LibraryApp client={clientFor({ rows }).client} now={now} openUrl={openUrl} />);
    await act(async () => {
      await Promise.resolve();
    });
    await user.click(screen.getByRole('button', { name: 'All conversations' }));
    const conversations = await screen.findByRole('listbox', { name: 'Conversations' });
    expect(
      within(conversations).getByRole('option', { name: /Alpha/ }).getAttribute('aria-selected'),
    ).toBe('false');
  });

  it('disables search when the corpus cannot be prepared and retries', async () => {
    const user = userEvent.setup();
    let attempt = 0;
    const row = summary({ id: 'alpha', title: 'Alpha' });
    const { client } = clientFor({
      rows: [row],
      loadSearchCorpus: () => {
        attempt += 1;
        if (attempt === 1) return Promise.reject(new Error('offline'));
        return Promise.resolve([conversationDocument(row)]);
      },
    });
    renderLibrary(client);

    expect(await screen.findByText('Search could not be prepared.')).toBeTruthy();
    const field = screen.getByRole('searchbox', { name: 'Search' });
    expect(field.hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('listbox', { name: 'Conversations' })).toBeTruthy();
    expect(screen.getByRole('combobox', { name: 'Provider' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await user.type(await searchBox(), 'Alpha');
    expect(await screen.findByRole('option', { name: /Alpha/ })).toBeTruthy();
  });

  it('keeps the previous hits when a refresh fails', async () => {
    const user = userEvent.setup();
    let attempt = 0;
    const row = summary({ id: 'alpha', title: 'Alpha' });
    const { client } = clientFor({
      rows: [row],
      loadSearchCorpus: () => {
        attempt += 1;
        if (attempt > 1) return Promise.reject(new Error('refresh'));
        return Promise.resolve([conversationDocument(row)]);
      },
    });
    renderLibrary(client);
    await user.type(await searchBox(), 'Alpha');
    await user.click(await screen.findByRole('option', { name: /Alpha/ }));
    await user.click(within(reader()).getByRole('button', { name: 'Edit title' }));
    const title = within(reader()).getByRole('textbox', { name: 'Title' });
    await user.clear(title);
    await user.type(title, 'Renamed');
    await user.click(within(reader()).getByRole('button', { name: 'Save title' }));

    expect(await screen.findByText('Search could not be refreshed.')).toBeTruthy();
    const results = screen.getByRole('listbox', { name: 'Search results' });
    expect(within(results).getByRole('option', { name: /Renamed/ })).toBeTruthy();
    expect(screen.getByRole('searchbox', { name: 'Search' }).hasAttribute('disabled')).toBe(false);
  });

  it('focuses a message after its conversation loads and still opens a missing id', async () => {
    const user = userEvent.setup();
    let resolveRead: (detail: {
      id: string;
      messages: LibraryMessageView[];
      savedItems: [];
    }) => void = () => {};
    const row = summary({ id: 'chat', title: 'Chat' });
    const { client } = clientFor({
      rows: [row],
      documents: [conversationDocument(row), messageDocument('m1', 'chat', 0, 'needle here')],
      readConversation: () =>
        new Promise((resolve) => {
          resolveRead = resolve;
        }),
    });
    renderLibrary(client);
    await user.type(await searchBox(), 'needle');
    const results = await screen.findByRole('listbox', { name: 'Search results' });
    await user.click(within(results).getByRole('option', { name: /Chat/ }));

    expect(within(reader()).getByRole('status').textContent).toBe('Loading messages.');
    expect(document.getElementById('library-message-m1')).toBeNull();

    resolveRead({ id: 'chat', messages: [messageView('m1', 'needle here', 0)], savedItems: [] });

    await waitFor(() => {
      expect(document.activeElement?.id).toBe('library-message-m1');
    });
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
  });

  it('does not pull focus back to the message after saving or deleting it', async () => {
    const user = userEvent.setup();
    const row = summary({ id: 'chat', title: 'Chat' });
    const { client } = clientFor({
      rows: [row],
      documents: [conversationDocument(row), messageDocument('m1', 'chat', 0, 'needle here')],
      readConversation: () =>
        Promise.resolve({
          id: 'chat',
          messages: [messageView('m1', 'needle here', 0)],
          savedItems: [],
        }),
    });
    renderLibrary(client);
    await user.type(await searchBox(), 'needle');
    const results = await screen.findByRole('listbox', { name: 'Search results' });
    await user.click(within(results).getByRole('option', { name: /Chat/ }));
    await waitFor(() => {
      expect(document.activeElement?.id).toBe('library-message-m1');
    });

    const message = document.getElementById('library-message-m1');
    if (!(message instanceof HTMLElement)) throw new Error('missing message');
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    await user.click(within(message).getByRole('button', { name: 'Save message' }));
    await user.click(within(reader()).getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('button', { name: 'Delete saved item saved' })).toBeTruthy();
    expect(document.activeElement?.id).not.toBe('library-message-m1');
    expect(scrollIntoView).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Delete saved item saved' }));
    await user.click(screen.getByRole('button', { name: 'Confirm delete saved' }));
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Confirm delete saved' })).toBeNull();
    });
    expect(document.activeElement?.id).not.toBe('library-message-m1');
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
  });

  it('opens a conversation when the matched message is missing', async () => {
    const user = userEvent.setup();
    const missing = summary({ id: 'other', title: 'Other' });
    const second = clientFor({
      rows: [missing],
      documents: [
        conversationDocument(missing),
        messageDocument('gone', 'other', 0, 'needle here'),
      ],
      readConversation: (id) =>
        Promise.resolve({
          id,
          messages: [messageView('present', 'unrelated', 0)],
          savedItems: [],
        }),
    });
    renderLibrary(second.client);
    await user.type(await searchBox(), 'needle');
    const results = await screen.findByRole('listbox', { name: 'Search results' });
    await user.click(within(results).getByRole('option', { name: /Other/ }));
    expect(await within(reader()).findByText('Other')).toBeTruthy();
    expect(document.getElementById('library-message-gone')).toBeNull();
  });

  it('leaves an invalid date bound unset', async () => {
    const { client } = clientFor({
      rows: [summary({ id: 'alpha', title: 'Alpha' }), summary({ id: 'beta', title: 'Beta' })],
    });
    renderLibrary(client);
    await searchBox();
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-02-30' } });

    expect(screen.queryByRole('listbox', { name: 'Search results' })).toBeNull();
    expect(screen.getByRole('listbox', { name: 'Conversations' })).toBeTruthy();
  });

  it('leaves trashed chats out of a widget filter, including while Trash is open', async () => {
    const user = userEvent.setup();
    const live = summary({ id: 'live', title: 'Live', pinned: true });
    const gone = summary({
      id: 'gone',
      title: 'Gone',
      pinned: true,
      trashedAt: '2026-10-24T08:23:00.000Z',
    });
    const { client } = clientFor({ rows: [live, gone] });
    renderLibrary(client);
    await searchBox();

    await user.click(screen.getByRole('checkbox', { name: 'Pinned only' }));
    let results = await screen.findByRole('listbox', { name: 'Search results' });
    expect(within(results).getByRole('option', { name: /Live/ })).toBeTruthy();
    expect(within(results).queryByRole('option', { name: /Gone/ })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Trash' }));
    results = await screen.findByRole('listbox', { name: 'Search results' });
    expect(within(results).getByRole('option', { name: /Live/ })).toBeTruthy();
    expect(within(results).queryByRole('option', { name: /Gone/ })).toBeNull();
  });

  it('closes the reader when trash or restore happens while search results are open', async () => {
    const user = userEvent.setup();
    const live = summary({ id: 'live', title: 'Live', pinned: true });
    const gone = summary({
      id: 'gone',
      title: 'Gone',
      pinned: true,
      trashedAt: '2026-10-24T07:00:00.000Z',
    });
    const { client } = clientFor({
      rows: [live, gone],
      readConversation: (id) => Promise.resolve({ id, messages: [], savedItems: [] }),
    });
    renderLibrary(client);
    await searchBox();
    await user.click(screen.getByRole('option', { name: /Live/ }));
    expect(within(reader()).getByText('Live')).toBeTruthy();
    await user.click(screen.getByRole('checkbox', { name: 'Pinned only' }));
    await screen.findByRole('listbox', { name: 'Search results' });

    await user.click(within(reader()).getByRole('button', { name: 'Delete' }));
    await user.click(within(reader()).getByRole('button', { name: 'Confirm delete' }));

    expect(await within(reader()).findByText('Select a conversation.')).toBeTruthy();
    expect(screen.queryByRole('option', { name: /Live/ })).toBeNull();

    await user.click(screen.getByRole('checkbox', { name: 'Pinned only' }));
    await user.click(screen.getByRole('button', { name: 'Trash' }));
    await user.click(await screen.findByRole('option', { name: /Gone/ }));
    expect(within(reader()).getByText('Gone')).toBeTruthy();
    await user.click(screen.getByRole('checkbox', { name: 'Pinned only' }));
    expect(await screen.findByText('No matches. Check the spelling or the filters.')).toBeTruthy();
    expect(within(reader()).getByRole('button', { name: 'Restore' })).toBeTruthy();
    await user.click(within(reader()).getByRole('button', { name: 'Restore' }));

    expect(await within(reader()).findByText('Select a conversation.')).toBeTruthy();
  });

  it('renders a matched markup string as text', async () => {
    const user = userEvent.setup();
    const row = summary({ id: 'chat', title: 'Chat' });
    const markup = '<img onerror=alert(1)>';
    const { client } = clientFor({
      rows: [row],
      documents: [conversationDocument(row), messageDocument('m1', 'chat', 0, markup)],
    });
    renderLibrary(client);
    await user.type(await searchBox(), 'img');
    expect(await screen.findByText(markup)).toBeTruthy();
    expect(document.querySelector('img')).toBeNull();
  });
});
