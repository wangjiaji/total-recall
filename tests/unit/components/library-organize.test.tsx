// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { LibraryApp } from '../../../src/components/library/LibraryApp.tsx';
import {
  LibraryOrganizeError,
  type LibraryClient,
  type LibraryConversationDetail,
  type LibraryConversationSummary,
  type LibraryProjectView,
  type LibrarySavedItemView,
  type LibraryTagView,
} from '../../../src/features/library/library-sections.ts';

const now = (): number => Date.parse('2026-10-24T12:00:00.000Z');

function summary(overrides: Partial<LibraryConversationSummary> = {}): LibraryConversationSummary {
  const row: LibraryConversationSummary = {
    id: 'conversation-1',
    title: 'Alpha',
    sourceProvider: 'chatgpt',
    lastCapturedAt: '2026-10-24T08:00:00.000Z',
    messageCount: 1,
    pinned: false,
    archived: false,
    tags: [],
  };
  if (overrides.projectId !== undefined) row.projectId = overrides.projectId;
  if (overrides.projectName !== undefined) row.projectName = overrides.projectName;
  return { ...row, ...overrides, tags: overrides.tags ?? row.tags };
}

function detail(text = 'Hello world'): LibraryConversationDetail {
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
    savedItems: [],
  };
}

function client(overrides: Partial<LibraryClient> = {}): LibraryClient {
  return {
    listConversations: () => Promise.resolve([summary()]),
    listProjects: () => Promise.resolve([]),
    listTags: () => Promise.resolve([]),
    readConversation: () => Promise.resolve(detail()),
    renameConversation: (_id, title) => Promise.resolve({ title }),
    createProject: (input) => Promise.resolve({ id: 'project-new', name: input.name.trim() }),
    updateProject: (id, input) => Promise.resolve({ id, name: input.name.trim() }),
    deleteProject: () => Promise.resolve(),
    createTag: (name) => Promise.resolve({ id: 'tag-new', name: name.trim() }),
    renameTag: (id, name) => Promise.resolve({ id, name: name.trim() }),
    deleteTag: () => Promise.resolve(),
    setPinned: (_id, pinned) => Promise.resolve({ pinned }),
    setArchived: (_id, archived) => Promise.resolve({ archived }),
    setConversationProject: (_id, projectId) =>
      Promise.resolve(projectId === undefined ? {} : { projectId }),
    assignTag: (_id, name) => Promise.resolve({ id: 'tag-new', name: name.trim() }),
    removeTag: () => Promise.resolve(),
    saveMessage: (input) =>
      Promise.resolve({
        id: 'saved-1',
        kind: 'message',
        exactText: 'Hello world',
        createdAt: '2026-10-24T10:00:00.000Z',
        messageId: input.messageId,
      }),
    saveExcerpt: (input) =>
      Promise.resolve({
        id: 'saved-2',
        kind: 'excerpt',
        exactText: input.exactText,
        createdAt: '2026-10-24T10:00:00.000Z',
        ...(input.messageId !== undefined ? { messageId: input.messageId } : {}),
      }),
    deleteSavedItem: () => Promise.resolve(),
    loadSearchCorpus: () => Promise.resolve([]),
    trashConversation: () => Promise.resolve({ trashedAt: '2026-10-24T09:00:00.000Z' }),
    restoreConversation: () => Promise.resolve(),
    deleteConversationForever: () => Promise.resolve(),
    ...overrides,
  };
}

function reader(): HTMLElement {
  return screen.getByRole('region', { name: 'Reader' });
}

describe('library organization', () => {
  it('moves a chat to Trash, restores it, and deletes it permanently', async () => {
    const user = userEvent.setup();
    const calls: string[] = [];
    render(
      <LibraryApp
        client={client({
          listConversations: () =>
            Promise.resolve([
              summary({ id: 'library', title: 'Alpha' }),
              summary({ id: 'trashed', title: 'Beta', trashedAt: '2026-10-24T08:00:00.000Z' }),
            ]),
          trashConversation: (id) => {
            calls.push(`trash:${id}`);
            return Promise.resolve({ trashedAt: '2026-10-24T09:00:00.000Z' });
          },
          restoreConversation: (id) => {
            calls.push(`restore:${id}`);
            return Promise.resolve();
          },
          deleteConversationForever: (id) => {
            calls.push(`delete:${id}`);
            return Promise.resolve();
          },
          loadSearchCorpus: () => {
            calls.push('search');
            return Promise.resolve([]);
          },
        })}
        now={now}
        openUrl={() => Promise.resolve()}
      />,
    );

    expect(await screen.findByRole('option', { name: /Alpha/ })).toBeTruthy();
    expect(screen.queryByRole('option', { name: /Beta/ })).toBeNull();
    await user.click(screen.getByRole('option', { name: /Alpha/ }));
    await user.click(await within(reader()).findByRole('button', { name: 'Delete' }));
    expect(
      within(reader()).getByText(
        'Move this chat to Trash? Capture leaves it alone until you restore it.',
      ),
    ).toBeTruthy();
    expect(screen.getByRole('option', { name: /Alpha/ })).toBeTruthy();
    await user.click(within(reader()).getByRole('button', { name: 'Confirm delete' }));
    await waitFor(() => {
      expect(calls).toContain('trash:library');
    });
    expect(screen.queryByRole('option', { name: /Alpha/ })).toBeNull();
    expect(within(reader()).getByText('Select a conversation.')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Trash' }));
    expect(await screen.findByRole('option', { name: /Beta/ })).toBeTruthy();
    await user.click(screen.getByRole('option', { name: /Beta/ }));
    await user.click(await within(reader()).findByRole('button', { name: 'Restore' }));
    await waitFor(() => {
      expect(calls).toContain('restore:trashed');
    });
    expect(screen.queryByRole('option', { name: /Beta/ })).toBeNull();
    expect(within(reader()).getByText('Select a conversation.')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'All conversations' }));
    await user.click(await screen.findByRole('option', { name: /Beta/ }));
    await user.click(within(reader()).getByRole('button', { name: 'Delete' }));
    await user.click(within(reader()).getByRole('button', { name: 'Confirm delete' }));
    await user.click(screen.getByRole('button', { name: 'Trash' }));
    await user.click(await screen.findByRole('option', { name: /Beta/ }));
    await user.click(within(reader()).getByRole('button', { name: 'Delete permanently' }));
    expect(
      within(reader()).getByText(
        'Delete this chat permanently? Its messages, saved excerpts, and attachments are removed.',
      ),
    ).toBeTruthy();
    expect(screen.getByRole('option', { name: /Beta/ })).toBeTruthy();
    await user.click(within(reader()).getByRole('button', { name: 'Confirm delete' }));
    await waitFor(() => {
      expect(calls).toContain('delete:trashed');
    });
    expect(screen.queryByRole('option', { name: /Beta/ })).toBeNull();
    expect(within(reader()).getByText('Select a conversation.')).toBeTruthy();
    expect(calls.filter((call) => call === 'search').length).toBeGreaterThanOrEqual(3);
  });

  it('clears the reader when Projects or Tags is opened', async () => {
    const user = userEvent.setup();
    render(<LibraryApp client={client()} now={now} openUrl={() => Promise.resolve()} />);
    await user.click(await screen.findByRole('option', { name: /Alpha/ }));
    expect(await within(reader()).findByText('Hello world')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Projects' }));
    expect(within(reader()).getByText('Select a conversation.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Create project' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'All conversations' }));
    await user.click(screen.getByRole('option', { name: /Alpha/ }));
    await user.click(screen.getByRole('button', { name: 'Tags' }));
    expect(within(reader()).getByText('Select a conversation.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Create tag' })).toBeTruthy();
  });

  it('keeps a pin made in Trash after restore', async () => {
    const user = userEvent.setup();
    render(
      <LibraryApp
        client={client({
          listConversations: () =>
            Promise.resolve([
              summary({ id: 'trashed', title: 'Beta', trashedAt: '2026-10-24T08:00:00.000Z' }),
            ]),
        })}
        now={now}
        openUrl={() => Promise.resolve()}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Trash' }));
    await user.click(await screen.findByRole('option', { name: /Beta/ }));
    await user.click(within(reader()).getByRole('button', { name: 'Pin' }));
    expect(await within(reader()).findByRole('button', { name: 'Unpin' })).toBeTruthy();
    await user.click(within(reader()).getByRole('button', { name: 'Restore' }));
    expect(await within(reader()).findByText('Select a conversation.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'All conversations' }));
    await user.click(await screen.findByRole('option', { name: /Beta/ }));
    expect(within(reader()).getByRole('button', { name: 'Unpin' })).toBeTruthy();
    expect(screen.getByRole('option', { name: /Beta/ }).textContent).toContain('Pinned');
  });

  it('keeps a trashed chat listed when permanent delete is rejected', async () => {
    const user = userEvent.setup();
    render(
      <LibraryApp
        client={client({
          listConversations: () =>
            Promise.resolve([
              summary({ id: 'trashed', title: 'Beta', trashedAt: '2026-10-24T08:00:00.000Z' }),
            ]),
          deleteConversationForever: () =>
            Promise.reject(new LibraryOrganizeError('conversation-not-in-trash')),
        })}
        now={now}
        openUrl={() => Promise.resolve()}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Trash' }));
    await user.click(await screen.findByRole('option', { name: /Beta/ }));
    await user.click(within(reader()).getByRole('button', { name: 'Delete permanently' }));
    await user.click(within(reader()).getByRole('button', { name: 'Confirm delete' }));
    expect(await within(reader()).findByRole('alert')).toHaveProperty(
      'textContent',
      'This conversation is no longer in Trash.',
    );
    expect(screen.getByRole('option', { name: /Beta/ })).toBeTruthy();
    expect(within(reader()).getByText('Beta')).toBeTruthy();
  });

  it('does not open Delete while another organize action is in flight', async () => {
    const user = userEvent.setup();
    let resolvePin: (value: { pinned: boolean }) => void = () => {};
    render(
      <LibraryApp
        client={client({
          setPinned: () =>
            new Promise((resolve) => {
              resolvePin = resolve;
            }),
        })}
        now={now}
        openUrl={() => Promise.resolve()}
      />,
    );
    await user.click(await screen.findByRole('option', { name: /Alpha/ }));
    await user.click(await within(reader()).findByRole('button', { name: 'Pin' }));

    expect(within(reader()).getByRole('button', { name: 'Delete' }).hasAttribute('disabled')).toBe(
      true,
    );
    resolvePin({ pinned: true });
    await waitFor(() => {
      expect(
        within(reader()).getByRole('button', { name: 'Delete' }).hasAttribute('disabled'),
      ).toBe(false);
    });
  });

  it('updates pin and archive only after the write resolves', async () => {
    const user = userEvent.setup();
    let resolvePin: (value: { pinned: boolean }) => void = () => {};
    let resolveArchive: (value: { archived: boolean }) => void = () => {};
    render(
      <LibraryApp
        client={client({
          setPinned: () =>
            new Promise((resolve) => {
              resolvePin = resolve;
            }),
          setArchived: () =>
            new Promise((resolve) => {
              resolveArchive = resolve;
            }),
        })}
        now={now}
        openUrl={() => Promise.resolve()}
      />,
    );
    await user.click(await screen.findByRole('option', { name: /Alpha/ }));
    await user.click(await within(reader()).findByRole('button', { name: 'Pin' }));

    expect(within(reader()).getByRole('button', { name: 'Pin' })).toBeTruthy();
    expect(screen.getByRole('option', { name: /Alpha/ }).textContent).not.toContain('Pinned');

    await act(async () => {
      resolvePin({ pinned: true });
      await Promise.resolve();
    });

    expect(await within(reader()).findByRole('button', { name: 'Unpin' })).toBeTruthy();
    expect(screen.getByRole('option', { name: /Alpha/ }).textContent).toContain('Pinned');

    await user.click(within(reader()).getByRole('button', { name: 'Archive' }));
    expect(within(reader()).getByRole('button', { name: 'Archive' })).toBeTruthy();
    expect(screen.getByRole('option', { name: /Alpha/ }).textContent).not.toContain('Archived');

    await act(async () => {
      resolveArchive({ archived: true });
      await Promise.resolve();
    });

    expect(await within(reader()).findByRole('button', { name: 'Unarchive' })).toBeTruthy();
    expect(screen.getByRole('option', { name: /Alpha/ }).textContent).toContain('Archived');
  });

  it('leaves the pin label unchanged when the write fails', async () => {
    const user = userEvent.setup();
    render(
      <LibraryApp
        client={client({
          setPinned: () => Promise.reject(new LibraryOrganizeError('project-name-empty')),
        })}
        now={now}
        openUrl={() => Promise.resolve()}
      />,
    );
    await user.click(await screen.findByRole('option', { name: /Alpha/ }));
    await user.click(await within(reader()).findByRole('button', { name: 'Pin' }));

    expect(await within(reader()).findByRole('alert')).toHaveProperty(
      'textContent',
      'Project name is empty.',
    );
    expect(within(reader()).getByRole('button', { name: 'Pin' })).toBeTruthy();
    expect(screen.getByRole('option', { name: /Alpha/ }).textContent).not.toContain('Pinned');
  });

  it('shows the fallback message when a write rejects with a plain error', async () => {
    const user = userEvent.setup();
    render(
      <LibraryApp
        client={client({
          setPinned: () => Promise.reject(new Error('Dexie boom https://secret.example/private')),
        })}
        now={now}
        openUrl={() => Promise.resolve()}
      />,
    );
    await user.click(await screen.findByRole('option', { name: /Alpha/ }));
    await user.click(await within(reader()).findByRole('button', { name: 'Pin' }));

    const alert = await within(reader()).findByRole('alert');
    expect(alert.textContent).toBe('Could not save that change.');
    expect(alert.textContent).not.toContain('secret.example');
    expect(within(reader()).getByRole('button', { name: 'Pin' })).toBeTruthy();
  });

  it('renames a project on the summaries without reloading', async () => {
    const user = userEvent.setup();
    const projects: LibraryProjectView[] = [{ id: 'project-1', name: 'Old' }];
    render(
      <LibraryApp
        client={client({
          listProjects: () => Promise.resolve(projects),
          listConversations: () =>
            Promise.resolve([summary({ projectId: 'project-1', projectName: 'Old' })]),
          updateProject: (id, input) => Promise.resolve({ id, name: input.name.trim() }),
        })}
        now={now}
        openUrl={() => Promise.resolve()}
      />,
    );

    expect((await screen.findByRole('option', { name: /Alpha/ })).textContent).toContain('Old');
    await user.click(screen.getByRole('button', { name: 'Projects' }));
    await user.click(screen.getByRole('button', { name: 'Rename project Old' }));
    const rename = screen.getByRole('textbox', { name: 'New name for project Old' });
    expect(rename).toHaveProperty('value', 'Old');
    await user.clear(rename);
    await user.type(rename, 'New');
    await user.click(screen.getByRole('button', { name: 'Save project' }));
    await user.click(screen.getByRole('button', { name: 'All conversations' }));

    const option = screen.getByRole('option', { name: /Alpha/ });
    expect(option.textContent).toContain('New');
    expect(option.textContent).not.toContain('Old');
  });

  it('creates a project and deletes it after confirmation', async () => {
    const user = userEvent.setup();
    render(<LibraryApp client={client()} now={now} openUrl={() => Promise.resolve()} />);
    await user.click(await screen.findByRole('button', { name: 'Projects' }));
    await user.type(screen.getByRole('textbox', { name: 'Project name' }), 'Phase 1');
    await user.click(screen.getByRole('button', { name: 'Create project' }));

    expect(await screen.findByRole('button', { name: 'Phase 1' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Delete project Phase 1' }));
    expect(
      screen.getByText(
        'Delete this project? Its conversations stay in the library with no project.',
      ),
    ).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Confirm delete' }));

    expect(screen.queryByRole('button', { name: 'Phase 1' })).toBeNull();
    expect(screen.getByText('No projects yet.')).toBeTruthy();
    expect(document.activeElement).not.toBe(document.body);
  });

  it('names each panel row action after its project or tag', async () => {
    const user = userEvent.setup();
    render(
      <LibraryApp
        client={client({
          listProjects: () =>
            Promise.resolve([
              { id: 'project-1', name: 'Alpha project' },
              { id: 'project-2', name: 'Beta project' },
            ]),
          listTags: () =>
            Promise.resolve([
              { id: 'tag-1', name: 'One' },
              { id: 'tag-2', name: 'Two' },
            ]),
        })}
        now={now}
        openUrl={() => Promise.resolve()}
      />,
    );
    await user.click(await screen.findByRole('button', { name: 'Projects' }));
    expect(screen.getByRole('button', { name: 'Rename project Alpha project' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Delete project Beta project' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Tags' }));
    expect(screen.getByRole('button', { name: 'Rename tag One' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Delete tag Two' })).toBeTruthy();
  });

  it('moves focus to the back button on drill-in and to the list column on return', async () => {
    const user = userEvent.setup();
    render(
      <LibraryApp
        client={client({
          listProjects: () => Promise.resolve([{ id: 'project-1', name: 'Phase 1' }]),
        })}
        now={now}
        openUrl={() => Promise.resolve()}
      />,
    );
    await user.click(await screen.findByRole('button', { name: 'Projects' }));
    await user.click(screen.getByRole('button', { name: 'Phase 1' }));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'All projects' }));

    await user.click(screen.getByRole('button', { name: 'All projects' }));
    const create = screen.getByRole('button', { name: 'Create project' });
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.contains(create)).toBe(true);
  });

  it('returns to the project panel and clears the reader when the open project is deleted', async () => {
    const user = userEvent.setup();
    render(
      <LibraryApp
        client={client({
          listProjects: () => Promise.resolve([{ id: 'project-1', name: 'Phase 1' }]),
          listConversations: () =>
            Promise.resolve([summary({ projectId: 'project-1', projectName: 'Phase 1' })]),
        })}
        now={now}
        openUrl={() => Promise.resolve()}
      />,
    );
    await user.click(await screen.findByRole('button', { name: 'Projects' }));
    await user.click(screen.getByRole('button', { name: 'Phase 1' }));
    await user.click(await screen.findByRole('option', { name: /Alpha/ }));
    expect(await within(reader()).findByText('Hello world')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Delete project' }));
    await user.click(screen.getByRole('button', { name: 'Confirm delete' }));

    expect(within(reader()).getByText('Select a conversation.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'All projects' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Create project' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Phase 1' })).toBeNull();
  });

  it('clears the reader and keeps the filtered list when assign leaves the project', async () => {
    const user = userEvent.setup();
    const projects: LibraryProjectView[] = [
      { id: 'project-a', name: 'Alpha project' },
      { id: 'project-b', name: 'Beta project' },
    ];
    render(
      <LibraryApp
        client={client({
          listProjects: () => Promise.resolve(projects),
          listConversations: () =>
            Promise.resolve([
              summary({ projectId: 'project-a', projectName: 'Alpha project', title: 'Alpha' }),
            ]),
          setConversationProject: () => Promise.resolve({ projectId: 'project-b' }),
        })}
        now={now}
        openUrl={() => Promise.resolve()}
      />,
    );
    await user.click(await screen.findByRole('button', { name: 'Projects' }));
    await user.click(screen.getByRole('button', { name: 'Alpha project' }));
    const projectList = await screen.findByRole('listbox', { name: 'Conversations' });
    await user.click(within(projectList).getByRole('option', { name: /Alpha/ }));
    expect(await within(reader()).findByText('Hello world')).toBeTruthy();

    await user.selectOptions(
      within(reader()).getByRole('combobox', { name: 'Project' }),
      'project-b',
    );

    expect(within(reader()).getByText('Select a conversation.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'All projects' })).toBeTruthy();
    expect(screen.getByText('No conversations in this project.')).toBeTruthy();
    expect(screen.queryByRole('listbox', { name: 'Conversations' })).toBeNull();
  });

  it('shows the assigned project name from the loaded project list', async () => {
    const user = userEvent.setup();
    render(
      <LibraryApp
        client={client({
          listProjects: () => Promise.resolve([{ id: 'project-b', name: 'Beta project' }]),
        })}
        now={now}
        openUrl={() => Promise.resolve()}
      />,
    );
    await user.click(await screen.findByRole('option', { name: /Alpha/ }));
    await user.selectOptions(
      await within(reader()).findByRole('combobox', { name: 'Project' }),
      'project-b',
    );

    expect(screen.getByRole('option', { name: /Alpha/ }).textContent).toContain('Beta project');
    await user.selectOptions(within(reader()).getByRole('combobox', { name: 'Project' }), '');
    expect(screen.getByRole('option', { name: /Alpha/ }).textContent).not.toContain('Beta project');
  });

  it('removes a tag and clears the reader while the tag filter stays open', async () => {
    const user = userEvent.setup();
    const tags: LibraryTagView[] = [{ id: 'tag-1', name: 'Topic' }];
    render(
      <LibraryApp
        client={client({
          listTags: () => Promise.resolve(tags),
          listConversations: () =>
            Promise.resolve([summary({ tags: [{ id: 'tag-1', name: 'Topic' }] })]),
        })}
        now={now}
        openUrl={() => Promise.resolve()}
      />,
    );
    await user.click(await screen.findByRole('button', { name: 'Tags' }));
    await user.click(screen.getByRole('button', { name: 'Topic' }));
    await user.click(await screen.findByRole('option', { name: /Alpha/ }));
    await user.click(await within(reader()).findByRole('button', { name: 'Remove Topic' }));

    expect(within(reader()).getByText('Select a conversation.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'All tags' })).toBeTruthy();
    expect(screen.queryByRole('option', { name: /Alpha/ })).toBeNull();
  });

  it('shows a saved message as text and focuses its source', async () => {
    const user = userEvent.setup();
    render(
      <LibraryApp
        client={client({
          saveMessage: (input) =>
            Promise.resolve({
              id: 'saved-1',
              kind: 'message',
              exactText: 'Stored <b>text</b>',
              createdAt: '2026-10-24T10:00:00.000Z',
              messageId: input.messageId,
              userNote: 'my note',
            }),
        })}
        now={now}
        openUrl={() => Promise.resolve()}
      />,
    );
    await user.click(await screen.findByRole('option', { name: /Alpha/ }));
    await user.click(await within(reader()).findByRole('button', { name: 'Save message' }));
    expect(within(reader()).getAllByText('Hello world')).toHaveLength(2);
    await user.click(within(reader()).getByRole('button', { name: 'Save' }));

    expect(await within(reader()).findByText('Stored <b>text</b>')).toBeTruthy();
    expect(within(reader()).getByText('my note')).toBeTruthy();
    expect(within(reader()).queryByRole('textbox', { name: 'Note' })).toBeNull();
    await user.click(within(reader()).getByRole('button', { name: 'Show source' }));
    expect(document.activeElement?.id).toBe('library-message-message-1');
  });

  it('lists every saved kind and shows a source button only for a loaded message', async () => {
    const user = userEvent.setup();
    const savedItems: LibrarySavedItemView[] = [
      {
        id: 'saved-a',
        kind: 'excerpt',
        exactText: 'Loaded excerpt',
        createdAt: '2026-10-24T09:00:00.000Z',
        messageId: 'message-1',
      },
      {
        id: 'saved-b',
        kind: 'excerpt',
        exactText: 'Unanchored excerpt',
        createdAt: '2026-10-24T09:01:00.000Z',
      },
      {
        id: 'saved-c',
        kind: 'message',
        exactText: 'Gone message',
        createdAt: '2026-10-24T09:02:00.000Z',
        messageId: 'message-gone',
      },
      {
        id: 'saved-d',
        kind: 'note',
        exactText: 'Restored note',
        createdAt: '2026-10-24T09:03:00.000Z',
      },
    ];
    render(
      <LibraryApp
        client={client({ readConversation: () => Promise.resolve({ ...detail(), savedItems }) })}
        now={now}
        openUrl={() => Promise.resolve()}
      />,
    );
    await user.click(await screen.findByRole('option', { name: /Alpha/ }));

    for (const text of ['Loaded excerpt', 'Unanchored excerpt', 'Gone message', 'Restored note']) {
      expect(await within(reader()).findByText(text)).toBeTruthy();
    }
    expect(within(reader()).getAllByRole('button', { name: 'Show source' })).toHaveLength(1);
    const loaded = within(reader()).getByText('Loaded excerpt').closest('li');
    if (!loaded) throw new Error('expected the saved row');
    expect(within(loaded).getByRole('button', { name: 'Show source' })).toBeTruthy();
  });

  it('deletes a saved item only after the inline confirm resolves', async () => {
    const user = userEvent.setup();
    let resolveDelete: () => void = () => {};
    const deleted: string[] = [];
    render(
      <LibraryApp
        client={client({
          readConversation: () =>
            Promise.resolve({
              ...detail(),
              savedItems: [
                {
                  id: 'saved-a',
                  kind: 'excerpt',
                  exactText: 'Keep me?',
                  createdAt: '2026-10-24T09:00:00.000Z',
                },
              ],
            }),
          deleteSavedItem: (id) =>
            new Promise((resolve) => {
              deleted.push(id);
              resolveDelete = resolve;
            }),
        })}
        now={now}
        openUrl={() => Promise.resolve()}
      />,
    );
    await user.click(await screen.findByRole('option', { name: /Alpha/ }));
    await user.click(
      await within(reader()).findByRole('button', { name: 'Delete saved item Keep me?' }),
    );
    expect(deleted).toEqual([]);
    await user.click(within(reader()).getByRole('button', { name: 'Confirm delete Keep me?' }));
    expect(deleted).toEqual(['saved-a']);
    expect(
      within(reader())
        .getByRole('button', { name: 'Cancel delete Keep me?' })
        .hasAttribute('disabled'),
    ).toBe(true);
    expect(within(reader()).getByText('Keep me?')).toBeTruthy();

    await act(async () => {
      resolveDelete();
      await Promise.resolve();
    });

    expect(within(reader()).queryByText('Keep me?')).toBeNull();
  });

  it('keeps a newer pending form open when an earlier save resolves', async () => {
    const user = userEvent.setup();
    let resolveSave: (value: LibrarySavedItemView) => void = () => {};
    render(
      <LibraryApp
        client={client({
          readConversation: () =>
            Promise.resolve({
              id: 'conversation-1',
              savedItems: [],
              messages: [
                {
                  id: 'message-1',
                  sequence: 0,
                  role: 'user',
                  isPartial: false,
                  content: [{ type: 'text', text: 'First message' }],
                },
                {
                  id: 'message-2',
                  sequence: 1,
                  role: 'assistant',
                  isPartial: false,
                  content: [{ type: 'text', text: 'Second message' }],
                },
              ],
            }),
          saveMessage: () =>
            new Promise((resolve) => {
              resolveSave = resolve;
            }),
        })}
        now={now}
        openUrl={() => Promise.resolve()}
      />,
    );
    await user.click(await screen.findByRole('option', { name: /Alpha/ }));
    const saveButtons = await within(reader()).findAllByRole('button', { name: 'Save message' });
    const [first, second] = saveButtons;
    if (!first || !second) throw new Error('expected two save buttons');
    await user.click(first);
    await user.click(within(reader()).getByRole('button', { name: 'Save' }));
    await user.click(second);
    expect(within(reader()).getAllByText('Second message')).toHaveLength(2);

    await act(async () => {
      resolveSave({
        id: 'saved-1',
        kind: 'message',
        exactText: 'First message',
        createdAt: '2026-10-24T10:00:00.000Z',
        messageId: 'message-1',
      });
      await Promise.resolve();
    });

    expect(within(reader()).getByRole('textbox', { name: 'Note' })).toBeTruthy();
    expect(within(reader()).getAllByText('Second message')).toHaveLength(2);
  });

  it('keeps the snapshotted selection after the note field takes focus', async () => {
    const user = userEvent.setup();
    let saved: {
      exactText: string;
      messageId?: string;
      startOffset?: number;
      endOffset?: number;
      userNote?: string;
    } | null = null;
    render(
      <LibraryApp
        client={client({
          saveExcerpt: (input) => {
            saved = input;
            const item: LibrarySavedItemView = {
              id: 'saved-2',
              kind: 'excerpt',
              exactText: input.exactText,
              createdAt: '2026-10-24T10:00:00.000Z',
              ...(input.messageId !== undefined ? { messageId: input.messageId } : {}),
            };
            return Promise.resolve(item);
          },
        })}
        now={now}
        openUrl={() => Promise.resolve()}
      />,
    );
    await user.click(await screen.findByRole('option', { name: /Alpha/ }));
    const text = await within(reader()).findByText('Hello world');
    const node = text.firstChild;
    if (!(node instanceof Text)) throw new Error('expected a text node');
    const range = document.createRange();
    range.setStart(node, 0);
    range.setEnd(node, 5);
    const selection = document.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));

    const saveSelection = await within(reader()).findByRole('button', {
      name: 'Save selected text',
    });
    expect(saveSelection.hasAttribute('disabled')).toBe(false);
    const mouseDown = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    saveSelection.dispatchEvent(mouseDown);
    expect(mouseDown.defaultPrevented).toBe(true);
    expect(document.getSelection()?.isCollapsed).toBe(false);
    await user.click(saveSelection);
    selection?.removeAllRanges();

    const note = within(reader()).getByRole('textbox', { name: 'Note' });
    expect(document.activeElement).toBe(note);
    expect(within(reader()).getByText('Hello')).toBeTruthy();
    await user.type(note, 'kept');
    await user.click(within(reader()).getByRole('button', { name: 'Save' }));
    expect(saved).toEqual({
      conversationId: 'conversation-1',
      exactText: 'Hello',
      messageId: 'message-1',
      startOffset: 0,
      endOffset: 5,
      userNote: 'kept',
    });
  });

  it('creates a tag and deletes it after confirmation', async () => {
    const user = userEvent.setup();
    render(<LibraryApp client={client()} now={now} openUrl={() => Promise.resolve()} />);
    await user.click(await screen.findByRole('button', { name: 'Tags' }));
    await user.type(screen.getByRole('textbox', { name: 'Tag name' }), 'Topic');
    await user.click(screen.getByRole('button', { name: 'Create tag' }));

    expect(await screen.findByRole('button', { name: 'Topic' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Delete tag Topic' }));
    expect(
      screen.getByText('Delete this tag? It will be removed from every conversation.'),
    ).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Confirm delete' }));

    expect(screen.queryByRole('button', { name: 'Topic' })).toBeNull();
    expect(screen.getByText('No tags yet.')).toBeTruthy();
  });

  it('renames a tag on the summaries without reloading', async () => {
    const user = userEvent.setup();
    render(
      <LibraryApp
        client={client({
          listTags: () => Promise.resolve([{ id: 'tag-1', name: 'Topic' }]),
          listConversations: () =>
            Promise.resolve([summary({ tags: [{ id: 'tag-1', name: 'Topic' }] })]),
        })}
        now={now}
        openUrl={() => Promise.resolve()}
      />,
    );

    expect((await screen.findByRole('option', { name: /Alpha/ })).textContent).toContain('Topic');
    await user.click(screen.getByRole('button', { name: 'Tags' }));
    await user.click(screen.getByRole('button', { name: 'Rename tag Topic' }));
    const rename = screen.getByRole('textbox', { name: 'New name for tag Topic' });
    expect(rename).toHaveProperty('value', 'Topic');
    await user.clear(rename);
    await user.type(rename, 'Fresh');
    await user.click(screen.getByRole('button', { name: 'Save tag' }));
    await user.click(screen.getByRole('button', { name: 'All conversations' }));

    const option = screen.getByRole('option', { name: /Alpha/ });
    expect(option.textContent).toContain('Fresh');
    expect(option.textContent).not.toContain('Topic');
  });

  it('returns to the tag panel and clears the reader when the open tag is deleted', async () => {
    const user = userEvent.setup();
    render(
      <LibraryApp
        client={client({
          listTags: () => Promise.resolve([{ id: 'tag-1', name: 'Topic' }]),
          listConversations: () =>
            Promise.resolve([summary({ tags: [{ id: 'tag-1', name: 'Topic' }] })]),
        })}
        now={now}
        openUrl={() => Promise.resolve()}
      />,
    );
    await user.click(await screen.findByRole('button', { name: 'Tags' }));
    await user.click(screen.getByRole('button', { name: 'Topic' }));
    await user.click(await screen.findByRole('option', { name: /Alpha/ }));
    expect(await within(reader()).findByText('Hello world')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Delete tag' }));
    await user.click(screen.getByRole('button', { name: 'Confirm delete' }));

    expect(within(reader()).getByText('Select a conversation.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'All tags' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Create tag' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Topic' })).toBeNull();
  });

  it('assigns a tag from the reader without reloading the tag list', async () => {
    const user = userEvent.setup();
    let listed = 0;
    render(
      <LibraryApp
        client={client({
          listTags: () => {
            listed += 1;
            return listed === 1 ? Promise.resolve([]) : Promise.reject(new Error('list failed'));
          },
        })}
        now={now}
        openUrl={() => Promise.resolve()}
      />,
    );
    await user.click(await screen.findByRole('option', { name: /Alpha/ }));
    await user.type(within(reader()).getByRole('textbox', { name: 'Add tag' }), 'Topic');
    await user.click(within(reader()).getByRole('button', { name: 'Add tag' }));

    expect((await screen.findByRole('option', { name: /Alpha/ })).textContent).toContain('Topic');
    expect(within(reader()).queryByRole('alert')).toBeNull();
    expect(listed).toBe(1);
  });

  it('shows the load error when projects or tags fail to load', async () => {
    for (const failing of ['listProjects', 'listTags'] as const) {
      const view = render(
        <LibraryApp
          client={client({ [failing]: () => Promise.reject(new Error('unavailable')) })}
          now={now}
          openUrl={() => Promise.resolve()}
        />,
      );
      expect((await screen.findByRole('alert')).textContent).toBe('Could not load the library.');
      expect(screen.queryByRole('option', { name: /Alpha/ })).toBeNull();
      view.unmount();
    }
  });

  it('keeps a created tag when a later tag-list read would fail', async () => {
    const user = userEvent.setup();
    let listed = 0;
    render(
      <LibraryApp
        client={client({
          listTags: () => {
            listed += 1;
            return listed === 1 ? Promise.resolve([]) : Promise.reject(new Error('list failed'));
          },
        })}
        now={now}
        openUrl={() => Promise.resolve()}
      />,
    );
    await user.click(await screen.findByRole('button', { name: 'Tags' }));
    await user.type(screen.getByRole('textbox', { name: 'Tag name' }), 'Topic');
    await user.click(screen.getByRole('button', { name: 'Create tag' }));

    expect(await screen.findByRole('button', { name: 'Topic' })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('does not carry a note or tag draft onto another conversation', async () => {
    const user = userEvent.setup();
    render(
      <LibraryApp
        client={client({
          listConversations: () =>
            Promise.resolve([
              summary({ id: 'conversation-1', title: 'Alpha' }),
              summary({ id: 'conversation-2', title: 'Beta' }),
            ]),
          readConversation: (id) => Promise.resolve({ ...detail(), id }),
        })}
        now={now}
        openUrl={() => Promise.resolve()}
      />,
    );
    await user.click(await screen.findByRole('option', { name: /Alpha/ }));
    const text = await within(reader()).findByText('Hello world');
    const node = text.firstChild;
    if (!(node instanceof Text)) throw new Error('expected a text node');
    const range = document.createRange();
    range.setStart(node, 0);
    range.setEnd(node, 5);
    document.getSelection()?.removeAllRanges();
    document.getSelection()?.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
    await user.click(await within(reader()).findByRole('button', { name: 'Save selected text' }));
    await user.type(within(reader()).getByRole('textbox', { name: 'Note' }), 'from Alpha');
    await user.type(within(reader()).getByRole('textbox', { name: 'Add tag' }), 'draft');

    await user.click(screen.getByRole('option', { name: /Beta/ }));
    await user.click(await within(reader()).findByRole('button', { name: 'Save message' }));

    expect(within(reader()).getByRole('textbox', { name: 'Note' })).toHaveProperty('value', '');
    expect(within(reader()).getByRole('textbox', { name: 'Add tag' })).toHaveProperty('value', '');
    expect(within(reader()).getAllByText('Hello world').length).toBeGreaterThan(1);
  });
});
