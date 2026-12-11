// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ChatGptImport } from '../../../src/components/library/ChatGptImport.tsx';
import { MAX_ARCHIVE_BYTES } from '../../../src/domain/limits.ts';
import type { ChatGptExportParseResult } from '../../../src/importers/chatgpt-export.ts';
import type {
  ChatGptImportPlan,
  ChatGptImportPort,
} from '../../../src/importers/chatgpt-import.ts';

const yieldToMain = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock('../../../src/platform/yield-to-main.ts', () => ({ yieldToMain }));

function fixture(name: string): string {
  return readFileSync(join(process.cwd(), 'tests/fixtures/chatgpt-export', name), 'utf8');
}

function jsonFile(name: string, text: string): File {
  return new File([text], name, { type: 'application/json' });
}

function record(name: string): unknown {
  const parsed: unknown = JSON.parse(fixture(name));
  if (!Array.isArray(parsed) || parsed[0] === undefined) {
    throw new Error(`Missing ${name} record.`);
  }
  return parsed[0];
}

function planFrom(
  parsed: ChatGptExportParseResult,
  disposition: ChatGptImportPlan['conversations'][number]['disposition'],
): ChatGptImportPlan {
  return {
    valid: parsed.valid,
    conversations: parsed.conversations.map((conversation) => ({
      recordIndex: conversation.recordIndex,
      messageCount: conversation.snapshot.messages.length,
      disposition,
      snapshot: conversation.snapshot,
      warnings: conversation.warnings,
      ...(conversation.snapshot.sourceTitle !== undefined
        ? { title: conversation.snapshot.sourceTitle }
        : {}),
    })),
    skipped: parsed.skipped,
    warnings: parsed.warnings,
    warningsTruncated: parsed.warningsTruncated,
    parseErrors: parsed.parseErrors,
  };
}

describe('ChatGptImport', () => {
  it('previews a fixture without message text and keeps confirm disabled without a port', async () => {
    const user = userEvent.setup();
    render(<ChatGptImport />);
    expect(
      screen.getByText('Choose conversations.json from the ChatGPT export, not the zip.'),
    ).toBeTruthy();
    await user.upload(
      screen.getByLabelText('ChatGPT export'),
      jsonFile('linear.json', fixture('linear.json')),
    );

    expect(await screen.findByText('Linear notes')).toBeTruthy();
    expect(yieldToMain).toHaveBeenCalled();
    expect(screen.getByLabelText<HTMLInputElement>('ChatGPT export').value).toBe('');
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByText('1 conversations')).toBeTruthy();
    expect(screen.getByText('2 messages')).toBeTruthy();
    expect(screen.queryByText('Hello')).toBeNull();
    expect(screen.queryByText('Hi')).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Import conversations' }).hasAttribute('disabled'),
    ).toBe(true);
  });

  it('shows a file failure separately from a parsed export', async () => {
    const user = userEvent.setup();
    render(<ChatGptImport />);
    await user.upload(screen.getByLabelText('ChatGPT export'), jsonFile('broken.json', '{'));
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      'The file is not valid JSON.',
    );
    expect(screen.queryByRole('button', { name: 'Import conversations' })).toBeNull();
    expect(screen.queryByText('0 conversations')).toBeNull();
  });

  it('rejects a file over the archive cap before reading it', async () => {
    const user = userEvent.setup({ applyAccept: false });
    render(<ChatGptImport />);
    const file = jsonFile('conversations.json', '[]');
    Object.defineProperty(file, 'size', { value: MAX_ARCHIVE_BYTES + 1 });
    Object.defineProperty(file, 'text', {
      configurable: true,
      value: () => Promise.reject(new Error('should not read')),
    });
    await user.upload(screen.getByLabelText('ChatGPT export'), file);
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      'The file is larger than the archive limit.',
    );
  });

  it('enables confirm for an undated row only after the checkbox is checked', async () => {
    const user = userEvent.setup();
    const run = vi.fn<ChatGptImportPort['run']>(() =>
      Promise.resolve({ status: 'completed', saved: 1, total: 1 }),
    );
    const port: ChatGptImportPort = {
      plan: (parsed) => Promise.resolve(planFrom(parsed, 'ambiguous-time')),
      run,
    };
    render(<ChatGptImport port={port} />);
    await user.upload(
      screen.getByLabelText('ChatGPT export'),
      jsonFile('linear.json', fixture('linear.json')),
    );

    const checkbox = await screen.findByRole('checkbox', {
      name: 'Import existing conversations that have no export time',
    });
    expect(screen.queryByText('Already captured from ChatGPT')).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Import conversations' }).hasAttribute('disabled'),
    ).toBe(true);
    await user.click(checkbox);
    const confirm = screen.getByRole('button', { name: 'Import conversations' });
    expect(confirm.hasAttribute('disabled')).toBe(false);
    await user.click(confirm);
    expect(await screen.findByText('Import finished.')).toBeTruthy();
    expect(run).toHaveBeenCalledOnce();
    expect(run.mock.calls[0]?.[1]).toMatchObject({ replaceAmbiguous: true });
  });

  it('shows progress and cancels without a success message', async () => {
    const user = userEvent.setup();
    const port: ChatGptImportPort = {
      plan: (parsed) => Promise.resolve(planFrom(parsed, 'create')),
      run: (_planned, options) =>
        new Promise((resolve) => {
          options.onProgress(1, 2);
          options.signal.addEventListener('abort', () => {
            resolve({ status: 'cancelled', saved: 1, total: 2 });
          });
        }),
    };
    render(<ChatGptImport port={port} />);
    await user.upload(
      screen.getByLabelText('ChatGPT export'),
      jsonFile('linear.json', fixture('linear.json')),
    );
    await user.click(await screen.findByRole('button', { name: 'Import conversations' }));
    expect(await screen.findByRole('status')).toHaveProperty('textContent', 'Saved 1 of 2.');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(
      await screen.findByText('Import cancelled. Saved conversations were kept.'),
    ).toBeTruthy();
    expect(screen.queryByText('Import finished.')).toBeNull();
  });

  it('shows a fixed failure alert and hides the exception text', async () => {
    const user = userEvent.setup();
    const port: ChatGptImportPort = {
      plan: (parsed) => Promise.resolve(planFrom(parsed, 'create')),
      run: () => Promise.reject(new Error('secret disk path')),
    };
    render(<ChatGptImport port={port} />);
    await user.upload(
      screen.getByLabelText('ChatGPT export'),
      jsonFile('linear.json', fixture('linear.json')),
    );
    await user.click(await screen.findByRole('button', { name: 'Import conversations' }));
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      'The import could not be saved.',
    );
    expect(screen.queryByText(/secret disk path/)).toBeNull();
  });

  it('keeps confirm disabled for a live capture and shows an all-skipped file', async () => {
    const user = userEvent.setup();
    const live: ChatGptImportPort = {
      plan: (parsed) => Promise.resolve(planFrom(parsed, 'live-capture')),
      run: vi.fn(),
    };
    const { unmount } = render(<ChatGptImport port={live} />);
    await user.upload(
      screen.getByLabelText('ChatGPT export'),
      jsonFile('linear.json', fixture('linear.json')),
    );
    expect(await screen.findByText('Already captured from ChatGPT: 1')).toBeTruthy();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Import conversations' }).hasAttribute('disabled'),
    ).toBe(true);
    unmount();

    const skipped: ChatGptImportPort = {
      plan: (parsed) => Promise.resolve(planFrom(parsed, 'create')),
      run: vi.fn(),
    };
    render(<ChatGptImport port={skipped} />);
    await user.upload(
      screen.getByLabelText('ChatGPT export'),
      jsonFile(
        'empty.json',
        JSON.stringify([
          {
            title: 'Gone',
            conversation_id: 'x',
            current_node: 'root',
            mapping: { root: { parent: null, message: null } },
          },
        ]),
      ),
    );
    expect(await screen.findByText('Gone')).toBeTruthy();
    expect(screen.getByText('0 conversations')).toBeTruthy();
    expect(screen.getByText('Empty transcript: 1')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Import conversations' }).hasAttribute('disabled'),
    ).toBe(true);
  });

  it('labels a trashed conversation In Trash and leaves import disabled', async () => {
    const user = userEvent.setup();
    const port: ChatGptImportPort = {
      plan: (parsed) => Promise.resolve(planFrom(parsed, 'trashed')),
      run: vi.fn(),
    };
    render(<ChatGptImport port={port} />);
    await user.upload(
      screen.getByLabelText('ChatGPT export'),
      jsonFile('linear.json', fixture('linear.json')),
    );
    expect(await screen.findByText('In Trash: 1')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Import conversations' }).hasAttribute('disabled'),
    ).toBe(true);
  });

  it('shows the ambiguous-time checkbox without treating a live row as optional', async () => {
    const user = userEvent.setup();
    const text = JSON.stringify([record('linear.json'), record('gizmo.json')]);
    const port: ChatGptImportPort = {
      plan: (parsed) => {
        const planned = planFrom(parsed, 'live-capture');
        return Promise.resolve({
          ...planned,
          conversations: planned.conversations.map((conversation, index) => ({
            ...conversation,
            disposition: index === 0 ? 'live-capture' : 'ambiguous-time',
          })),
        });
      },
      run: vi.fn(),
    };
    render(<ChatGptImport port={port} />);
    await user.upload(screen.getByLabelText('ChatGPT export'), jsonFile('mixed.json', text));
    expect(await screen.findByText('Already captured from ChatGPT: 1')).toBeTruthy();
    expect(screen.getByText('No export time: 1')).toBeTruthy();
    const checkbox = screen.getByRole('checkbox', {
      name: 'Import existing conversations that have no export time',
    });
    expect(
      screen.getByRole('button', { name: 'Import conversations' }).hasAttribute('disabled'),
    ).toBe(true);
    await user.click(checkbox);
    expect(
      screen.getByRole('button', { name: 'Import conversations' }).hasAttribute('disabled'),
    ).toBe(false);
  });

  it('caps the title and warning lists', async () => {
    const user = userEvent.setup();
    const records = Array.from({ length: 21 }, (_, index) => ({
      conversation_id: `c-${String(index)}`,
      title: `Title ${String(index)}`,
      is_archived: true,
      current_node: 'm',
      mapping: {
        m: {
          id: 'm',
          parent: null,
          message: {
            id: 'm',
            author: { role: 'user' },
            content: { content_type: 'text', parts: ['Hello'] },
          },
        },
      },
    }));
    render(
      <ChatGptImport
        port={{
          plan: (parsed) => Promise.resolve(planFrom(parsed, 'create')),
          run: vi.fn(),
        }}
      />,
    );
    await user.upload(
      screen.getByLabelText('ChatGPT export'),
      jsonFile('many.json', JSON.stringify(records)),
    );
    expect(await screen.findByText('Showing 20 of 21.')).toBeTruthy();
    expect(screen.getByText('More warnings were not shown.')).toBeTruthy();
    expect(screen.getByText('Title 0')).toBeTruthy();
    expect(screen.queryByText('Title 20')).toBeNull();
  });

  it('refreshes dispositions after the import settles', async () => {
    const user = userEvent.setup();
    let calls = 0;
    const port: ChatGptImportPort = {
      plan: (parsed) => {
        calls += 1;
        return Promise.resolve(planFrom(parsed, calls === 1 ? 'create' : 'aligned'));
      },
      run: () => Promise.resolve({ status: 'completed', saved: 1, total: 1 }),
    };
    render(<ChatGptImport port={port} />);
    await user.upload(
      screen.getByLabelText('ChatGPT export'),
      jsonFile('linear.json', fixture('linear.json')),
    );
    expect(await screen.findByText('New: 1')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Import conversations' }));
    expect(await screen.findByText('Import finished.')).toBeTruthy();
    expect(await screen.findByText('Update: 1')).toBeTruthy();
    expect(screen.queryByText('New: 1')).toBeNull();
  });

  it('blocks a second run until the first settles', async () => {
    const user = userEvent.setup();
    let calls = 0;
    let resolveRun: (value: { status: 'cancelled'; saved: number; total: number }) => void = () =>
      undefined;
    const run = vi.fn<ChatGptImportPort['run']>(
      () =>
        new Promise((resolve) => {
          resolveRun = resolve;
        }),
    );
    const port: ChatGptImportPort = {
      plan: (parsed) => {
        calls += 1;
        return Promise.resolve(planFrom(parsed, calls === 1 ? 'create' : 'aligned'));
      },
      run,
    };
    render(<ChatGptImport port={port} />);
    const input = screen.getByLabelText('ChatGPT export');
    await user.upload(input, jsonFile('linear.json', fixture('linear.json')));
    await user.click(await screen.findByRole('button', { name: 'Import conversations' }));
    expect(run).toHaveBeenCalledOnce();
    expect(
      screen.getByRole('button', { name: 'Import conversations' }).hasAttribute('disabled'),
    ).toBe(true);

    await user.upload(input, jsonFile('gizmo.json', fixture('gizmo.json')));
    expect(await screen.findByText('Custom GPT')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Import conversations' }).hasAttribute('disabled'),
    ).toBe(true);
    expect(run).toHaveBeenCalledOnce();

    resolveRun({ status: 'cancelled', saved: 0, total: 1 });
    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: 'Import conversations' }).hasAttribute('disabled'),
      ).toBe(false);
    });
    await user.click(screen.getByRole('button', { name: 'Import conversations' }));
    expect(run).toHaveBeenCalledTimes(2);
  });
});
