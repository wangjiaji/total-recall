import { isAttachmentMediaType, sha256Hex } from '../domain/attachment.ts';
import { MAX_ATTACHMENT_BYTES, MAX_CAPTURE_ATTACHMENT_BYTES } from '../domain/limits.ts';
import type { AttachmentByteSource, AttachmentWarningCode } from './attachment-sources.ts';

export const ATTACHMENT_READ_TIMEOUT_MS = 8_000;

export interface AttachmentReadHit {
  messageIndex: number;
  blockIndex: number;
  mediaType: string;
  sha256: string;
  bytes: Uint8Array;
}

export interface AttachmentReadMiss {
  messageIndex: number;
  blockIndex: number;
  code: AttachmentWarningCode;
}

export interface AttachmentReadResult {
  hits: AttachmentReadHit[];
  misses: AttachmentReadMiss[];
}

interface CachedSuccess {
  ok: true;
  mediaType: string;
  sha256: string;
  bytes: Uint8Array;
}

interface CachedFailure {
  ok: false;
  code: 'attachment-too-large' | 'attachment-type-not-allowed';
}

type CachedRead = CachedSuccess | CachedFailure;

export interface AttachmentReader {
  read(sources: readonly AttachmentByteSource[]): Promise<AttachmentReadResult>;
}

type AttachmentFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export type AttachmentLoadResult =
  | { ok: true; mediaType: string; bytes: Uint8Array }
  | { ok: false; code: AttachmentWarningCode; cache?: boolean };

export interface AttachmentRemoteLoader {
  handles(url: string): boolean;
  load(url: string, room: number): Promise<AttachmentLoadResult>;
}

export interface AttachmentReaderOptions {
  fetch?: AttachmentFetch;
  cache?: Map<string, CachedRead>;
  timeoutMs?: number;
  maxAttachmentBytes?: number;
  maxCaptureBytes?: number;
  remote?: AttachmentRemoteLoader;
}

const sessionCache = new Map<string, CachedRead>();
let sessionReader: AttachmentReader | undefined;

/** One cache per content-script realm, so a debounced recapture does not fetch again. */
export function sessionAttachmentReader(): AttachmentReader {
  sessionReader ??= createAttachmentReader({ cache: sessionCache });
  return sessionReader;
}

export function createAttachmentReader(options: AttachmentReaderOptions = {}): AttachmentReader {
  const fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);
  const cache = options.cache ?? new Map<string, CachedRead>();
  const timeoutMs = options.timeoutMs ?? ATTACHMENT_READ_TIMEOUT_MS;
  const maxAttachmentBytes = options.maxAttachmentBytes ?? MAX_ATTACHMENT_BYTES;
  const maxCaptureBytes = options.maxCaptureBytes ?? MAX_CAPTURE_ATTACHMENT_BYTES;
  const remote = options.remote;

  return {
    async read(sources) {
      const hits: AttachmentReadHit[] = [];
      const misses: AttachmentReadMiss[] = [];
      let used = 0;
      for (const source of sources) {
        const outcome = await readSource(source, {
          fetchImpl,
          cache,
          timeoutMs,
          maxAttachmentBytes,
          remaining: maxCaptureBytes - used,
          ...(remote !== undefined ? { remote } : {}),
        });
        if (outcome.ok) {
          used += outcome.bytes.byteLength;
          hits.push({
            messageIndex: source.messageIndex,
            blockIndex: source.blockIndex,
            mediaType: outcome.mediaType,
            sha256: outcome.sha256,
            bytes: outcome.bytes,
          });
        } else {
          misses.push({
            messageIndex: source.messageIndex,
            blockIndex: source.blockIndex,
            code: outcome.code,
          });
        }
      }
      return { hits, misses };
    },
  };
}

async function readSource(
  source: AttachmentByteSource,
  input: {
    fetchImpl: AttachmentFetch;
    cache: Map<string, CachedRead>;
    timeoutMs: number;
    maxAttachmentBytes: number;
    remaining: number;
    remote?: AttachmentRemoteLoader;
  },
): Promise<CachedSuccess | { ok: false; code: AttachmentWarningCode }> {
  if (input.remaining <= 0) return { ok: false, code: 'attachment-too-large' };
  const room = Math.min(input.maxAttachmentBytes, input.remaining);
  const cached = input.cache.get(source.readUrl);
  if (cached) {
    if (!cached.ok) return cached;
    if (cached.bytes.byteLength > room) return { ok: false, code: 'attachment-too-large' };
    return cached;
  }

  const loaded =
    input.remote?.handles(source.readUrl) === true
      ? await input.remote.load(source.readUrl, room)
      : await loadBytes(
          source.readUrl,
          input.fetchImpl,
          input.timeoutMs,
          room,
          input.maxAttachmentBytes,
        );
  if (!loaded.ok) {
    const overCap =
      loaded.code === 'attachment-too-large' &&
      (loaded.cache === true ||
        (input.remote?.handles(source.readUrl) === true && room === input.maxAttachmentBytes));
    if (overCap) {
      input.cache.set(source.readUrl, { ok: false, code: 'attachment-too-large' });
    }
    return { ok: false, code: loaded.code };
  }
  const mediaType = resolveAttachmentMediaType(loaded.mediaType, loaded.bytes);
  if (!isAttachmentMediaType(mediaType)) {
    const failure: CachedFailure = { ok: false, code: 'attachment-type-not-allowed' };
    input.cache.set(source.readUrl, failure);
    return failure;
  }
  const success: CachedSuccess = {
    ok: true,
    mediaType,
    sha256: await sha256Hex(loaded.bytes),
    bytes: loaded.bytes,
  };
  input.cache.set(source.readUrl, success);
  return success;
}

async function loadBytes(
  readUrl: string,
  fetchImpl: AttachmentFetch,
  timeoutMs: number,
  room: number,
  maxAttachmentBytes: number,
): Promise<AttachmentLoadResult> {
  if (readUrl.startsWith('data:')) return decodeDataUrl(readUrl, room, maxAttachmentBytes);
  const fetched = await fetchCappedBytes(readUrl, fetchImpl, timeoutMs, room);
  if (!fetched.ok && fetched.code === 'attachment-too-large') {
    const declared = fetched.declared;
    return {
      ok: false,
      code: 'attachment-too-large',
      cache:
        declared !== undefined
          ? declared > maxAttachmentBytes || room === maxAttachmentBytes
          : room === maxAttachmentBytes,
    };
  }
  return fetched;
}

export async function fetchCappedBytes(
  url: string,
  fetchImpl: AttachmentFetch,
  timeoutMs: number,
  room: number,
): Promise<
  | { ok: true; mediaType: string; bytes: Uint8Array }
  | { ok: false; code: 'attachment-unavailable' }
  | { ok: false; code: 'attachment-too-large'; declared?: number }
> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, timeoutMs);
  try {
    const response = await fetchImpl(url, {
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal: controller.signal,
    });
    if (!response.ok) {
      await stopResponse(response, controller);
      return { ok: false, code: 'attachment-unavailable' };
    }
    const declared = declaredLength(response);
    if (declared !== undefined && declared > room) {
      await stopResponse(response, controller);
      return { ok: false, code: 'attachment-too-large', declared };
    }
    const bytes = await readCappedBody(response, room);
    if (bytes === undefined) return { ok: false, code: 'attachment-too-large' };
    return { ok: true, mediaType: headerMediaType(response.headers.get('content-type')), bytes };
  } catch {
    return { ok: false, code: 'attachment-unavailable' };
  } finally {
    clearTimeout(timer);
  }
}

async function stopResponse(response: Response, controller: AbortController): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // A cancelled or already-closed body still must not keep downloading.
  }
  controller.abort();
}

function declaredLength(response: Response): number | undefined {
  const header = response.headers.get('content-length');
  if (header === null) return undefined;
  const size = Number(header);
  if (!Number.isFinite(size) || size < 0) return undefined;
  return size;
}

async function readCappedBody(response: Response, room: number): Promise<Uint8Array | undefined> {
  const body = response.body;
  if (body === null) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    return bytes.byteLength > room ? undefined : bytes;
  }
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const step = await reader.read();
    if (step.done) break;
    total += step.value.byteLength;
    if (total > room) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(step.value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

function decodeDataUrl(
  value: string,
  room: number,
  maxAttachmentBytes: number,
):
  | { ok: true; mediaType: string; bytes: Uint8Array }
  | { ok: false; code: AttachmentWarningCode; cache?: boolean } {
  const comma = value.indexOf(',');
  if (comma < 5) return { ok: false, code: 'attachment-unavailable' };
  const meta = value.slice(5, comma);
  const data = value.slice(comma + 1);
  const mediaType = meta.split(';')[0]?.trim().toLowerCase() ?? '';
  const base64 = meta.toLowerCase().includes(';base64');
  try {
    const bytes = base64 ? base64ToBytes(data) : new TextEncoder().encode(decodeURIComponent(data));
    if (bytes === undefined) return { ok: false, code: 'attachment-unavailable' };
    if (bytes.byteLength > room) {
      return {
        ok: false,
        code: 'attachment-too-large',
        cache: bytes.byteLength > maxAttachmentBytes || room === maxAttachmentBytes,
      };
    }
    return { ok: true, mediaType, bytes };
  } catch {
    return { ok: false, code: 'attachment-unavailable' };
  }
}

function headerMediaType(header: string | null): string {
  if (header === null) return '';
  return header.split(';')[0]?.trim().toLowerCase() ?? '';
}

export function resolveAttachmentMediaType(declared: string, bytes: Uint8Array): string {
  if (declared !== '' && declared !== 'application/octet-stream') return declared;
  return sniffedMediaType(bytes) ?? declared;
}

function sniffedMediaType(bytes: Uint8Array): string | undefined {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'image/png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    return 'image/jpeg';
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38
  ) {
    return 'image/gif';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46
  ) {
    return 'application/pdf';
  }
  return undefined;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function base64ToBytes(value: string): Uint8Array | undefined {
  if (value.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/u.test(value)) return undefined;
  try {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return bytes;
  } catch {
    return undefined;
  }
}
