import type { ArchiveDatabase } from '../db/database.ts';
import { createRepositories } from '../db/repositories.ts';
import { INLINE_IMAGE_MEDIA_TYPES, MAX_ATTACHMENT_BYTES } from '../domain/limits.ts';
import {
  ATTACHMENT_READ_TIMEOUT_MS,
  bytesToBase64,
  fetchCappedBytes,
  resolveAttachmentMediaType,
} from './attachment-reader.ts';
import type { AttachmentWarningCode } from './attachment-sources.ts';
import { readImageBytesMessage } from './messages.ts';
import { isProviderImageUrl } from './provider-hosts.ts';
import { detectProviderPage, type CaptureProvider } from './provider-page.ts';

const INLINE_IMAGE_TYPES = new Set<string>(INLINE_IMAGE_MEDIA_TYPES);

export interface ImageBytesSender {
  id?: string | undefined;
  url?: string | undefined;
  frameId?: number | undefined;
  tab?: { id?: number | undefined } | undefined;
}

export interface ImageBytesPorts {
  ownExtensionId: string;
  hasPermission(provider: CaptureProvider): Promise<boolean>;
  hasImagePermission(): Promise<boolean>;
  db: ArchiveDatabase;
  fetch?: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  timeoutMs?: number;
}

export type ImageBytesReply =
  { ok: true; mediaType: string; dataBase64: string } | { ok: false; code: AttachmentWarningCode };

export async function handleImageBytesMessage(
  message: unknown,
  sender: ImageBytesSender,
  ports: ImageBytesPorts,
): Promise<ImageBytesReply | undefined> {
  const request = readImageBytesMessage(message);
  if (request === undefined) return undefined;
  if (!geminiTopFrame(sender, ports.ownExtensionId)) return undefined;
  if (!(await geminiImagesAllowed(ports))) return undefined;
  if (!isProviderImageUrl('gemini', request.url)) return undefined;
  const room = Math.min(request.room, MAX_ATTACHMENT_BYTES);
  const fetchImpl = ports.fetch ?? globalThis.fetch.bind(globalThis);
  const loaded = await fetchCappedBytes(
    request.url,
    fetchImpl,
    ports.timeoutMs ?? ATTACHMENT_READ_TIMEOUT_MS,
    room,
  );
  if (!loaded.ok) return { ok: false, code: loaded.code };
  const mediaType = resolveAttachmentMediaType(loaded.mediaType, loaded.bytes);
  if (!INLINE_IMAGE_TYPES.has(mediaType)) {
    return { ok: false, code: 'attachment-type-not-allowed' };
  }
  return { ok: true, mediaType, dataBase64: bytesToBase64(loaded.bytes) };
}

export function createImageBytesListener(
  getPorts: () => ImageBytesPorts | Promise<ImageBytesPorts>,
): (
  message: unknown,
  sender: ImageBytesSender,
  sendResponse: (response: unknown) => void,
) => true | undefined {
  return (message, sender, sendResponse) => {
    if (!isImageBytesEnvelope(message)) return undefined;
    void Promise.resolve()
      .then(() => getPorts())
      .then((ports) => handleImageBytesMessage(message, sender, ports))
      .then((result) => {
        sendResponse(result);
      })
      .catch(() => {
        sendResponse(undefined);
      });
    return true;
  };
}

function isImageBytesEnvelope(message: unknown): boolean {
  return (
    typeof message === 'object' &&
    message !== null &&
    'type' in message &&
    message.type === 'capture/image-bytes'
  );
}

function geminiTopFrame(sender: ImageBytesSender, ownExtensionId: string): boolean {
  if (sender.id !== ownExtensionId || sender.frameId !== 0) return false;
  if (typeof sender.tab?.id !== 'number' || !Number.isInteger(sender.tab.id)) return false;
  if (typeof sender.url !== 'string') return false;
  const detected = detectProviderPage(sender.url);
  return detected.page === 'provider' && detected.provider === 'gemini';
}

async function geminiImagesAllowed(ports: ImageBytesPorts): Promise<boolean> {
  try {
    const settings = await createRepositories(ports.db).settings.get();
    if (!settings.providers.gemini.enabled) return false;
    const [capture, images] = await Promise.all([
      ports.hasPermission('gemini'),
      ports.hasImagePermission(),
    ]);
    return capture && images;
  } catch {
    return false;
  }
}
