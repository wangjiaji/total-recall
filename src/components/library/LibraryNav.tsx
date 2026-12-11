import { useRef, useState, type KeyboardEvent } from 'react';
import type { LibrarySection } from '../../features/library/library-sections.ts';
import styles from './library.module.css';

const NAV_ITEMS: readonly { section: LibrarySection; label: string }[] = [
  { section: 'all', label: 'All conversations' },
  { section: 'recent', label: 'Recent' },
  { section: 'pinned', label: 'Pinned' },
  { section: 'projects', label: 'Projects' },
  { section: 'tags', label: 'Tags' },
  { section: 'trash', label: 'Trash' },
  { section: 'import-export', label: 'Import/Export' },
  { section: 'settings', label: 'Settings' },
];

export function LibraryNav({
  section,
  onSection,
}: {
  section: LibrarySection;
  onSection: (section: LibrarySection) => void;
}) {
  const [focusedIndex, setFocusedIndex] = useState(0);
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  function moveFocus(next: number): void {
    setFocusedIndex(next);
    buttonRefs.current[next]?.focus();
  }

  function onKeyDown(event: KeyboardEvent<HTMLElement>): void {
    const last = NAV_ITEMS.length - 1;
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowRight':
        event.preventDefault();
        moveFocus(Math.min(focusedIndex + 1, last));
        return;
      case 'ArrowUp':
      case 'ArrowLeft':
        event.preventDefault();
        moveFocus(Math.max(focusedIndex - 1, 0));
        return;
      case 'Home':
        event.preventDefault();
        moveFocus(0);
        return;
      case 'End':
        event.preventDefault();
        moveFocus(last);
        return;
      default:
        return;
    }
  }

  return (
    <nav aria-label="Library" className={styles.nav} onKeyDown={onKeyDown}>
      {NAV_ITEMS.map((item, index) => (
        <button
          key={item.section}
          type="button"
          className={styles.navButton}
          aria-current={section === item.section ? 'page' : undefined}
          tabIndex={index === focusedIndex ? 0 : -1}
          ref={(node) => {
            buttonRefs.current[index] = node;
          }}
          onClick={() => {
            setFocusedIndex(index);
            onSection(item.section);
          }}
        >
          {item.label}
        </button>
      ))}
    </nav>
  );
}
