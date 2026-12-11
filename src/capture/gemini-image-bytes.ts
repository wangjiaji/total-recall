import {
  base64ToBytes,
  type AttachmentLoadResult,
  type AttachmentRemoteLoader,
} from './attachment-reader.ts';
import { ATTACHMENT_WARNING_TEXT, type AttachmentWarningCode } from './attachment-sources.ts';
import { isProviderImageUrl } from './provider-hosts.ts';

const WARNING_CODES = new Set<string>(Object.keys(ATTACHMENT_WARNING_TEXT));

export function isGeminiImageReadUrl(url: string): boolean {
  return isProviderImageUrl('gemini', url);
}

export function geminiImageRemote(
  sendMessage: (message: unknown) => Promise<unknown>,
): AttachmentRemoteLoader {
  return {
    handles: isGeminiImageReadUrl,
    load: (url, room) => loadGeminiImageBytes(sendMessage, url, room),
  };
}

export async function loadGeminiImageBytes(
  sendMessage: (message: unknown) => Promise<unknown>,
  url: string,
  room: number,
): Promise<AttachmentLoadResult> {
  try {
    const reply = await sendMessage({ type: 'capture/image-bytes', url, room });
    return imageBytesFromReply(reply);
  } catch {
    return { ok: false, code: 'attachment-unavailable' };
  }
}

function imageBytesFromReply(value: unknown): AttachmentLoadResult {
  if (typeof value !== 'object' || value === null) {
    return { ok: false, code: 'attachment-unavailable' };
  }
  if ('ok' in value && value.ok === false) {
    const code = 'code' in value && typeof value.code === 'string' ? value.code : '';
    // WARNING_CODES is the full warning set, so this cast only crosses the string boundary.
    if (WARNING_CODES.has(code)) return { ok: false, code: code as AttachmentWarningCode };
    return { ok: false, code: 'attachment-unavailable' };
  }
  if (
    !('ok' in value) ||
    value.ok !== true ||
    !('mediaType' in value) ||
    typeof value.mediaType !== 'string' ||
    !('dataBase64' in value) ||
    typeof value.dataBase64 !== 'string'
  ) {
    return { ok: false, code: 'attachment-unavailable' };
  }
  const bytes = base64ToBytes(value.dataBase64);
  if (bytes === undefined) return { ok: false, code: 'attachment-unavailable' };
  return { ok: true, mediaType: value.mediaType, bytes };
}
