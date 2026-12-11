/**
 * Claude DOM cues recorded 2026-11-05 in the Cursor browser. Light DOM only;
 * no open shadow root.
 *
 * Saved pathname: /chat/<id>. Unsaved pathname: stable draft /new (fixed
 * literals, no id segment). The saved matcher does not accept /new, so there
 * is no extra draft rejection. No unique pre-send id was copied.
 *
 * Transcript root: [role=feed] inside [data-testid=transcript-list]. The gate
 * user and assistant turns were inside that feed. The feed and its ancestors
 * had no hidden or aria-hidden=true. No dialog was open.
 * Turn: [role=article] inside the feed.
 * Role: data-cds UserMessage or AssistantMessage on the [data-turn-key]
 * element inside the article. The same attribute also counts on the article
 * or on an ancestor below the feed that contains no other article. A cue on
 * the feed is shared and is not a turn cue. The cue is a data-* attribute,
 * not its own element, so there is no role-label text.
 * Message id: data-turn-key, one distinct token per turn.
 * Conversation-level id attribute: absent.
 * Content root: none; walk the article. Assistant prose is nested under
 * [data-transcript-engine-root], and the user image chip is outside that node.
 * Code node: not in the DOM. Language node: not in the DOM.
 * Math, observed 2026-11-28: span.katex-display > span.katex.can-focus >
 *   span.katex-mathml > math[display=block] > annotation[encoding=application/x-tex]
 *   is block. span.katex without katex-display is inline. katex-html is
 *   aria-hidden. There is no provider math attribute. A visible math element
 *   with no annotation warns math-source-unavailable. A turn with no math
 *   element keeps Unicode symbols as ordinary text.
 * Attachment: [data-testid=file-thumbnail] image, data-file-row-card file, iframe artifact.
 *   Label is the chip's visible span, then the image alt. Observed 2026-12-05: a
 *   textbook image was button[data-testid=file-thumbnail] > img with an empty
 *   alt and the filename only on aria-label. That aria-label is the label, or
 *   Image when it is empty too. The stored bytes are the displayed thumbnail,
 *   about 32KB, which can be smaller than the original upload. Blob and signed urls are not stored.
 * Side panel: not seen. A preview iframe is not read.
 * TurnStatus is a collapsed descendant (data-state=done), not a separate turn.
 *   It was not thinking, tool, or search UI.
 * Skip inside the article: h3[data-find-omitted], [data-cds=TurnStatus],
 *   [data-testid=paper-finch-chip], [data-testid=message-actions],
 *   [data-testid=user-message-actions], [data-cds=MessageActions].
 * Title: document.title, strip one exact " - Claude" suffix. The active
 *   sidebar link matched that stripped title. Generic titles: "New chat" and
 *   "New chat - Claude".
 * Composer: [data-testid=chat-input], outside the feed.
 * Sent preview, observed 2026-11-29: the user text is [data-testid=user-message]
 *   inside [role=article]. "You said:" is an h3.sr-only[data-find-omitted]
 *   outside that node. The attachment chip and user-message-actions stay
 *   outside it too. User messages contained no KaTeX; assistant turns did.
 *   The node is plain text, so the preview reads it.
 * Branch body: not visible. data-is-streaming was false; in-progress streaming
 *   was not seen. Project path: not recorded.
 */
import { MAX_FIELD_CHARS } from '../../domain/limits.ts';
import type {
  CaptureSnapshot,
  CaptureSnapshotMessage,
  CaptureWarning,
} from '../../domain/snapshot.ts';
import { canonicalUrl } from '../../domain/source-key.ts';
import type { ContentBlock, MessageRole } from '../../domain/types.ts';
import {
  attachmentReadUrl,
  attachmentReference,
  finishAttachmentSnapshot,
} from '../attachment-sources.ts';
import { detectProviderPage } from '../provider-page.ts';
import {
  asEditable,
  chatChrome,
  chatRegion,
  containsEditable,
  type ChatChromeLocator,
  type ChatRegionLocator,
  type ComposerLocator,
  type SentMessageLocator,
} from '../composer-locator.ts';
import type { TranscriptProbe } from '../transcript-probe.ts';
import type { CaptureAdapter, CaptureFailure } from './stub.ts';
import { hasMissingMathSource, katexMath } from './katex-source.ts';
import { visibleBlocks, type ClassifyElement } from './visible-blocks.ts';

// Written from the Task 1 saved pathname; the single capture group is the id segment.
const CONVERSATION_PATH = /^\/chat\/([^/]+)$/u;

export function isClaudeUrl(url: URL): boolean {
  const page = detectProviderPage(url.href);
  return page.page === 'provider' && page.provider === 'claude';
}

/** The id segment of the URL argument, decoded once. Never read from the DOM. */
export function claudeConversationId(url: URL): string | undefined {
  const path = url.pathname.endsWith('/') ? url.pathname.slice(0, -1) : url.pathname;
  const segment = CONVERSATION_PATH.exec(path)?.[1];
  if (segment === undefined) return undefined;
  let decoded: string;
  try {
    decoded = decodeURIComponent(segment);
  } catch {
    return undefined;
  }
  const id = decoded.trim();
  return id.length > 0 && id.length <= MAX_FIELD_CHARS ? id : undefined;
}

const TITLE_AFFIX = ' - Claude';
const GENERIC_TITLES = new Set(['New chat', 'New chat - Claude']);

const UNKNOWN_ROLE: CaptureWarning = {
  code: 'unknown-role',
  message: 'A turn used an unmapped role.',
};
const MATH_SOURCE_UNAVAILABLE: CaptureWarning = {
  code: 'math-source-unavailable',
  message: 'Visible math had no source text.',
};

function isHidden(element: Element): boolean {
  return element.closest('[hidden], [aria-hidden="true"]') !== null;
}

function attributeText(element: Element, name: string): string {
  return element.getAttribute(name)?.trim() ?? '';
}

/** Role on the turn's id element, the article, or an ancestor that contains only that article. */
function roleCue(article: Element, feed: Element): string | null {
  const keyed = article.hasAttribute('data-turn-key')
    ? article
    : article.querySelector('[data-turn-key]');
  const keyedRole = keyed === null ? '' : attributeText(keyed, 'data-cds');
  if (keyedRole.length > 0) return keyedRole;
  const own = attributeText(article, 'data-cds');
  if (own.length > 0) return own;
  let parent = article.parentElement;
  while (parent !== null && parent !== feed) {
    if (parent.querySelectorAll('[role="article"]').length !== 1) return null;
    const role = attributeText(parent, 'data-cds');
    if (role.length > 0) return role;
    parent = parent.parentElement;
  }
  return null;
}

function mapRole(role: string): MessageRole {
  if (role === 'UserMessage') return 'user';
  if (role === 'AssistantMessage') return 'assistant';
  return 'unknown';
}

function readTurnId(article: Element): string | undefined {
  const host = article.hasAttribute('data-turn-key')
    ? article
    : article.querySelector('[data-turn-key]');
  if (host === null) return undefined;
  const raw = host.getAttribute('data-turn-key');
  if (raw === null) return undefined;
  const parts = raw.split(/\s+/u).filter((part) => part.length > 0);
  const first = parts[0];
  if (first === undefined || !parts.every((part) => part === first)) return undefined;
  const id = first.trim();
  return id.length > 0 && id.length <= MAX_FIELD_CHARS ? id : undefined;
}

function dropSharedTurnIds(messages: CaptureSnapshotMessage[]): void {
  const counts = new Map<string, number>();
  for (const message of messages) {
    const id = message.sourceMessageId;
    if (id === undefined) continue;
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  for (const message of messages) {
    const id = message.sourceMessageId;
    if (id !== undefined && (counts.get(id) ?? 0) > 1) delete message.sourceMessageId;
  }
}

function readSourceTitle(document: Document): string | undefined {
  const raw = document.title.trim();
  if (raw.length === 0) return undefined;
  const title = raw.endsWith(TITLE_AFFIX) ? raw.slice(0, -TITLE_AFFIX.length).trim() : raw;
  if (
    title.length === 0 ||
    title.length > MAX_FIELD_CHARS ||
    GENERIC_TITLES.has(title) ||
    GENERIC_TITLES.has(raw)
  ) {
    return undefined;
  }
  return title;
}

function attachmentHref(raw: string | null): string | undefined {
  if (raw === null || raw.length === 0) return undefined;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
  if (url.search !== '' || url.hash !== '' || url.username !== '' || url.password !== '') {
    return undefined;
  }
  return url.toString();
}

function chipLabel(element: Element): string {
  for (const span of element.querySelectorAll('span')) {
    if (span.getAttribute('aria-hidden') === 'true' || span.childElementCount > 0) continue;
    const text = span.textContent.trim();
    if (text.length > 0) return text;
  }
  return element.querySelector('img')?.getAttribute('alt')?.trim() ?? '';
}

const classify: ClassifyElement = (element) => {
  if (
    (element.localName === 'h3' && element.hasAttribute('data-find-omitted')) ||
    element.getAttribute('data-cds') === 'TurnStatus' ||
    element.getAttribute('data-cds') === 'MessageActions' ||
    element.getAttribute('data-testid') === 'paper-finch-chip' ||
    element.getAttribute('data-testid') === 'message-actions' ||
    element.getAttribute('data-testid') === 'user-message-actions' ||
    element.getAttribute('data-testid') === 'chat-input'
  ) {
    return 'skip';
  }
  if (element.localName === 'iframe') {
    const label = element.getAttribute('title')?.trim() || 'Artifact';
    return attachmentReference({ label, kind: 'artifact' });
  }
  if (element.hasAttribute('data-file-row-card')) {
    const label =
      element.querySelector('[data-testid="frame-card-open"]')?.textContent.trim() ?? '';
    if (label.length === 0) return undefined;
    return attachmentReference({ label, kind: 'file' });
  }
  if (
    element.getAttribute('data-testid') === 'file-thumbnail' ||
    element.getAttribute('data-cds') === 'MessageAttachmentsImage'
  ) {
    const image = element.querySelector('img');
    let label = chipLabel(element);
    if (label.length === 0 && image !== null) {
      const aria = element.getAttribute('aria-label')?.trim() ?? '';
      label = aria.length > 0 ? aria : 'Image';
    }
    if (label.length === 0) return undefined;
    const raw = image?.getAttribute('src') ?? null;
    return attachmentReference({
      label,
      kind: 'image',
      storedUrl: attachmentHref(raw),
      readUrl: attachmentReadUrl(raw),
    });
  }
  const math = katexMath(element);
  if (math !== undefined) return math;
  return undefined;
};

function messageBlocks(article: Element): ContentBlock[] {
  const blocks = visibleBlocks(article, classify);
  if (blocks.length > 0) return blocks;
  return [{ type: 'unsupported', label: 'Unsupported visible turn' }];
}

export function createClaudeAdapter(options?: { now?: () => string }): CaptureAdapter {
  const now = options?.now ?? (() => new Date().toISOString());
  return {
    id: 'claude-dom',
    provider: 'claude',
    matches(url) {
      return isClaudeUrl(url);
    },
    extract(document, url) {
      if (!isClaudeUrl(url)) return { code: 'no-conversation' };
      const sourceConversationId = claudeConversationId(url);
      if (sourceConversationId === undefined) return { code: 'no-conversation' };
      const sourceUrl = canonicalUrl(url.href);
      if (sourceUrl === undefined) return { code: 'no-conversation' };
      try {
        return extractTranscript(document, sourceConversationId, sourceUrl, now);
      } catch {
        return { code: 'layout-changed' };
      }
    },
  };
}

function extractTranscript(
  document: Document,
  sourceConversationId: string,
  sourceUrl: string,
  now: () => string,
): CaptureSnapshot | CaptureFailure {
  const transcript = document.querySelector('[role="feed"]');
  if (transcript === null) return { code: 'layout-changed' };
  const visible = [...transcript.querySelectorAll('[role="article"]')].filter(
    (article) => !isHidden(article),
  );
  if (visible.length === 0) return { code: 'no-conversation' };

  const messages: CaptureSnapshotMessage[] = [];
  let unknownRole = false;
  let mathSourceUnavailable = false;
  for (const article of visible) {
    const role = roleCue(article, transcript);
    if (role === null) return { code: 'layout-changed' };
    if (mapRole(role) === 'unknown') unknownRole = true;
    if (hasMissingMathSource(article, () => false)) mathSourceUnavailable = true;
    const entry: CaptureSnapshotMessage = { role: mapRole(role), content: messageBlocks(article) };
    const sourceMessageId = readTurnId(article);
    if (sourceMessageId !== undefined) entry.sourceMessageId = sourceMessageId;
    messages.push(entry);
  }
  dropSharedTurnIds(messages);

  const warnings: CaptureWarning[] = [];
  if (unknownRole) warnings.push(UNKNOWN_ROLE);
  if (mathSourceUnavailable) warnings.push(MATH_SOURCE_UNAVAILABLE);

  const snapshot: CaptureSnapshot = {
    sourceProvider: 'claude',
    sourceConversationId,
    sourceUrl,
    messages,
    capturedAt: now(),
    adapterId: 'claude-dom',
    adapterVersion: '3',
    warnings,
  };
  const sourceTitle = readSourceTitle(document);
  if (sourceTitle !== undefined) snapshot.sourceTitle = sourceTitle;
  return finishAttachmentSnapshot(snapshot);
}

function nodeElement(target: Node): Element | null {
  return target instanceof Element ? target : target.parentElement;
}

function turnKeys(root: Element): string[] {
  return [...root.querySelectorAll('[data-turn-key]')]
    .filter((element) => !isHidden(element))
    .map((element) => element.getAttribute('data-turn-key')?.trim() ?? '')
    .filter((key) => key.length > 0);
}

export const claudeComposer: ComposerLocator &
  ChatRegionLocator &
  ChatChromeLocator &
  SentMessageLocator = {
  findComposer(document) {
    return asEditable(document.querySelector('[data-testid="chat-input"]'));
  },
  // The pane is the nearer ancestor on the older layout. On a conversation
  // that pane is outside the composer, so the chat column matches. On /new
  // neither exists around the composer, so the new-chat scroll column matches.
  findChatRegion: chatRegion(
    '.dframe-pane-primary, [data-claude-chat-column], main[data-new-page-scroll-column]',
  ),
  // Observed 2026-12-05. The header is a sibling of the chat column inside
  // #main-content, border-box, and shares the column's left and right edges.
  // The share control is in flow.
  findChatChrome: chatChrome(
    '#main-content, [data-testid="chat-column"]',
    '[data-testid="chat-header"]',
  ),
  findSentMessage(target) {
    const feed = target.closest('[role="feed"]');
    if (!(feed instanceof HTMLElement)) return null;
    const article = target.closest('[role="article"]');
    if (!(article instanceof HTMLElement) || !feed.contains(article)) return null;
    if (
      isHidden(article) ||
      roleCue(article, feed) !== 'UserMessage' ||
      containsEditable(article)
    ) {
      return null;
    }
    const text = article.querySelector('[data-testid="user-message"]');
    if (!(text instanceof HTMLElement) || !text.contains(target)) return null;
    return text;
  },
};

export const claudeProbe: TranscriptProbe = {
  attributes: ['data-turn-key'],
  findRoot(document) {
    return document.querySelector('[role="feed"]');
  },
  inComposer(target) {
    return nodeElement(target)?.closest('[data-testid="chat-input"]') != null;
  },
  identity(root) {
    return turnKeys(root);
  },
  same(left, right) {
    return sameStrings(left, right);
  },
  gate(root, href, hold) {
    let url: URL;
    try {
      url = new URL(href);
    } catch {
      return 'skip';
    }
    if (!isClaudeUrl(url) || claudeConversationId(url) === undefined) return 'skip';
    if (root === null) return 'wait';
    const keys = turnKeys(root);
    if (keys.length === 0) return 'wait';
    if (hold !== undefined && sameStrings(keys, hold)) return 'wait';
    return 'ready';
  },
};

function sameStrings(left: unknown, right: unknown): boolean {
  if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
  return left.every((value, index) => typeof value === 'string' && value === right[index]);
}
