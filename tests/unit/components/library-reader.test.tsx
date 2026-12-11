// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { LibraryApp } from '../../../src/components/library/LibraryApp.tsx';
import {
  LibraryReadError,
  LibraryRenameError,
  type LibraryClient,
  type LibraryConversationDetail,
  type LibraryConversationSummary,
  type LibraryMessageView,
} from '../../../src/features/library/library-sections.ts';

function summary(overrides: Partial<LibraryConversationSummary> = {}): LibraryConversationSummary {
  return {
    id: 'conversation-1',
    title: 'Alpha',
    sourceProvider: 'chatgpt',
    lastCapturedAt: '2026-10-24T08:00:00.000Z',
    messageCount: 2,
    pinned: true,
    archived: true,
    tags: [],
    ...overrides,
  };
}

function message(id: string, text: string): LibraryMessageView {
  return {
    id,
    sequence: 0,
    role: 'user',
    isPartial: false,
    content: [{ type: 'text', text }],
  };
}

function detail(id: string, text: string, sourceUrl?: string): LibraryConversationDetail {
  const value: LibraryConversationDetail = {
    id,
    messages: text === '' ? [] : [message(`${id}-message`, text)],
    savedItems: [],
  };
  if (sourceUrl !== undefined) value.sourceUrl = sourceUrl;
  return value;
}

interface Pending<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
}

function pending<T>(): Pending<T> {
  let resolve: (value: T) => void = () => {};
  let reject: (error: unknown) => void = () => {};
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function reader(): HTMLElement {
  return screen.getByRole('region', { name: 'Reader' });
}

function organizeStubs(): Omit<
  LibraryClient,
  'listConversations' | 'readConversation' | 'renameConversation'
> {
  return {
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

function renderLibrary(
  client: Pick<LibraryClient, 'listConversations' | 'readConversation' | 'renameConversation'> &
    Partial<LibraryClient>,
  openUrl: (url: string) => Promise<void> = () => Promise.resolve(),
) {
  return render(
    <LibraryApp
      client={{ ...organizeStubs(), ...client }}
      now={() => Date.parse('2026-10-24T12:00:00.000Z')}
      openUrl={openUrl}
    />,
  );
}

describe('library reader', () => {
  it('shows the empty reader before a conversation is selected', async () => {
    renderLibrary({
      listConversations: () => Promise.resolve([summary()]),
      readConversation: () => Promise.resolve(detail('conversation-1', '')),
      renameConversation: (_id, title) => Promise.resolve({ title }),
    });

    expect(await screen.findByRole('option', { name: /Alpha/ })).toBeTruthy();
    expect(within(reader()).getByText('Select a conversation.')).toBeTruthy();
  });

  it('keeps the summary visible while messages load', async () => {
    const user = userEvent.setup();
    const read = pending<LibraryConversationDetail>();
    renderLibrary({
      listConversations: () => Promise.resolve([summary({ pinned: true, archived: true })]),
      readConversation: () => read.promise,
      renameConversation: (_id, title) => Promise.resolve({ title }),
    });

    await user.click(await screen.findByRole('option', { name: /Alpha/ }));

    const pane = reader();
    expect(within(pane).getByText('Alpha')).toBeTruthy();
    expect(within(pane).getByText('ChatGPT')).toBeTruthy();
    expect(within(pane).getByText('2 messages')).toBeTruthy();
    expect(within(pane).getByText('Pinned')).toBeTruthy();
    expect(within(pane).getByText('Archived')).toBeTruthy();
    expect(within(pane).getByRole('status').textContent).toBe('Loading messages.');
    expect(within(pane).queryByRole('button', { name: 'Open original' })).toBeNull();

    await act(async () => {
      read.resolve(detail('conversation-1', 'Hello from Alpha', 'https://example.com/c/1'));
      await Promise.resolve();
    });

    expect(await within(pane).findByText('Hello from Alpha')).toBeTruthy();
    expect(within(pane).queryByRole('status')).toBeNull();
  });

  it('ignores a read that resolves after the selection moved on', async () => {
    const user = userEvent.setup();
    const reads: Array<Pending<LibraryConversationDetail> & { id: string }> = [];
    const anchor = document.createElement('button');
    document.body.append(anchor);
    renderLibrary({
      listConversations: () =>
        Promise.resolve([
          summary({ id: 'a', title: 'Alpha' }),
          summary({ id: 'b', title: 'Beta' }),
        ]),
      readConversation: (id) => {
        const request = pending<LibraryConversationDetail>();
        reads.push({ id, ...request });
        return request.promise;
      },
      renameConversation: (_id, title) => Promise.resolve({ title }),
    });

    await user.click(await screen.findByRole('option', { name: /Alpha/ }));
    anchor.focus();
    await user.click(screen.getByRole('option', { name: /Beta/ }));
    const focused = document.activeElement;
    const alphaRead = reads.find((request) => request.id === 'a');
    const betaRead = reads.find((request) => request.id === 'b');
    if (!alphaRead || !betaRead) throw new Error('expected both reads');

    await act(async () => {
      alphaRead.resolve(detail('a', 'Alpha body', 'https://example.com/a'));
      await Promise.resolve();
    });

    expect(within(reader()).queryByText('Alpha body')).toBeNull();
    expect(within(reader()).queryByText('https://example.com/a')).toBeNull();
    expect(within(reader()).queryByRole('button', { name: 'Open original' })).toBeNull();
    expect(within(reader()).getByRole('status').textContent).toBe('Loading messages.');
    expect(document.activeElement).toBe(focused);

    await act(async () => {
      betaRead.resolve(detail('b', 'Beta body'));
      await Promise.resolve();
    });

    expect(await within(reader()).findByText('Beta body')).toBeTruthy();
    expect(within(reader()).queryByText('Alpha body')).toBeNull();
    expect(document.activeElement).toBe(focused);
  });

  it('shows loading when a conversation is selected again after its read was cached', async () => {
    const user = userEvent.setup();
    const reads: Array<Pending<LibraryConversationDetail>> = [];
    renderLibrary({
      listConversations: () => Promise.resolve([summary({ id: 'a', title: 'Alpha' })]),
      readConversation: () => {
        const request = pending<LibraryConversationDetail>();
        reads.push(request);
        return request.promise;
      },
      renameConversation: (_id, title) => Promise.resolve({ title }),
    });

    await user.click(await screen.findByRole('option', { name: /Alpha/ }));
    const first = reads[0];
    if (!first) throw new Error('expected the first read');
    await act(async () => {
      first.resolve(detail('a', 'Alpha body', 'https://example.com/a'));
      await Promise.resolve();
    });
    expect(await within(reader()).findByText('Alpha body')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Projects' }));
    expect(within(reader()).getByText('Select a conversation.')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'All conversations' }));
    await user.click(screen.getByRole('option', { name: /Alpha/ }));

    expect(within(reader()).queryByText('Alpha body')).toBeNull();
    expect(within(reader()).queryByText('https://example.com/a')).toBeNull();
    expect(within(reader()).queryByRole('button', { name: 'Open original' })).toBeNull();
    expect(within(reader()).getByRole('status').textContent).toBe('Loading messages.');
    expect(within(reader()).getByText('Alpha')).toBeTruthy();

    const second = reads[1];
    if (!second) throw new Error('expected a new read');
    await act(async () => {
      second.resolve(detail('a', 'Alpha again', 'https://example.com/a'));
      await Promise.resolve();
    });
    expect(await within(reader()).findByText('Alpha again')).toBeTruthy();
  });

  it('shows loading instead of a previous read error when the conversation is selected again', async () => {
    const user = userEvent.setup();
    const reads: Array<Pending<LibraryConversationDetail>> = [];
    let attempt = 0;
    renderLibrary({
      listConversations: () => Promise.resolve([summary({ id: 'a', title: 'Alpha' })]),
      readConversation: () => {
        attempt += 1;
        if (attempt === 1) {
          return Promise.reject(new LibraryReadError('conversation-unavailable'));
        }
        const request = pending<LibraryConversationDetail>();
        reads.push(request);
        return request.promise;
      },
      renameConversation: (_id, title) => Promise.resolve({ title }),
    });

    await user.click(await screen.findByRole('option', { name: /Alpha/ }));
    expect((await within(reader()).findByRole('alert')).textContent).toBe(
      'Could not load this conversation.',
    );

    await user.click(screen.getByRole('button', { name: 'Projects' }));
    await user.click(screen.getByRole('button', { name: 'All conversations' }));
    await user.click(screen.getByRole('option', { name: /Alpha/ }));

    expect(within(reader()).queryByRole('alert')).toBeNull();
    expect(within(reader()).queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(within(reader()).getByRole('status').textContent).toBe('Loading messages.');

    const next = reads[0];
    if (!next) throw new Error('expected a new read');
    await act(async () => {
      next.resolve(detail('a', 'Recovered body'));
      await Promise.resolve();
    });
    expect(await within(reader()).findByText('Recovered body')).toBeTruthy();
  });

  it('shows loading when returning to A before B replaces the cached read', async () => {
    const user = userEvent.setup();
    const reads: Array<Pending<LibraryConversationDetail> & { id: string }> = [];
    renderLibrary({
      listConversations: () =>
        Promise.resolve([
          summary({ id: 'a', title: 'Alpha' }),
          summary({ id: 'b', title: 'Beta' }),
        ]),
      readConversation: (id) => {
        const request = pending<LibraryConversationDetail>();
        reads.push({ id, ...request });
        return request.promise;
      },
      renameConversation: (_id, title) => Promise.resolve({ title }),
    });

    await user.click(await screen.findByRole('option', { name: /Alpha/ }));
    const first = reads[0];
    if (!first) throw new Error('expected Alpha read');
    await act(async () => {
      first.resolve(detail('a', 'Alpha body', 'https://example.com/a'));
      await Promise.resolve();
    });
    expect(await within(reader()).findByText('Alpha body')).toBeTruthy();

    await user.click(screen.getByRole('option', { name: /Beta/ }));
    expect(within(reader()).getByRole('status').textContent).toBe('Loading messages.');

    await user.click(screen.getByRole('option', { name: /Alpha/ }));
    expect(within(reader()).queryByText('Alpha body')).toBeNull();
    expect(within(reader()).queryByText('https://example.com/a')).toBeNull();
    expect(within(reader()).queryByRole('button', { name: 'Open original' })).toBeNull();
    expect(within(reader()).getByRole('status').textContent).toBe('Loading messages.');
    expect(within(reader()).getByText('Alpha')).toBeTruthy();

    const third = reads[2];
    if (!third || third.id !== 'a') throw new Error('expected a fresh Alpha read');
    await act(async () => {
      third.resolve(detail('a', 'Alpha again'));
      await Promise.resolve();
    });
    expect(await within(reader()).findByText('Alpha again')).toBeTruthy();
  });

  it('drops the previous detail and ignores a late read', async () => {
    const user = userEvent.setup();
    const reads: Array<Pending<LibraryConversationDetail> & { id: string }> = [];
    const anchor = document.createElement('button');
    document.body.append(anchor);
    renderLibrary({
      listConversations: () =>
        Promise.resolve([
          summary({ id: 'a', title: 'Alpha' }),
          summary({ id: 'b', title: 'Beta' }),
        ]),
      readConversation: (id) => {
        const request = pending<LibraryConversationDetail>();
        reads.push({ id, ...request });
        return request.promise;
      },
      renameConversation: (_id, title) => Promise.resolve({ title }),
    });

    await user.click(await screen.findByRole('option', { name: /Alpha/ }));
    const alphaRead = reads[0];
    if (!alphaRead) throw new Error('expected Alpha read');
    anchor.focus();
    await act(async () => {
      alphaRead.resolve(detail('a', 'Alpha body', 'https://example.com/a'));
      await Promise.resolve();
    });
    expect(await within(reader()).findByText('Alpha body')).toBeTruthy();
    expect(within(reader()).getByText('https://example.com/a')).toBeTruthy();
    expect(within(reader()).getByRole('button', { name: 'Open original' })).toBeTruthy();
    expect(document.activeElement).toBe(anchor);

    await user.click(screen.getByRole('option', { name: /Beta/ }));
    const focused = document.activeElement;
    const betaRead = reads.at(-1);
    if (!betaRead || betaRead.id !== 'b') throw new Error('expected Beta read');
    expect(within(reader()).queryByText('Alpha body')).toBeNull();
    expect(within(reader()).queryByText('https://example.com/a')).toBeNull();
    expect(within(reader()).queryByRole('button', { name: 'Open original' })).toBeNull();
    expect(within(reader()).getByText('Beta')).toBeTruthy();
    expect(within(reader()).getByRole('status').textContent).toBe('Loading messages.');
    expect(document.activeElement).toBe(focused);

    await act(async () => {
      alphaRead.resolve(detail('a', 'Alpha body', 'https://example.com/a'));
      await Promise.resolve();
    });
    expect(within(reader()).queryByText('Alpha body')).toBeNull();
    expect(within(reader()).queryByRole('button', { name: 'Open original' })).toBeNull();
    expect(document.activeElement).toBe(focused);

    await act(async () => {
      betaRead.resolve(detail('b', 'Beta body'));
      await Promise.resolve();
    });
    expect(await within(reader()).findByText('Beta body')).toBeTruthy();
    expect(within(reader()).queryByText('Alpha body')).toBeNull();
    expect(document.activeElement).toBe(focused);
  });

  it('shows a load failure without the repository text and retries', async () => {
    const user = userEvent.setup();
    const secret = 'https://secret.example/private';
    let fail = true;
    renderLibrary({
      listConversations: () => Promise.resolve([summary()]),
      readConversation: () => {
        if (!fail) return Promise.resolve(detail('conversation-1', 'Recovered body'));
        return Promise.reject(
          Object.assign(new LibraryReadError('conversation-unavailable'), { message: secret }),
        );
      },
      renameConversation: (_id, title) => Promise.resolve({ title }),
    });

    await user.click(await screen.findByRole('option', { name: /Alpha/ }));

    const alert = await within(reader()).findByRole('alert');
    expect(alert.textContent).toBe('Could not load this conversation.');
    expect(within(reader()).getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(within(reader()).getByText('Alpha')).toBeTruthy();
    expect(document.body.textContent).not.toContain(secret);

    fail = false;
    await user.click(within(reader()).getByRole('button', { name: 'Try again' }));

    expect(await within(reader()).findByText('Recovered body')).toBeTruthy();
    expect(within(reader()).queryByRole('alert')).toBeNull();
  });

  it('shows a missing conversation without a retry message from storage', async () => {
    const user = userEvent.setup();
    renderLibrary({
      listConversations: () => Promise.resolve([summary()]),
      readConversation: () => Promise.reject(new LibraryReadError('conversation-missing')),
      renameConversation: (_id, title) => Promise.resolve({ title }),
    });

    await user.click(await screen.findByRole('option', { name: /Alpha/ }));

    expect((await within(reader()).findByRole('alert')).textContent).toBe(
      'This conversation is no longer available.',
    );
  });

  it('shows an empty message list after a successful read', async () => {
    const user = userEvent.setup();
    renderLibrary({
      listConversations: () => Promise.resolve([summary()]),
      readConversation: () => Promise.resolve(detail('conversation-1', '')),
      renameConversation: (_id, title) => Promise.resolve({ title }),
    });

    await user.click(await screen.findByRole('option', { name: /Alpha/ }));

    expect(await within(reader()).findByText('No messages in this conversation.')).toBeTruthy();
  });

  it('shows a canonical source URL as text', async () => {
    const user = userEvent.setup();
    const sourceUrl = 'https://example.com/c/1';
    renderLibrary({
      listConversations: () => Promise.resolve([summary()]),
      readConversation: () => Promise.resolve(detail('conversation-1', 'Hello', sourceUrl)),
      renameConversation: (_id, title) => Promise.resolve({ title }),
    });

    await user.click(await screen.findByRole('option', { name: /Alpha/ }));

    const url = await within(reader()).findByText(sourceUrl);
    expect(url.closest('a')).toBeNull();
  });

  it('discards a title draft on cancel, escape, and selection change', async () => {
    const user = userEvent.setup();
    const renamed: Array<{ id: string; title: string }> = [];
    renderLibrary({
      listConversations: () =>
        Promise.resolve([
          summary({ id: 'a', title: 'Alpha' }),
          summary({ id: 'b', title: 'Beta' }),
        ]),
      readConversation: (id) => Promise.resolve(detail(id, '')),
      renameConversation: (id, title) => {
        renamed.push({ id, title });
        return Promise.resolve({ title });
      },
    });

    await user.click(await screen.findByRole('option', { name: /Alpha/ }));
    await user.click(await within(reader()).findByRole('button', { name: 'Edit title' }));
    const box = within(reader()).getByRole<HTMLInputElement>('textbox', { name: 'Title' });
    expect(document.activeElement).toBe(box);
    expect(box.value).toBe('Alpha');
    await user.type(box, ' draft');
    await user.click(within(reader()).getByRole('button', { name: 'Cancel' }));

    expect(within(reader()).queryByRole('textbox', { name: 'Title' })).toBeNull();
    expect(document.activeElement).toBe(
      within(reader()).getByRole('button', { name: 'Edit title' }),
    );
    expect(renamed).toEqual([]);

    await user.click(within(reader()).getByRole('button', { name: 'Edit title' }));
    await user.type(within(reader()).getByRole('textbox', { name: 'Title' }), ' escape');
    await user.keyboard('{Escape}');

    expect(within(reader()).queryByRole('textbox', { name: 'Title' })).toBeNull();
    expect(document.activeElement).toBe(
      within(reader()).getByRole('button', { name: 'Edit title' }),
    );
    expect(renamed).toEqual([]);

    await user.click(within(reader()).getByRole('button', { name: 'Edit title' }));
    await user.type(within(reader()).getByRole('textbox', { name: 'Title' }), ' switch');
    await user.click(screen.getByRole('option', { name: /Beta/ }));

    expect(within(reader()).queryByRole('textbox', { name: 'Title' })).toBeNull();
    expect(within(reader()).getByText('Beta')).toBeTruthy();
    expect(renamed).toEqual([]);
  });

  it('saves the raw draft from the button or Enter and then shows the returned title', async () => {
    const user = userEvent.setup();
    const save = pending<{ title: string }>();
    const renamed: string[] = [];
    renderLibrary({
      listConversations: () => Promise.resolve([summary({ title: 'Alpha' })]),
      readConversation: () => Promise.resolve(detail('conversation-1', '')),
      renameConversation: (_id, title) => {
        renamed.push(title);
        return save.promise;
      },
    });

    await user.click(await screen.findByRole('option', { name: /Alpha/ }));
    await user.click(await within(reader()).findByRole('button', { name: 'Edit title' }));
    const box = within(reader()).getByRole('textbox', { name: 'Title' });
    await user.clear(box);
    await user.type(box, '  Next title  ');
    const saveButton = within(reader()).getByRole('button', { name: 'Save title' });
    await user.click(saveButton);

    expect(renamed).toEqual(['  Next title  ']);
    expect(within(screen.getByRole('option', { name: /Alpha/ })).getByText('Alpha')).toBeTruthy();
    expect((saveButton as HTMLButtonElement).disabled).toBe(true);
    expect(within(reader()).getByRole('status').textContent).toBe('Saving title.');

    await act(async () => {
      save.resolve({ title: 'Next title' });
      await Promise.resolve();
    });

    expect(await within(reader()).findByText('Next title')).toBeTruthy();
    expect(
      within(screen.getByRole('option', { name: /Next title/ })).getByText('Next title'),
    ).toBeTruthy();
    expect(document.activeElement).toBe(
      within(reader()).getByRole('button', { name: 'Edit title' }),
    );
  });

  it('submits the title draft when Enter is pressed', async () => {
    const user = userEvent.setup();
    const renamed: string[] = [];
    renderLibrary({
      listConversations: () => Promise.resolve([summary({ title: 'Alpha' })]),
      readConversation: () => Promise.resolve(detail('conversation-1', '')),
      renameConversation: (_id, title) => {
        renamed.push(title);
        return Promise.resolve({ title: 'From enter' });
      },
    });

    await user.click(await screen.findByRole('option', { name: /Alpha/ }));
    await user.click(await within(reader()).findByRole('button', { name: 'Edit title' }));
    const box = within(reader()).getByRole('textbox', { name: 'Title' });
    await user.clear(box);
    await user.type(box, 'Typed{Enter}');

    expect(renamed).toEqual(['Typed']);
    expect(await within(reader()).findByText('From enter')).toBeTruthy();
    expect(document.activeElement).toBe(
      within(reader()).getByRole('button', { name: 'Edit title' }),
    );
  });

  it('shows Untitled after a blank title is saved', async () => {
    const user = userEvent.setup();
    renderLibrary({
      listConversations: () => Promise.resolve([summary({ title: 'Alpha' })]),
      readConversation: () => Promise.resolve(detail('conversation-1', '')),
      renameConversation: () => Promise.resolve({ title: '' }),
    });

    await user.click(await screen.findByRole('option', { name: /Alpha/ }));
    await user.click(await within(reader()).findByRole('button', { name: 'Edit title' }));
    await user.click(within(reader()).getByRole('button', { name: 'Save title' }));

    expect(await within(reader()).findByText('Untitled')).toBeTruthy();
    expect(
      within(screen.getByRole('option', { name: /Untitled/ })).getByText('Untitled'),
    ).toBeTruthy();
  });

  it('keeps an overlong draft open and leaves the list title unchanged', async () => {
    const user = userEvent.setup();
    const typed = 'a'.repeat(2049);
    renderLibrary({
      listConversations: () => Promise.resolve([summary({ title: 'Alpha' })]),
      readConversation: () => Promise.resolve(detail('conversation-1', '')),
      renameConversation: () => Promise.reject(new LibraryRenameError('title-too-long')),
    });

    await user.click(await screen.findByRole('option', { name: /Alpha/ }));
    await user.click(await within(reader()).findByRole('button', { name: 'Edit title' }));
    const box = within(reader()).getByRole('textbox', { name: 'Title' });
    await user.clear(box);
    await user.paste(typed);
    await user.click(within(reader()).getByRole('button', { name: 'Save title' }));

    expect((await within(reader()).findByRole('alert')).textContent).toBe(
      'Title must be 2048 characters or fewer.',
    );
    expect(within(reader()).getByRole<HTMLInputElement>('textbox', { name: 'Title' }).value).toBe(
      typed,
    );
    expect(within(screen.getByRole('option', { name: /Alpha/ })).getByText('Alpha')).toBeTruthy();
  });

  it('keeps the draft open when saving fails and hides the underlying error', async () => {
    const user = userEvent.setup();
    const secret = 'disk exploded at /secret/path';
    renderLibrary({
      listConversations: () => Promise.resolve([summary({ title: 'Alpha' })]),
      readConversation: () => Promise.resolve(detail('conversation-1', '')),
      renameConversation: () =>
        Promise.reject(Object.assign(new LibraryRenameError('rename-failed'), { message: secret })),
    });

    await user.click(await screen.findByRole('option', { name: /Alpha/ }));
    await user.click(await within(reader()).findByRole('button', { name: 'Edit title' }));
    await user.type(within(reader()).getByRole('textbox', { name: 'Title' }), ' more');
    await user.click(within(reader()).getByRole('button', { name: 'Save title' }));

    expect((await within(reader()).findByRole('alert')).textContent).toBe(
      'Could not save the title.',
    );
    expect(within(reader()).getByRole('textbox', { name: 'Title' })).toBeTruthy();
    expect(within(reader()).getByRole<HTMLInputElement>('textbox', { name: 'Title' }).value).toBe(
      'Alpha more',
    );
    expect(document.body.textContent).not.toContain(secret);
  });

  it('applies a title saved on A after the reader moves to B', async () => {
    const user = userEvent.setup();
    const save = pending<{ title: string }>();
    renderLibrary({
      listConversations: () =>
        Promise.resolve([
          summary({ id: 'a', title: 'Alpha' }),
          summary({ id: 'b', title: 'Beta' }),
        ]),
      readConversation: (id) =>
        Promise.resolve(detail(id, id === 'a' ? 'Alpha body' : 'Beta body')),
      renameConversation: () => save.promise,
    });

    await user.click(await screen.findByRole('option', { name: /Alpha/ }));
    await user.click(await within(reader()).findByRole('button', { name: 'Edit title' }));
    await user.click(within(reader()).getByRole('button', { name: 'Save title' }));
    await user.click(screen.getByRole('option', { name: /Beta/ }));

    expect(within(reader()).queryByText('Saving title.')).toBeNull();
    expect(within(reader()).getByText('Beta')).toBeTruthy();

    await act(async () => {
      save.resolve({ title: 'Renamed Alpha' });
      await Promise.resolve();
    });

    expect(
      within(screen.getByRole('option', { name: /Renamed Alpha/ })).getByText('Renamed Alpha'),
    ).toBeTruthy();
    expect(within(reader()).getByText('Beta')).toBeTruthy();
    expect(within(reader()).queryByText('Renamed Alpha')).toBeNull();
    expect(within(reader()).queryByRole('alert')).toBeNull();
  });

  it('keeps a reopened draft when an earlier save on that conversation settles', async () => {
    const user = userEvent.setup();
    const save = pending<{ title: string }>();
    renderLibrary({
      listConversations: () =>
        Promise.resolve([
          summary({ id: 'a', title: 'Alpha' }),
          summary({ id: 'b', title: 'Beta' }),
        ]),
      readConversation: (id) => Promise.resolve(detail(id, '')),
      renameConversation: () => save.promise,
    });

    await user.click(await screen.findByRole('option', { name: /Alpha/ }));
    await user.click(await within(reader()).findByRole('button', { name: 'Edit title' }));
    const firstBox = within(reader()).getByRole('textbox', { name: 'Title' });
    await user.clear(firstBox);
    await user.type(firstBox, 'First');
    await user.click(within(reader()).getByRole('button', { name: 'Save title' }));
    await user.click(screen.getByRole('option', { name: /Beta/ }));
    await user.click(screen.getByRole('option', { name: /Alpha/ }));
    await user.click(await within(reader()).findByRole('button', { name: 'Edit title' }));
    const box = within(reader()).getByRole<HTMLInputElement>('textbox', { name: 'Title' });
    await user.clear(box);
    await user.type(box, 'Second draft');

    expect(
      within(reader()).getByRole<HTMLButtonElement>('button', { name: 'Save title' }).disabled,
    ).toBe(false);
    expect(within(reader()).queryByText('Saving title.')).toBeNull();

    const focused = document.activeElement;
    await act(async () => {
      save.resolve({ title: 'First' });
      await Promise.resolve();
    });

    expect(within(reader()).getByRole<HTMLInputElement>('textbox', { name: 'Title' }).value).toBe(
      'Second draft',
    );
    expect(document.activeElement).toBe(focused);
    expect(within(reader()).queryByRole('alert')).toBeNull();
    expect(within(reader()).queryByText('Saving title.')).toBeNull();
    expect(within(screen.getByRole('option', { name: /First/ })).getByText('First')).toBeTruthy();
  });

  it('lets a draft opened after Cancel survive the save that was cancelled', async () => {
    const user = userEvent.setup();
    const saves: Array<Pending<{ title: string }> & { title: string }> = [];
    renderLibrary({
      listConversations: () => Promise.resolve([summary({ title: 'Alpha' })]),
      readConversation: () => Promise.resolve(detail('conversation-1', '')),
      renameConversation: (_id, title) => {
        const request = pending<{ title: string }>();
        saves.push({ title, ...request });
        return request.promise;
      },
    });

    await user.click(await screen.findByRole('option', { name: /Alpha/ }));
    await user.click(await within(reader()).findByRole('button', { name: 'Edit title' }));
    const firstBox = within(reader()).getByRole('textbox', { name: 'Title' });
    await user.clear(firstBox);
    await user.type(firstBox, 'First');
    await user.click(within(reader()).getByRole('button', { name: 'Save title' }));
    await user.click(within(reader()).getByRole('button', { name: 'Cancel' }));

    await user.click(within(reader()).getByRole('button', { name: 'Edit title' }));
    const box = within(reader()).getByRole<HTMLInputElement>('textbox', { name: 'Title' });
    await user.clear(box);
    await user.type(box, 'Second');
    expect(
      within(reader()).getByRole<HTMLButtonElement>('button', { name: 'Save title' }).disabled,
    ).toBe(false);
    expect(within(reader()).queryByText('Saving title.')).toBeNull();
    await user.click(within(reader()).getByRole('button', { name: 'Save title' }));

    expect(saves.map((save) => save.title)).toEqual(['First', 'Second']);
    const focused = document.activeElement;
    const first = saves[0];
    if (!first) throw new Error('expected the first save');
    await act(async () => {
      first.resolve({ title: 'First' });
      await Promise.resolve();
    });

    expect(within(reader()).getByRole<HTMLInputElement>('textbox', { name: 'Title' }).value).toBe(
      'Second',
    );
    expect(document.activeElement).toBe(focused);
    expect(within(reader()).queryByRole('alert')).toBeNull();
    expect(within(screen.getByRole('option', { name: /First/ })).getByText('First')).toBeTruthy();
  });

  it('leaves A unchanged and hides the rename alert when a save fails after switching to B', async () => {
    const user = userEvent.setup();
    const save = pending<{ title: string }>();
    const secret = 'rename exploded https://secret.example/private';
    renderLibrary({
      listConversations: () =>
        Promise.resolve([
          summary({ id: 'a', title: 'Alpha' }),
          summary({ id: 'b', title: 'Beta' }),
        ]),
      readConversation: (id) => Promise.resolve(detail(id, '')),
      renameConversation: () => save.promise,
    });

    await user.click(await screen.findByRole('option', { name: /Alpha/ }));
    await user.click(await within(reader()).findByRole('button', { name: 'Edit title' }));
    await user.click(within(reader()).getByRole('button', { name: 'Save title' }));
    await user.click(screen.getByRole('option', { name: /Beta/ }));

    await act(async () => {
      save.reject(Object.assign(new LibraryRenameError('rename-failed'), { message: secret }));
      await Promise.resolve();
    });

    expect(within(reader()).queryByRole('alert')).toBeNull();
    expect(within(screen.getByRole('option', { name: /Alpha/ })).getByText('Alpha')).toBeTruthy();
    expect(document.body.textContent).not.toContain(secret);
  });

  it('opens the loaded source URL and reports a fixed failure', async () => {
    const user = userEvent.setup();
    const secret = 'https://secret.example/private';
    const opened: string[] = [];
    const read = pending<LibraryConversationDetail>();
    let rejectOpen = false;
    renderLibrary(
      {
        listConversations: () => Promise.resolve([summary()]),
        readConversation: () => read.promise,
        renameConversation: (_id, title) => Promise.resolve({ title }),
      },
      (url) => {
        if (rejectOpen) return Promise.reject(new Error(secret));
        opened.push(url);
        return Promise.resolve();
      },
    );

    await user.click(await screen.findByRole('option', { name: /Alpha/ }));
    expect(within(reader()).queryByRole('button', { name: 'Open original' })).toBeNull();
    await act(async () => {
      read.resolve(detail('conversation-1', 'Hello', 'https://example.com/c/1'));
      await Promise.resolve();
    });
    const open = await within(reader()).findByRole('button', { name: 'Open original' });
    await user.click(open);

    expect(opened).toEqual(['https://example.com/c/1']);

    rejectOpen = true;
    await user.click(open);

    expect((await within(reader()).findByRole('alert')).textContent).toBe(
      'Could not open the original page.',
    );
    expect(document.body.textContent).not.toContain(secret);
  });

  it('says the original page is unavailable when the detail has no source URL', async () => {
    const user = userEvent.setup();
    renderLibrary({
      listConversations: () => Promise.resolve([summary()]),
      readConversation: () => Promise.resolve(detail('conversation-1', 'Hello')),
      renameConversation: (_id, title) => Promise.resolve({ title }),
    });

    await user.click(await screen.findByRole('option', { name: /Alpha/ }));

    expect(await within(reader()).findByText('Original page is unavailable.')).toBeTruthy();
    expect(within(reader()).queryByRole('button', { name: 'Open original' })).toBeNull();
  });
});
