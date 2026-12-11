import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
  type SubmitEvent,
} from 'react';
import type {
  LibraryConversationDetail,
  LibraryConversationSummary,
  LibraryProjectView,
  LibraryRenameError,
} from '../../features/library/library-sections.ts';
import { LibraryRenameError as RenameError } from '../../features/library/library-sections.ts';
import { ConversationSummaryContent } from './ConversationSummary.tsx';
import { MessageList } from './MessageBlocks.tsx';
import { ReaderOrganize, messageSnapshot } from './ReaderOrganize.tsx';
import { type ExcerptSnapshot } from './reader-selection.ts';
import styles from './library.module.css';

export type ReaderModel =
  | { phase: 'hidden' }
  | { phase: 'loading' }
  | { phase: 'error'; code: 'conversation-missing' | 'conversation-unavailable' }
  | { phase: 'ready'; detail: LibraryConversationDetail };

export interface MessageFocusRequest {
  readonly messageId?: string;
  readonly nonce: number;
  readonly focus: boolean;
}

type RenameCode = LibraryRenameError['code'];

export function ReaderPane({
  summary,
  projects,
  model,
  openFailed,
  onRetryRead,
  onRename,
  onOpenUrl,
  onSetPinned,
  onSetArchived,
  onSetProject,
  onAssignTag,
  onRemoveTag,
  onSaveMessage,
  onSaveExcerpt,
  onDeleteSavedItem,
  onTrash,
  onRestore,
  onDeleteForever,
  messageFocus = null,
}: {
  summary: LibraryConversationSummary | null;
  projects: readonly LibraryProjectView[];
  model: ReaderModel;
  openFailed: boolean;
  onRetryRead: () => void;
  onRename: (id: string, title: string) => Promise<{ title: string }>;
  onOpenUrl: (url: string) => Promise<void>;
  onSetPinned: (id: string, pinned: boolean) => Promise<void>;
  onSetArchived: (id: string, archived: boolean) => Promise<void>;
  onSetProject: (id: string, projectId: string | undefined) => Promise<void>;
  onAssignTag: (id: string, name: string) => Promise<void>;
  onRemoveTag: (conversationId: string, tagId: string) => Promise<void>;
  onSaveMessage: (input: {
    conversationId: string;
    messageId: string;
    userNote?: string;
  }) => Promise<void>;
  onSaveExcerpt: (input: {
    conversationId: string;
    exactText: string;
    messageId?: string;
    startOffset?: number;
    endOffset?: number;
    userNote?: string;
  }) => Promise<void>;
  onDeleteSavedItem: (id: string) => Promise<void>;
  onTrash: (id: string) => Promise<void>;
  onRestore: (id: string) => Promise<void>;
  onDeleteForever: (id: string) => Promise<void>;
  messageFocus?: MessageFocusRequest | null;
}) {
  const summaryId = summary?.id ?? null;
  const [trackedId, setTrackedId] = useState(summaryId);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);
  const [renameError, setRenameError] = useState<{ id: string; code: RenameCode } | null>(null);
  const [editGeneration, setEditGeneration] = useState(0);
  const titleRef = useRef<HTMLInputElement>(null);
  const editRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const focusTitle = useRef(false);
  const focusEdit = useRef(false);
  const summaryIdRef = useRef(summaryId);
  const editGenerationRef = useRef(editGeneration);
  const [pending, setPending] = useState<ExcerptSnapshot | null>(null);

  if (summaryId !== trackedId) {
    setTrackedId(summaryId);
    setEditingId(null);
    setDraft('');
    setRenameError(null);
    setSavingId(null);
    setPending(null);
    setEditGeneration(editGeneration + 1);
  }

  useLayoutEffect(() => {
    summaryIdRef.current = summaryId;
    editGenerationRef.current = editGeneration;
  });

  const readyDetail = model.phase === 'ready' ? model.detail : null;
  const focusNonce = messageFocus?.nonce;
  const focusMessageId = messageFocus?.messageId;
  const focusMessage = messageFocus?.focus ?? false;
  const appliedFocusNonce = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (focusNonce === undefined || focusMessageId === undefined) return;
    if (appliedFocusNonce.current === focusNonce) return;
    if (readyDetail === null || summaryId !== readyDetail.id) return;
    const node = document.getElementById(`library-message-${focusMessageId}`);
    if (!(node instanceof HTMLElement)) return;
    node.scrollIntoView({ block: 'nearest' });
    if (focusMessage) node.focus();
    appliedFocusNonce.current = focusNonce;
  }, [focusMessage, focusMessageId, focusNonce, readyDetail, summaryId]);

  useEffect(() => {
    if (focusTitle.current) {
      titleRef.current?.focus();
      focusTitle.current = false;
    }
    if (focusEdit.current) {
      editRef.current?.focus();
      focusEdit.current = false;
    }
  });

  if (!summary || model.phase === 'hidden') {
    return (
      <section aria-label="Reader" tabIndex={0} className={styles.reader}>
        <p>Select a conversation.</p>
      </section>
    );
  }

  const selected = summary;
  const editing = editingId === selected.id;
  const saving = savingId === selected.id && editing;
  const visibleError = renameError?.id === selected.id ? renameError : null;

  const beginEdit = (): void => {
    setEditingId(selected.id);
    setDraft(selected.title);
    setRenameError(null);
    focusTitle.current = true;
  };

  const cancel = (): void => {
    setEditingId(null);
    setDraft('');
    setRenameError(null);
    setSavingId(null);
    setEditGeneration(editGeneration + 1);
    focusEdit.current = true;
  };

  const onFormKeyDown = (event: KeyboardEvent<HTMLFormElement>): void => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    cancel();
  };

  const save = async (event: SubmitEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (savingId === selected.id) return;
    const id = selected.id;
    const value = draft;
    const generation = editGeneration;
    setSavingId(id);
    setRenameError(null);
    try {
      await onRename(id, value);
      if (generation !== editGenerationRef.current || summaryIdRef.current !== id) return;
      setEditingId(null);
      setDraft('');
      focusEdit.current = true;
    } catch (error) {
      if (generation !== editGenerationRef.current || summaryIdRef.current !== id) return;
      setRenameError({ id, code: renameCode(error) });
    } finally {
      if (generation === editGenerationRef.current) {
        setSavingId((current) => (current === id ? null : current));
      }
    }
  };

  return (
    <section aria-label="Reader" tabIndex={0} className={styles.reader}>
      <ConversationSummaryContent summary={selected} />
      {editing ? (
        <form
          onSubmit={(event) => {
            void save(event);
          }}
          onKeyDown={onFormKeyDown}
        >
          <input
            ref={titleRef}
            aria-label="Title"
            value={draft}
            onChange={(event) => {
              setDraft(event.target.value);
            }}
          />
          <button type="submit" disabled={saving}>
            Save title
          </button>
          <button type="button" onClick={cancel}>
            Cancel
          </button>
        </form>
      ) : (
        <button ref={editRef} type="button" onClick={beginEdit}>
          Edit title
        </button>
      )}
      {saving ? <p role="status">Saving title.</p> : null}
      {visibleError ? <p role="alert">{renameErrorMessage(visibleError.code)}</p> : null}
      <ReaderOrganize
        key={selected.id}
        summary={selected}
        projects={projects}
        detail={model.phase === 'ready' ? model.detail : null}
        listRef={listRef}
        pending={pending}
        onPending={setPending}
        onSetPinned={onSetPinned}
        onSetArchived={onSetArchived}
        onSetProject={onSetProject}
        onAssignTag={onAssignTag}
        onRemoveTag={onRemoveTag}
        onSaveMessage={onSaveMessage}
        onSaveExcerpt={onSaveExcerpt}
        onDeleteSavedItem={onDeleteSavedItem}
        onTrash={onTrash}
        onRestore={onRestore}
        onDeleteForever={onDeleteForever}
      />
      <ReaderBody
        model={model}
        openFailed={openFailed}
        listRef={listRef}
        onRetryRead={onRetryRead}
        onOpenUrl={onOpenUrl}
        onSaveMessage={(message) => {
          setPending(messageSnapshot(message));
        }}
      />
    </section>
  );
}

function ReaderBody({
  model,
  openFailed,
  listRef,
  onRetryRead,
  onOpenUrl,
  onSaveMessage,
}: {
  model: ReaderModel;
  openFailed: boolean;
  listRef: RefObject<HTMLOListElement | null>;
  onRetryRead: () => void;
  onOpenUrl: (url: string) => Promise<void>;
  onSaveMessage: (message: LibraryConversationDetail['messages'][number]) => void;
}) {
  if (model.phase === 'hidden') return null;
  if (model.phase === 'loading') {
    return <p role="status">Loading messages.</p>;
  }
  if (model.phase === 'error') {
    return (
      <div>
        <p role="alert">{readErrorMessage(model.code)}</p>
        {model.code === 'conversation-unavailable' ? (
          <button type="button" onClick={onRetryRead}>
            Try again
          </button>
        ) : null}
      </div>
    );
  }

  const sourceUrl = model.detail.sourceUrl;
  return (
    <div>
      {sourceUrl !== undefined ? (
        <>
          <p className={styles.sourceUrl}>{sourceUrl}</p>
          <button
            type="button"
            onClick={() => {
              void onOpenUrl(sourceUrl);
            }}
          >
            Open original
          </button>
        </>
      ) : (
        <p>Original page is unavailable.</p>
      )}
      {openFailed ? <p role="alert">Could not open the original page.</p> : null}
      {model.detail.messages.length === 0 ? (
        <p>No messages in this conversation.</p>
      ) : (
        <MessageList
          messages={model.detail.messages}
          attachments={model.detail.files}
          listRef={listRef}
          onSaveMessage={onSaveMessage}
        />
      )}
    </div>
  );
}

function readErrorMessage(code: 'conversation-missing' | 'conversation-unavailable'): string {
  switch (code) {
    case 'conversation-missing':
      return 'This conversation is no longer available.';
    case 'conversation-unavailable':
      return 'Could not load this conversation.';
  }
}

function renameErrorMessage(code: RenameCode): string {
  switch (code) {
    case 'conversation-missing':
      return 'This conversation is no longer available.';
    case 'title-too-long':
      return 'Title must be 2048 characters or fewer.';
    case 'rename-failed':
      return 'Could not save the title.';
  }
}

function renameCode(error: unknown): RenameCode {
  if (error instanceof RenameError && error.code !== 'rename-failed') {
    return error.code;
  }
  return 'rename-failed';
}
