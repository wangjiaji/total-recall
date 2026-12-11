// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ArchiveTransfer } from '../../../src/components/library/ArchiveTransfer.tsx';
import type { ArchiveTransferPort } from '../../../src/features/library/archive-transfer-port.ts';
import * as download from '../../../src/platform/download-text.ts';

const counts = {
  conversations: 1,
  messages: 2,
  projects: 0,
  tags: 0,
  conversationTags: 0,
  savedItems: 0,
};
const zeros = {
  conversations: 0,
  messages: 0,
  projects: 0,
  tags: 0,
  conversationTags: 0,
  savedItems: 0,
};

function zipMethods(): Pick<ArchiveTransferPort, 'exportZip' | 'previewZip' | 'restoreZip'> {
  return {
    exportZip: vi.fn(),
    previewZip: vi.fn(),
    restoreZip: vi.fn(),
  };
}

function readyPreview() {
  return {
    status: 'ready' as const,
    inserts: counts,
    skips: zeros,
    remapped: { ...zeros, messages: 1 },
    collisions: [],
    collisionsTruncated: false,
  };
}

function archiveFile(name: string, text: string): File {
  return new File([text], name, { type: 'application/json' });
}

describe('ArchiveTransfer', () => {
  it('previews without importing, confirms a ready file, and does not confirm a blocked file', async () => {
    const user = userEvent.setup();
    const restoreArchive = vi.fn<ArchiveTransferPort['restoreArchive']>(() =>
      Promise.resolve({
        status: 'imported',
        counts: { conversations: 1, messages: 2, skipped: 0 },
        jobWritten: true,
      }),
    );
    const previewArchive = vi.fn<ArchiveTransferPort['previewArchive']>();
    previewArchive.mockResolvedValueOnce(readyPreview());
    const port: ArchiveTransferPort = {
      ...zipMethods(),
      exportJson: vi.fn(),
      exportMarkdown: vi.fn(),
      previewArchive,
      restoreArchive,
    };
    render(<ArchiveTransfer port={port} />);

    await user.upload(screen.getByLabelText('JSON archive'), archiveFile('archive.json', '{}'));

    expect(await screen.findByText('Insert 1 conversations and 2 messages.')).toBeTruthy();
    expect(screen.getByText('New ids: 0 conversations and 1 messages.')).toBeTruthy();
    expect(screen.queryByText('Insert 0 attachments.')).toBeNull();
    expect(restoreArchive).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Import archive' }));
    expect(
      await screen.findByText('Saved 1 conversations and 2 messages. Skipped 0 conversations.'),
    ).toBeTruthy();
    expect(restoreArchive).toHaveBeenCalledOnce();
    expect(restoreArchive).toHaveBeenCalledWith('{}', { onIdCollision: 'reject' });

    previewArchive.mockResolvedValueOnce({
      status: 'blocked',
      inserts: counts,
      skips: zeros,
      remapped: zeros,
      collisions: [
        {
          code: 'id-collision',
          entity: 'conversations',
          id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
          recordIndex: 0,
        },
      ],
      collisionsTruncated: false,
    });
    await user.upload(
      screen.getByLabelText('JSON archive'),
      archiveFile('blocked.json', '{"blocked":true}'),
    );
    expect(await screen.findByText('Nothing was saved.')).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Import archive' }).disabled).toBe(
      true,
    );
    expect(restoreArchive).toHaveBeenCalledOnce();
  });

  it('exports the chosen file name and reports a refusal without downloading', async () => {
    const user = userEvent.setup();
    const downloadText = vi.spyOn(download, 'downloadText').mockImplementation(() => undefined);
    const exportJson = vi.fn<ArchiveTransferPort['exportJson']>();
    exportJson.mockResolvedValueOnce({
      status: 'exported',
      json: '{}',
      counts,
      attachmentsOmitted: false,
    });
    const port: ArchiveTransferPort = {
      ...zipMethods(),
      exportJson,
      exportMarkdown: vi.fn(() => Promise.resolve({ status: 'empty' as const })),
      previewArchive: vi.fn(),
      restoreArchive: vi.fn(),
    };
    render(<ArchiveTransfer port={port} />);

    await user.click(screen.getByRole('button', { name: 'Export JSON' }));
    expect(
      await screen.findByText(
        'Exported total-recall-archive.json. 1 conversations and 2 messages.',
      ),
    ).toBeTruthy();
    expect(downloadText).toHaveBeenCalledWith(
      'total-recall-archive.json',
      '{}',
      'application/json',
    );

    exportJson.mockResolvedValueOnce({
      status: 'not-restorable',
      issues: [{ code: 'too-large' }],
      issuesTruncated: false,
    });
    await user.click(screen.getByRole('button', { name: 'Export JSON' }));
    expect(
      await screen.findByText('Nothing was exported. The file is larger than the archive limit.'),
    ).toBeTruthy();
    expect(downloadText).toHaveBeenCalledOnce();

    await user.click(screen.getByRole('button', { name: 'Export Markdown' }));
    expect(await screen.findByText('There is nothing to export.')).toBeTruthy();
    expect(downloadText).toHaveBeenCalledOnce();
    downloadText.mockRestore();
  });

  it('says when an export leaves attachment bytes out', async () => {
    const user = userEvent.setup();
    const downloadText = vi.spyOn(download, 'downloadText').mockImplementation(() => undefined);
    const exportJson = vi.fn<ArchiveTransferPort['exportJson']>();
    exportJson.mockResolvedValueOnce({
      status: 'exported',
      json: '{}',
      counts,
      attachmentsOmitted: true,
    });
    const port: ArchiveTransferPort = {
      ...zipMethods(),
      exportJson,
      exportMarkdown: vi.fn(),
      previewArchive: vi.fn(),
      restoreArchive: vi.fn(),
    };
    render(<ArchiveTransfer port={port} />);

    await user.click(screen.getByRole('button', { name: 'Export JSON' }));
    expect(
      await screen.findByText(
        'Exported total-recall-archive.json. 1 conversations and 2 messages. Attachments are not included.',
      ),
    ).toBeTruthy();
    downloadText.mockRestore();
  });

  it('does not confirm the same ready file again after it is saved', async () => {
    const user = userEvent.setup();
    const restoreArchive = vi.fn<ArchiveTransferPort['restoreArchive']>(() =>
      Promise.resolve({
        status: 'imported',
        counts: { conversations: 1, messages: 2, skipped: 0 },
        jobWritten: true,
      }),
    );
    const port: ArchiveTransferPort = {
      ...zipMethods(),
      exportJson: vi.fn(),
      exportMarkdown: vi.fn(),
      previewArchive: vi.fn(() => Promise.resolve(readyPreview())),
      restoreArchive,
    };
    render(<ArchiveTransfer port={port} />);

    await user.upload(screen.getByLabelText('JSON archive'), archiveFile('archive.json', '{}'));
    await user.click(await screen.findByRole('button', { name: 'Import archive' }));
    expect(
      await screen.findByText('Saved 1 conversations and 2 messages. Skipped 0 conversations.'),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Import archive' })).toBeNull();
    expect(restoreArchive).toHaveBeenCalledOnce();
  });

  it('imports once when confirm is clicked twice before the write settles', async () => {
    const user = userEvent.setup();
    let resolveRestore: (
      value: Awaited<ReturnType<ArchiveTransferPort['restoreArchive']>>,
    ) => void = () => undefined;
    const restoreArchive = vi.fn<ArchiveTransferPort['restoreArchive']>(
      () =>
        new Promise((resolve) => {
          resolveRestore = resolve;
        }),
    );
    const port: ArchiveTransferPort = {
      ...zipMethods(),
      exportJson: vi.fn(),
      exportMarkdown: vi.fn(),
      previewArchive: vi.fn(() => Promise.resolve(readyPreview())),
      restoreArchive,
    };
    render(<ArchiveTransfer port={port} />);

    await user.upload(screen.getByLabelText('JSON archive'), archiveFile('archive.json', '{}'));
    const button = await screen.findByRole('button', { name: 'Import archive' });
    await user.dblClick(button);
    expect(restoreArchive).toHaveBeenCalledOnce();
    resolveRestore({
      status: 'imported',
      counts: { conversations: 1, messages: 2, skipped: 0 },
      jobWritten: true,
    });
    expect(
      await screen.findByText('Saved 1 conversations and 2 messages. Skipped 0 conversations.'),
    ).toBeTruthy();
    expect(restoreArchive).toHaveBeenCalledOnce();
  });

  it('reads the same JSON file again after the input is cleared', async () => {
    const user = userEvent.setup();
    const previewArchive = vi.fn<ArchiveTransferPort['previewArchive']>(() =>
      Promise.resolve(readyPreview()),
    );
    const port: ArchiveTransferPort = {
      ...zipMethods(),
      exportJson: vi.fn(),
      exportMarkdown: vi.fn(),
      previewArchive,
      restoreArchive: vi.fn(),
    };
    render(<ArchiveTransfer port={port} />);

    const input = screen.getByLabelText<HTMLInputElement>('JSON archive');
    const file = archiveFile('archive.json', '{}');
    await user.upload(input, file);
    expect(input.value).toBe('');
    await user.upload(input, file);
    expect(previewArchive).toHaveBeenCalledTimes(2);
  });

  it('says a Markdown export does not merge and uses a stable transcript order', () => {
    render(<ArchiveTransfer />);
    expect(
      screen.getByText(
        'The JSON file is what you restore. Importing a Markdown export back into the same library adds new conversations rather than merging with the originals. Conversations are listed in a stable transcript order.',
      ),
    ).toBeTruthy();
  });

  it('exports a zip, previews attachment counts, and confirms the held bytes', async () => {
    const user = userEvent.setup();
    const downloadBytes = vi.spyOn(download, 'downloadBytes').mockImplementation(() => undefined);
    const bytes = new Uint8Array([1, 2, 3]);
    const exportZip = vi.fn<ArchiveTransferPort['exportZip']>();
    exportZip.mockResolvedValueOnce({
      status: 'exported',
      bytes,
      counts,
      attachmentCount: 4,
    });
    const previewZip = vi.fn<ArchiveTransferPort['previewZip']>(() =>
      Promise.resolve({
        ...readyPreview(),
        attachmentInserts: 4,
        attachmentSkips: 1,
      }),
    );
    const restoreZip = vi.fn<ArchiveTransferPort['restoreZip']>(() =>
      Promise.resolve({
        status: 'imported',
        counts: { conversations: 1, messages: 2, skipped: 0, attachments: 4 },
        jobWritten: true,
      }),
    );
    const restoreArchive = vi.fn<ArchiveTransferPort['restoreArchive']>();
    const port: ArchiveTransferPort = {
      ...zipMethods(),
      exportJson: vi.fn(),
      exportMarkdown: vi.fn(),
      previewArchive: vi.fn(() => Promise.resolve(readyPreview())),
      restoreArchive,
      exportZip,
      previewZip,
      restoreZip,
    };
    render(<ArchiveTransfer port={port} />);

    await user.click(screen.getByRole('button', { name: 'Export ZIP' }));
    expect(
      await screen.findByText(
        'Exported total-recall-archive.zip. 1 conversations, 2 messages, and 4 attachments.',
      ),
    ).toBeTruthy();
    expect(downloadBytes).toHaveBeenCalledWith(
      'total-recall-archive.zip',
      bytes,
      'application/zip',
    );

    exportZip.mockResolvedValueOnce({
      status: 'not-restorable',
      issues: [{ code: 'too-many-records', entity: 'attachments' }],
      issuesTruncated: false,
    });
    await user.click(screen.getByRole('button', { name: 'Export ZIP' }));
    expect(
      await screen.findByText('Nothing was exported. The archive has too many records.'),
    ).toBeTruthy();
    expect(downloadBytes).toHaveBeenCalledOnce();

    await user.upload(screen.getByLabelText('JSON archive'), archiveFile('archive.json', '{}'));
    expect(await screen.findByText('Insert 1 conversations and 2 messages.')).toBeTruthy();
    expect(screen.queryByText('Insert 4 attachments.')).toBeNull();

    await user.upload(
      screen.getByLabelText('ZIP archive'),
      new File([bytes], 'archive.zip', { type: 'application/zip' }),
    );
    expect(await screen.findByText('Insert 4 attachments.')).toBeTruthy();
    expect(screen.getByText('Skip 1 attachments.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Import archive' }));
    expect(
      await screen.findByText(
        'Saved 1 conversations and 2 messages. Skipped 0 conversations. Saved 4 attachments.',
      ),
    ).toBeTruthy();
    expect(restoreZip).toHaveBeenCalledOnce();
    expect(restoreZip).toHaveBeenCalledWith(bytes, { onIdCollision: 'reject' });
    expect(restoreArchive).not.toHaveBeenCalled();
    downloadBytes.mockRestore();
  });

  it('rejects a file that is not a zip before previewing it', async () => {
    const user = userEvent.setup({ applyAccept: false });
    const previewZip = vi.fn<ArchiveTransferPort['previewZip']>();
    const port: ArchiveTransferPort = {
      ...zipMethods(),
      exportJson: vi.fn(),
      exportMarkdown: vi.fn(),
      previewArchive: vi.fn(),
      restoreArchive: vi.fn(),
      previewZip,
    };
    render(<ArchiveTransfer port={port} />);

    await user.upload(
      screen.getByLabelText('ZIP archive'),
      new File(['hello'], 'notes.txt', { type: 'text/plain' }),
    );
    expect(await screen.findByText('Choose a .zip archive.')).toBeTruthy();
    expect(previewZip).not.toHaveBeenCalled();
  });
});
