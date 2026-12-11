import type { ContentBlock } from './types.ts';

/** Visible reader text. One segment per block, joined by a newline that is not a DOM text node. */
export function messagePlainText(blocks: readonly ContentBlock[]): string {
  return blocks.map(segmentText).join('\n');
}

function segmentText(block: ContentBlock): string {
  switch (block.type) {
    case 'text':
    case 'code':
    case 'math':
      return block.text;
    case 'attachment-ref':
      return block.label;
    case 'unsupported':
      return block.text === undefined ? block.label : `${block.label}${block.text}`;
  }
}
