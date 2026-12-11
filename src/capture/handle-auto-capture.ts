import type { ArchiveDatabase } from '../db/database.ts';
import { createRepositories } from '../db/repositories.ts';
import { validateCaptureSnapshot } from '../domain/snapshot.ts';
import type { UpsertCaptureOptions, UpsertCaptureResult } from './upsert-snapshot.ts';
import { upsertCaptureSnapshot } from './upsert-snapshot.ts';
import { detectProviderPage, type CaptureProvider } from './provider-page.ts';
import { mapUpsert, provenanceMatches } from './handle-capture.ts';
import type { CaptureResult } from './messages.ts';

export interface AutoCaptureSender {
  id?: string | undefined;
  url?: string | undefined;
  frameId?: number | undefined;
  tab?: { id?: number | undefined; url?: string | undefined } | undefined;
}

export interface AutoCapturePorts {
  ownExtensionId: string;
  hasPermission(provider: CaptureProvider): Promise<boolean>;
  upsert?: (
    db: ArchiveDatabase,
    input: unknown,
    options?: UpsertCaptureOptions,
  ) => Promise<UpsertCaptureResult>;
  db: ArchiveDatabase;
}

export type AutoCaptureReply = { autoCapture: boolean } | CaptureResult;

export async function handleAutoCaptureMessage(
  message: unknown,
  sender: AutoCaptureSender,
  ports: AutoCapturePorts,
): Promise<AutoCaptureReply | undefined> {
  const kind = autoMessageKind(message);
  if (kind === undefined) return undefined;
  const provider = contentScriptProvider(sender, ports, kind);
  if (provider === undefined) {
    return kind === 'capture/watch'
      ? { autoCapture: false }
      : { ok: false, outcome: 'invalid-message' };
  }
  if (kind === 'capture/watch') return watchBit(provider, ports);
  const snapshot =
    typeof message === 'object' && message !== null && 'snapshot' in message
      ? message.snapshot
      : undefined;
  const attachments =
    typeof message === 'object' &&
    message !== null &&
    'attachments' in message &&
    Array.isArray(message.attachments)
      ? message.attachments
      : undefined;
  return acceptAuto(snapshot, sender.url ?? '', provider, ports, attachments);
}

async function watchBit(
  provider: CaptureProvider,
  ports: AutoCapturePorts,
): Promise<{ autoCapture: boolean }> {
  try {
    const settings = await createRepositories(ports.db).settings.get();
    const preference = settings.providers[provider];
    if (!preference.enabled || !preference.autoCapture) return { autoCapture: false };
    const granted = await ports.hasPermission(provider);
    return { autoCapture: granted };
  } catch {
    return { autoCapture: false };
  }
}

async function acceptAuto(
  snapshot: unknown,
  senderUrl: string,
  provider: CaptureProvider,
  ports: AutoCapturePorts,
  attachments: readonly unknown[] | undefined,
): Promise<CaptureResult> {
  let enabled: boolean;
  let autoCapture: boolean;
  try {
    const settings = await createRepositories(ports.db).settings.get();
    enabled = settings.providers[provider].enabled;
    autoCapture = settings.providers[provider].autoCapture;
  } catch {
    return { ok: false, outcome: 'persistence-failed' };
  }
  if (!enabled || !autoCapture) return { ok: false, outcome: 'not-enabled', provider };
  let granted: boolean;
  try {
    granted = await ports.hasPermission(provider);
  } catch {
    return { ok: false, outcome: 'persistence-failed' };
  }
  if (!granted) return { ok: false, outcome: 'permission-missing', provider };

  const validated = validateCaptureSnapshot(snapshot);
  if (!validated.ok) return { ok: false, outcome: 'invalid-snapshot', issues: validated.issues };
  if (!provenanceMatches(senderUrl, validated.snapshot, provider)) {
    return { ok: false, outcome: 'invalid-snapshot' };
  }
  const upsert = ports.upsert ?? upsertCaptureSnapshot;
  try {
    return mapUpsert(await upsert(ports.db, validated.snapshot, { attachments }));
  } catch {
    return { ok: false, outcome: 'persistence-failed' };
  }
}

function autoMessageKind(message: unknown): 'capture/watch' | 'capture/auto' | undefined {
  if (typeof message !== 'object' || message === null || !('type' in message)) return undefined;
  if (message.type === 'capture/watch' || message.type === 'capture/auto') return message.type;
  return undefined;
}

function contentScriptProvider(
  sender: AutoCaptureSender,
  ports: AutoCapturePorts,
  kind: 'capture/watch' | 'capture/auto',
): CaptureProvider | undefined {
  if (sender.id !== ports.ownExtensionId || sender.frameId !== 0) return undefined;
  if (
    kind === 'capture/auto' &&
    (typeof sender.tab?.id !== 'number' || !Number.isInteger(sender.tab.id))
  ) {
    return undefined;
  }
  if (typeof sender.url !== 'string') return undefined;
  const detected = detectProviderPage(sender.url);
  if (detected.page !== 'provider') return undefined;
  return detected.provider;
}
