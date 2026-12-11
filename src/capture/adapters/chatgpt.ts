/**
 * ChatGPT DOM cues recorded 2026-11-02 in the Cursor browser. Light DOM only;
 * no open shadow root. No fenced code block or streaming cue was present.
 *
 * Transcript: [data-thread-find-target]. Message: [data-chatgpt-search-message-ids].
 * ChatGPT can keep earlier threads mounted. Auto-capture follows the root whose
 * data-chatgpt-conversation-selection-target equals the /c/<id> segment, and it
 * waits while several roots are mounted and none match. A single root without
 * that attribute is still the transcript. Capture now keeps reading the first root.
 * Role: h4[data-conversation-role] (user, assistant), inside the message or as its preceding sibling.
 * Message id: data-chatgpt-search-message-ids, one token or the same token repeated.
 * Conversation id: data-chatgpt-selection-conversation-id, compared with the /c/ path.
 * Composer: [data-composer-markdown], outside the transcript.
 * Code: span[data-markdown-copy] text. No language node.
 * Math, observed 2026-11-28: span[data-math-source] is still first.
 *   data-math-display true is block and false is inline. The display host also
 *   had a hashed Display-* class, which is not a selector. Inside it:
 *   span.katex-display > span.katex > span.katex-mathml > math[display=block]
 *   > annotation[encoding=application/x-tex]. Inline is span.katex without
 *   katex-display. When data-math-source is absent, that KaTeX annotation is
 *   the fallback. A visible math element with neither source warns
 *   math-source-unavailable.
 * Attachment: figure > img, [role=button] img, data-file-reference, image-group, Open preview.
 *   Stored url is http(s) with an empty query and fragment. Read urls stay off the snapshot.
 *   Observed 2026-12-05: a plot can sit in figure > button > img between the user and
 *   assistant messages of one [data-turn-key], outside both message nodes. That figure
 *   is attached to the next visible message in the turn. The bytes were a
 *   data:application/octet-stream PNG. A bare img and a figure in an editor are skipped.
 * Skip in the message: button controls, the role h4, [data-block-actions].
 * Sent preview, observed 2026-11-29: the user text is [data-user-message-bubble]
 *   inside [data-chatgpt-search-message-ids]. The preceding h4 is sr-only
 *   "You said:" and sits outside the bubble, as does a branch chip such as
 *   "1 selection". User bubbles contained no KaTeX; assistant turns did.
 *   The bubble is plain text, so the preview reads it.
 * Title: document.title. It matched the aria-current=page sidebar entry.
 * Branch control "See versions" was outside the message. Inactive branch body was absent.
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
import { detectProviderPage } from '../provider-page.ts';
import type { TranscriptProbe } from '../transcript-probe.ts';
import type { CaptureAdapter, CaptureFailure } from './stub.ts';
import { hasMissingMathSource, katexMath } from './katex-source.ts';
import { visibleBlocks, type ClassifyElement } from './visible-blocks.ts';

const CONVERSATION_PATH = /^\/c\/([^/]+)$/u;
const GENERIC_TITLES = new Set(['ChatGPT', 'ChatGPT: Chat, Work, Create & Code with AI']);

const UNKNOWN_ROLE: CaptureWarning = {
  code: 'unknown-role',
  message: 'A turn used an unmapped role.',
};
const MATH_SOURCE_UNAVAILABLE: CaptureWarning = {
  code: 'math-source-unavailable',
  message: 'Visible math had no source text.',
};

export function isChatGptUrl(url: URL): boolean {
  const page = detectProviderPage(url.href);
  return page.page === 'provider' && page.provider === 'chatgpt';
}

/** The `/c/<id>` segment of the URL argument, decoded once. Never read from the DOM. */
export function chatGptConversationId(url: URL): string | undefined {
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

function isHidden(element: Element): boolean {
  return element.closest('[hidden], [aria-hidden="true"]') !== null;
}

function transcriptFor(document: Document, id: string | undefined): Element | null {
  const roots = [...document.querySelectorAll('[data-thread-find-target]')];
  if (id !== undefined) {
    const matched = roots.find(
      (root) => root.getAttribute('data-chatgpt-conversation-selection-target') === id,
    );
    if (matched !== undefined) return matched;
    if (roots.length > 1) return null;
  }
  return roots[0] ?? null;
}

function pageConversationId(document: Document): string | undefined {
  const href = document.defaultView?.location.href;
  if (href === undefined) return undefined;
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return undefined;
  }
  if (!isChatGptUrl(url)) return undefined;
  return chatGptConversationId(url);
}

function isRoleHeading(element: Element | null): element is Element {
  return (
    element instanceof Element &&
    element.localName === 'h4' &&
    element.hasAttribute('data-conversation-role')
  );
}

function roleCue(message: Element): string | null {
  const inside = message.querySelector('h4[data-conversation-role]');
  const preceding = message.previousElementSibling;
  const heading = inside ?? (isRoleHeading(preceding) ? preceding : null);
  if (!(heading instanceof Element)) return null;
  const role = heading.getAttribute('data-conversation-role');
  if (role === null || role.trim().length === 0) return null;
  return role.trim();
}

function messageId(message: Element): string | undefined {
  const raw = message.getAttribute('data-chatgpt-search-message-ids');
  if (raw === null) return undefined;
  const parts = raw.split(/\s+/u).filter((part) => part.length > 0);
  const first = parts[0];
  if (first === undefined || !parts.every((part) => part === first)) return undefined;
  const id = first.trim();
  return id.length > 0 && id.length <= MAX_FIELD_CHARS ? id : undefined;
}

function readSourceTitle(document: Document): string | undefined {
  const title = document.title.trim();
  if (title.length === 0 || title.length > MAX_FIELD_CHARS || GENERIC_TITLES.has(title)) {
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
  if (url.search !== '' || url.hash !== '') return undefined;
  url.username = '';
  url.password = '';
  return url.toString();
}

function mathBlock(element: Element): ContentBlock | undefined {
  const attribute = element.getAttribute('data-math-source');
  const annotation = element.querySelector('annotation[encoding="application/x-tex"]')?.textContent;
  const text = attribute !== null && attribute.length > 0 ? attribute : (annotation ?? '');
  if (text.length === 0) return undefined;
  const block: ContentBlock = { type: 'math', text };
  const display = element.getAttribute('data-math-display');
  if (display === 'true') return { ...block, displayMode: 'block' };
  if (display === 'false') return { ...block, displayMode: 'inline' };
  return block;
}

function imageAttachment(
  element: Element,
  kind: 'image' | 'generated-image',
): ContentBlock | undefined {
  const image = element.querySelector('img');
  if (image === null) return undefined;
  const alt = image.getAttribute('alt')?.trim() ?? '';
  const caption = element.querySelector('figcaption')?.textContent.trim() ?? '';
  const label = alt.length > 0 ? alt : caption;
  if (label.length === 0) return undefined;
  const raw = image.getAttribute('src');
  return attachmentReference({
    label,
    kind,
    storedUrl: attachmentHref(raw),
    readUrl: attachmentReadUrl(raw),
  });
}

function fileAttachment(element: Element): ContentBlock | undefined {
  const label =
    element.getAttribute('aria-label')?.trim() ||
    element.getAttribute('data-markdown-copy-text')?.trim() ||
    element.textContent.trim();
  if (label.length === 0) return undefined;
  const anchor = element.localName === 'a' ? element : element.querySelector('a[href]');
  const raw = anchor?.getAttribute('href') ?? null;
  return attachmentReference({
    label,
    kind: 'file',
    storedUrl: attachmentHref(raw),
    readUrl: attachmentReadUrl(raw),
  });
}

function previewAttachment(element: Element): ContentBlock | undefined {
  const label = element.getAttribute('aria-label')?.trim() ?? '';
  if (!label.startsWith('Open preview of ')) return undefined;
  return attachmentReference({ label, kind: 'artifact' });
}

const classify: ClassifyElement = (element) => {
  if (
    (element.localName === 'h4' && element.hasAttribute('data-conversation-role')) ||
    element.hasAttribute('data-block-actions')
  ) {
    return 'skip';
  }
  if (element.localName === 'figure') {
    const image = imageAttachment(element, 'image');
    if (image !== undefined) return image;
  }
  const testId = element.getAttribute('data-testid');
  if (testId === 'chatgpt-image-group-shimmer' || testId === 'chatgpt-image-group') {
    return (
      imageAttachment(element, 'generated-image') ??
      attachmentReference({ label: 'Generated image', kind: 'generated-image' })
    );
  }
  if (element.getAttribute('data-file-reference') === 'file') {
    return fileAttachment(element);
  }
  if (element.localName === 'button') {
    const preview = previewAttachment(element);
    if (preview !== undefined) return preview;
    const image = imageAttachment(element, 'image');
    if (image !== undefined) return image;
    return 'skip';
  }
  if (element.hasAttribute('data-math-source')) {
    const math = mathBlock(element);
    if (math !== undefined) return math;
  }
  const katex = katexMath(element);
  if (katex !== undefined) return katex;
  if (element.localName === 'span' && element.hasAttribute('data-markdown-copy')) {
    const file = element.querySelector('[data-file-reference="file"]');
    if (file !== null) return fileAttachment(file);
    const text = element.textContent;
    if (text.length > 0) return { type: 'code', text };
  }
  if (element.getAttribute('role') === 'button') {
    const image = imageAttachment(element, 'image');
    if (image !== undefined) return image;
  }
  return undefined;
};

function inEditor(element: Element): boolean {
  return element.closest('[contenteditable], textarea, form, [data-composer-markdown]') !== null;
}

/** Nearest turn ancestor inside the transcript. The transcript root itself is not a turn. */
function turnAncestor(message: Element, transcript: Element): Element | null {
  let node = message.parentElement;
  while (node !== null && node !== transcript) {
    if (node.hasAttribute('data-turn-key')) return node;
    node = node.parentElement;
  }
  return null;
}

function figureImageRefs(figure: Element): ContentBlock[] {
  const caption = figure.querySelector('figcaption')?.textContent.trim() ?? '';
  const refs: ContentBlock[] = [];
  for (const image of figure.querySelectorAll('img')) {
    if (isHidden(image)) continue;
    const alt = image.getAttribute('alt')?.trim() ?? '';
    const label = alt.length > 0 ? alt : caption.length > 0 ? caption : 'Image';
    const raw = image.getAttribute('src');
    refs.push(
      attachmentReference({
        label,
        kind: 'image',
        storedUrl: attachmentHref(raw),
        readUrl: attachmentReadUrl(raw),
      }),
    );
  }
  return refs;
}

interface LooseFigureRefs {
  before: ContentBlock[];
  after: ContentBlock[];
}

/** Nearest `[data-turn-key]` ancestor, walking through the transcript root. */
function nearestTurn(element: Element): Element | null {
  let node = element.parentElement;
  while (node !== null) {
    if (node.hasAttribute('data-turn-key')) return node;
    node = node.parentElement;
  }
  return null;
}

/**
 * Figures in the turn that are outside every message node. Each figure is
 * attached once: to the next visible message, or to the previous one when
 * none follows.
 */
function looseFigureRefs(
  turn: Element,
  messages: readonly Element[],
): Map<Element, LooseFigureRefs> {
  const groups = new Map<Element, LooseFigureRefs>();
  for (const message of messages) groups.set(message, { before: [], after: [] });
  const figures = [...turn.querySelectorAll('figure')].filter((figure) => {
    if (nearestTurn(figure) !== turn) return false;
    if (figure.querySelector('img') === null) return false;
    if (figure.closest('[data-chatgpt-search-message-ids]') !== null) return false;
    if (isHidden(figure)) return false;
    if (inEditor(figure)) return false;
    return true;
  });
  for (const figure of figures) {
    const refs = figureImageRefs(figure);
    if (refs.length === 0) continue;
    const next = messages.find(
      (message) =>
        (figure.compareDocumentPosition(message) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
    );
    if (next !== undefined) {
      groups.get(next)?.before.push(...refs);
      continue;
    }
    const previous = [...messages]
      .reverse()
      .find(
        (message) =>
          (figure.compareDocumentPosition(message) & Node.DOCUMENT_POSITION_PRECEDING) !== 0,
      );
    if (previous !== undefined) groups.get(previous)?.after.push(...refs);
  }
  return groups;
}

function looseRefsByMessage(
  transcript: Element,
  visible: readonly Element[],
): Map<Element, LooseFigureRefs> {
  const byTurn = new Map<Element, Element[]>();
  for (const message of visible) {
    const turn = turnAncestor(message, transcript);
    if (turn === null) continue;
    const list = byTurn.get(turn) ?? [];
    list.push(message);
    byTurn.set(turn, list);
  }
  const assigned = new Map<Element, LooseFigureRefs>();
  for (const [turn, messages] of byTurn) {
    for (const [message, refs] of looseFigureRefs(turn, messages)) assigned.set(message, refs);
  }
  return assigned;
}

function messageBlocks(message: Element, loose?: LooseFigureRefs): ContentBlock[] {
  const blocks = visibleBlocks(message, classify);
  const before = loose?.before ?? [];
  const after = loose?.after ?? [];
  if (blocks.length === 0) {
    if (before.length > 0 || after.length > 0) return [...before, ...after];
    return [{ type: 'unsupported', label: 'Unsupported visible turn' }];
  }
  return [...before, ...blocks, ...after];
}

function hasChatGptMathSource(math: Element): boolean {
  const source = math.closest('[data-math-source]')?.getAttribute('data-math-source');
  return typeof source === 'string' && source.length > 0;
}

function conversationIdMismatches(transcript: Element, id: string): boolean {
  const values = [...transcript.querySelectorAll('[data-chatgpt-selection-conversation-id]')]
    .map((element) => element.getAttribute('data-chatgpt-selection-conversation-id'))
    .filter((value): value is string => value !== null && value.length > 0);
  return values.length > 0 && values.some((value) => value !== id);
}

function mapRole(role: string): MessageRole {
  return role === 'user' || role === 'assistant' ? role : 'unknown';
}

export function createChatGptAdapter(options?: { now?: () => string }): CaptureAdapter {
  const now = options?.now ?? (() => new Date().toISOString());
  return {
    id: 'chatgpt-dom',
    provider: 'chatgpt',
    matches(url) {
      return isChatGptUrl(url);
    },
    extract(document, url) {
      if (!isChatGptUrl(url)) return { code: 'no-conversation' };
      const sourceConversationId = chatGptConversationId(url);
      if (sourceConversationId === undefined) return { code: 'no-conversation' };
      const sourceUrl = canonicalUrl(url.href);
      if (sourceUrl === undefined) return { code: 'no-conversation' };
      try {
        return extractTranscript(document, sourceConversationId, sourceUrl, now, null);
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
  root: Element | null,
): CaptureSnapshot | CaptureFailure {
  const transcript = root ?? document.querySelector('[data-thread-find-target]');
  if (transcript === null) return { code: 'layout-changed' };
  const visible = [...transcript.querySelectorAll('[data-chatgpt-search-message-ids]')].filter(
    (message) => !isHidden(message),
  );
  if (visible.length === 0) return { code: 'no-conversation' };
  if (conversationIdMismatches(transcript, sourceConversationId))
    return { code: 'no-conversation' };

  const messages: CaptureSnapshotMessage[] = [];
  let unknownRole = false;
  let mathSourceUnavailable = false;
  const loose = looseRefsByMessage(transcript, visible);
  for (const message of visible) {
    const role = roleCue(message);
    if (role === null) return { code: 'layout-changed' };
    if (mapRole(role) === 'unknown') unknownRole = true;
    if (hasMissingMathSource(message, hasChatGptMathSource)) mathSourceUnavailable = true;
    const entry: CaptureSnapshotMessage = {
      role: mapRole(role),
      content: messageBlocks(message, loose.get(message)),
    };
    const sourceMessageId = messageId(message);
    if (sourceMessageId !== undefined) entry.sourceMessageId = sourceMessageId;
    messages.push(entry);
  }

  const warnings: CaptureWarning[] = [];
  if (unknownRole) warnings.push(UNKNOWN_ROLE);
  if (mathSourceUnavailable) warnings.push(MATH_SOURCE_UNAVAILABLE);

  const snapshot: CaptureSnapshot = {
    sourceProvider: 'chatgpt',
    sourceConversationId,
    sourceUrl,
    messages,
    capturedAt: now(),
    adapterId: 'chatgpt-dom',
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

function messageIdList(root: Element): string[] {
  return [...root.querySelectorAll('[data-chatgpt-search-message-ids]')]
    .filter((message) => !isHidden(message))
    .map((message) => message.getAttribute('data-chatgpt-search-message-ids') ?? '');
}

function selectionIds(root: Element): string[] {
  return [...root.querySelectorAll('[data-chatgpt-selection-conversation-id]')]
    .map((element) => element.getAttribute('data-chatgpt-selection-conversation-id'))
    .filter((value): value is string => value !== null && value.length > 0);
}

export const chatGptComposer: ComposerLocator &
  ChatRegionLocator &
  ChatChromeLocator &
  SentMessageLocator = {
  findComposer(document) {
    return asEditable(document.querySelector('[data-composer-markdown]'));
  },
  findChatRegion: chatRegion('main'),
  // Observed 2026-12-05. The surface sits inside main, under a fixed header,
  // and shares main's left and right edges. The share control is in flow.
  // #page-header is absent.
  findChatChrome: chatChrome('main', '[data-testid="app-shell-header-context-menu-surface"]'),
  findSentMessage(target) {
    const thread = target.closest('[data-thread-find-target]');
    if (!(thread instanceof HTMLElement)) return null;
    const message = target.closest('[data-chatgpt-search-message-ids]');
    if (!(message instanceof HTMLElement) || !thread.contains(message)) return null;
    if (isHidden(message) || roleCue(message) !== 'user' || containsEditable(message)) return null;
    const bubble = message.querySelector('[data-user-message-bubble]');
    if (!(bubble instanceof HTMLElement) || !bubble.contains(target)) return null;
    return bubble;
  },
};

export const chatGptProbe: TranscriptProbe = {
  attributes: ['data-chatgpt-selection-conversation-id'],
  findRoot(document) {
    return transcriptFor(document, pageConversationId(document));
  },
  inComposer(target) {
    return nodeElement(target)?.closest('[data-composer-markdown]') != null;
  },
  identity(root) {
    return messageIdList(root);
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
    if (!isChatGptUrl(url) || chatGptConversationId(url) === undefined) return 'skip';
    if (root === null) return 'wait';
    const id = chatGptConversationId(url);
    const selections = selectionIds(root);
    if (selections.length > 0) {
      return id !== undefined && selections.every((value) => value === id) ? 'ready' : 'wait';
    }
    if (hold !== undefined && sameStrings(messageIdList(root), hold)) return 'wait';
    return 'ready';
  },
};

/** Auto-capture reads the probed root. Manual extract keeps the first root. */
export function extractActiveChatGptSnapshot(
  document: Document,
  href: string,
  now: () => string = () => new Date().toISOString(),
): CaptureSnapshot | CaptureFailure {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return { code: 'no-conversation' };
  }
  if (!isChatGptUrl(url)) return { code: 'no-conversation' };
  const sourceConversationId = chatGptConversationId(url);
  if (sourceConversationId === undefined) return { code: 'no-conversation' };
  const sourceUrl = canonicalUrl(url.href);
  if (sourceUrl === undefined) return { code: 'no-conversation' };
  const root = chatGptProbe.findRoot(document);
  if (root === null) return { code: 'no-conversation' };
  try {
    return extractTranscript(document, sourceConversationId, sourceUrl, now, root);
  } catch {
    return { code: 'layout-changed' };
  }
}

function sameStrings(left: unknown, right: unknown): boolean {
  if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
  return left.every((value, index) => typeof value === 'string' && value === right[index]);
}
