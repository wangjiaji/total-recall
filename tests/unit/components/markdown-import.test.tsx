// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MarkdownImport } from '../../../src/components/library/MarkdownImport.tsx';
import type { MarkdownImportPort } from '../../../src/importers/markdown-import.ts';
import * as markdownTranscript from '../../../src/importers/markdown-transcript.ts';

function fixture(name: string): string {
  return readFileSync(join(process.cwd(), 'tests/fixtures/markdown', name), 'utf8');
}

function markdownFile(name: string, text: string): File {
  return new File([text], name, { type: 'text/markdown' });
}

describe('MarkdownImport', () => {
  it('previews the four markdown fixtures without saving', async () => {
    const user = userEvent.setup();
    const { container } = render(<MarkdownImport />);
    const input = screen.getByLabelText('Markdown transcript');
    expect(input.getAttribute('accept')).toBe('.md,.markdown,text/markdown,text/x-markdown');
    expect(
      screen.getByText('A Markdown import adds conversations. The JSON file is what you restore.'),
    ).toBeTruthy();
    expect(screen.queryByText('Preview only. Nothing is saved.')).toBeNull();

    await user.upload(input, markdownFile('valid-roles.md', fixture('valid-roles.md')));
    expect(await screen.findByText('Valid preview')).toBeTruthy();
    expect(screen.getByText('Orbit notes')).toBeTruthy();
    expect(screen.getByText('1 conversations')).toBeTruthy();
    expect(screen.getByText('2 messages')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'diagram' }).getAttribute('href')).toBe(
      'https://cdn.example/a.png',
    );
    expect(screen.getByText('const x = 1;')).toBeTruthy();
    expect(container.querySelector('[data-math-source="E=mc^2"] math')).toBeTruthy();
    expect(container.querySelector('[data-math-source="x^2"] math')).toBeTruthy();
    expect(screen.getByText(/2 in this conversation/u)).toBeTruthy();
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Import transcript' }).disabled,
    ).toBe(true);
    expect(screen.queryByRole('button', { name: 'Save message' })).toBeNull();

    await user.upload(input, markdownFile('partial-unknown.md', fixture('partial-unknown.md')));
    expect(await screen.findByText('Partial')).toBeTruthy();
    expect(screen.getByText('Valid preview')).toBeTruthy();
    expect(screen.getByText('1 conversations')).toBeTruthy();
    expect(screen.getByText('1 messages')).toBeTruthy();
    expect(screen.getByText('Text before the first role heading was not imported.')).toBeTruthy();
    expect(screen.getByText('A heading timestamp was omitted.')).toBeTruthy();
    expect(screen.getByText('A heading was not a role and was kept as text.')).toBeTruthy();
    expect(screen.getByText('HTML was kept as text.')).toBeTruthy();
    expect(screen.getAllByText('An empty role section was skipped.')).toHaveLength(2);
    expect(screen.getByText('No message has a timestamp.')).toBeTruthy();
    expect(screen.getByText(/Hello/)).toBeTruthy();
    expect(screen.getByText(/Keep this heading/)).toBeTruthy();
    expect(screen.queryByText('Orbit notes')).toBeNull();

    await user.upload(input, markdownFile('ambiguous.md', fixture('ambiguous.md')));
    expect(await screen.findByText('Invalid preview')).toBeTruthy();
    expect(screen.getByText('No role headings found.')).toBeTruthy();
    expect(screen.getByText('0 conversations')).toBeTruthy();
    expect(screen.getByText('0 messages')).toBeTruthy();
    expect(screen.queryByRole('list')).toBeNull();

    await user.upload(input, markdownFile('malformed-fence.md', fixture('malformed-fence.md')));
    expect(await screen.findByText('Valid preview')).toBeTruthy();
    expect(container.querySelector('code')?.textContent).toBe('## User\n<script>alert(1)</script>');
    expect(screen.getByText('1 conversations')).toBeTruthy();
    expect(screen.getByText('1 messages')).toBeTruthy();
    expect(screen.getByText('A code fence was left open.')).toBeTruthy();
    expect(screen.getByText('No message has a timestamp.')).toBeTruthy();
    expect(screen.queryByText('HTML was kept as text.')).toBeNull();
    expect(container.querySelector('script')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save message' })).toBeNull();
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Import transcript' }).disabled,
    ).toBe(true);
  });

  it('confirms a valid preview through the port', async () => {
    const user = userEvent.setup();
    const run = vi.fn<MarkdownImportPort['run']>((_preview, options) => {
      options.onProgress(1, 1);
      return Promise.resolve({ status: 'completed', saved: 1, total: 1 });
    });
    render(<MarkdownImport port={{ run }} />);

    await user.upload(
      screen.getByLabelText('Markdown transcript'),
      markdownFile('valid-roles.md', fixture('valid-roles.md')),
    );
    await user.click(await screen.findByRole('button', { name: 'Import transcript' }));

    expect(run).toHaveBeenCalledOnce();
    expect(await screen.findByText('Import finished.')).toBeTruthy();
    expect(screen.getByText('Saved 1 of 1.')).toBeTruthy();
  });

  it('rejects a non-markdown file before reading it', async () => {
    const user = userEvent.setup({ applyAccept: false });
    render(<MarkdownImport />);
    const file = new File(['hello'], 'notes.txt', { type: 'text/plain' });
    Object.defineProperty(file, 'text', {
      configurable: true,
      value: () => Promise.reject(new Error('should not read')),
    });

    await user.upload(screen.getByLabelText('Markdown transcript'), file);

    expect(screen.getByRole('alert').textContent).toBe('Choose a .md or .markdown file.');
    expect(screen.queryByText('Valid preview')).toBeNull();
    expect(screen.queryByText('Invalid preview')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByText('The file could not be read.')).toBeNull();
  });

  it('shows a read error when the file text cannot be loaded', async () => {
    const user = userEvent.setup();
    render(<MarkdownImport />);
    const file = new File(['## You\n\nHi\n'], 'notes.md', { type: 'text/markdown' });
    Object.defineProperty(file, 'text', {
      configurable: true,
      value: () => Promise.reject(new Error('denied')),
    });

    await user.upload(screen.getByLabelText('Markdown transcript'), file);

    expect((await screen.findByRole('alert')).textContent).toBe('The file could not be read.');
    expect(screen.queryByText('The file could not be previewed.')).toBeNull();
    expect(screen.queryByText('Hi')).toBeNull();
    expect(screen.queryByText('Valid preview')).toBeNull();
    expect(screen.queryByText('Invalid preview')).toBeNull();
    expect(screen.queryByText(/\d+ conversations/u)).toBeNull();
    expect(screen.queryByText(/\d+ messages/u)).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('shows a preview error when parsing throws and does not log the file', async () => {
    const user = userEvent.setup();
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const parseSpy = vi
      .spyOn(markdownTranscript, 'previewMarkdownTranscript')
      .mockImplementation(() => {
        throw new Error('boom');
      });
    try {
      render(<MarkdownImport />);
      await user.upload(
        screen.getByLabelText('Markdown transcript'),
        markdownFile('notes.md', '## You\n\nHi\n'),
      );

      expect((await screen.findByRole('alert')).textContent).toBe(
        'The file could not be previewed.',
      );
      expect(screen.queryByText('The file could not be read.')).toBeNull();
      expect(screen.queryByText('Valid preview')).toBeNull();
      expect(screen.queryByText('Invalid preview')).toBeNull();
      expect(screen.queryByRole('status')).toBeNull();
      const logged = [...errorSpy.mock.calls, ...logSpy.mock.calls].flat().join(' ');
      expect(logged).not.toContain('notes.md');
      expect(logged).not.toContain('Hi');
    } finally {
      parseSpy.mockRestore();
      errorSpy.mockRestore();
      logSpy.mockRestore();
    }
  });

  it('keeps only the latest file when an earlier read finishes late', async () => {
    const user = userEvent.setup();
    render(<MarkdownImport />);
    let resolveFirst: (value: string) => void = () => undefined;
    const first = new File(['## You\n\nFIRST_ONLY\n'], 'first.md', { type: 'text/markdown' });
    Object.defineProperty(first, 'text', {
      configurable: true,
      value: () =>
        new Promise<string>((resolve) => {
          resolveFirst = resolve;
        }),
    });
    const input = screen.getByLabelText('Markdown transcript');

    await user.upload(input, first);
    await user.upload(input, markdownFile('valid-roles.md', fixture('valid-roles.md')));

    expect(await screen.findByText('Orbit notes')).toBeTruthy();
    await act(async () => {
      resolveFirst('## You\n\nFIRST_ONLY\n');
      await Promise.resolve();
    });
    expect(screen.queryByText('FIRST_ONLY')).toBeNull();
    expect(screen.getByText('Orbit notes')).toBeTruthy();
  });

  it('shows the first 20 messages of a longer transcript', async () => {
    const user = userEvent.setup();
    render(<MarkdownImport />);
    const lines = ['# Many'];
    for (let index = 0; index < 21; index += 1) {
      lines.push('', '## You', '', `body ${String(index).padStart(2, '0')}`);
    }
    lines.push('');

    await user.upload(
      screen.getByLabelText('Markdown transcript'),
      markdownFile('many.md', lines.join('\n')),
    );

    expect(await screen.findByText('Showing 20 of 21.')).toBeTruthy();
    expect(within(screen.getByRole('list')).getAllByRole('listitem')).toHaveLength(20);
    expect(screen.getByText('body 19')).toBeTruthy();
    expect(screen.queryByText('body 20')).toBeNull();
  });
});
