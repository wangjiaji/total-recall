import { useRef, useState, type ChangeEvent } from 'react';
import { MAX_ARCHIVE_BYTES, MAX_ZIP_BYTES } from '../../domain/limits.ts';
import type { ArchiveTransferPort } from '../../features/library/archive-transfer-port.ts';
import {
  archiveIssueSummary,
  type RestoreArchiveResult,
  type RestoreZipResult,
} from '../../importers/archive-restore.ts';
import type { PreviewArchiveResult } from '../../importers/json-archive.ts';
import type { PreviewZipResult } from '../../importers/zip-archive.ts';
import { checkArchiveFile, checkZipFile, downloadFileName } from '../../platform/archive-file.ts';
import { downloadBytes, downloadText } from '../../platform/download-text.ts';
import styles from './library.module.css';

const JSON_NAME = 'total-recall-archive.json';
const ZIP_NAME = 'total-recall-archive.zip';
const MARKDOWN_NAME = 'total-recall-transcript.md';

type HeldArchive = { kind: 'json'; text: string } | { kind: 'zip'; bytes: Uint8Array };
type ShownPreview =
  { kind: 'json'; result: PreviewArchiveResult } | { kind: 'zip'; result: PreviewZipResult };

export function ArchiveTransfer({ port }: { port?: ArchiveTransferPort }) {
  const requestId = useRef(0);
  const confirming = useRef(false);
  const held = useRef<HeldArchive | null>(null);
  const jsonInput = useRef<HTMLInputElement>(null);
  const zipInput = useRef<HTMLInputElement>(null);
  const [jsonName, setJsonName] = useState(JSON_NAME);
  const [zipName, setZipName] = useState(ZIP_NAME);
  const [markdownName, setMarkdownName] = useState(MARKDOWN_NAME);
  const [readError, setReadError] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [phase, setPhase] = useState<'idle' | 'checking' | 'saving' | 'result'>('idle');
  const [preview, setPreview] = useState<ShownPreview | null>(null);
  const [collisionMode, setCollisionMode] = useState<'reject' | 'remap'>('reject');
  const [outcome, setOutcome] = useState<string | null>(null);

  function resetChoice(request: number): void {
    requestId.current = request;
    held.current = null;
    setPreview(null);
    setOutcome(null);
    setReadError(null);
    setNameError(null);
    setCollisionMode('reject');
    setPhase('idle');
  }

  function onFile(event: ChangeEvent<HTMLInputElement>): void {
    const input = event.currentTarget;
    const file = input.files?.item(0) ?? null;
    input.value = '';
    if (zipInput.current !== null) zipInput.current.value = '';
    const request = requestId.current + 1;
    resetChoice(request);
    if (file === null || port === undefined) return;
    const checked = checkArchiveFile(file, MAX_ARCHIVE_BYTES);
    if (!checked.ok) {
      setReadError(checked.message);
      return;
    }
    setPhase('checking');
    void file.text().then(
      (text) => {
        if (request !== requestId.current) return;
        held.current = { kind: 'json', text };
        void previewJson(text, 'reject', request);
      },
      () => {
        if (request !== requestId.current) return;
        setPhase('result');
        setReadError('The file could not be read.');
      },
    );
  }

  function onZip(event: ChangeEvent<HTMLInputElement>): void {
    const input = event.currentTarget;
    const file = input.files?.item(0) ?? null;
    input.value = '';
    if (jsonInput.current !== null) jsonInput.current.value = '';
    const request = requestId.current + 1;
    resetChoice(request);
    if (file === null || port === undefined) return;
    const checked = checkZipFile(file, MAX_ZIP_BYTES);
    if (!checked.ok) {
      setReadError(checked.message);
      return;
    }
    setPhase('checking');
    void file.arrayBuffer().then(
      (buffer) => {
        if (request !== requestId.current) return;
        const bytes = new Uint8Array(buffer);
        held.current = { kind: 'zip', bytes };
        void previewZipBytes(bytes, 'reject', request);
      },
      () => {
        if (request !== requestId.current) return;
        setPhase('result');
        setReadError('The file could not be read.');
      },
    );
  }

  async function previewJson(
    text: string,
    mode: 'reject' | 'remap',
    request: number,
  ): Promise<void> {
    if (port === undefined) return;
    setPhase('checking');
    setCollisionMode(mode);
    try {
      const next = await port.previewArchive(text, { onIdCollision: mode });
      if (request !== requestId.current) return;
      setPreview({ kind: 'json', result: next });
      setPhase('result');
    } catch {
      if (request !== requestId.current) return;
      setPreview(null);
      setPhase('result');
      setOutcome('Nothing was saved.');
    }
  }

  async function previewZipBytes(
    bytes: Uint8Array,
    mode: 'reject' | 'remap',
    request: number,
  ): Promise<void> {
    if (port === undefined) return;
    setPhase('checking');
    setCollisionMode(mode);
    try {
      const next = await port.previewZip(bytes, { onIdCollision: mode });
      if (request !== requestId.current) return;
      setPreview({ kind: 'zip', result: next });
      setPhase('result');
    } catch {
      if (request !== requestId.current) return;
      setPreview(null);
      setPhase('result');
      setOutcome('Nothing was saved.');
    }
  }

  function confirm(): void {
    const current = held.current;
    if (
      current === null ||
      port === undefined ||
      preview?.result.status !== 'ready' ||
      phase === 'saving' ||
      confirming.current
    ) {
      return;
    }
    const request = requestId.current;
    const mode = collisionMode;
    confirming.current = true;
    setPhase('saving');
    setOutcome(null);
    const pending =
      current.kind === 'json'
        ? port.restoreArchive(current.text, { onIdCollision: mode })
        : port.restoreZip(current.bytes, { onIdCollision: mode });
    void pending.then(
      (result) => {
        confirming.current = false;
        if (request !== requestId.current) return;
        setPhase('result');
        setOutcome(restoreMessage(result));
        if (result.status === 'imported') {
          requestId.current += 1;
          held.current = null;
          setPreview(null);
        }
      },
      () => {
        confirming.current = false;
        if (request !== requestId.current) return;
        setPhase('result');
        setOutcome('Nothing was saved.');
      },
    );
  }

  function exportJson(): void {
    if (port === undefined) return;
    const name = downloadFileName(jsonName, '.json');
    if (name === undefined) {
      setNameError('Choose a single file name ending in .json.');
      return;
    }
    setNameError(null);
    void port.exportJson().then(
      (result) => {
        if (result.status === 'exported') {
          downloadText(name, result.json, 'application/json');
          const omitted = result.attachmentsOmitted ? ' Attachments are not included.' : '';
          setOutcome(
            `Exported ${name}. ${String(result.counts.conversations)} conversations and ${String(result.counts.messages)} messages.${omitted}`,
          );
          return;
        }
        const details = result.issues.map((issue) => archiveIssueSummary(issue.code)).join(' ');
        setOutcome(`Nothing was exported. ${details}`.trim());
      },
      () => {
        setOutcome('Nothing was exported.');
      },
    );
  }

  function exportZip(): void {
    if (port === undefined) return;
    const name = downloadFileName(zipName, '.zip');
    if (name === undefined) {
      setNameError('Choose a single file name ending in .zip.');
      return;
    }
    setNameError(null);
    void port.exportZip().then(
      (result) => {
        if (result.status === 'exported') {
          downloadBytes(name, result.bytes, 'application/zip');
          setOutcome(
            `Exported ${name}. ${String(result.counts.conversations)} conversations, ${String(result.counts.messages)} messages, and ${String(result.attachmentCount)} attachments.`,
          );
          return;
        }
        const details = result.issues.map((issue) => archiveIssueSummary(issue.code)).join(' ');
        setOutcome(`Nothing was exported. ${details}`.trim());
      },
      () => {
        setOutcome('Nothing was exported.');
      },
    );
  }

  function exportMarkdown(): void {
    if (port === undefined) return;
    const name = downloadFileName(markdownName, '.md');
    if (name === undefined) {
      setNameError('Choose a single file name ending in .md.');
      return;
    }
    setNameError(null);
    void port.exportMarkdown().then(
      (result) => {
        if (result.status === 'empty') {
          setOutcome('There is nothing to export.');
          return;
        }
        if (result.status === 'too-large') {
          setOutcome('Nothing was exported. The file is larger than the archive limit.');
          return;
        }
        downloadText(name, result.markdown, 'text/markdown');
        setOutcome(
          `Exported ${name}. ${String(result.counts.conversations)} conversations and ${String(result.counts.messages)} messages.`,
        );
      },
      () => {
        setOutcome('Nothing was exported.');
      },
    );
  }

  const shown = preview?.result ?? null;
  const canConfirm = shown?.status === 'ready' && phase !== 'saving' && phase !== 'checking';

  return (
    <div>
      <p className={styles.listMessage}>
        The JSON file is what you restore. Importing a Markdown export back into the same library
        adds new conversations rather than merging with the originals. Conversations are listed in a
        stable transcript order.
      </p>
      <label>
        JSON file name
        <input
          value={jsonName}
          onChange={(event) => {
            setJsonName(event.target.value);
          }}
        />
      </label>
      <button type="button" disabled={port === undefined} onClick={exportJson}>
        Export JSON
      </button>
      <label>
        ZIP file name
        <input
          value={zipName}
          onChange={(event) => {
            setZipName(event.target.value);
          }}
        />
      </label>
      <button type="button" disabled={port === undefined} onClick={exportZip}>
        Export ZIP
      </button>
      <label>
        Markdown file name
        <input
          value={markdownName}
          onChange={(event) => {
            setMarkdownName(event.target.value);
          }}
        />
      </label>
      <button type="button" disabled={port === undefined} onClick={exportMarkdown}>
        Export Markdown
      </button>
      <label>
        JSON archive
        <input
          ref={jsonInput}
          type="file"
          accept=".json,application/json,text/json"
          onChange={onFile}
        />
      </label>
      <label>
        ZIP archive
        <input
          ref={zipInput}
          type="file"
          accept=".zip,application/zip,application/x-zip-compressed"
          onChange={onZip}
        />
      </label>
      {nameError === null ? null : <p role="alert">{nameError}</p>}
      {readError === null ? null : <p role="alert">{readError}</p>}
      {phase === 'checking' ? <p role="status">Checking the archive.</p> : null}
      {phase === 'saving' ? <p role="status">Saving the archive.</p> : null}
      {preview === null ? null : (
        <ArchivePreview
          preview={preview.result}
          attachments={
            preview.kind === 'zip' && preview.result.status !== 'invalid'
              ? {
                  inserts: preview.result.attachmentInserts,
                  skips: preview.result.attachmentSkips,
                }
              : undefined
          }
          canConfirm={canConfirm}
          canRemap={
            collisionMode === 'reject' && preview.result.status === 'blocked' && phase !== 'saving'
          }
          onConfirm={confirm}
          onRemap={() => {
            const current = held.current;
            if (current === null) return;
            if (current.kind === 'json') void previewJson(current.text, 'remap', requestId.current);
            else void previewZipBytes(current.bytes, 'remap', requestId.current);
          }}
        />
      )}
      {outcome === null ? null : <p role="status">{outcome}</p>}
    </div>
  );
}

function ArchivePreview({
  preview,
  attachments,
  canConfirm,
  canRemap,
  onConfirm,
  onRemap,
}: {
  preview: PreviewArchiveResult | PreviewZipResult;
  attachments: { inserts: number; skips: number } | undefined;
  canConfirm: boolean;
  canRemap: boolean;
  onConfirm: () => void;
  onRemap: () => void;
}) {
  if (preview.status === 'invalid') {
    return (
      <div>
        <p>Nothing was saved.</p>
        {preview.issues.map((issue, index) => (
          <p key={`${issue.code}-${String(index)}`}>{archiveIssueSummary(issue.code)}</p>
        ))}
      </div>
    );
  }
  return (
    <div>
      <p>{`Insert ${String(preview.inserts.conversations)} conversations and ${String(preview.inserts.messages)} messages.`}</p>
      <p>{`New ids: ${String(preview.remapped.conversations)} conversations and ${String(preview.remapped.messages)} messages.`}</p>
      <p>{`Skip ${String(preview.skips.conversations)} conversations.`}</p>
      {attachments === undefined ? null : (
        <p>{`Insert ${String(attachments.inserts)} attachments.`}</p>
      )}
      {attachments === undefined ? null : <p>{`Skip ${String(attachments.skips)} attachments.`}</p>}
      {preview.collisions.map((collision, index) => (
        <p key={`${collision.code}-${String(index)}`}>{archiveIssueSummary(collision.code)}</p>
      ))}
      {preview.status === 'blocked' ? <p>Nothing was saved.</p> : null}
      {canRemap ? (
        <button type="button" onClick={onRemap}>
          Import with new ids
        </button>
      ) : null}
      <button type="button" disabled={!canConfirm} onClick={onConfirm}>
        Import archive
      </button>
    </div>
  );
}

function restoreMessage(result: RestoreArchiveResult | RestoreZipResult): string {
  if (result.status !== 'imported') return 'Nothing was saved.';
  const saved = `Saved ${String(result.counts.conversations)} conversations and ${String(result.counts.messages)} messages. Skipped ${String(result.counts.skipped)} conversations.`;
  if (!('attachments' in result.counts)) return saved;
  return `${saved} Saved ${String(result.counts.attachments)} attachments.`;
}
