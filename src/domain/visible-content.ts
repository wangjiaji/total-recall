import { attachmentUrl } from './snapshot.ts';
import type { ContentBlock } from './types.ts';

/** Copies known block fields for display. Does not write rows. */
export function visibleContentBlocks(blocks: readonly ContentBlock[]): ContentBlock[] {
  return blocks.map(copyBlock);
}

function copyBlock(block: ContentBlock): ContentBlock {
  switch (block.type) {
    case 'text':
      return { type: 'text', text: block.text };
    case 'code':
      return block.language === undefined
        ? { type: 'code', text: block.text }
        : { type: 'code', text: block.text, language: block.language };
    case 'math':
      return block.displayMode === undefined
        ? { type: 'math', text: block.text }
        : { type: 'math', text: block.text, displayMode: block.displayMode };
    case 'attachment-ref':
      return copyAttachment(block);
    case 'unsupported':
      return block.text === undefined
        ? { type: 'unsupported', label: block.label }
        : { type: 'unsupported', label: block.label, text: block.text };
  }
}

function copyAttachment(block: Extract<ContentBlock, { type: 'attachment-ref' }>): ContentBlock {
  const url = block.url === undefined ? undefined : attachmentUrl(block.url);
  return {
    type: 'attachment-ref',
    label: block.label,
    ...(block.kind !== undefined ? { kind: block.kind } : {}),
    ...(url !== undefined ? { url } : {}),
    ...(block.mediaType !== undefined ? { mediaType: block.mediaType } : {}),
    ...(block.sha256 !== undefined ? { sha256: block.sha256 } : {}),
  };
}
