import type { ArchiveDatabase } from '../db/database.ts';
import { createRepositories } from '../db/repositories.ts';
import { validateCaptureSnapshot, type ValidatedCaptureSnapshot } from '../domain/snapshot.ts';
import type { Settings } from '../domain/types.ts';
import {
  upsertCaptureSnapshot,
  type UpsertCaptureOptions,
  type UpsertCaptureResult,
} from './upsert-snapshot.ts';
import { detectProviderPage, type CaptureProvider } from './provider-page.ts';
import {
  parseExtractReply,
  readCaptureMessage,
  type CaptureRequest,
  type CaptureResult,
  type PageAssessment,
} from './messages.ts';

export interface CaptureSender {
  id?: string | undefined;
  url?: string | undefined;
  tab?: { id?: number | undefined } | undefined;
}

export interface CapturePorts {
  ownExtensionId: string;
  extensionOrigin: string;
  readTab: (tabId: number) => Promise<{ url?: string } | undefined>;
  extract: (tabId: number) => Promise<unknown>;
  hasPermission: (provider: CaptureProvider) => Promise<boolean>;
  upsert?: (
    db: ArchiveDatabase,
    input: unknown,
    options?: UpsertCaptureOptions,
  ) => Promise<UpsertCaptureResult>;
  db: ArchiveDatabase;
}

export type CaptureHandlerResult = PageAssessment | CaptureResult;

export async function handleCaptureMessage(
  message: unknown,
  sender: CaptureSender,
  ports: CapturePorts,
): Promise<CaptureHandlerResult> {
  const read = readCaptureMessage(message);
  if (!read.owned || !read.valid || !isExtensionSender(sender, ports)) {
    return { ok: false, outcome: 'invalid-message' };
  }
  try {
    return await dispatch(read.request, ports);
  } catch {
    return accessFailure(read.request);
  }
}

async function dispatch(
  request: CaptureRequest,
  ports: CapturePorts,
): Promise<CaptureHandlerResult> {
  let tab: { url?: string } | undefined;
  try {
    tab = await ports.readTab(request.tabId);
  } catch {
    return noTab(request);
  }
  const tabUrl = tab?.url;
  if (typeof tabUrl !== 'string' || tabUrl.length === 0) return noTab(request);

  const detected = detectProviderPage(tabUrl);
  if (detected.page !== 'provider') {
    return request.type === 'capture/status'
      ? { page: 'unsupported' }
      : { ok: false, outcome: 'unsupported-page' };
  }

  const provider = detected.provider;
  let settings: Settings;
  try {
    settings = await createRepositories(ports.db).settings.get();
  } catch {
    return accessFailure(request);
  }
  if (!settings.providers[provider].enabled) {
    return request.type === 'capture/status'
      ? { page: 'provider', provider, access: 'not-enabled' }
      : { ok: false, outcome: 'not-enabled', provider };
  }

  let allowed: boolean;
  try {
    allowed = await ports.hasPermission(provider);
  } catch {
    return accessFailure(request);
  }
  if (!allowed) {
    return request.type === 'capture/status'
      ? { page: 'provider', provider, access: 'permission-missing' }
      : { ok: false, outcome: 'permission-missing', provider };
  }
  if (request.type === 'capture/status') {
    return { page: 'provider', provider, access: 'ready' };
  }
  return captureReady(request.tabId, tabUrl, provider, ports);
}

async function captureReady(
  tabId: number,
  tabUrl: string,
  provider: CaptureProvider,
  ports: CapturePorts,
): Promise<CaptureResult> {
  let body: unknown;
  try {
    body = await ports.extract(tabId);
  } catch {
    return { ok: false, outcome: 'adapter-unavailable', provider };
  }

  const extracted = parseExtractReply(body);
  if (!extracted.ok) {
    if (extracted.code === 'adapter-unavailable') {
      return { ok: false, outcome: 'adapter-unavailable', provider };
    }
    return { ok: false, outcome: extracted.code };
  }

  const validated = validateCaptureSnapshot(extracted.snapshot);
  if (!validated.ok) {
    return { ok: false, outcome: 'invalid-snapshot', issues: validated.issues };
  }
  if (!provenanceMatches(tabUrl, validated.snapshot, provider)) {
    return { ok: false, outcome: 'invalid-snapshot' };
  }

  const upsert = ports.upsert ?? upsertCaptureSnapshot;
  try {
    return mapUpsert(
      await upsert(ports.db, extracted.snapshot, { attachments: extracted.attachments }),
    );
  } catch {
    return { ok: false, outcome: 'persistence-failed' };
  }
}

export function mapUpsert(written: UpsertCaptureResult): CaptureResult {
  switch (written.status) {
    case 'created':
    case 'updated':
    case 'unchanged':
      return {
        ok: true,
        outcome: 'captured',
        conversationId: written.conversationId,
        write: written.status,
      };
    case 'diverged':
      return { ok: false, outcome: 'diverged', conversationId: written.conversationId };
    case 'skipped':
      if (written.reason === 'trashed') return { ok: false, outcome: 'in-trash' };
      throw new Error('Live capture does not use import skip.');
    case 'rejected':
      if (written.code === 'invalid-snapshot') {
        return { ok: false, outcome: 'invalid-snapshot', issues: written.issues };
      }
      return { ok: false, outcome: 'stale-snapshot' };
  }
}

export function provenanceMatches(
  tabUrl: string,
  snapshot: ValidatedCaptureSnapshot,
  provider: CaptureProvider,
): boolean {
  if (snapshot.sourceProvider !== provider) return false;
  if (snapshot.sourceUrl === undefined) return false;
  let canonical: URL;
  let tab: URL;
  try {
    canonical = new URL(snapshot.sourceUrl);
    tab = new URL(tabUrl);
  } catch {
    return false;
  }
  return canonical.protocol === 'https:' && canonical.hostname === tab.hostname;
}

function isExtensionSender(sender: CaptureSender, ports: CapturePorts): boolean {
  return (
    sender.id === ports.ownExtensionId &&
    typeof sender.url === 'string' &&
    sender.url.startsWith(ports.extensionOrigin)
  );
}

function noTab(request: CaptureRequest): CaptureHandlerResult {
  return request.type === 'capture/status' ? { page: 'no-tab' } : { ok: false, outcome: 'no-tab' };
}

function accessFailure(request: CaptureRequest): CaptureHandlerResult {
  return request.type === 'capture/status'
    ? { page: 'check-failed' }
    : { ok: false, outcome: 'persistence-failed' };
}
