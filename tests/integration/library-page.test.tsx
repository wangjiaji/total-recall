// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { LibraryApp } from '../../src/components/library/LibraryApp.tsx';
import {
  createRepositories,
  type NewConversation,
  type NewMessage,
} from '../../src/db/repositories.ts';
import { createLibraryClient } from '../../src/features/library/load-library.ts';
import { createTestDatabase } from './helpers.ts';

const now = (): number => Date.parse('2026-10-24T12:00:00.000Z');

function conversationInput(overrides: Partial<NewConversation> = {}): NewConversation {
  return {
    sourceProvider: 'chatgpt',
    sourceKey: `chatgpt:id:${crypto.randomUUID()}`,
    title: 'Untitled conversation',
    firstCapturedAt: '2026-10-20T08:00:00.000Z',
    lastCapturedAt: '2026-10-20T08:00:00.000Z',
    captureMode: 'live',
    contentHash: 'fnv1a64:cbf29ce484222325',
    messageCount: 1,
    pinned: false,
    archived: false,
    lastCaptureStatus: 'ok',
    ...overrides,
  };
}

describe('library page', () => {
  it('shows seeded conversations newest first in All', async () => {
    const repositories = createRepositories(createTestDatabase());
    await repositories.conversations.create(
      conversationInput({
        title: 'Older note',
        lastCapturedAt: '2026-10-20T08:00:00.000Z',
        messageCount: 1,
      }),
    );
    const newer = await repositories.conversations.create(
      conversationInput({
        title: 'Newer note',
        lastCapturedAt: '2026-10-24T09:30:00.000Z',
        sourceProvider: 'gemini',
        messageCount: 3,
      }),
    );
    await repositories.messages.create(messageInput(newer.id, 1, 'Second'));
    await repositories.messages.create(messageInput(newer.id, 0, 'First'));

    render(
      <LibraryApp
        client={createLibraryClient(() => repositories)}
        now={now}
        openUrl={() => Promise.resolve()}
      />,
    );

    const options = within(
      await screen.findByRole('listbox', { name: 'Conversations' }),
    ).getAllByRole('option');
    expect(
      screen.getByRole('button', { name: 'All conversations' }).getAttribute('aria-current'),
    ).toBe('page');
    expect(options).toHaveLength(2);
    expect(options[0]?.textContent).toContain('Newer note');
    expect(options[0]?.textContent).toContain('Gemini');
    expect(options[0]?.textContent).toContain('3 messages');
    expect(options[1]?.textContent).toContain('Older note');
    expect(options[1]?.textContent).toContain('1 message');
    expect(screen.getByText('Select a conversation.')).toBeTruthy();

    const user = userEvent.setup();
    const newerOption = options[0];
    if (!newerOption) throw new Error('expected the newer conversation');
    await user.click(newerOption);
    const pane = screen.getByRole('region', { name: 'Reader' });
    expect(await within(pane).findByText('First')).toBeTruthy();
    const items = [...pane.querySelectorAll('ol > li')];
    expect(items[0]?.textContent).toContain('First');
    expect(items[1]?.textContent).toContain('Second');
  });
});

function messageInput(conversationId: string, sequence: number, text: string): NewMessage {
  return {
    conversationId,
    sequence,
    role: sequence === 0 ? 'user' : 'assistant',
    content: [{ type: 'text', text }],
    normalizedText: text,
    contentHash: `hash-${text}`,
  };
}
