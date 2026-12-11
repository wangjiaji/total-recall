import type { KeyboardEvent } from 'react';
import type { LibraryConversationSummary } from '../../features/library/library-sections.ts';
import type { SearchHit } from '../../search/index.ts';
import { ConversationSummaryContent } from './ConversationSummary.tsx';
import styles from './library.module.css';

export function SearchResultList({
  rows,
  selectedHitKey,
  overflow,
  onHighlight,
  onOpen,
}: {
  rows: readonly { hit: SearchHit; summary: LibraryConversationSummary }[];
  selectedHitKey: string | null;
  overflow: string | null;
  onHighlight: (hit: SearchHit) => void;
  onOpen: (hit: SearchHit) => void;
}) {
  if (rows.length === 0) {
    return (
      <p className={styles.listMessage} tabIndex={0}>
        No matches. Check the spelling or the filters.
      </p>
    );
  }

  return (
    <>
      {overflow !== null ? <p className={styles.overflow}>{overflow}</p> : null}
      <div
        className={styles.listbox}
        role="listbox"
        aria-label="Search results"
        tabIndex={0}
        aria-activedescendant={selectedHitKey === null ? undefined : hitDomId(selectedHitKey)}
        onKeyDown={(event) => {
          onResultKeyDown(event, rows, selectedHitKey, onHighlight, onOpen);
        }}
      >
        {rows.map(({ hit, summary }) => (
          <div
            key={hit.key}
            id={hitDomId(hit.key)}
            role="option"
            aria-selected={hit.key === selectedHitKey}
            className={styles.option}
            onClick={() => {
              onOpen(hit);
            }}
          >
            <ConversationSummaryContent summary={summary} />
            {hit.snippet !== '' ? <p className={styles.snippet}>{hit.snippet}</p> : null}
          </div>
        ))}
      </div>
    </>
  );
}

function onResultKeyDown(
  event: KeyboardEvent<HTMLElement>,
  rows: readonly { hit: SearchHit; summary: LibraryConversationSummary }[],
  selectedHitKey: string | null,
  onHighlight: (hit: SearchHit) => void,
  onOpen: (hit: SearchHit) => void,
): void {
  if (rows.length === 0) return;
  if (event.key === 'Enter') {
    const current = rows.find((row) => row.hit.key === selectedHitKey);
    if (!current) return;
    event.preventDefault();
    onOpen(current.hit);
    return;
  }
  const currentIndex =
    selectedHitKey === null ? -1 : rows.findIndex((row) => row.hit.key === selectedHitKey);
  const nextIndex = nextRowIndex(event.key, currentIndex, rows.length);
  if (nextIndex === null) return;
  event.preventDefault();
  const next = rows[nextIndex];
  if (next) onHighlight(next.hit);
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

function hitDomId(key: string): string {
  return `library-hit-${key}`;
}
