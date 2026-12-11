import type { ContentBlock, MessageRole } from './types.ts';

const FNV_OFFSET = 0xcbf29ce484222325n;
const FNV_PRIME = 0x100000001b3n;
const FNV_MASK = 0xffffffffffffffffn;

export type ContentHasher = (
  role: MessageRole,
  content: readonly ContentBlock[],
) => Promise<string>;

export function normalizedText(content: readonly ContentBlock[]): string {
  return content.map(blockText).join('\n');
}

export function canonicalMessageSerialization(
  role: MessageRole,
  content: readonly ContentBlock[],
): string {
  return JSON.stringify({ role, content: content.map(canonicalBlock) });
}

export async function hashMessageContent(
  role: MessageRole,
  content: readonly ContentBlock[],
): Promise<string> {
  const payload = new TextEncoder().encode(canonicalMessageSerialization(role, content));
  const digest = await crypto.subtle.digest('SHA-256', payload);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Synchronous change detector over message hashes that were already computed. */
export function combineContentHashes(messageHashes: readonly string[]): string {
  let hash = FNV_OFFSET;
  const bytes = new TextEncoder().encode(messageHashes.join('\n'));
  for (const byte of bytes) {
    hash ^= BigInt(byte);
    hash = (hash * FNV_PRIME) & FNV_MASK;
  }
  return `fnv1a64:${hash.toString(16).padStart(16, '0')}`;
}

function blockText(block: ContentBlock): string {
  switch (block.type) {
    case 'text':
    case 'code':
    case 'math':
      return block.text;
    case 'attachment-ref':
      return block.label;
    case 'unsupported':
      return block.text ?? block.label;
  }
}

function canonicalBlock(block: ContentBlock): Record<string, string> {
  switch (block.type) {
    case 'text':
      return { type: 'text', text: block.text };
    case 'code': {
      const value: Record<string, string> = { type: 'code', text: block.text };
      if (block.language !== undefined) value.language = block.language;
      return value;
    }
    case 'math': {
      const value: Record<string, string> = { type: 'math', text: block.text };
      if (block.displayMode !== undefined) value.displayMode = block.displayMode;
      return value;
    }
    case 'attachment-ref': {
      const value: Record<string, string> = { type: 'attachment-ref', label: block.label };
      if (block.url !== undefined) value.url = block.url;
      if (block.mediaType !== undefined) value.mediaType = block.mediaType;
      if (block.kind !== undefined) value.kind = block.kind;
      if (block.sha256 !== undefined) value.sha256 = block.sha256;
      return value;
    }
    case 'unsupported': {
      const value: Record<string, string> = { type: 'unsupported', label: block.label };
      if (block.text !== undefined) value.text = block.text;
      return value;
    }
  }
}
