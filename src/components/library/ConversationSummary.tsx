import type { SourceProvider } from '../../domain/types.ts';
import type { LibraryConversationSummary } from '../../features/library/library-sections.ts';
import styles from './library.module.css';

const PROVIDER_LABELS: Record<SourceProvider, string> = {
  chatgpt: 'ChatGPT',
  claude: 'Claude',
  gemini: 'Gemini',
  deepseek: 'DeepSeek',
  other: 'Other',
};

const capturedAtFormat = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});

export function ConversationSummaryContent({ summary }: { summary: LibraryConversationSummary }) {
  return (
    <>
      <p className={styles.title}>{displayTitle(summary.title)}</p>
      <p className={styles.meta}>
        <span>{PROVIDER_LABELS[summary.sourceProvider]}</span>
        <span>{formatCapturedAt(summary.lastCapturedAt)}</span>
        <span>{formatMessageCount(summary.messageCount)}</span>
        {summary.pinned ? <span>Pinned</span> : null}
        {summary.archived ? <span>Archived</span> : null}
        {summary.projectName !== undefined ? <span>{summary.projectName}</span> : null}
        {summary.tags.map((tag) => (
          <span key={tag.id}>{tag.name}</span>
        ))}
      </p>
    </>
  );
}

function displayTitle(title: string): string {
  return title.trim() === '' ? 'Untitled' : title;
}

function formatCapturedAt(value: string): string {
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) return 'Unknown date';
  return capturedAtFormat.format(parsed);
}

function formatMessageCount(count: number): string {
  return count === 1 ? '1 message' : `${String(count)} messages`;
}
