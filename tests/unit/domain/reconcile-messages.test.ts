import { describe, expect, it } from 'vitest';
import {
  reconcileMessages,
  type ReconcileSnapshotMessage,
  type ReconcileStoredMessage,
} from '../../../src/domain/reconcile-messages.ts';

function stored(
  overrides: Partial<ReconcileStoredMessage> & Pick<ReconcileStoredMessage, 'id' | 'sequence'>,
): ReconcileStoredMessage {
  return {
    role: 'user',
    contentHash: 'hash',
    normalizedText: 'text',
    ...overrides,
  };
}

function snap(overrides: Partial<ReconcileSnapshotMessage> = {}): ReconcileSnapshotMessage {
  return {
    role: 'user',
    contentHash: 'hash',
    normalizedText: 'text',
    ...overrides,
  };
}

describe('reconcileMessages', () => {
  it('pairs an equal transcript in order', () => {
    const result = reconcileMessages(
      [
        stored({ id: 's0', sequence: 0, role: 'user', contentHash: 'u', normalizedText: 'Hi' }),
        stored({
          id: 's1',
          sequence: 1,
          role: 'assistant',
          contentHash: 'a',
          normalizedText: 'Hello',
        }),
      ],
      [
        snap({ role: 'user', contentHash: 'u', normalizedText: 'Hi' }),
        snap({ role: 'assistant', contentHash: 'a', normalizedText: 'Hello' }),
      ],
    );

    expect(result).toEqual({
      status: 'aligned',
      view: 'complete',
      updates: [
        { storedId: 's0', snapshotIndex: 0, kind: 'match' },
        { storedId: 's1', snapshotIndex: 1, kind: 'match' },
      ],
      appends: [],
    });
  });

  it('keeps two identical consecutive user messages as two pairs', () => {
    const result = reconcileMessages(
      [
        stored({ id: 's0', sequence: 0, contentHash: 'u', normalizedText: 'ok' }),
        stored({ id: 's1', sequence: 1, contentHash: 'u', normalizedText: 'ok' }),
      ],
      [
        snap({ contentHash: 'u', normalizedText: 'ok' }),
        snap({ contentHash: 'u', normalizedText: 'ok' }),
      ],
    );

    expect(result).toEqual({
      status: 'aligned',
      view: 'complete',
      updates: [
        { storedId: 's0', snapshotIndex: 0, kind: 'match' },
        { storedId: 's1', snapshotIndex: 1, kind: 'match' },
      ],
      appends: [],
    });
  });

  it('grows a partial assistant message into a longer completion', () => {
    const storedMessages = [
      stored({ id: 'user', sequence: 0, contentHash: 'u', normalizedText: 'Hi' }),
      stored({
        id: 'assistant',
        sequence: 1,
        role: 'assistant',
        contentHash: 'partial',
        normalizedText: 'Hel',
        isPartial: true,
      }),
    ];
    const snapshot = [
      snap({ contentHash: 'u', normalizedText: 'Hi' }),
      snap({
        role: 'assistant',
        contentHash: 'full',
        normalizedText: 'Hello',
        isPartial: false,
      }),
    ];

    expect(reconcileMessages(storedMessages, snapshot)).toEqual({
      status: 'aligned',
      view: 'complete',
      updates: [
        { storedId: 'user', snapshotIndex: 0, kind: 'match' },
        { storedId: 'assistant', snapshotIndex: 1, kind: 'tail-growth' },
      ],
      appends: [],
    });
  });

  it('grows the last message when the stored row was not marked partial', () => {
    expect(
      reconcileMessages(
        [
          stored({ id: 'user', sequence: 0, contentHash: 'u', normalizedText: 'Hi' }),
          stored({
            id: 'assistant',
            sequence: 1,
            role: 'assistant',
            contentHash: 'partial',
            normalizedText: 'Hel',
            isPartial: false,
          }),
        ],
        [
          snap({ contentHash: 'u', normalizedText: 'Hi' }),
          snap({ role: 'assistant', contentHash: 'full', normalizedText: 'Hello' }),
        ],
      ),
    ).toEqual({
      status: 'aligned',
      view: 'complete',
      updates: [
        { storedId: 'user', snapshotIndex: 0, kind: 'match' },
        { storedId: 'assistant', snapshotIndex: 1, kind: 'tail-growth' },
      ],
      appends: [],
    });
  });

  it('grows the last stored message and appends snapshot messages after it', () => {
    expect(
      reconcileMessages(
        [
          stored({ id: 'user', sequence: 0, contentHash: 'u', normalizedText: 'Hi' }),
          stored({
            id: 'assistant',
            sequence: 1,
            role: 'assistant',
            contentHash: 'partial',
            normalizedText: 'Hel',
            isPartial: true,
          }),
        ],
        [
          snap({ contentHash: 'u', normalizedText: 'Hi' }),
          snap({ role: 'assistant', contentHash: 'full', normalizedText: 'Hello' }),
          snap({ contentHash: 'next', normalizedText: 'Next question' }),
        ],
      ),
    ).toEqual({
      status: 'aligned',
      view: 'complete',
      updates: [
        { storedId: 'user', snapshotIndex: 0, kind: 'match' },
        { storedId: 'assistant', snapshotIndex: 1, kind: 'tail-growth' },
      ],
      appends: [2],
    });
  });

  it('anchors a one-message window on a growing last stored message', () => {
    expect(
      reconcileMessages(
        [
          stored({ id: 'user', sequence: 0, contentHash: 'u', normalizedText: 'Hi' }),
          stored({
            id: 'assistant',
            sequence: 1,
            role: 'assistant',
            contentHash: 'partial',
            normalizedText: 'Hel',
          }),
        ],
        [snap({ role: 'assistant', contentHash: 'full', normalizedText: 'Hello' })],
      ),
    ).toEqual({
      status: 'aligned',
      view: 'partial',
      updates: [{ storedId: 'assistant', snapshotIndex: 0, kind: 'tail-growth' }],
      appends: [],
    });
  });

  it('diverges when a later window only text-prefixes the last stored message', () => {
    expect(
      reconcileMessages(
        [
          stored({ id: 'u1', sequence: 0, contentHash: 'u1', normalizedText: 'Question' }),
          stored({
            id: 'a1',
            sequence: 1,
            role: 'assistant',
            contentHash: 'a1',
            normalizedText: 'Here',
          }),
        ],
        [
          snap({ role: 'assistant', contentHash: 'a5', normalizedText: 'Here is a later answer' }),
          snap({ contentHash: 'u6', normalizedText: 'Another question' }),
          snap({ role: 'assistant', contentHash: 'a6', normalizedText: 'Another answer' }),
        ],
      ),
    ).toEqual({ status: 'diverged' });
  });

  it('does not anchor on an empty last stored message', () => {
    expect(
      reconcileMessages(
        [
          stored({ id: 'u1', sequence: 0, contentHash: 'u1', normalizedText: 'Question' }),
          stored({
            id: 'a1',
            sequence: 1,
            role: 'assistant',
            contentHash: 'empty',
            normalizedText: '',
          }),
        ],
        [snap({ role: 'assistant', contentHash: 'other', normalizedText: 'Unrelated answer' })],
      ),
    ).toEqual({ status: 'diverged' });
  });

  it('does not grow a stored message that is not the last stored message', () => {
    expect(
      reconcileMessages(
        [
          stored({ id: 'user', sequence: 0, contentHash: 'u', normalizedText: 'Hi' }),
          stored({
            id: 'assistant',
            sequence: 1,
            role: 'assistant',
            contentHash: 'partial',
            normalizedText: 'Hel',
          }),
          stored({ id: 'next', sequence: 2, contentHash: 'n', normalizedText: 'Next' }),
        ],
        [
          snap({ contentHash: 'u', normalizedText: 'Hi' }),
          snap({ role: 'assistant', contentHash: 'full', normalizedText: 'Hello' }),
          snap({ contentHash: 'n', normalizedText: 'Next' }),
        ],
      ),
    ).toEqual({ status: 'diverged' });
  });

  it('matches by source message id even when the content hash changed', () => {
    expect(
      reconcileMessages(
        [stored({ id: 's0', sequence: 0, contentHash: 'old', sourceMessageId: 'm1' })],
        [snap({ contentHash: 'new', normalizedText: 'edited', sourceMessageId: 'm1' })],
      ),
    ).toEqual({
      status: 'aligned',
      view: 'complete',
      updates: [{ storedId: 's0', snapshotIndex: 0, kind: 'match' }],
      appends: [],
    });
  });

  it('does not match equal content when both source message ids differ', () => {
    expect(
      reconcileMessages(
        [stored({ id: 's0', sequence: 0, contentHash: 'same', sourceMessageId: 'm1' })],
        [snap({ contentHash: 'same', sourceMessageId: 'm2' })],
      ),
    ).toEqual({ status: 'diverged' });
  });

  it('appends a trailing snapshot message', () => {
    expect(
      reconcileMessages(
        [stored({ id: 's0', sequence: 0, contentHash: 'u', normalizedText: 'Hi' })],
        [
          snap({ contentHash: 'u', normalizedText: 'Hi' }),
          snap({ role: 'assistant', contentHash: 'a', normalizedText: 'Hello' }),
        ],
      ),
    ).toEqual({
      status: 'aligned',
      view: 'complete',
      updates: [{ storedId: 's0', snapshotIndex: 0, kind: 'match' }],
      appends: [1],
    });
  });

  it('treats a lazy-loaded window as a partial view and does not delete older rows', () => {
    const result = reconcileMessages(
      [
        stored({ id: 's0', sequence: 0, contentHash: 'a', normalizedText: 'one' }),
        stored({ id: 's1', sequence: 1, contentHash: 'b', normalizedText: 'two' }),
        stored({
          id: 's2',
          sequence: 2,
          role: 'assistant',
          contentHash: 'c',
          normalizedText: 'three',
        }),
        stored({ id: 's3', sequence: 3, contentHash: 'd', normalizedText: 'four' }),
      ],
      [
        snap({ role: 'assistant', contentHash: 'c', normalizedText: 'three' }),
        snap({ contentHash: 'd', normalizedText: 'four' }),
      ],
    );

    expect(result).toEqual({
      status: 'aligned',
      view: 'partial',
      updates: [
        { storedId: 's2', snapshotIndex: 0, kind: 'match' },
        { storedId: 's3', snapshotIndex: 1, kind: 'match' },
      ],
      appends: [],
    });
  });

  it('treats a shorter prefix snapshot as a partial view', () => {
    expect(
      reconcileMessages(
        [
          stored({ id: 's0', sequence: 0, contentHash: 'a', normalizedText: 'one' }),
          stored({ id: 's1', sequence: 1, contentHash: 'b', normalizedText: 'two' }),
          stored({ id: 's2', sequence: 2, contentHash: 'c', normalizedText: 'three' }),
        ],
        [
          snap({ contentHash: 'a', normalizedText: 'one' }),
          snap({ contentHash: 'b', normalizedText: 'two' }),
        ],
      ),
    ).toEqual({
      status: 'aligned',
      view: 'partial',
      updates: [
        { storedId: 's0', snapshotIndex: 0, kind: 'match' },
        { storedId: 's1', snapshotIndex: 1, kind: 'match' },
      ],
      appends: [],
    });
  });

  it('diverges when the last assistant message is rewritten and is not a longer prefix', () => {
    expect(
      reconcileMessages(
        [
          stored({ id: 'user', sequence: 0, contentHash: 'u', normalizedText: 'Hi' }),
          stored({
            id: 'assistant',
            sequence: 1,
            role: 'assistant',
            contentHash: 'a1',
            normalizedText: 'hello',
          }),
        ],
        [
          snap({ contentHash: 'u', normalizedText: 'Hi' }),
          snap({ role: 'assistant', contentHash: 'a2', normalizedText: 'goodbye' }),
        ],
      ),
    ).toEqual({ status: 'diverged' });
  });

  it('diverges when an earlier user message was edited and new replies follow', () => {
    expect(
      reconcileMessages(
        [
          stored({ id: 'user', sequence: 0, contentHash: 'u1', normalizedText: 'draft the spec' }),
          stored({
            id: 'assistant',
            sequence: 1,
            role: 'assistant',
            contentHash: 'a1',
            normalizedText: 'here is the spec',
          }),
        ],
        [
          snap({ contentHash: 'u2', normalizedText: 'draft the spec please' }),
          snap({ role: 'assistant', contentHash: 'a2', normalizedText: 'here is a new spec' }),
          snap({ contentHash: 'u3', normalizedText: 'thanks' }),
        ],
      ),
    ).toEqual({ status: 'diverged' });
  });

  it('diverges mid-transcript when an edited user message follows an anchored prefix', () => {
    expect(
      reconcileMessages(
        [
          stored({ id: 'u0', sequence: 0, contentHash: 'u0', normalizedText: 'start' }),
          stored({
            id: 'a0',
            sequence: 1,
            role: 'assistant',
            contentHash: 'a0',
            normalizedText: 'ok',
          }),
          stored({ id: 'u1', sequence: 2, contentHash: 'u1', normalizedText: 'draft the spec' }),
          stored({
            id: 'a1',
            sequence: 3,
            role: 'assistant',
            contentHash: 'a1',
            normalizedText: 'here is the spec',
          }),
        ],
        [
          snap({ contentHash: 'u0', normalizedText: 'start' }),
          snap({ role: 'assistant', contentHash: 'a0', normalizedText: 'ok' }),
          snap({ contentHash: 'u2', normalizedText: 'rewrite the plan' }),
          snap({ role: 'assistant', contentHash: 'a2', normalizedText: 'here is the plan' }),
        ],
      ),
    ).toEqual({ status: 'diverged' });
  });

  it('diverges when corrected math no longer matches a stored garbled math hash', () => {
    expect(
      reconcileMessages(
        [
          stored({
            id: 'a1',
            sequence: 0,
            role: 'assistant',
            contentHash: 'garbled-math',
            normalizedText: 'See\nx2x^2\nend',
          }),
        ],
        [
          snap({
            role: 'assistant',
            contentHash: 'corrected-math',
            normalizedText: 'See\nx^2\nend',
          }),
          snap({ contentHash: 'later', normalizedText: 'Next turn' }),
        ],
      ),
    ).toEqual({ status: 'diverged' });
  });

  it('diverges when the snapshot has no anchor in the stored transcript', () => {
    expect(
      reconcileMessages(
        [stored({ id: 's0', sequence: 0, contentHash: 'u', normalizedText: 'Hi' })],
        [snap({ role: 'assistant', contentHash: 'other', normalizedText: 'unrelated' })],
      ),
    ).toEqual({ status: 'diverged' });
  });
});
