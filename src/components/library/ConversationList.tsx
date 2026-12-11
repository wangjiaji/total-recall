import {
  useLayoutEffect,
  useRef,
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import type {
  LibraryConversationSummary,
  LibrarySection,
} from '../../features/library/library-sections.ts';
import { ConversationSummaryContent } from './ConversationSummary.tsx';
import styles from './library.module.css';

export function ConversationList({
  phase,
  section,
  rows,
  selectedId,
  onSelect,
  onRetry,
  refreshFailed = false,
  onRefreshRetry,
}: {
  phase: 'loading' | 'ready' | 'error';
  section: LibrarySection;
  rows: readonly LibraryConversationSummary[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onRetry: () => void;
  refreshFailed?: boolean;
  onRefreshRetry?: () => void;
}) {
  const regionRef = useRef<HTMLDivElement>(null);
  const restoreFocus = useRef(false);

  useLayoutEffect(() => {
    const region = regionRef.current;
    if (!region || !restoreFocus.current) return;
    if (region.contains(document.activeElement)) return;
    region.querySelector<HTMLElement>('button, [tabindex="0"]')?.focus();
  });

  function rememberFocus(): void {
    restoreFocus.current = true;
  }

  function releaseFocus(event: FocusEvent<HTMLDivElement>): void {
    const next = event.relatedTarget;
    if (next instanceof Node && event.currentTarget.contains(next)) return;
    if (event.target instanceof Node && !event.target.isConnected) return;
    restoreFocus.current = false;
  }

  let body: ReactNode;
  if (phase === 'loading') {
    body = (
      <p className={styles.listMessage} role="status" tabIndex={0}>
        Loading conversations.
      </p>
    );
  } else if (phase === 'error') {
    body = (
      <div className={styles.listMessage}>
        <p role="alert">Could not load the library.</p>
        <button type="button" onClick={onRetry}>
          Try again
        </button>
      </div>
    );
  } else if (rows.length === 0) {
    body = (
      <p className={styles.listMessage} tabIndex={0}>
        {emptyCopy(section)}
      </p>
    );
  } else {
    body = (
      <div
        className={styles.listbox}
        role="listbox"
        aria-label="Conversations"
        tabIndex={0}
        aria-activedescendant={selectedId === null ? undefined : optionDomId(selectedId)}
        onKeyDown={(event) => {
          onListKeyDown(event, rows, selectedId, onSelect);
        }}
      >
        {rows.map((row) => (
          <div
            key={row.id}
            id={optionDomId(row.id)}
            role="option"
            aria-selected={row.id === selectedId}
            className={styles.option}
            onClick={() => {
              onSelect(row.id);
            }}
          >
            <ConversationSummaryContent summary={row} />
          </div>
        ))}
      </div>
    );
  }

  return (
    <div ref={regionRef} onFocus={rememberFocus} onBlur={releaseFocus}>
      {phase === 'ready' && refreshFailed ? (
        <div className={styles.listMessage}>
          <p role="alert">The library could not be refreshed.</p>
          <button
            type="button"
            onClick={() => {
              onRefreshRetry?.();
            }}
          >
            Try again
          </button>
        </div>
      ) : null}
      {body}
    </div>
  );
}

function onListKeyDown(
  event: KeyboardEvent<HTMLElement>,
  rows: readonly LibraryConversationSummary[],
  selectedId: string | null,
  onSelect: (id: string) => void,
): void {
  if (rows.length === 0) return;
  const currentIndex = selectedId === null ? -1 : rows.findIndex((row) => row.id === selectedId);
  const nextIndex = nextRowIndex(event.key, currentIndex, rows.length);
  if (nextIndex === null) return;
  event.preventDefault();
  const next = rows[nextIndex];
  if (next) onSelect(next.id);
}

function nextRowIndex(key: string, currentIndex: number, length: number): number | null {
  switch (key) {
    case 'ArrowDown':
    case 'ArrowRight':
      return currentIndex < 0 ? 0 : Math.min(currentIndex + 1, length - 1);
    case 'ArrowUp':
    case 'ArrowLeft':
      return currentIndex < 0 ? length - 1 : Math.max(currentIndex - 1, 0);
    case 'Home':
      return 0;
    case 'End':
      return length - 1;
    default:
      return null;
  }
}

function emptyCopy(section: LibrarySection): string {
  switch (section) {
    case 'all':
      return 'No conversations yet.';
    case 'recent':
      return 'No recent conversations.';
    case 'pinned':
      return 'No pinned conversations.';
    case 'projects':
      return 'No conversations in this project.';
    case 'tags':
      return 'No conversations with this tag.';
    case 'trash':
      return 'Trash is empty.';
    case 'import-export':
    case 'settings':
      return 'Nothing here yet.';
  }
}

function optionDomId(id: string): string {
  return `library-option-${id}`;
}
