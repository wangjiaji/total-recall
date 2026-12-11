import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { MAX_ARCHIVE_BYTES } from '../../domain/limits.ts';
import { parseChatGptExport } from '../../importers/chatgpt-export.ts';
import type { ChatGptExportParseResult } from '../../importers/chatgpt-export.ts';
import type { ChatGptImportPlan, ChatGptImportPort } from '../../importers/chatgpt-import.ts';
import { checkChatGptFile } from '../../platform/chatgpt-file.ts';
import { yieldToMain } from '../../platform/yield-to-main.ts';
import styles from './library.module.css';

const TITLE_LIMIT = 20;
const WARNING_LIMIT = 20;
const IMPORT_FAILED = 'The import could not be saved.';

const DISPOSITION_LABEL = {
  create: 'New',
  aligned: 'Update',
  'live-capture': 'Already captured from ChatGPT',
  stale: 'Older export',
  'ambiguous-time': 'No export time',
  diverged: 'Transcript diverged',
  trashed: 'In Trash',
} as const;

const SKIP_LABEL: Record<string, string> = {
  'invalid-conversation': 'Unrecognized conversation',
  'missing-id': 'Missing conversation id',
  'duplicate-source-id': 'Duplicate conversation',
  'missing-current-node': 'Missing current message',
  'broken-parent': 'Broken transcript',
  cycle: 'Cyclic transcript',
  'empty-messages': 'Empty transcript',
  'too-many-messages': 'Too many messages',
  'too-many-blocks': 'Too many blocks',
  'text-too-long': 'Text over the limit',
  'invalid-snapshot': 'Invalid conversation',
  'conversation-cap': 'Over the conversation limit',
  'message-cap': 'Over the message limit',
};

export function ChatGptImport({ port }: { port?: ChatGptImportPort }) {
  const requestId = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const parsedRef = useRef<ChatGptExportParseResult | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [preview, setPreview] = useState<ChatGptImportPlan | null>(null);
  const [planning, setPlanning] = useState(false);
  const [running, setRunning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ saved: number; total: number } | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [replaceAmbiguous, setReplaceAmbiguous] = useState(false);

  useEffect(() => {
    return () => {
      requestId.current += 1;
      abortRef.current?.abort();
    };
  }, []);

  function onFile(event: ChangeEvent<HTMLInputElement>): void {
    const input = event.currentTarget;
    const file = input.files?.item(0) ?? null;
    input.value = '';
    const request = requestId.current + 1;
    requestId.current = request;
    abortRef.current?.abort();
    abortRef.current = null;
    parsedRef.current = null;
    setPreview(null);
    setReadError(null);
    setFailure(null);
    setPlanning(false);
    setRunning(false);
    setProgress(null);
    setResult(null);
    setReplaceAmbiguous(false);
    if (file === null) return;
    const checked = checkChatGptFile(file, MAX_ARCHIVE_BYTES);
    if (!checked.ok) {
      setReadError(checked.message);
      return;
    }
    void file.text().then(
      (text) => {
        if (request !== requestId.current) return;
        void previewFile(text, request);
      },
      () => {
        if (request !== requestId.current) return;
        setReadError('The file could not be read.');
      },
    );
  }

  async function previewFile(text: string, request: number): Promise<void> {
    setPlanning(true);
    try {
      const parsed = await parseChatGptExport(text, {
        now: () => new Date().toISOString(),
        yieldNow: yieldToMain,
      });
      if (request !== requestId.current) return;
      parsedRef.current = parsed.valid ? parsed : null;
      if (!parsed.valid || port === undefined) {
        setPreview({
          valid: parsed.valid,
          conversations: parsed.conversations.map((conversation) => ({
            recordIndex: conversation.recordIndex,
            messageCount: conversation.snapshot.messages.length,
            disposition: 'create',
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
        });
        return;
      }
      const planned = await port.plan(parsed);
      if (request !== requestId.current) return;
      setPreview(planned);
    } catch {
      if (request !== requestId.current) return;
      setFailure('The export could not be checked.');
    } finally {
      if (request === requestId.current) setPlanning(false);
    }
  }

  function settle(request: number, apply: () => void): void {
    if (request !== requestId.current) return;
    setRunning(false);
    apply();
    const parsed = parsedRef.current;
    if (parsed?.valid === true && port !== undefined) void refreshPlan(parsed, request);
  }

  async function refreshPlan(parsed: ChatGptExportParseResult, request: number): Promise<void> {
    if (port === undefined) return;
    setPlanning(true);
    try {
      const planned = await port.plan(parsed);
      if (request !== requestId.current) return;
      setPreview(planned);
    } catch {
      // The import outcome is already shown. A failed refresh leaves that message in place.
    } finally {
      if (request === requestId.current) setPlanning(false);
    }
  }

  function confirm(): void {
    if (preview === null || port === undefined || running || planning || busy) return;
    const request = requestId.current;
    const controller = new AbortController();
    abortRef.current = controller;
    const total = includedCount(preview, replaceAmbiguous);
    setBusy(true);
    setRunning(true);
    setResult(null);
    setFailure(null);
    setProgress({ saved: 0, total });
    void port
      .run(preview, {
        signal: controller.signal,
        replaceAmbiguous,
        onProgress: (saved, nextTotal) => {
          if (request !== requestId.current) return;
          setProgress({ saved, total: nextTotal });
        },
      })
      .then(
        (outcome) => {
          settle(request, () => {
            if (outcome.status === 'completed') setResult('Import finished.');
            else if (outcome.status === 'cancelled') {
              setResult('Import cancelled. Saved conversations were kept.');
            } else setFailure(IMPORT_FAILED);
          });
        },
        () => {
          settle(request, () => {
            setFailure(IMPORT_FAILED);
          });
        },
      )
      .finally(() => {
        setBusy(false);
      });
  }

  const ambiguous =
    preview?.conversations.filter((conversation) => conversation.disposition === 'ambiguous-time')
      .length ?? 0;
  const canConfirm =
    port !== undefined &&
    preview !== null &&
    preview.valid &&
    !running &&
    !planning &&
    !busy &&
    (preview.conversations.some(
      (conversation) =>
        conversation.disposition === 'create' || conversation.disposition === 'aligned',
    ) ||
      (ambiguous > 0 && replaceAmbiguous));

  return (
    <div>
      <p className={styles.listMessage}>
        Choose conversations.json from the ChatGPT export, not the zip.
      </p>
      <label>
        ChatGPT export
        <input type="file" accept=".json,application/json,text/json,text/plain" onChange={onFile} />
      </label>
      {readError === null ? null : <p role="alert">{readError}</p>}
      {failure === null ? null : <p role="alert">{failure}</p>}
      {planning ? <p role="status">Checking saved conversations.</p> : null}
      {preview === null ? null : (
        <ChatGptPreview
          preview={preview}
          replaceAmbiguous={replaceAmbiguous}
          onReplaceAmbiguous={setReplaceAmbiguous}
          canConfirm={canConfirm}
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

function includedCount(preview: ChatGptImportPlan, replaceAmbiguous: boolean): number {
  return preview.conversations.filter(
    (conversation) =>
      conversation.disposition === 'create' ||
      conversation.disposition === 'aligned' ||
      (conversation.disposition === 'ambiguous-time' && replaceAmbiguous),
  ).length;
}

function ChatGptPreview({
  preview,
  replaceAmbiguous,
  onReplaceAmbiguous,
  canConfirm,
  running,
  progress,
  result,
  onConfirm,
  onCancel,
}: {
  preview: ChatGptImportPlan;
  replaceAmbiguous: boolean;
  onReplaceAmbiguous: (value: boolean) => void;
  canConfirm: boolean;
  running: boolean;
  progress: { saved: number; total: number } | null;
  result: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (!preview.valid) {
    return (
      <>
        {preview.parseErrors.map((issue) => (
          <p key={issue.code} role="alert">
            {issue.message}
          </p>
        ))}
      </>
    );
  }

  const messages = preview.conversations.reduce(
    (total, conversation) => total + conversation.messageCount,
    0,
  );
  const counts = new Map<string, number>();
  for (const conversation of preview.conversations) {
    const label = DISPOSITION_LABEL[conversation.disposition];
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  for (const skip of preview.skipped) {
    const label = SKIP_LABEL[skip.code] ?? 'Skipped conversation';
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  const warnings = [
    ...preview.warnings,
    ...preview.conversations.flatMap((conversation) => conversation.warnings),
  ];
  const titles = [
    ...preview.conversations.map((conversation) => ({
      index: conversation.recordIndex,
      title: conversation.title ?? 'Untitled conversation',
    })),
    ...preview.skipped.flatMap((skip) =>
      skip.title === undefined ? [] : [{ index: skip.recordIndex, title: skip.title }],
    ),
  ].sort((left, right) => left.index - right.index);
  const ambiguous = preview.conversations.some(
    (conversation) => conversation.disposition === 'ambiguous-time',
  );

  return (
    <div>
      <p>{`${String(preview.conversations.length)} conversations`}</p>
      <p>{`${String(messages)} messages`}</p>
      {[...counts.entries()].map(([label, count]) => (
        <p key={label}>{`${label}: ${String(count)}`}</p>
      ))}
      {warnings.slice(0, WARNING_LIMIT).map((warning, index) => (
        <p key={`${warning.code}-${String(index)}`}>{warning.message}</p>
      ))}
      {preview.warningsTruncated || warnings.length > WARNING_LIMIT ? (
        <p>More warnings were not shown.</p>
      ) : null}
      {titles.slice(0, TITLE_LIMIT).map((item) => (
        <p key={`${String(item.index)}-${item.title}`} className={styles.title}>
          {item.title}
        </p>
      ))}
      {titles.length > TITLE_LIMIT ? (
        <p>{`Showing ${String(TITLE_LIMIT)} of ${String(titles.length)}.`}</p>
      ) : null}
      {ambiguous ? (
        <label>
          <input
            type="checkbox"
            checked={replaceAmbiguous}
            onChange={(event) => {
              onReplaceAmbiguous(event.target.checked);
            }}
          />
          Import existing conversations that have no export time
        </label>
      ) : null}
      <button type="button" disabled={!canConfirm} onClick={onConfirm}>
        Import conversations
      </button>
      {progress === null ? null : (
        <p role="status">{`Saved ${String(progress.saved)} of ${String(progress.total)}.`}</p>
      )}
      {running ? (
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      ) : null}
      {result === null ? null : <p>{result}</p>}
    </div>
  );
}
