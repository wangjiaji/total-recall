import type { MessageRole } from './types.ts';

export interface ReconcileStoredMessage {
  id: string;
  sequence: number;
  role: MessageRole;
  contentHash: string;
  normalizedText: string;
  sourceMessageId?: string;
  isPartial?: boolean;
}

export interface ReconcileSnapshotMessage {
  role: MessageRole;
  contentHash: string;
  normalizedText: string;
  sourceMessageId?: string;
  isPartial?: boolean;
}

export interface ReconcileUpdate {
  storedId: string;
  snapshotIndex: number;
  kind: 'match' | 'tail-growth';
}

export type ReconcileResult =
  | {
      status: 'aligned';
      view: 'complete' | 'partial';
      updates: ReconcileUpdate[];
      appends: number[];
    }
  | { status: 'diverged' };

export function toReconcileSnapshotMessage(message: {
  role: MessageRole;
  contentHash: string;
  normalizedText: string;
  sourceMessageId?: string;
  isPartial?: boolean;
}): ReconcileSnapshotMessage {
  const snapshot: ReconcileSnapshotMessage = {
    role: message.role,
    contentHash: message.contentHash,
    normalizedText: message.normalizedText,
  };
  if (message.sourceMessageId !== undefined) snapshot.sourceMessageId = message.sourceMessageId;
  if (message.isPartial === true) snapshot.isPartial = true;
  return snapshot;
}

export function reconcileMessages(
  storedInput: readonly ReconcileStoredMessage[],
  snapshot: readonly ReconcileSnapshotMessage[],
): ReconcileResult {
  const stored = [...storedInput].sort((left, right) => left.sequence - right.sequence);
  if (stored.length === 0) {
    return {
      status: 'aligned',
      view: 'complete',
      updates: [],
      appends: snapshot.map((_message, index) => index),
    };
  }
  if (snapshot.length === 0) {
    return { status: 'diverged' };
  }

  const anchor = findAnchor(stored, snapshot);
  if (!anchor) {
    return { status: 'diverged' };
  }
  if (anchor.tail) {
    const anchored = stored[anchor.index];
    if (!anchored) {
      return { status: 'diverged' };
    }
    return {
      status: 'aligned',
      view: anchor.index > 0 ? 'partial' : 'complete',
      updates: [{ storedId: anchored.id, snapshotIndex: 0, kind: 'tail-growth' }],
      appends: [],
    };
  }

  const updates: ReconcileUpdate[] = [];
  let storedIndex = anchor.index;
  let snapshotIndex = 0;
  while (storedIndex < stored.length && snapshotIndex < snapshot.length) {
    const left = stored[storedIndex];
    const right = snapshot[snapshotIndex];
    if (!left || !right || !matches(left, right)) {
      break;
    }
    updates.push({ storedId: left.id, snapshotIndex, kind: 'match' });
    storedIndex += 1;
    snapshotIndex += 1;
  }

  if (snapshotIndex >= snapshot.length) {
    return {
      status: 'aligned',
      view: anchor.index > 0 || storedIndex < stored.length ? 'partial' : 'complete',
      updates,
      appends: [],
    };
  }

  if (storedIndex >= stored.length) {
    return {
      status: 'aligned',
      view: anchor.index > 0 ? 'partial' : 'complete',
      updates,
      appends: indexesFrom(snapshotIndex, snapshot.length),
    };
  }

  if (isTailGrowth(stored, snapshot, storedIndex, snapshotIndex)) {
    const growing = stored[storedIndex];
    if (!growing) {
      return { status: 'diverged' };
    }
    updates.push({ storedId: growing.id, snapshotIndex, kind: 'tail-growth' });
    return {
      status: 'aligned',
      view: anchor.index > 0 ? 'partial' : 'complete',
      updates,
      appends: indexesFrom(snapshotIndex + 1, snapshot.length),
    };
  }

  return { status: 'diverged' };
}

function findAnchor(
  stored: readonly ReconcileStoredMessage[],
  snapshot: readonly ReconcileSnapshotMessage[],
): { index: number; tail: boolean } | undefined {
  const first = snapshot[0];
  if (!first) {
    return undefined;
  }
  for (let index = 0; index < stored.length; index += 1) {
    const candidate = stored[index];
    if (!candidate) {
      continue;
    }
    if (matches(candidate, first)) {
      return { index, tail: false };
    }
    // Without a matched prefix, a text-prefix anchor is weak evidence: allow it only for a
    // one-message snapshot (no appends) and never from empty stored text.
    if (
      index === stored.length - 1 &&
      snapshot.length === 1 &&
      candidate.normalizedText.length > 0 &&
      isTailGrowth(stored, snapshot, index, 0)
    ) {
      return { index, tail: true };
    }
  }
  return undefined;
}

function matches(stored: ReconcileStoredMessage, snapshot: ReconcileSnapshotMessage): boolean {
  if (
    stored.sourceMessageId !== undefined &&
    snapshot.sourceMessageId !== undefined &&
    stored.sourceMessageId === snapshot.sourceMessageId
  ) {
    return true;
  }
  return (
    stored.role === snapshot.role &&
    stored.contentHash === snapshot.contentHash &&
    !idsConflict(stored.sourceMessageId, snapshot.sourceMessageId)
  );
}

function isTailGrowth(
  stored: readonly ReconcileStoredMessage[],
  snapshot: readonly ReconcileSnapshotMessage[],
  storedIndex: number,
  snapshotIndex: number,
): boolean {
  const left = stored[storedIndex];
  const right = snapshot[snapshotIndex];
  if (!left || !right) {
    return false;
  }
  if (storedIndex !== stored.length - 1) {
    return false;
  }
  if (left.role !== right.role || idsConflict(left.sourceMessageId, right.sourceMessageId)) {
    return false;
  }
  return (
    right.normalizedText.startsWith(left.normalizedText) &&
    right.normalizedText.length > left.normalizedText.length
  );
}

function idsConflict(left: string | undefined, right: string | undefined): boolean {
  return left !== undefined && right !== undefined && left !== right;
}

function indexesFrom(start: number, end: number): number[] {
  const indexes: number[] = [];
  for (let index = start; index < end; index += 1) {
    indexes.push(index);
  }
  return indexes;
}
