import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { MAX_ARCHIVE_BYTES } from '../../domain/limits.ts';
import type { LibraryMessageView } from '../../features/library/library-sections.ts';
import type { MarkdownImportPort } from '../../importers/markdown-import.ts';
import {
  previewMarkdownTranscript,
  type MarkdownTranscriptPreview,
} from '../../importers/markdown-transcript.ts';
import { checkMarkdownFile } from '../../platform/markdown-file.ts';
import { MessageList } from './MessageBlocks.tsx';
import styles from './library.module.css';

const PREVIEW_MESSAGE_LIMIT = 20;

export function MarkdownImport({ port }: { port?: MarkdownImportPort }) {
  const requestId = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [preview, setPreview] = useState<MarkdownTranscriptPreview | null>(null);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{ saved: number; total: number } | null>(null);

  useEffect(() => {
    return () => {
      requestId.current += 1;
      abortRef.current?.abort();
    };
  }, []);

  function onFile(event: ChangeEvent<HTMLInputElement>): void {
    const file = event.target.files?.item(0) ?? null;
    abortRef.current?.abort();
    const request = requestId.current + 1;
    requestId.current = request;
    setPreview(null);
    setReadError(null);
    setFailure(null);
    setResult(null);
    setProgress(null);
    setRunning(false);
    if (file === null) return;
    const checked = checkMarkdownFile(file, MAX_ARCHIVE_BYTES);
    if (!checked.ok) {
      setReadError(checked.message);
      return;
    }
    void file.text().then(
      (text) => {
        if (request !== requestId.current) return;
        try {
          setPreview(previewMarkdownTranscript(text));
        } catch {
          if (request !== requestId.current) return;
          setReadError('The file could not be previewed.');
        }
      },
      () => {
        if (request !== requestId.current) return;
        setReadError('The file could not be read.');
      },
    );
  }

  function confirm(): void {
    if (preview === null || !preview.valid || port === undefined || running) return;
    const request = requestId.current;
    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setResult(null);
    setFailure(null);
    setProgress({ saved: 0, total: preview.conversations.length });
    void port
      .run(preview, {
        signal: controller.signal,
        onProgress: (saved, total) => {
          if (request !== requestId.current) return;
          setProgress({ saved, total });
        },
      })
      .then(
        (outcome) => {
          if (request !== requestId.current) return;
          setRunning(false);
          if (outcome.status === 'completed') setResult('Import finished.');
          else if (outcome.status === 'cancelled') {
            setResult(
              `Import cancelled. Saved ${String(outcome.saved)} of ${String(outcome.total)}.`,
            );
          } else if (outcome.saved > 0) {
            setResult(`Saved ${String(outcome.saved)} of ${String(outcome.total)}.`);
          } else setFailure('Nothing was saved.');
        },
        () => {
          if (request !== requestId.current) return;
          setRunning(false);
          setFailure('Nothing was saved.');
        },
      );
  }

  return (
    <div>
      <p className={styles.listMessage}>
        A Markdown import adds conversations. The JSON file is what you restore.
      </p>
      <label>
        Markdown transcript
        <input type="file" accept=".md,.markdown,text/markdown,text/x-markdown" onChange={onFile} />
      </label>
      {readError === null ? null : <p role="alert">{readError}</p>}
      {failure === null ? null : <p role="alert">{failure}</p>}
      {preview === null ? null : (
        <MarkdownPreview
          preview={preview}
          canConfirm={preview.valid && port !== undefined && !running}
          running={running}
          progress={progress}
          result={result}
          onConfirm={confirm}
          onCancel={() => {
            abortRef.current?.abort();
          }}
        />
      )}
    </div>
  );
}

function MarkdownPreview({
  preview,
  canConfirm,
  running,
  progress,
  result,
  onConfirm,
  onCancel,
}: {
  preview: MarkdownTranscriptPreview;
  canConfirm: boolean;
  running: boolean;
  progress: { saved: number; total: number } | null;
  result: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const messages = preview.conversations.flatMap((conversation) => conversation.messages);
  const shown: LibraryMessageView[] = messages
    .slice(0, PREVIEW_MESSAGE_LIMIT)
    .map((message, index) => ({
      id: `preview-${String(index)}`,
      sequence: index,
      role: message.role,
      content: message.content,
      isPartial: false,
    }));

  return (
    <>
      <div role="status">
        <p>{preview.valid ? 'Valid preview' : 'Invalid preview'}</p>
        {preview.conversations.map((conversation, index) => (
          <p key={`${conversation.title ?? 'untitled'}-${String(index)}`}>
            <span className={styles.title}>{conversation.title ?? 'Untitled conversation'}</span>
            {` · ${String(conversation.messages.length)} in this conversation`}
          </p>
        ))}
        <p>{`${String(preview.conversations.length)} conversations`}</p>
        <p>{`${String(messages.length)} messages`}</p>
        {preview.warnings.map((warning, index) => (
          <p key={`${warning.code}-${String(index)}`}>{warning.message}</p>
        ))}
        {preview.warningsTruncated ? <p>More warnings were not shown.</p> : null}
        {preview.parseErrors.map((issue, index) => (
          <p key={`${issue.code}-${String(index)}`}>{issue.message}</p>
        ))}
        {messages.length > PREVIEW_MESSAGE_LIMIT ? (
          <p>{`Showing ${String(PREVIEW_MESSAGE_LIMIT)} of ${String(messages.length)}.`}</p>
        ) : null}
        <button type="button" disabled={!canConfirm} onClick={onConfirm}>
          Import transcript
        </button>
        {progress === null ? null : (
          <p>{`Saved ${String(progress.saved)} of ${String(progress.total)}.`}</p>
        )}
        {running ? (
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
        ) : null}
        {result === null ? null : <p>{result}</p>}
      </div>
      {shown.length === 0 ? null : <MessageList messages={shown} />}
    </>
  );
}
