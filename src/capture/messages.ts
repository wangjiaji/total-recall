import { SNAPSHOT_ISSUE_CODES, type SnapshotIssueCode } from '../domain/snapshot.ts';
import { isCaptureProvider, type CaptureProvider } from './provider-page.ts';

export type CaptureRequestType = 'capture/status' | 'capture/now';

export interface CaptureRequest {
  type: CaptureRequestType;
  tabId: number;
}

export type CaptureMessageClassification =
  | { owned: false }
  | { owned: true; valid: false }
  | { owned: true; valid: true; request: CaptureRequest };

export type ExtractFailureCode = 'no-conversation' | 'layout-changed' | 'adapter-unavailable';

export type ExtractReply =
  | { ok: true; snapshot: unknown; attachments?: readonly unknown[] }
  | { ok: false; code: ExtractFailureCode };

export type ProviderAccess = 'not-enabled' | 'permission-missing' | 'ready';

export type PageAssessment =
  | { page: 'no-tab' }
  | { page: 'unsupported' }
  | { page: 'check-failed' }
  | { page: 'provider'; provider: CaptureProvider; access: ProviderAccess };

export type CaptureWrite = 'created' | 'updated' | 'unchanged';

export type CaptureResult =
  | { ok: true; outcome: 'captured'; conversationId: string; write: CaptureWrite }
  | { ok: false; outcome: 'diverged'; conversationId: string }
  | {
      ok: false;
      outcome: 'not-enabled' | 'permission-missing' | 'adapter-unavailable';
      provider: CaptureProvider;
    }
  | { ok: false; outcome: 'invalid-snapshot'; issues?: SnapshotIssueCode[] }
  | {
      ok: false;
      outcome:
        | 'unsupported-page'
        | 'no-conversation'
        | 'layout-changed'
        | 'stale-snapshot'
        | 'persistence-failed'
        | 'no-tab'
        | 'invalid-message'
        | 'in-trash';
    };

const CAPTURE_OUTCOMES = [
  'captured',
  'diverged',
  'unsupported-page',
  'not-enabled',
  'permission-missing',
  'no-conversation',
  'layout-changed',
  'adapter-unavailable',
  'invalid-snapshot',
  'stale-snapshot',
  'persistence-failed',
  'no-tab',
  'invalid-message',
  'in-trash',
] as const;

type CaptureOutcome = (typeof CAPTURE_OUTCOMES)[number];

const OUTCOME_SET = new Set<string>(CAPTURE_OUTCOMES);
const EXTRACT_FAILURES = new Set<string>([
  'no-conversation',
  'layout-changed',
  'adapter-unavailable',
]);
const PROVIDER_ACCESS = new Set<string>(['not-enabled', 'permission-missing', 'ready']);
const CAPTURE_WRITES = new Set<string>(['created', 'updated', 'unchanged']);
const ISSUE_CODES = new Set<string>(SNAPSHOT_ISSUE_CODES);
const PROVIDER_RESULTS = new Set<string>([
  'not-enabled',
  'permission-missing',
  'adapter-unavailable',
]);
const BARE_RESULTS = new Set<string>([
  'unsupported-page',
  'no-conversation',
  'layout-changed',
  'stale-snapshot',
  'persistence-failed',
  'no-tab',
  'invalid-message',
  'in-trash',
]);

export function readCaptureMessage(message: unknown): CaptureMessageClassification {
  try {
    if (!isRecord(message)) return { owned: false };
    if (typeof message.type !== 'string' || !message.type.startsWith('capture/')) {
      return { owned: false };
    }
    if (
      message.type === 'capture/watch' ||
      message.type === 'capture/watch-sync' ||
      message.type === 'capture/watch-changed' ||
      message.type === 'capture/auto' ||
      message.type === 'capture/image-bytes'
    ) {
      return { owned: false };
    }
    if (message.type !== 'capture/status' && message.type !== 'capture/now') {
      return { owned: true, valid: false };
    }
    if (!isTabId(message.tabId)) return { owned: true, valid: false };
    return {
      owned: true,
      valid: true,
      request: { type: message.type, tabId: message.tabId },
    };
  } catch {
    return { owned: false };
  }
}

export function parseExtractReply(body: unknown): ExtractReply {
  try {
    if (!isRecord(body)) return { ok: false, code: 'adapter-unavailable' };
    if (body.ok === true && 'snapshot' in body) {
      if (Array.isArray(body.attachments)) {
        return { ok: true, snapshot: body.snapshot, attachments: body.attachments };
      }
      return { ok: true, snapshot: body.snapshot };
    }
    if (body.ok === false && typeof body.code === 'string' && EXTRACT_FAILURES.has(body.code)) {
      return { ok: false, code: body.code as ExtractFailureCode };
    }
    return { ok: false, code: 'adapter-unavailable' };
  } catch {
    return { ok: false, code: 'adapter-unavailable' };
  }
}

export function parsePageAssessment(value: unknown): PageAssessment | undefined {
  try {
    if (!isRecord(value) || typeof value.page !== 'string') return undefined;
    if (value.page === 'no-tab' || value.page === 'unsupported' || value.page === 'check-failed') {
      return { page: value.page };
    }
    if (value.page !== 'provider') return undefined;
    if (!isCaptureProvider(value.provider)) return undefined;
    if (typeof value.access !== 'string' || !PROVIDER_ACCESS.has(value.access)) return undefined;
    return {
      page: 'provider',
      provider: value.provider,
      access: value.access as ProviderAccess,
    };
  } catch {
    return undefined;
  }
}

export function parseCaptureResult(value: unknown): CaptureResult | undefined {
  try {
    if (!isRecord(value) || typeof value.outcome !== 'string' || !OUTCOME_SET.has(value.outcome)) {
      return undefined;
    }
    if ('provider' in value && !isCaptureProvider(value.provider)) return undefined;
    if ('issues' in value && readIssues(value.issues) === undefined) return undefined;
    const outcome = value.outcome as CaptureOutcome;
    if (outcome === 'captured') return readCaptured(value);
    if (value.ok !== false) return undefined;
    if (outcome === 'diverged') return readDiverged(value);
    if (isProviderOutcome(outcome)) return readProviderResult(value, outcome);
    if (outcome === 'invalid-snapshot') return readInvalidSnapshot(value);
    if (isBareOutcome(outcome)) return readBare(outcome);
    return undefined;
  } catch {
    return undefined;
  }
}

function readCaptured(value: Record<string, unknown>): CaptureResult | undefined {
  if (value.ok !== true) return undefined;
  if (!isConversationId(value.conversationId) || !isCaptureWrite(value.write)) return undefined;
  return {
    ok: true,
    outcome: 'captured',
    conversationId: value.conversationId,
    write: value.write,
  };
}

function readDiverged(value: Record<string, unknown>): CaptureResult | undefined {
  if (!isConversationId(value.conversationId)) return undefined;
  return { ok: false, outcome: 'diverged', conversationId: value.conversationId };
}

function readProviderResult(
  value: Record<string, unknown>,
  outcome: 'not-enabled' | 'permission-missing' | 'adapter-unavailable',
): CaptureResult | undefined {
  if (!isCaptureProvider(value.provider)) return undefined;
  return { ok: false, outcome, provider: value.provider };
}

function readInvalidSnapshot(value: Record<string, unknown>): CaptureResult | undefined {
  if (!('issues' in value)) return { ok: false, outcome: 'invalid-snapshot' };
  const issues = readIssues(value.issues);
  if (!issues) return undefined;
  return { ok: false, outcome: 'invalid-snapshot', issues };
}

function readBare(
  outcome:
    | 'unsupported-page'
    | 'no-conversation'
    | 'layout-changed'
    | 'stale-snapshot'
    | 'persistence-failed'
    | 'no-tab'
    | 'invalid-message'
    | 'in-trash',
): CaptureResult {
  return { ok: false, outcome };
}

function isProviderOutcome(
  outcome: CaptureOutcome,
): outcome is 'not-enabled' | 'permission-missing' | 'adapter-unavailable' {
  return PROVIDER_RESULTS.has(outcome);
}

function isBareOutcome(
  outcome: CaptureOutcome,
): outcome is
  | 'unsupported-page'
  | 'no-conversation'
  | 'layout-changed'
  | 'stale-snapshot'
  | 'persistence-failed'
  | 'no-tab'
  | 'invalid-message'
  | 'in-trash' {
  return BARE_RESULTS.has(outcome);
}

function readIssues(value: unknown): SnapshotIssueCode[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const issues: SnapshotIssueCode[] = [];
  for (const issue of value) {
    if (typeof issue !== 'string' || !ISSUE_CODES.has(issue)) return undefined;
    issues.push(issue as SnapshotIssueCode);
  }
  return issues;
}

function isConversationId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function isCaptureWrite(value: unknown): value is CaptureWrite {
  return typeof value === 'string' && CAPTURE_WRITES.has(value);
}

export interface ImageBytesRequest {
  url: string;
  room: number;
}

export function readImageBytesMessage(message: unknown): ImageBytesRequest | undefined {
  try {
    if (!isRecord(message) || message.type !== 'capture/image-bytes') return undefined;
    if (typeof message.url !== 'string' || message.url.length === 0) return undefined;
    if (!isPositiveInteger(message.room)) return undefined;
    return { url: message.url, room: message.room };
  } catch {
    return undefined;
  }
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function isTabId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
