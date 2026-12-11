import { visibleContentBlocks } from '../../domain/visible-content.ts';
import { splitMathSegments } from '../../domain/math-segments.ts';
import { INLINE_IMAGE_MEDIA_TYPES } from '../../domain/limits.ts';
import type { ContentBlock, MessageRole } from '../../domain/types.ts';
import type {
  LibraryAttachmentFile,
  LibraryMessageView,
} from '../../features/library/library-sections.ts';
import { Fragment, useEffect, useMemo, type Ref, type ReactNode } from 'react';
import { MathView } from './MathView.tsx';
import styles from './library.module.css';

const ROLE_LABELS: Record<MessageRole, string> = {
  system: 'System',
  developer: 'Developer',
  user: 'User',
  assistant: 'Assistant',
  tool: 'Tool',
  unknown: 'Unknown',
};

const INLINE_IMAGES = new Set<string>(INLINE_IMAGE_MEDIA_TYPES);
const CLOSING_PUNCTUATION = new Set(['.', ',', ';', ':', '!', '?', ')', ']', '}']);
const OPENING_BRACKETS = new Set(['(', '[', '{']);

interface ParagraphGroup {
  kind: 'paragraph';
  blocks: ContentBlock[];
}

interface SingleGroup {
  kind: 'single';
  block: ContentBlock;
}

export function MessageList({
  messages,
  attachments,
  listRef,
  onSaveMessage,
}: {
  messages: readonly LibraryMessageView[];
  attachments?: Readonly<Record<string, LibraryAttachmentFile>> | undefined;
  listRef?: Ref<HTMLOListElement>;
  onSaveMessage?: (message: LibraryMessageView) => void;
}) {
  return (
    <ol ref={listRef} className={styles.messageList}>
      {messages.map((message) => {
        const blocks = visibleContentBlocks(message.content);
        return (
          <li key={message.id} id={`library-message-${message.id}`} tabIndex={-1}>
            <p className={styles.role}>{ROLE_LABELS[message.role]}</p>
            {message.isPartial ? <p>Incomplete</p> : null}
            {blocks.length === 0 ? <p>Empty message.</p> : null}
            {groupContent(blocks).map((group, index) =>
              group.kind === 'paragraph' ? (
                <p key={index} className={styles.blockText}>
                  {group.blocks.map((block, blockIndex) => {
                    const previous = blockIndex === 0 ? undefined : group.blocks[blockIndex - 1];
                    return (
                      <Fragment key={blockIndex}>
                        {previous !== undefined && needsSpace(previous, block) ? ' ' : null}
                        <FlowBlock block={block} />
                      </Fragment>
                    );
                  })}
                </p>
              ) : (
                <BlockView key={index} block={group.block} attachments={attachments} />
              ),
            )}
            {onSaveMessage ? (
              <button
                type="button"
                onClick={() => {
                  onSaveMessage(message);
                }}
              >
                Save message
              </button>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

function BlockView({
  block,
  attachments,
}: {
  block: ContentBlock;
  attachments?: Readonly<Record<string, LibraryAttachmentFile>> | undefined;
}) {
  switch (block.type) {
    case 'text':
      return (
        <p className={styles.blockText} data-block-text>
          <TextRuns text={block.text} />
        </p>
      );
    case 'code':
      return (
        <div>
          {block.language !== undefined ? (
            <p className={styles.blockText}>{block.language}</p>
          ) : null}
          <pre className={styles.blockPre} data-block-text>
            <code>{block.text}</code>
          </pre>
        </div>
      );
    case 'math':
      return (
        <MathView
          source={block.text}
          tex={block.text}
          displayMode={block.displayMode === 'inline' ? 'inline' : 'block'}
          blockText
        />
      );
    case 'attachment-ref':
      return (
        <AttachmentView
          block={block}
          file={block.sha256 === undefined ? undefined : attachments?.[block.sha256]}
        />
      );
    case 'unsupported':
      return (
        <p className={styles.blockText} data-block-text>
          {block.label}
          {block.text !== undefined ? block.text : null}
        </p>
      );
  }
}

function FlowBlock({ block }: { block: ContentBlock }) {
  if (block.type === 'math') {
    return <MathView source={block.text} tex={block.text} displayMode="inline" blockText />;
  }
  if (block.type === 'text') {
    return (
      <span data-block-text className={styles.flowBlock}>
        <TextRuns text={block.text} />
      </span>
    );
  }
  return null;
}

function TextRuns({ text }: { text: string }): ReactNode {
  const segments = splitMathSegments(text);
  if (!segments.some((segment) => segment.kind === 'math')) return text;
  return segments.map((segment, index) =>
    segment.kind === 'text' ? (
      <Fragment key={index}>{segment.source}</Fragment>
    ) : (
      <MathView
        key={index}
        source={segment.source}
        tex={segment.body}
        displayMode={segment.displayMode}
      />
    ),
  );
}

function isInlineMath(block: ContentBlock): boolean {
  return block.type === 'math' && block.displayMode === 'inline';
}

function isFlowBlock(block: ContentBlock): boolean {
  return block.type === 'text' || isInlineMath(block);
}

/** Adjacent blocks share a paragraph only when the pair includes inline math. */
function joins(left: ContentBlock, right: ContentBlock): boolean {
  return isFlowBlock(left) && isFlowBlock(right) && (isInlineMath(left) || isInlineMath(right));
}

function groupContent(blocks: readonly ContentBlock[]): Array<ParagraphGroup | SingleGroup> {
  const groups: Array<ParagraphGroup | SingleGroup> = [];
  let index = 0;
  while (index < blocks.length) {
    const block = blocks[index];
    if (block === undefined) break;
    const next = blocks[index + 1];
    if (next !== undefined && joins(block, next)) {
      const chain: ContentBlock[] = [block];
      index += 1;
      while (index < blocks.length) {
        const current = blocks[index];
        const previous = chain[chain.length - 1];
        if (current === undefined || previous === undefined || !joins(previous, current)) break;
        chain.push(current);
        index += 1;
      }
      groups.push({ kind: 'paragraph', blocks: chain });
      continue;
    }
    groups.push({ kind: 'single', block });
    index += 1;
  }
  return groups;
}

function needsSpace(previous: ContentBlock, next: ContentBlock): boolean {
  const previousLast = flowText(previous).at(-1);
  const nextFirst = flowText(next).at(0);
  if (isWhitespace(previousLast) || isWhitespace(nextFirst)) return false;
  if (previousLast !== undefined && OPENING_BRACKETS.has(previousLast)) return false;
  if (nextFirst !== undefined && CLOSING_PUNCTUATION.has(nextFirst)) return false;
  return true;
}

function isWhitespace(char: string | undefined): boolean {
  return char !== undefined && /\s/u.test(char);
}

function flowText(block: ContentBlock): string {
  if (block.type === 'text' || block.type === 'math') return block.text;
  return '';
}

function AttachmentView({
  block,
  file,
}: {
  block: Extract<ContentBlock, { type: 'attachment-ref' }>;
  file: LibraryAttachmentFile | undefined;
}) {
  if (file !== undefined && INLINE_IMAGES.has(file.mediaType)) {
    return <LocalImage label={block.label} blob={file.data} />;
  }
  if (file !== undefined) {
    return (
      <p className={styles.blockText} data-block-text>
        {block.label} {String(file.byteSize)} bytes{' '}
        <button
          type="button"
          onClick={() => {
            downloadBlob(downloadName(block.label), file.data);
          }}
        >
          Download
        </button>
      </p>
    );
  }
  return block.url === undefined ? (
    <p className={styles.blockText} data-block-text>
      {block.label}
    </p>
  ) : (
    <p>
      <a href={block.url} target="_blank" rel="noopener noreferrer" data-block-text>
        {block.label}
      </a>
    </p>
  );
}

function LocalImage({ label, blob }: { label: string; blob: Blob }) {
  const url = useMemo(() => URL.createObjectURL(blob), [blob]);
  useEffect(() => {
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [url]);
  return <img className={styles.attachmentImage} alt={label} src={url} />;
}

function downloadName(label: string): string {
  const cleaned = label.replace(/[\r\n"/\\]/gu, '').trim();
  return cleaned.length > 0 ? cleaned : 'attachment';
}

function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
