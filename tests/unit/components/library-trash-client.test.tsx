// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { LibraryApp } from '../../../src/components/library/LibraryApp.tsx';
import {
  createRepositories,
  type NewConversation,
  type NewMessage,
} from '../../../src/db/repositories.ts';
import { createLibraryClient } from '../../../src/features/library/load-library.ts';
import { watchArchiveChanges } from '../../../src/features/library/watch-archive.ts';
import { createTestDatabase } from '../../integration/helpers.ts';

const capturedAt = '2026-10-24T08:23:00.000Z';

function conversationInput(): NewConversation {
  return {
    sourceProvider: 'chatgpt',
    sourceKey: `chatgpt:id:${crypto.randomUUID()}`,
    title: 'Alpha',
    firstCapturedAt: capturedAt,
    lastCapturedAt: capturedAt,
    captureMode: 'live',
    contentHash: 'fnv1a64:cbf29ce484222325',
    messageCount: 1,
    pinned: false,
    archived: false,
    lastCaptureStatus: 'ok',
  };
}

function messageInput(conversationId: string): NewMessage {
  return {
    conversationId,
    sequence: 0,
    role: 'assistant',
    content: [{ type: 'text', text: 'Hello' }],
    normalizedText: 'Hello',
    contentHash: 'hash',
  };
}

describe('library trash through the real client', () => {
  it('removes a chat from All after Delete is confirmed', async () => {
    const db = createTestDatabase();
    const repos = createRepositories(db);
    const created = await repos.conversations.create(conversationInput());
    await repos.messages.create(messageInput(created.id));
    const client = createLibraryClient(
      () => repos,
      () => '2026-10-24T10:00:00.000Z',
    );
    const user = userEvent.setup();
    let watches = 0;

    render(
      <LibraryApp
        client={client}
        now={() => Date.parse('2026-10-24T12:00:00.000Z')}
        openUrl={() => Promise.resolve()}
        watchArchive={(onChange) =>
          watchArchiveChanges(db.name, () => {
            watches += 1;
            onChange();
          })
        }
      />,
    );

    await user.click(await screen.findByRole('option', { name: /Alpha/ }));
    const reader = () => screen.getByRole('region', { name: 'Reader' });
    await user.click(await within(reader()).findByRole('button', { name: 'Delete' }));
    await user.click(within(reader()).getByRole('button', { name: 'Confirm delete' }));

    await waitFor(() => {
      expect(screen.queryByRole('option', { name: /Alpha/ })).toBeNull();
      expect(screen.getByText('Select a conversation.')).toBeTruthy();
      expect(screen.queryByText('Alpha')).toBeNull();
    });
    await expect(repos.conversations.get(created.id)).resolves.toMatchObject({
      trashedAt: '2026-10-24T10:00:00.000Z',
    });

    await user.click(screen.getByRole('button', { name: 'Trash' }));
    await user.click(await screen.findByRole('option', { name: /Alpha/ }));
    await user.click(await within(reader()).findByRole('button', { name: 'Delete permanently' }));
    await user.click(within(reader()).getByRole('button', { name: 'Confirm delete' }));

    await waitFor(() => {
      expect(screen.queryByRole('option', { name: /Alpha/ })).toBeNull();
    });
    await expect(repos.conversations.get(created.id)).resolves.toBeUndefined();
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
    expect(screen.queryByRole('option', { name: /Alpha/ })).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(watches).toBeGreaterThan(0);
  });
});
