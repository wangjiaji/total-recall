// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { LibraryApp } from '../../../src/components/library/LibraryApp.tsx';
import {
  RECENT_WINDOW_MS,
  type LibraryClient,
  type LibraryConversationDetail,
  type LibraryConversationSummary,
} from '../../../src/features/library/library-sections.ts';

const nowMs = Date.parse('2026-10-24T12:00:00.000Z');
const now = (): number => nowMs;
const openUrl = (): Promise<void> => Promise.resolve();
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

function readerMethods(): Omit<LibraryClient, 'listConversations'> {
  return {
    readConversation: (id) => Promise.resolve({ id, messages: [], savedItems: [] }),
    renameConversation: (_id, title) => Promise.resolve({ title }),
    listProjects: () => Promise.resolve([]),
    listTags: () => Promise.resolve([]),
    createProject: (input) => Promise.resolve({ id: 'project-1', name: input.name.trim() }),
    updateProject: (id, input) => Promise.resolve({ id, name: input.name.trim() }),
    deleteProject: () => Promise.resolve(),
    createTag: (name) => Promise.resolve({ id: 'tag-1', name: name.trim() }),
    renameTag: (id, name) => Promise.resolve({ id, name: name.trim() }),
    deleteTag: () => Promise.resolve(),
    setPinned: (_id, pinned) => Promise.resolve({ pinned }),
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
    loadSearchCorpus: () => Promise.resolve([]),
    trashConversation: () => Promise.resolve({ trashedAt: '2026-10-24T08:23:00.000Z' }),
    restoreConversation: () => Promise.resolve(),
    deleteConversationForever: () => Promise.resolve(),
  };
}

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

function clientWith(rows: readonly LibraryConversationSummary[]): LibraryClient {
  return {
    listConversations: () => Promise.resolve([...rows]),
    ...readerMethods(),
  };
}

function countedClient(rows: readonly LibraryConversationSummary[]): {
  client: LibraryClient;
  counts: () => Record<string, number>;
} {
  const totals: Record<string, number> = {};
  const raw = clientWith(rows);
  function hit(name: string): void {
    totals[name] = (totals[name] ?? 0) + 1;
  }
  const client: LibraryClient = {
    listConversations: () => {
      hit('listConversations');
      return raw.listConversations();
    },
    loadSearchCorpus: () => {
      hit('loadSearchCorpus');
      return raw.loadSearchCorpus();
    },
    listProjects: () => {
      hit('listProjects');
      return raw.listProjects();
    },
    listTags: () => {
      hit('listTags');
      return raw.listTags();
    },
    readConversation: (id) => {
      hit('readConversation');
      return raw.readConversation(id);
    },
    renameConversation: (id, title) => {
      hit('renameConversation');
      return raw.renameConversation(id, title);
    },
    createProject: (input) => {
      hit('createProject');
      return raw.createProject(input);
    },
    updateProject: (id, input) => {
      hit('updateProject');
      return raw.updateProject(id, input);
    },
    deleteProject: (id) => {
      hit('deleteProject');
      return raw.deleteProject(id);
    },
    createTag: (name) => {
      hit('createTag');
      return raw.createTag(name);
    },
    renameTag: (id, name) => {
      hit('renameTag');
      return raw.renameTag(id, name);
    },
    deleteTag: (id) => {
      hit('deleteTag');
      return raw.deleteTag(id);
    },
    setPinned: (id, pinned) => {
      hit('setPinned');
      return raw.setPinned(id, pinned);
    },
    setArchived: (id, archived) => {
      hit('setArchived');
      return raw.setArchived(id, archived);
    },
    setConversationProject: (id, projectId) => {
      hit('setConversationProject');
      return raw.setConversationProject(id, projectId);
    },
    assignTag: (id, name) => {
      hit('assignTag');
      return raw.assignTag(id, name);
    },
    removeTag: (conversationId, tagId) => {
      hit('removeTag');
      return raw.removeTag(conversationId, tagId);
    },
    saveMessage: (input) => {
      hit('saveMessage');
      return raw.saveMessage(input);
    },
    saveExcerpt: (input) => {
      hit('saveExcerpt');
      return raw.saveExcerpt(input);
    },
    deleteSavedItem: (id) => {
      hit('deleteSavedItem');
      return raw.deleteSavedItem(id);
    },
    trashConversation: (id) => {
      hit('trashConversation');
      return raw.trashConversation(id);
    },
    restoreConversation: (id) => {
      hit('restoreConversation');
      return raw.restoreConversation(id);
    },
    deleteConversationForever: (id) => {
      hit('deleteConversationForever');
      return raw.deleteConversationForever(id);
    },
  };
  return {
    client,
    counts: () => ({ ...totals }),
  };
}

function reader(): HTMLElement {
  return screen.getByRole('region', { name: 'Reader' });
}

describe('library shell', () => {
  it('shows loading and then the empty All state', async () => {
    let resolveLoad: (rows: LibraryConversationSummary[]) => void = () => {};
    const client: LibraryClient = {
      listConversations: () =>
        new Promise((resolve) => {
          resolveLoad = resolve;
        }),
      ...readerMethods(),
    };

    render(<LibraryApp client={client} now={now} openUrl={openUrl} />);

    expect(screen.getByRole('status').textContent).toBe('Loading conversations.');
    expect(within(reader()).getByText('Select a conversation.')).toBeTruthy();

    resolveLoad([]);

    expect(await screen.findByText('No conversations yet.')).toBeTruthy();
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(within(reader()).getByText('Select a conversation.')).toBeTruthy();
  });

  it('moves focus from the loading status to the conversation list', async () => {
    let resolveLoad: (rows: LibraryConversationSummary[]) => void = () => {};
    const client: LibraryClient = {
      listConversations: () =>
        new Promise((resolve) => {
          resolveLoad = resolve;
        }),
      ...readerMethods(),
    };

    render(<LibraryApp client={client} now={now} openUrl={openUrl} />);
    screen.getByRole('status').focus();
    resolveLoad([summary({ title: 'Alpha' })]);

    const list = await screen.findByRole('listbox', { name: 'Conversations' });
    expect(document.activeElement).toBe(list);
  });

  it('leaves focus outside the list when a load finishes', async () => {
    let resolveLoad: (rows: LibraryConversationSummary[]) => void = () => {};
    const client: LibraryClient = {
      listConversations: () =>
        new Promise((resolve) => {
          resolveLoad = resolve;
        }),
      ...readerMethods(),
    };

    render(<LibraryApp client={client} now={now} openUrl={openUrl} />);
    reader().focus();
    resolveLoad([summary({ title: 'Alpha' })]);

    expect(await screen.findByRole('option', { name: /Alpha/ })).toBeTruthy();
    expect(document.activeElement).toBe(reader());
  });

  it('does not pull focus back after the reader is focused', async () => {
    let resolveLoad: (rows: LibraryConversationSummary[]) => void = () => {};
    const client: LibraryClient = {
      listConversations: () =>
        new Promise((resolve) => {
          resolveLoad = resolve;
        }),
      ...readerMethods(),
    };

    render(<LibraryApp client={client} now={now} openUrl={openUrl} />);
    screen.getByRole('status').focus();
    reader().focus();
    resolveLoad([summary({ title: 'Alpha' })]);

    expect(await screen.findByRole('option', { name: /Alpha/ })).toBeTruthy();
    expect(document.activeElement).toBe(reader());
  });

  it('shows the Recent and Pinned empty sentences', async () => {
    const user = userEvent.setup();
    render(<LibraryApp client={clientWith([])} now={now} openUrl={openUrl} />);

    expect(await screen.findByText('No conversations yet.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Recent' }));
    expect(screen.getByText('No recent conversations.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Pinned' }));
    expect(screen.getByText('No pinned conversations.')).toBeTruthy();
  });

  it('shows the markdown preview in the list panel', async () => {
    const user = userEvent.setup();
    render(
      <LibraryApp client={clientWith([summary({ title: 'Alpha' })])} now={now} openUrl={openUrl} />,
    );

    await screen.findByRole('option', { name: /Alpha/ });
    await user.click(screen.getByRole('button', { name: 'Import/Export' }));

    const input = screen.getByLabelText('Markdown transcript');
    const chatgpt = screen.getByLabelText('ChatGPT export');
    const note = screen.getByText(
      'A Markdown import adds conversations. The JSON file is what you restore.',
    );
    const jsonName = screen.getByDisplayValue('total-recall-archive.json');
    const markdownName = screen.getByDisplayValue('total-recall-transcript.md');
    const exportNote = screen.getByText(
      'Choose conversations.json from the ChatGPT export, not the zip.',
    );
    const restoreNote = screen.getByText(
      'The JSON file is what you restore. Importing a Markdown export back into the same library adds new conversations rather than merging with the originals. Conversations are listed in a stable transcript order.',
    );
    const column = input.closest('[tabindex="-1"]');
    const nav = screen.getByRole('navigation', { name: 'Library' });
    const search = screen.getByRole('searchbox', { name: 'Search' });
    expect(column?.contains(note)).toBe(true);
    expect(column?.contains(jsonName)).toBe(true);
    expect(column?.contains(markdownName)).toBe(true);
    expect(column?.contains(chatgpt)).toBe(true);
    expect(column?.contains(exportNote)).toBe(true);
    expect(column?.contains(restoreNote)).toBe(true);
    expect(reader().contains(restoreNote)).toBe(false);
    expect(reader().contains(input)).toBe(false);
    expect(reader().contains(chatgpt)).toBe(false);
    expect(reader().contains(note)).toBe(false);
    expect(reader().contains(exportNote)).toBe(false);
    expect(nav.contains(input)).toBe(false);
    expect(nav.contains(note)).toBe(false);
    expect(search.parentElement?.contains(input)).toBe(false);
    expect(search.parentElement?.contains(note)).toBe(false);
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(screen.queryByText('Nothing here yet.')).toBeNull();
    expect(within(reader()).getByText('Select a conversation.')).toBeTruthy();
  });

  it('does not call the library client while previewing a markdown file', async () => {
    const user = userEvent.setup();
    const { client, counts } = countedClient([summary({ title: 'Alpha' })]);
    render(<LibraryApp client={client} now={now} openUrl={openUrl} />);

    await screen.findByRole('option', { name: /Alpha/ });
    await waitFor(() => {
      expect(screen.queryByText('Preparing search.')).toBeNull();
    });
    const before = counts();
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
    expect(counts()).toEqual(before);
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(within(reader()).getByText('Select a conversation.')).toBeTruthy();
  });

  it('shows the load error and retries', async () => {
    const user = userEvent.setup();
    const secret = 'secret title leak';
    let allow = false;
    const client: LibraryClient = {
      listConversations: () => {
        if (!allow) return Promise.reject(new Error(secret));
        return Promise.resolve([summary({ title: 'Recovered' })]);
      },
      ...readerMethods(),
    };

    render(<LibraryApp client={client} now={now} openUrl={openUrl} />);

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('Could not load the library.');
    expect(document.body.textContent).not.toContain(secret);

    allow = true;
    const retry = screen.getByRole('button', { name: 'Try again' });
    retry.focus();
    await user.click(retry);

    expect(await screen.findByRole('option', { name: /Recovered/ })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('listbox', { name: 'Conversations' }));
  });

  it('moves the nav with arrows and changes section on Enter', async () => {
    const user = userEvent.setup();
    render(<LibraryApp client={clientWith([])} now={now} openUrl={openUrl} />);

    await screen.findByText('No conversations yet.');
    const nav = screen.getByRole('navigation', { name: 'Library' });
    const all = within(nav).getByRole('button', { name: 'All conversations' });
    const recent = within(nav).getByRole('button', { name: 'Recent' });
    const settings = within(nav).getByRole('button', { name: 'Settings' });
    all.focus();

    await user.keyboard('{ArrowDown}');

    expect(document.activeElement).toBe(recent);
    expect(all.getAttribute('aria-current')).toBe('page');
    expect(recent.getAttribute('aria-current')).toBeNull();
    expect(all.getAttribute('tabindex')).toBe('-1');
    expect(recent.getAttribute('tabindex')).toBe('0');

    await user.keyboard('{End}');
    expect(document.activeElement).toBe(settings);
    expect(all.getAttribute('aria-current')).toBe('page');

    await user.keyboard('{Home}');
    expect(document.activeElement).toBe(all);

    await user.keyboard('{ArrowDown}');
    await user.keyboard('{Enter}');

    expect(recent.getAttribute('aria-current')).toBe('page');
    expect(all.getAttribute('aria-current')).toBeNull();
    expect(screen.getByText('No recent conversations.')).toBeTruthy();
  });

  it('moves the list selection with arrows, Home, and End', async () => {
    const user = userEvent.setup();
    const rows = [
      summary({ id: 'a', title: 'Alpha' }),
      summary({ id: 'b', title: 'Beta' }),
      summary({ id: 'c', title: 'Gamma' }),
    ];
    const firstView = render(<LibraryApp client={clientWith(rows)} now={now} openUrl={openUrl} />);
    const firstList = await screen.findByRole('listbox', { name: 'Conversations' });
    expect(firstList.getAttribute('aria-activedescendant')).toBeNull();
    for (const option of screen.getAllByRole('option')) {
      expect(option.getAttribute('tabindex')).toBeNull();
    }
    firstList.focus();

    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(firstList);
    expect(await within(reader()).findByText('No messages in this conversation.')).toBeTruthy();
    expect(document.activeElement).toBe(firstList);
    expect(screen.getByRole('option', { name: /Alpha/ }).getAttribute('aria-selected')).toBe(
      'true',
    );
    expect(firstList.getAttribute('aria-activedescendant')).toBe('library-option-a');
    expect(within(reader()).getByText('Alpha')).toBeTruthy();
    firstView.unmount();

    render(<LibraryApp client={clientWith(rows)} now={now} openUrl={openUrl} />);
    const list = await screen.findByRole('listbox', { name: 'Conversations' });
    list.focus();

    await user.keyboard('{ArrowUp}');
    expect(document.activeElement).toBe(list);
    expect(screen.getByRole('option', { name: /Gamma/ }).getAttribute('aria-selected')).toBe(
      'true',
    );
    expect(list.getAttribute('aria-activedescendant')).toBe('library-option-c');
    expect(within(reader()).getByText('Gamma')).toBeTruthy();

    await user.keyboard('{Home}');
    expect(screen.getByRole('option', { name: /Alpha/ }).getAttribute('aria-selected')).toBe(
      'true',
    );
    expect(list.getAttribute('aria-activedescendant')).toBe('library-option-a');
    expect(within(reader()).getByText('Alpha')).toBeTruthy();
    expect(screen.getByRole('option', { name: /Gamma/ }).getAttribute('aria-selected')).toBe(
      'false',
    );

    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('option', { name: /Beta/ }).getAttribute('aria-selected')).toBe('true');
    expect(list.getAttribute('aria-activedescendant')).toBe('library-option-b');
    expect(within(reader()).getByText('Beta')).toBeTruthy();

    await user.keyboard('{End}');
    expect(screen.getByRole('option', { name: /Gamma/ }).getAttribute('aria-selected')).toBe(
      'true',
    );
    expect(list.getAttribute('aria-activedescendant')).toBe('library-option-c');
    expect(within(reader()).getByText('Gamma')).toBeTruthy();
    expect(await within(reader()).findByText('No messages in this conversation.')).toBeTruthy();
    expect(document.activeElement).toBe(list);
  });

  it('selects a conversation on click and shows it in the reader', async () => {
    const user = userEvent.setup();
    render(
      <LibraryApp
        client={clientWith([
          summary({ id: 'alpha', title: 'Alpha', messageCount: 1 }),
          summary({ id: 'beta', title: 'Beta', sourceProvider: 'claude', messageCount: 2 }),
        ])}
        now={now}
        openUrl={openUrl}
      />,
    );

    const beta = await screen.findByRole('option', { name: /Beta/ });
    expect(within(beta).getByText('Claude')).toBeTruthy();
    expect(within(beta).getByText('2 messages')).toBeTruthy();
    await user.click(beta);

    expect(beta.getAttribute('aria-selected')).toBe('true');
    const pane = reader();
    expect(within(pane).getByText('Beta')).toBeTruthy();
    expect(within(pane).getByText('Claude')).toBeTruthy();
    expect(within(pane).getByText('2 messages')).toBeTruthy();
    expect(
      within(screen.getByRole('option', { name: /Alpha/ })).getByText('1 message'),
    ).toBeTruthy();
  });

  it('renders a blank title as Untitled', async () => {
    const user = userEvent.setup();
    render(
      <LibraryApp
        client={clientWith([summary({ title: ' \n\t ' })])}
        now={now}
        openUrl={openUrl}
      />,
    );

    const option = await screen.findByRole('option', { name: /Untitled/ });
    expect(within(option).getByText('Untitled')).toBeTruthy();
    await user.click(option);
    expect(within(reader()).getByText('Untitled')).toBeTruthy();
  });

  it('renders an unparseable date as Unknown date', async () => {
    render(
      <LibraryApp
        client={clientWith([summary({ title: 'Broken clock', lastCapturedAt: 'not-a-date' })])}
        now={now}
        openUrl={openUrl}
      />,
    );

    const option = await screen.findByRole('option', { name: /Broken clock/ });
    expect(within(option).getByText('Unknown date')).toBeTruthy();
  });

  it('applies the inclusive Recent cutoff from the injected clock', async () => {
    const user = userEvent.setup();
    render(
      <LibraryApp
        client={clientWith([
          summary({
            id: 'inside',
            title: 'Inside window',
            lastCapturedAt: new Date(nowMs - THIRTY_DAYS_MS).toISOString(),
          }),
          summary({
            id: 'outside',
            title: 'Outside window',
            lastCapturedAt: new Date(nowMs - THIRTY_DAYS_MS - 1).toISOString(),
          }),
        ])}
        now={now}
        openUrl={openUrl}
      />,
    );

    expect(RECENT_WINDOW_MS).toBe(THIRTY_DAYS_MS);
    expect(await screen.findByRole('option', { name: /Inside window/ })).toBeTruthy();
    expect(screen.getByRole('option', { name: /Outside window/ })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Recent' }));

    expect(screen.getByRole('option', { name: /Inside window/ })).toBeTruthy();
    expect(screen.queryByRole('option', { name: /Outside window/ })).toBeNull();
  });

  it('clears the selection when the conversation is not in the next section', async () => {
    const user = userEvent.setup();
    render(
      <LibraryApp
        client={clientWith([
          summary({ id: 'keep', title: 'Pinned row', pinned: true }),
          summary({ id: 'drop', title: 'Loose row' }),
        ])}
        now={now}
        openUrl={openUrl}
      />,
    );

    await user.click(await screen.findByRole('option', { name: /Pinned row/ }));
    await user.click(screen.getByRole('button', { name: 'Pinned' }));

    expect(within(reader()).getByText('Pinned row')).toBeTruthy();
    expect(screen.getByRole('option', { name: /Pinned row/ }).getAttribute('aria-selected')).toBe(
      'true',
    );

    await user.click(screen.getByRole('button', { name: 'All conversations' }));
    await user.click(screen.getByRole('option', { name: /Loose row/ }));
    expect(within(reader()).getByText('Loose row')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Pinned' }));

    expect(within(reader()).getByText('Select a conversation.')).toBeTruthy();
    expect(screen.queryByRole('option', { name: /Loose row/ })).toBeNull();
    expect(screen.getByRole('option', { name: /Pinned row/ }).getAttribute('aria-selected')).toBe(
      'false',
    );

    await user.click(screen.getByRole('button', { name: 'All conversations' }));

    expect(screen.getByRole('option', { name: /Loose row/ }).getAttribute('aria-selected')).toBe(
      'false',
    );
    expect(screen.getByRole('option', { name: /Pinned row/ }).getAttribute('aria-selected')).toBe(
      'false',
    );
    expect(within(reader()).getByText('Select a conversation.')).toBeTruthy();
  });

  it('shows Pinned and Archived labels for an archived pinned row', async () => {
    render(
      <LibraryApp
        client={clientWith([summary({ id: 'kept', title: 'Kept', pinned: true, archived: true })])}
        now={now}
        openUrl={openUrl}
      />,
    );

    const option = await screen.findByRole('option', { name: /Kept/ });
    expect(within(option).getByText('Pinned')).toBeTruthy();
    expect(within(option).getByText('Archived')).toBeTruthy();
  });

  it('ignores a stale load result when a retry resolves first', async () => {
    const user = userEvent.setup();
    const pending: Array<{
      resolve: (rows: LibraryConversationSummary[]) => void;
      reject: (error: Error) => void;
    }> = [];
    let client: LibraryClient = {
      listConversations: () =>
        new Promise((resolve, reject) => {
          pending.push({ resolve, reject });
        }),
      ...readerMethods(),
    };

    const view = render(<LibraryApp client={client} now={now} openUrl={openUrl} />);
    const initial = pending[0];
    if (!initial) throw new Error('expected the initial load');

    await act(async () => {
      initial.reject(new Error('unavailable'));
      await Promise.resolve();
    });
    await user.click(await screen.findByRole('button', { name: 'Try again' }));
    const retry = pending[1];
    if (!retry) throw new Error('expected the retry');

    const newer: typeof pending = [];
    client = {
      listConversations: () =>
        new Promise((resolve, reject) => {
          newer.push({ resolve, reject });
        }),
      ...readerMethods(),
    };
    view.rerender(<LibraryApp client={client} now={now} openUrl={openUrl} />);
    const latest = newer[0];
    if (!latest) throw new Error('expected the newer load');

    await act(async () => {
      latest.resolve([summary({ id: 'fresh', title: 'Fresh result' })]);
      await Promise.resolve();
    });
    expect(await screen.findByText('Fresh result')).toBeTruthy();

    await act(async () => {
      retry.resolve([summary({ id: 'stale', title: 'Stale result' })]);
      await Promise.resolve();
    });

    expect(screen.queryByText('Stale result')).toBeNull();
    expect(screen.getByText('Fresh result')).toBeTruthy();
  });

  it('keeps the selection when a retry still includes that conversation', async () => {
    const user = userEvent.setup();
    let fail = false;
    const row = summary({ id: 'keep', title: 'Kept row' });
    const listConversations = (): Promise<LibraryConversationSummary[]> =>
      fail ? Promise.reject(new Error('unavailable')) : Promise.resolve([row]);
    const keptClient = (): LibraryClient => ({ listConversations, ...readerMethods() });
    const view = render(<LibraryApp client={keptClient()} now={now} openUrl={openUrl} />);

    await user.click(await screen.findByRole('option', { name: /Kept row/ }));
    fail = true;
    view.rerender(<LibraryApp client={keptClient()} now={now} openUrl={openUrl} />);
    expect(await screen.findByRole('alert')).toBeTruthy();

    fail = false;
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(
      (await screen.findByRole('option', { name: /Kept row/ })).getAttribute('aria-selected'),
    ).toBe('true');
    expect(within(reader()).getByText('Kept row')).toBeTruthy();
  });

  it('renders a title containing HTML markup as text', async () => {
    const title = '<img src=x onerror=alert(1)>';
    const { container } = render(
      <LibraryApp client={clientWith([summary({ title })])} now={now} openUrl={openUrl} />,
    );

    expect(await screen.findByText(title)).toBeTruthy();
    expect(container.querySelector('img')).toBeNull();
  });
});

function createBridge(): {
  watchArchive: (onChange: () => void) => () => void;
  signal: () => void;
  readonly size: number;
  readonly unsubscribed: number;
} {
  const listeners = new Set<() => void>();
  let unsubscribed = 0;
  return {
    watchArchive(onChange) {
      listeners.add(onChange);
      return () => {
        listeners.delete(onChange);
        unsubscribed += 1;
      };
    },
    signal() {
      for (const listener of [...listeners]) listener();
    },
    get size() {
      return listeners.size;
    },
    get unsubscribed() {
      return unsubscribed;
    },
  };
}

function detail(
  text: string,
  savedItems: LibraryConversationDetail['savedItems'] = [],
): LibraryConversationDetail {
  return {
    id: 'conversation-1',
    messages:
      text === ''
        ? []
        : [
            {
              id: 'message-1',
              sequence: 0,
              role: 'assistant',
              isPartial: false,
              content: [{ type: 'text', text }],
            },
          ],
    savedItems,
  };
}

function inputValue(element: HTMLElement): string {
  if (!(element instanceof HTMLInputElement)) throw new Error('expected an input');
  return element.value;
}

describe('library refresh', () => {
  it('reloads a full summary in the active section without remounting the row', async () => {
    const user = userEvent.setup();
    const bridge = createBridge();
    let calls = 0;
    const resolvers: Array<(rows: LibraryConversationSummary[]) => void> = [];
    const client: LibraryClient = {
      listConversations: () => {
        calls += 1;
        if (calls === 1) return Promise.resolve([summary({ title: 'Alpha' })]);
        return new Promise((resolve) => {
          resolvers.push(resolve);
        });
      },
      ...readerMethods(),
    };

    render(
      <LibraryApp client={client} now={now} openUrl={openUrl} watchArchive={bridge.watchArchive} />,
    );
    const option = await screen.findByRole('option', { name: /Alpha/ });
    bridge.signal();
    expect(calls).toBe(2);

    await act(async () => {
      resolvers[0]?.([
        summary({
          title: 'Beta',
          messageCount: 4,
          projectName: 'Side project',
          tags: [{ id: 'tag-1', name: 'Topic' }],
          lastCapturedAt: '2026-10-24T09:30:00.000Z',
        }),
      ]);
      await Promise.resolve();
    });

    expect(option.isConnected).toBe(true);
    expect(option.textContent).toContain('Beta');
    expect(option.textContent).toContain('Side project');
    expect(option.textContent).toContain('Topic');
    expect(option.textContent).toContain('4 messages');
    expect(screen.queryByText('Loading conversations.')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Pinned' }));
    expect(screen.queryByRole('option', { name: /Beta/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Recent' }));
    expect(screen.getByRole('option', { name: /Beta/ })).toBeTruthy();
  });

  it('keeps the list when a refresh fails and retries without a loading state', async () => {
    const user = userEvent.setup();
    const bridge = createBridge();
    let calls = 0;
    const client: LibraryClient = {
      listConversations: () => {
        calls += 1;
        if (calls === 1) return Promise.resolve([summary({ title: 'Alpha' })]);
        if (calls === 2) return Promise.reject(new Error('refresh'));
        return Promise.resolve([summary({ title: 'Alpha' })]);
      },
      ...readerMethods(),
    };

    render(
      <LibraryApp client={client} now={now} openUrl={openUrl} watchArchive={bridge.watchArchive} />,
    );
    await screen.findByRole('option', { name: /Alpha/ });
    bridge.signal();

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('The library could not be refreshed.');
    expect(screen.queryByText('Could not load the library.')).toBeNull();
    expect(screen.queryByText('Loading conversations.')).toBeNull();
    expect(screen.getByRole('option', { name: /Alpha/ })).toBeTruthy();

    const before = calls;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => {
      expect(calls).toBe(before + 1);
    });
    expect(screen.queryByText('Loading conversations.')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('option', { name: /Alpha/ })).toBeTruthy();
  });

  it('does not raise the refresh alert for a stale rejection', async () => {
    const bridge = createBridge();
    let calls = 0;
    const pending: Array<{
      resolve: (rows: LibraryConversationSummary[]) => void;
      reject: (error: Error) => void;
    }> = [];
    const client: LibraryClient = {
      listConversations: () => {
        calls += 1;
        if (calls === 1) return Promise.resolve([summary({ title: 'Alpha' })]);
        return new Promise((resolve, reject) => {
          pending.push({ resolve, reject });
        });
      },
      ...readerMethods(),
    };

    render(
      <LibraryApp client={client} now={now} openUrl={openUrl} watchArchive={bridge.watchArchive} />,
    );
    await screen.findByRole('option', { name: /Alpha/ });
    bridge.signal();
    bridge.signal();
    const first = pending[0];
    if (!first) throw new Error('expected the in-flight reload');

    await act(async () => {
      first.reject(new Error('stale'));
      await Promise.resolve();
    });

    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('option', { name: /Alpha/ })).toBeTruthy();
    expect(calls).toBe(3);
    const trailing = pending[1];
    if (!trailing) throw new Error('expected the trailing reload');

    await act(async () => {
      trailing.resolve([summary({ title: 'Beta' })]);
      await Promise.resolve();
    });
    expect(await screen.findByRole('option', { name: /Beta/ })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('coalesces two signals during the first list load into one trailing reload', async () => {
    const bridge = createBridge();
    let calls = 0;
    const resolvers: Array<(rows: LibraryConversationSummary[]) => void> = [];
    const client: LibraryClient = {
      listConversations: () => {
        calls += 1;
        return new Promise((resolve) => {
          resolvers.push(resolve);
        });
      },
      ...readerMethods(),
    };

    render(
      <LibraryApp client={client} now={now} openUrl={openUrl} watchArchive={bridge.watchArchive} />,
    );
    expect(calls).toBe(1);
    bridge.signal();
    bridge.signal();
    expect(calls).toBe(1);

    await act(async () => {
      resolvers[0]?.([summary({ title: 'Stale' })]);
      await Promise.resolve();
    });
    expect(screen.queryByText('Stale')).toBeNull();
    expect(calls).toBe(2);

    await act(async () => {
      resolvers[1]?.([summary({ title: 'Fresh' })]);
      await Promise.resolve();
    });
    expect(await screen.findByRole('option', { name: /Fresh/ })).toBeTruthy();
    expect(screen.queryByText('Stale')).toBeNull();
  });

  it('coalesces two signals during a corpus load into one trailing load', async () => {
    const bridge = createBridge();
    let calls = 0;
    const resolvers: Array<() => void> = [];
    const client: LibraryClient = {
      listConversations: () => Promise.resolve([summary()]),
      ...readerMethods(),
      loadSearchCorpus: () => {
        calls += 1;
        return new Promise((resolve) => {
          resolvers.push(() => {
            resolve([]);
          });
        });
      },
    };

    render(
      <LibraryApp client={client} now={now} openUrl={openUrl} watchArchive={bridge.watchArchive} />,
    );
    await screen.findByRole('option', { name: /Alpha/ });
    expect(calls).toBe(1);
    bridge.signal();
    bridge.signal();
    expect(calls).toBe(1);

    resolvers[0]?.();
    await waitFor(() => {
      expect(calls).toBe(2);
    });
    expect(calls).toBe(2);
  });

  it('rereads an open conversation without clearing the transcript or the title draft', async () => {
    const user = userEvent.setup();
    const bridge = createBridge();
    const pending: Array<(value: LibraryConversationDetail) => void> = [];
    let reads = 0;
    const client: LibraryClient = {
      listConversations: () => Promise.resolve([summary({ title: 'Alpha' })]),
      ...readerMethods(),
      readConversation: () => {
        reads += 1;
        if (reads === 1) return Promise.resolve(detail('Hello'));
        return new Promise((resolve) => {
          pending.push(resolve);
        });
      },
    };

    render(
      <LibraryApp client={client} now={now} openUrl={openUrl} watchArchive={bridge.watchArchive} />,
    );
    await user.click(await screen.findByRole('option', { name: /Alpha/ }));
    expect(await within(reader()).findByText('Hello')).toBeTruthy();
    await user.click(within(reader()).getByRole('button', { name: 'Edit title' }));
    const title = within(reader()).getByRole('textbox', { name: 'Title' });
    await user.type(title, ' draft');
    expect(inputValue(title)).toBe('Alpha draft');

    bridge.signal();
    await act(async () => {
      await Promise.resolve();
    });
    expect(within(reader()).queryByText('Loading messages.')).toBeNull();
    expect(within(reader()).getByText('Hello')).toBeTruthy();
    expect(inputValue(within(reader()).getByRole('textbox', { name: 'Title' }))).toBe(
      'Alpha draft',
    );

    const resolveRead = pending[0];
    if (!resolveRead) throw new Error('expected a reread');
    await act(async () => {
      resolveRead(detail('Updated'));
      await Promise.resolve();
    });
    expect(within(reader()).getByText('Updated')).toBeTruthy();
    expect(within(reader()).queryByText('Loading messages.')).toBeNull();
    expect(inputValue(within(reader()).getByRole('textbox', { name: 'Title' }))).toBe(
      'Alpha draft',
    );
  });

  it('unsubscribes on unmount', async () => {
    const bridge = createBridge();
    let calls = 0;
    const client: LibraryClient = {
      listConversations: () => {
        calls += 1;
        return Promise.resolve([summary()]);
      },
      ...readerMethods(),
    };
    const view = render(
      <LibraryApp client={client} now={now} openUrl={openUrl} watchArchive={bridge.watchArchive} />,
    );
    await screen.findByRole('option', { name: /Alpha/ });
    const before = calls;
    expect(bridge.size).toBe(2);
    view.unmount();
    expect(bridge.unsubscribed).toBe(2);
    expect(bridge.size).toBe(0);
    bridge.signal();
    expect(calls).toBe(before);
  });

  it('ignores a reread that started before an excerpt save', async () => {
    const user = userEvent.setup();
    const bridge = createBridge();
    const pending: Array<(value: LibraryConversationDetail) => void> = [];
    let reads = 0;
    const saved = {
      id: 'saved-2',
      kind: 'excerpt' as const,
      exactText: 'Hello',
      createdAt: '2026-10-24T10:00:00.000Z',
      messageId: 'message-1',
    };
    const client: LibraryClient = {
      listConversations: () => Promise.resolve([summary()]),
      ...readerMethods(),
      readConversation: () => {
        reads += 1;
        if (reads === 1) return Promise.resolve(detail('Hello world'));
        return new Promise((resolve) => {
          pending.push(resolve);
        });
      },
      saveExcerpt: (input) => {
        bridge.signal();
        return Promise.resolve({
          ...saved,
          exactText: input.exactText,
          ...(input.messageId !== undefined ? { messageId: input.messageId } : {}),
        });
      },
    };

    render(
      <LibraryApp client={client} now={now} openUrl={openUrl} watchArchive={bridge.watchArchive} />,
    );
    await user.click(await screen.findByRole('option', { name: /Alpha/ }));
    const text = await within(reader()).findByText('Hello world');
    bridge.signal();
    await act(async () => {
      await Promise.resolve();
    });
    expect(pending).toHaveLength(1);
    expect(within(reader()).queryByText('Loading messages.')).toBeNull();

    const node = text.firstChild;
    if (!(node instanceof Text)) throw new Error('expected a text node');
    const range = document.createRange();
    range.setStart(node, 0);
    range.setEnd(node, 5);
    const selection = document.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
    await user.click(await within(reader()).findByRole('button', { name: 'Save selected text' }));
    selection?.removeAllRanges();
    await user.click(within(reader()).getByRole('button', { name: 'Save' }));

    expect(within(reader()).getByText('Hello')).toBeTruthy();
    const earlier = pending[0];
    if (!earlier) throw new Error('expected the earlier reread');
    await act(async () => {
      earlier(detail('Hello world'));
      await Promise.resolve();
    });
    expect(within(reader()).getByText('Hello')).toBeTruthy();
    expect(within(reader()).queryByText('Loading messages.')).toBeNull();

    const trailing = pending[1];
    if (!trailing) throw new Error('expected the trailing reread');
    await act(async () => {
      trailing(detail('Hello world', [saved]));
      await Promise.resolve();
    });
    expect(within(reader()).getByText('Hello')).toBeTruthy();
  });
});
