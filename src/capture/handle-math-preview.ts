import type { ArchiveDatabase } from '../db/database.ts';
import { createRepositories } from '../db/repositories.ts';
import {
  isMathPreviewDock,
  type MathPreviewLayout,
  type MathPreviewStyle,
  type Settings,
} from '../domain/types.ts';
import { detectProviderPage, type CaptureProvider } from './provider-page.ts';

export interface MathPreviewSender {
  id?: string | undefined;
  url?: string | undefined;
  frameId?: number | undefined;
}

export interface MathPreviewPorts {
  ownExtensionId: string;
  hasPermission(provider: CaptureProvider): Promise<boolean>;
  broadcastWatchChanged(): Promise<void>;
  db: ArchiveDatabase;
}

type WatchReply =
  | { mathPreview: false }
  | { mathPreview: true; style: MathPreviewStyle; layout: MathPreviewLayout };
type StyleReply = { ok: false } | { ok: true; style: MathPreviewStyle };
type LayoutReply = { ok: false } | { ok: true; layout: MathPreviewLayout };

export async function handleMathPreviewMessage(
  message: unknown,
  sender: MathPreviewSender,
  ports: MathPreviewPorts,
): Promise<WatchReply | StyleReply | LayoutReply | undefined> {
  if (isPreviewWatch(message)) return previewBit(sender, ports);
  if (isPreviewStyleMessage(message)) return handlePreviewStyle(message, sender, ports);
  if (isPreviewLayoutMessage(message)) return handlePreviewLayout(message, sender, ports);
  return undefined;
}

export function createMathPreviewListener(
  getPorts: () => MathPreviewPorts | Promise<MathPreviewPorts>,
): (
  message: unknown,
  sender: MathPreviewSender,
  sendResponse: (response: unknown) => void,
) => true | undefined {
  return (message, sender, sendResponse) => {
    const kind = previewKind(message);
    if (kind === undefined) return undefined;
    void Promise.resolve()
      .then(() => getPorts())
      .then((ports) => handleMathPreviewMessage(message, sender, ports))
      .then((result) => {
        sendResponse(result ?? failedReply(kind));
      })
      .catch(() => {
        sendResponse(failedReply(kind));
      });
    return true;
  };
}

async function previewBit(sender: MathPreviewSender, ports: MathPreviewPorts): Promise<WatchReply> {
  const settings = await authorizedSettings(sender, ports);
  if (settings === undefined) return { mathPreview: false };
  return {
    mathPreview: true,
    style: settings.mathPreviewStyle,
    layout: settings.mathPreviewLayout,
  };
}

async function handlePreviewStyle(
  message: unknown,
  sender: MathPreviewSender,
  ports: MathPreviewPorts,
): Promise<StyleReply> {
  const patch = readStylePatch(message);
  if (patch === undefined) return { ok: false };
  if ((await authorizedSettings(sender, ports)) === undefined) return { ok: false };
  try {
    const saved = await createRepositories(ports.db).settings.setMathPreviewStyle(
      patch,
      new Date().toISOString(),
    );
    await broadcastSaved(ports);
    return { ok: true, style: saved.mathPreviewStyle };
  } catch {
    return { ok: false };
  }
}

async function handlePreviewLayout(
  message: unknown,
  sender: MathPreviewSender,
  ports: MathPreviewPorts,
): Promise<LayoutReply> {
  const patch = readLayoutPatch(message);
  if (patch === undefined) return { ok: false };
  if ((await authorizedSettings(sender, ports)) === undefined) return { ok: false };
  try {
    const saved = await createRepositories(ports.db).settings.setMathPreviewLayout(
      patch,
      new Date().toISOString(),
    );
    await broadcastSaved(ports);
    return { ok: true, layout: saved.mathPreviewLayout };
  } catch {
    return { ok: false };
  }
}

/** Sender, frame, provider URL, enabled, math preview, and permission. */
async function authorizedSettings(
  sender: MathPreviewSender,
  ports: MathPreviewPorts,
): Promise<Settings | undefined> {
  const provider = previewProvider(sender, ports);
  if (provider === undefined) return undefined;
  try {
    const settings = await createRepositories(ports.db).settings.get();
    const preference = settings.providers[provider];
    if (!preference.enabled || !preference.mathPreview) return undefined;
    const granted = await ports.hasPermission(provider);
    if (!granted) return undefined;
    return settings;
  } catch {
    return undefined;
  }
}

async function broadcastSaved(ports: MathPreviewPorts): Promise<void> {
  try {
    await ports.broadcastWatchChanged();
  } catch {
    // The row is already stored. A failed broadcast does not undo that write.
  }
}

function failedReply(kind: 'watch' | 'style' | 'layout'): WatchReply | StyleReply | LayoutReply {
  return kind === 'watch' ? { mathPreview: false } : { ok: false };
}

function previewKind(message: unknown): 'watch' | 'style' | 'layout' | undefined {
  if (isPreviewWatch(message)) return 'watch';
  if (isPreviewStyleMessage(message)) return 'style';
  if (isPreviewLayoutMessage(message)) return 'layout';
  return undefined;
}

function previewProvider(
  sender: MathPreviewSender,
  ports: MathPreviewPorts,
): CaptureProvider | undefined {
  if (sender.id !== ports.ownExtensionId || sender.frameId !== 0) return undefined;
  if (typeof sender.url !== 'string') return undefined;
  const detected = detectProviderPage(sender.url);
  if (detected.page !== 'provider') return undefined;
  return detected.provider;
}

function isPreviewWatch(message: unknown): message is { type: 'preview/watch' } {
  return isRecord(message) && message.type === 'preview/watch';
}

function isPreviewStyleMessage(message: unknown): boolean {
  return isRecord(message) && message.type === 'preview/style';
}

function isPreviewLayoutMessage(message: unknown): boolean {
  return isRecord(message) && message.type === 'preview/layout';
}

const STYLE_KEYS = new Set(['type', 'fontSizePx', 'glass', 'toolbar']);

function readStylePatch(message: unknown): Partial<MathPreviewStyle> | undefined {
  if (!isRecord(message)) return undefined;
  for (const key of Object.keys(message)) {
    if (!STYLE_KEYS.has(key)) return undefined;
  }
  const patch: Partial<MathPreviewStyle> = {};
  if ('fontSizePx' in message) {
    if (typeof message.fontSizePx !== 'number' || !Number.isFinite(message.fontSizePx)) {
      return undefined;
    }
    patch.fontSizePx = message.fontSizePx;
  }
  if ('glass' in message) {
    if (typeof message.glass !== 'boolean') return undefined;
    patch.glass = message.glass;
  }
  if ('toolbar' in message) {
    if (typeof message.toolbar !== 'boolean') return undefined;
    patch.toolbar = message.toolbar;
  }
  if (patch.fontSizePx === undefined && patch.glass === undefined && patch.toolbar === undefined) {
    return undefined;
  }
  return patch;
}

const LAYOUT_KEYS = new Set([
  'type',
  'dock',
  'minimized',
  'sideWidthPx',
  'bottomHeightPx',
  'floatWidthPx',
  'floatHeightPx',
]);

function readLayoutPatch(message: unknown): Partial<MathPreviewLayout> | undefined {
  if (!isRecord(message)) return undefined;
  for (const key of Object.keys(message)) {
    if (!LAYOUT_KEYS.has(key)) return undefined;
  }
  const patch: Partial<MathPreviewLayout> = {};
  if ('dock' in message) {
    if (!isMathPreviewDock(message.dock)) return undefined;
    patch.dock = message.dock;
  }
  if ('minimized' in message) {
    if (typeof message.minimized !== 'boolean') return undefined;
    patch.minimized = message.minimized;
  }
  if ('sideWidthPx' in message) {
    if (!isFiniteNumber(message.sideWidthPx)) return undefined;
    patch.sideWidthPx = message.sideWidthPx;
  }
  if ('bottomHeightPx' in message) {
    if (!isFiniteNumber(message.bottomHeightPx)) return undefined;
    patch.bottomHeightPx = message.bottomHeightPx;
  }
  const hasWidth = 'floatWidthPx' in message;
  const hasHeight = 'floatHeightPx' in message;
  if (hasWidth !== hasHeight) return undefined;
  if (hasWidth && hasHeight) {
    const width = message.floatWidthPx;
    const height = message.floatHeightPx;
    if (width === null && height === null) {
      patch.floatWidthPx = null;
      patch.floatHeightPx = null;
    } else if (isFiniteNumber(width) && isFiniteNumber(height)) {
      patch.floatWidthPx = width;
      patch.floatHeightPx = height;
    } else {
      return undefined;
    }
  }
  if (
    patch.dock === undefined &&
    patch.minimized === undefined &&
    patch.sideWidthPx === undefined &&
    patch.bottomHeightPx === undefined &&
    !hasWidth
  ) {
    return undefined;
  }
  return patch;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
