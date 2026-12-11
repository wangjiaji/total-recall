import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
  type SubmitEvent,
} from 'react';
import { messagePlainText } from '../../domain/message-plain-text.ts';
import type {
  LibraryConversationDetail,
  LibraryConversationSummary,
  LibraryProjectView,
  LibrarySavedItemView,
} from '../../features/library/library-sections.ts';
import { ConfirmDelete, organizeMessage } from './OrganizerPanels.tsx';
import { snapshotReaderSelection, type ExcerptSnapshot } from './reader-selection.ts';
import styles from './library.module.css';

export function ReaderOrganize({
  summary,
  projects,
  detail,
  listRef,
  pending,
  onPending,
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
}: {
  summary: LibraryConversationSummary;
  projects: readonly LibraryProjectView[];
  detail: LibraryConversationDetail | null;
  listRef: RefObject<HTMLOListElement | null>;
  pending: ExcerptSnapshot | null;
  onPending: Dispatch<SetStateAction<ExcerptSnapshot | null>>;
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
}) {
  const [error, setError] = useState<string | null>(null);
  const [tagName, setTagName] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [canSaveSelection, setCanSaveSelection] = useState(false);
  const [trackedPending, setTrackedPending] = useState(pending);
  const noteRef = useRef<HTMLInputElement>(null);
  if (pending !== trackedPending) {
    setTrackedPending(pending);
    setNote('');
    setError(null);
  }

  useEffect(() => {
    if (pending) noteRef.current?.focus();
  }, [pending]);

  useEffect(() => {
    const update = (): void => {
      const list = listRef.current;
      const selection = document.getSelection();
      if (!list || !selection || selection.rangeCount === 0 || selection.isCollapsed) {
        setCanSaveSelection(false);
        return;
      }
      const range = selection.getRangeAt(0);
      setCanSaveSelection(
        selection.toString().length > 0 &&
          list.contains(range.startContainer) &&
          list.contains(range.endContainer),
      );
    };
    document.addEventListener('selectionchange', update);
    return () => {
      document.removeEventListener('selectionchange', update);
    };
  }, [listRef]);

  async function run(work: () => Promise<void>): Promise<void> {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (caught) {
      setError(organizeMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.actions}>
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          void run(() => onSetPinned(summary.id, !summary.pinned));
        }}
      >
        {summary.pinned ? 'Unpin' : 'Pin'}
      </button>
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          void run(() => onSetArchived(summary.id, !summary.archived));
        }}
      >
        {summary.archived ? 'Unarchive' : 'Archive'}
      </button>
      {summary.trashedAt === undefined ? (
        <ConfirmDelete
          label="Delete"
          confirm="Move this chat to Trash? Capture leaves it alone until you restore it."
          disabled={busy}
          onDelete={() => onTrash(summary.id)}
        />
      ) : (
        <>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              void run(() => onRestore(summary.id));
            }}
          >
            Restore
          </button>
          <ConfirmDelete
            label="Delete permanently"
            confirm="Delete this chat permanently? Its messages, saved excerpts, and attachments are removed."
            disabled={busy}
            onDelete={() => onDeleteForever(summary.id)}
          />
        </>
      )}
      <label>
        Project
        <select
          value={summary.projectId ?? ''}
          disabled={busy}
          onChange={(event) => {
            const value = event.target.value;
            void run(() => onSetProject(summary.id, value === '' ? undefined : value));
          }}
        >
          <option value="">No project</option>
          {projects.map((project) => (
            <option key={project.id} value={project.id}>
              {project.name}
            </option>
          ))}
        </select>
      </label>
      <ul>
        {summary.tags.map((tag) => (
          <li key={tag.id}>
            <span>{tag.name}</span>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                void run(() => onRemoveTag(summary.id, tag.id));
              }}
            >
              {`Remove ${tag.name}`}
            </button>
          </li>
        ))}
      </ul>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            await onAssignTag(summary.id, tagName);
            setTagName('');
          });
        }}
      >
        <label>
          Add tag
          <input
            value={tagName}
            onChange={(event) => {
              setTagName(event.target.value);
            }}
          />
        </label>
        <button type="submit" disabled={busy}>
          Add tag
        </button>
      </form>
      <button
        type="button"
        disabled={busy || detail === null || !canSaveSelection}
        onMouseDown={(event) => {
          event.preventDefault();
        }}
        onClick={() => {
          const list = listRef.current;
          if (!list) return;
          const snapshot = snapshotReaderSelection(list);
          if (!snapshot) return;
          setNote('');
          setError(null);
          onPending(snapshot);
        }}
      >
        Save selected text
      </button>
      {pending ? (
        <form
          onSubmit={(event) => {
            void savePending(event);
          }}
        >
          <p className={styles.savedText}>{pending.exactText}</p>
          <label>
            Note
            <input
              ref={noteRef}
              value={note}
              onChange={(event) => {
                setNote(event.target.value);
              }}
            />
          </label>
          <button type="submit" disabled={busy}>
            Save
          </button>
          <button
            type="button"
            onClick={() => {
              onPending(null);
              setNote('');
            }}
          >
            Cancel
          </button>
        </form>
      ) : null}
      {error ? <p role="alert">{error}</p> : null}
      {detail ? (
        <SavedList
          items={detail.savedItems}
          messages={detail.messages}
          busy={busy}
          onDelete={(id) => {
            void run(() => onDeleteSavedItem(id));
          }}
        />
      ) : null}
    </div>
  );

  async function savePending(event: SubmitEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const submitted = pending;
    if (!submitted) return;
    await run(async () => {
      const userNote = note;
      if (submitted.mode === 'message' && submitted.messageId !== undefined) {
        await onSaveMessage({
          conversationId: summary.id,
          messageId: submitted.messageId,
          userNote,
        });
      } else {
        await onSaveExcerpt({
          conversationId: summary.id,
          exactText: submitted.exactText,
          ...(submitted.messageId !== undefined ? { messageId: submitted.messageId } : {}),
          ...(submitted.startOffset !== undefined ? { startOffset: submitted.startOffset } : {}),
          ...(submitted.endOffset !== undefined ? { endOffset: submitted.endOffset } : {}),
          userNote,
        });
      }
      onPending((current) => (current === submitted ? null : current));
    });
  }
}

function SavedList({
  items,
  messages,
  busy,
  onDelete,
}: {
  items: readonly LibrarySavedItemView[];
  messages: LibraryConversationDetail['messages'];
  busy: boolean;
  onDelete: (id: string) => void;
}) {
  const [confirmId, setConfirmId] = useState<string | null>(null);
  if (items.length === 0) return null;
  return (
    <ul>
      {items.map((item) => {
        const messageId = item.messageId;
        const sourceId =
          messageId !== undefined && messages.some((message) => message.id === messageId)
            ? messageId
            : undefined;
        return (
          <li key={item.id}>
            <p className={styles.savedText}>{item.exactText}</p>
            {item.userNote !== undefined ? <p>{item.userNote}</p> : null}
            {sourceId !== undefined ? (
              <button
                type="button"
                onClick={() => {
                  const node = document.getElementById(`library-message-${sourceId}`);
                  if (!(node instanceof HTMLElement)) return;
                  node.scrollIntoView({ block: 'nearest' });
                  node.focus();
                }}
              >
                Show source
              </button>
            ) : null}
            {confirmId === item.id ? (
              <>
                <button
                  type="button"
                  disabled={busy}
                  aria-label={savedActionName('Confirm delete', item.exactText)}
                  onClick={() => {
                    onDelete(item.id);
                  }}
                >
                  Confirm delete
                </button>
                <button
                  type="button"
                  disabled={busy}
                  aria-label={savedActionName('Cancel delete', item.exactText)}
                  onClick={() => {
                    setConfirmId(null);
                  }}
                >
                  Cancel
                </button>
              </>
            ) : (
              <button
                type="button"
                aria-label={savedActionName('Delete saved item', item.exactText)}
                onClick={() => {
                  setConfirmId(item.id);
                }}
              >
                Delete saved item
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function savedActionName(action: string, exactText: string): string {
  const preview = exactText.length > 40 ? `${exactText.slice(0, 40)}…` : exactText;
  return `${action} ${preview}`;
}

export function messageSnapshot(message: {
  id: string;
  content: LibraryConversationDetail['messages'][number]['content'];
}): ExcerptSnapshot {
  return {
    mode: 'message',
    exactText: messagePlainText(message.content),
    messageId: message.id,
  };
}
