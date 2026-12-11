/**
 * Gemini DOM cues recorded 2026-11-05 in the Cursor browser. Chrome confirmed
 * the same element names and /app/<id> that day. Light DOM only; no open
 * shadow root. The live conversation id is not recorded here.
 *
 * Saved pathname: /app/<id>. No /u/<digits> slot was on the settled path, and
 * the unprefixed form was the settled address. Unsaved pathname: /app, no id
 * segment (fixed literals). The saved matcher does not accept /app, so there
 * is no extra draft rejection.
 *
 * Transcript root: div.conversation-container. The gate user and assistant
 * turns were inside it, not in the sidebar. The root and its ancestors had no
 * hidden or aria-hidden=true.
 * Turn: .query-content inside user-query, and message-content inside
 * model-response.
 * Role: a custom-element ancestor below the transcript that contains only that
 * content root. user-query and model-response are the recorded cues and win
 * when they exclusively own the turn, even if a nearer shell also does
 * (user-query-content, model-response-content, response-container,
 * structured-content-container, observed 2026-11-29). Otherwise the nearest
 * exclusive unmapped custom element is unknown. The cue is the custom-element
 * tag, not a class and not a separate role-label element. A cue on the
 * transcript root is shared and is not a turn cue.
 * Message id: absent. Inner id attributes differ by node and are not a
 * per-message id.
 * Conversation-level id attribute: absent. A sidebar link href repeated the
 * path id and is a decoy; it is not compared.
 * Content root: .query-content or message-content, as above.
 * Code region: not in the DOM. Inline code element: not in the DOM. Language
 * node: not in the DOM. web-preview.code-content is the canvas shell, not code.
 * Assistant content-root children sit in div.markdown.
 * Math, observed 2026-11-28: span.math-inline[data-math] is inline.
 *   div.math-block[data-math] is block and contains span.katex-display >
 *   span.katex > span.katex-mathml > math[display=block] >
 *   annotation[encoding=application/x-tex]. data-math wins over that
 *   annotation. katex-html is aria-hidden. Without data-math, the KaTeX
 *   annotation is the fallback. A visible math element with neither source
 *   warns math-source-unavailable.
 * Attachment: button > img is an upload in user-query and a generated image in
 *   model-response. Observed 2026-12-05: a plot was full-width-image > div > img,
 *   not button > img. The first http(s) img that is not inside a button is the
 *   image. data:image/svg+xml control icons are skipped. The read URL is not
 *   stored. mini-app, immersive-entry-chip, and web-preview are artifacts.
 *   The preview document is not read. A plain http(s) url with no query is stored
 *   for the button > img branch.
 * Side panel: not seen. toolbox-drawer is the composer tool drawer and was
 * empty. Inline card: mini-app > web-preview. The preview body is not captured.
 * Thinking-overlay and sources-list are empty descendants of model-response
 * outside the content root, not separate turns. Tool UI was not in the
 * transcript.
 * Skip inside the walked root: follow-up, base-feedback-form.
 * message-actions (copy, regenerate) sits outside that root.
 * Title: document.title, strip one exact " - Google Gemini" suffix. It matched
 * the active sidebar link. Generic titles: "Google Gemini" and
 * "Google Gemini - Google Gemini".
 * Composer: input-area-v2, outside the transcript.
 * Sent preview, observed 2026-11-29: user text is user-query >
 *   user-query-content > .query-content. user-query-content exclusively owns
 *   the content root; the recorded user-query cue still identifies the turn.
 *   A visually hidden h5.cdk-visually-hidden.screen-reader-user-query-label
 *   ("You said" plus a copy of the query) sits inside .query-text, so
 *   .query-content innerText includes that label. The visible line is
 *   p.query-text-line, which does not. User queries contained no KaTeX;
 *   model-response turns did. The preview reads p.query-text-line when that
 *   line is present, and .query-content otherwise.
 * Branch body: not visible. Streaming cue: not seen. Gem or project path: not
 * recorded.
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

// Both the unsaved path and the saved path use /app. Only /app/<id> has an id.
// The /u/<digits> account slot was not on the settled path.
const CONVERSATION_PATH = /^\/app\/([^/]+)$/u;

export function isGeminiUrl(url: URL): boolean {
  const page = detectProviderPage(url.href);
  return page.page === 'provider' && page.provider === 'gemini';
}

/** The id segment of the URL argument, decoded once. Never read from the DOM. */
export function geminiConversationId(url: URL): string | undefined {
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

const TITLE_AFFIX = ' - Google Gemini';
const GENERIC_TITLES = new Set(['Google Gemini', 'Google Gemini - Google Gemini']);
const CONTENT_TURN = '.query-content, message-content';
const RECORDED_ROLES = new Set(['user-query', 'model-response']);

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

function countTurns(element: Element): number {
  return element.querySelectorAll(CONTENT_TURN).length;
}

/**
 * Custom-element ancestor below the transcript that contains only this content
 * root. A recorded cue (user-query, model-response) wins when it exclusively
 * owns the turn. A nearer unmapped shell, such as user-query-content, does not
 * replace it. With no recorded cue, the nearest exclusive unmapped custom
 * element is the role. The transcript root's own tag is not a cue.
 */
function roleCue(turn: Element, transcript: Element): string | null {
  let unmapped: string | null = null;
  let parent = turn.parentElement;
  while (parent !== null && parent !== transcript) {
    if (parent.localName.includes('-') && countTurns(parent) === 1) {
      if (RECORDED_ROLES.has(parent.localName)) return parent.localName;
      unmapped ??= parent.localName;
    }
    parent = parent.parentElement;
  }
  return unmapped;
}

function mapRole(role: string): MessageRole {
  if (role === 'user-query') return 'user';
  if (role === 'model-response') return 'assistant';
  return 'unknown';
}

function mathBlock(element: Element): ContentBlock | undefined {
  const attribute = element.getAttribute('data-math');
  const annotation =
    element.querySelector('annotation[encoding="application/x-tex"]')?.textContent ?? '';
  const text = attribute !== null && attribute.length > 0 ? attribute : annotation;
  if (text.length === 0) return undefined;
  if (element.classList.contains('math-inline')) {
    return { type: 'math', text, displayMode: 'inline' };
  }
  return { type: 'math', text };
}

function artifactLabel(element: Element): string {
  if (element.localName === 'web-preview' || element.localName === 'iframe') return 'Artifact';
  const clone = element.cloneNode(true);
  if (!(clone instanceof Element)) return 'Artifact';
  for (const nested of clone.querySelectorAll('web-preview, iframe, script, style')) {
    nested.remove();
  }
  const text = clone.textContent.replace(/\s+/gu, ' ').trim();
  return text.length > 0 ? text : 'Artifact';
}

function storedImageUrl(raw: string | null): string | undefined {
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

const classify: ClassifyElement = (element) => {
  if (element.localName === 'follow-up' || element.localName === 'base-feedback-form') {
    return 'skip';
  }
  if (
    element.localName === 'mini-app' ||
    element.localName === 'immersive-entry-chip' ||
    element.localName === 'web-preview'
  ) {
    return attachmentReference({ label: artifactLabel(element), kind: 'artifact' });
  }
  if (element.localName === 'full-width-image') {
    const image = [...element.querySelectorAll('img')].find((candidate) => {
      if (candidate.closest('button') !== null) return false;
      const src = candidate.getAttribute('src') ?? '';
      return src.startsWith('http:') || src.startsWith('https:');
    });
    if (image === undefined) return undefined;
    const alt = image.getAttribute('alt')?.trim() ?? '';
    return attachmentReference({
      label: alt.length > 0 ? alt : 'Image',
      kind: element.closest('model-response') === null ? 'image' : 'generated-image',
      readUrl: attachmentReadUrl(image.getAttribute('src')),
    });
  }
  if (element.localName === 'button') {
    const image = element.querySelector('img');
    const label =
      image?.getAttribute('alt')?.trim() || element.getAttribute('aria-label')?.trim() || '';
    if (image !== null && label.length > 0) {
      const raw = image.getAttribute('src');
      return attachmentReference({
        label,
        kind: element.closest('model-response') === null ? 'image' : 'generated-image',
        storedUrl: storedImageUrl(raw),
        readUrl: attachmentReadUrl(raw),
      });
    }
  }
  if (element.localName === 'span' && element.classList.contains('math-inline')) {
    const math = mathBlock(element);
    if (math !== undefined) return math;
  }
  if (element.classList.contains('math-block') && element.hasAttribute('data-math')) {
    const math = mathBlock(element);
    if (math?.type === 'math') return { type: 'math', text: math.text, displayMode: 'block' };
  }
  const katex = katexMath(element);
  if (katex !== undefined) return katex;
  return undefined;
};

function messageBlocks(turn: Element): ContentBlock[] {
  const blocks = visibleBlocks(turn, classify);
  if (blocks.length > 0) return blocks;
  return [{ type: 'unsupported', label: 'Unsupported visible turn' }];
}

function readSourceTitle(document: Document): string | undefined {
  const raw = document.title.trim();
  if (raw.length === 0 || raw.length > MAX_FIELD_CHARS) return undefined;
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

export function createGeminiAdapter(options?: { now?: () => string }): CaptureAdapter {
  const now = options?.now ?? (() => new Date().toISOString());
  return {
    id: 'gemini-dom',
    provider: 'gemini',
    matches(url) {
      return isGeminiUrl(url);
    },
    extract(document, url) {
      if (!isGeminiUrl(url)) return { code: 'no-conversation' };
      const sourceConversationId = geminiConversationId(url);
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
  const transcript = document.querySelector('.conversation-container');
  if (transcript === null) return { code: 'layout-changed' };
  const visible = [...transcript.querySelectorAll(CONTENT_TURN)].filter((turn) => !isHidden(turn));
  if (visible.length === 0) return { code: 'no-conversation' };

  const messages: CaptureSnapshotMessage[] = [];
  let unknownRole = false;
  let mathSourceUnavailable = false;
  for (const turn of visible) {
    const role = roleCue(turn, transcript);
    if (role === null) return { code: 'layout-changed' };
    const mapped = mapRole(role);
    if (mapped === 'unknown') unknownRole = true;
    if (hasMissingMathSource(turn, hasGeminiMathSource)) mathSourceUnavailable = true;
    messages.push({ role: mapped, content: messageBlocks(turn) });
  }

  const warnings: CaptureWarning[] = [];
  if (unknownRole) warnings.push(UNKNOWN_ROLE);
  if (mathSourceUnavailable) warnings.push(MATH_SOURCE_UNAVAILABLE);

  const snapshot: CaptureSnapshot = {
    sourceProvider: 'gemini',
    sourceConversationId,
    sourceUrl,
    messages,
    capturedAt: now(),
    adapterId: 'gemini-dom',
    adapterVersion: '3',
    warnings,
  };
  const sourceTitle = readSourceTitle(document);
  if (sourceTitle !== undefined) snapshot.sourceTitle = sourceTitle;
  return finishAttachmentSnapshot(snapshot);
}

function hasGeminiMathSource(math: Element): boolean {
  const source = math.closest('.math-inline, .math-block')?.getAttribute('data-math');
  return typeof source === 'string' && source.length > 0;
}

function nodeElement(target: Node): Element | null {
  return target instanceof Element ? target : target.parentElement;
}

function turnNodes(root: Element): Element[] {
  return [...root.querySelectorAll(CONTENT_TURN)].filter((turn) => !isHidden(turn));
}

/**
 * The visible query line. Live Gemini puts a screen-reader "You said" label
 * inside `.query-content`, so that node is too wide. The fixture has no line
 * class and falls back to `.query-content`.
 */
function geminiVisibleText(content: HTMLElement, target: Element): HTMLElement | null {
  const lines = [...content.querySelectorAll('.query-text-line')].filter(
    (line): line is HTMLElement => line instanceof HTMLElement,
  );
  if (lines.length === 0) return content;
  const line = lines.find((item) => item.contains(target));
  if (line === undefined) return null;
  if (lines.length === 1) return line;
  const parent = line.parentElement;
  const labelInParent =
    parent instanceof HTMLElement &&
    [...parent.children].some(
      (child) =>
        child.classList.contains('screen-reader-user-query-label') ||
        child.classList.contains('cdk-visually-hidden'),
    );
  if (
    parent instanceof HTMLElement &&
    lines.every((item) => item.parentElement === parent) &&
    !labelInParent
  ) {
    return parent;
  }
  return line;
}

export const geminiComposer: ComposerLocator &
  ChatRegionLocator &
  ChatChromeLocator &
  SentMessageLocator = {
  findComposer(document) {
    const area = document.querySelector('input-area-v2');
    if (area === null) return null;
    return (
      asEditable(area.querySelector('[contenteditable="true"]')) ??
      asEditable(area.querySelector('textarea'))
    );
  },
  findChatRegion: chatRegion('bard-sidenav-content'),
  findChatChrome: () => null,
  findSentMessage(target) {
    const transcript = target.closest('div.conversation-container');
    if (!(transcript instanceof HTMLElement)) return null;
    const query = target.closest('user-query');
    if (!(query instanceof HTMLElement) || !transcript.contains(query)) return null;
    if (isHidden(query) || containsEditable(query)) return null;
    const content = query.querySelector('.query-content');
    if (!(content instanceof HTMLElement) || !content.contains(target)) return null;
    if (roleCue(content, transcript) !== 'user-query') return null;
    return geminiVisibleText(content, target);
  },
};

export const geminiProbe: TranscriptProbe = {
  attributes: [],
  findRoot(document) {
    return document.querySelector('.conversation-container');
  },
  inComposer(target) {
    return nodeElement(target)?.closest('input-area-v2') != null;
  },
  identity(root) {
    return turnNodes(root);
  },
  same(left, right) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    return left.every((value, index) => value === right[index]);
  },
  gate(root, href, hold) {
    let url: URL;
    try {
      url = new URL(href);
    } catch {
      return 'skip';
    }
    if (!isGeminiUrl(url) || geminiConversationId(url) === undefined) return 'skip';
    if (root === null) return 'wait';
    const turns = turnNodes(root);
    if (turns.length === 0) return 'wait';
    if (hold !== undefined && geminiProbe.same(turns, hold)) return 'wait';
    return 'ready';
  },
};
