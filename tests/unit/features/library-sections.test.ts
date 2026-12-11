import { describe, expect, it } from 'vitest';
import {
  RECENT_WINDOW_MS,
  conversationsForSection,
  type LibraryConversationSummary,
} from '../../../src/features/library/library-sections.ts';

const nowMs = Date.parse('2026-10-24T12:00:00.000Z');
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

function summary(overrides: Partial<LibraryConversationSummary> = {}): LibraryConversationSummary {
  const row: LibraryConversationSummary = {
    id: overrides.id ?? crypto.randomUUID(),
    title: overrides.title ?? 'Conversation',
    sourceProvider: overrides.sourceProvider ?? 'chatgpt',
    lastCapturedAt: overrides.lastCapturedAt ?? '2026-10-24T12:00:00.000Z',
    messageCount: overrides.messageCount ?? 1,
    pinned: overrides.pinned ?? false,
    archived: overrides.archived ?? false,
    tags: overrides.tags ?? [],
  };
  if (overrides.projectId !== undefined) row.projectId = overrides.projectId;
  if (overrides.projectName !== undefined) row.projectName = overrides.projectName;
  if (overrides.trashedAt !== undefined) row.trashedAt = overrides.trashedAt;
  return row;
}

describe('library sections', () => {
  it('keeps archived conversations in All', () => {
    const archived = summary({ id: 'archived', archived: true });
    const active = summary({ id: 'active' });

    expect(conversationsForSection([archived, active], 'all', nowMs)).toEqual([archived, active]);
  });

  it('includes a conversation captured exactly 30 days ago in Recent', () => {
    expect(RECENT_WINDOW_MS).toBe(THIRTY_DAYS_MS);
    const captured = summary({
      id: 'boundary',
      lastCapturedAt: new Date(nowMs - THIRTY_DAYS_MS).toISOString(),
    });

    expect(conversationsForSection([captured], 'recent', nowMs)).toEqual([captured]);
  });

  it('excludes a conversation older than 30 days from Recent', () => {
    const captured = summary({
      id: 'stale',
      lastCapturedAt: new Date(nowMs - THIRTY_DAYS_MS - 1).toISOString(),
    });

    expect(conversationsForSection([captured], 'recent', nowMs)).toEqual([]);
  });

  it('keeps an archived conversation in Recent', () => {
    const archived = summary({
      id: 'archived-recent',
      archived: true,
      pinned: false,
      lastCapturedAt: new Date(nowMs - THIRTY_DAYS_MS).toISOString(),
    });

    expect(conversationsForSection([archived], 'recent', nowMs)).toEqual([archived]);
  });

  it('includes a conversation captured in the future in Recent', () => {
    const captured = summary({
      id: 'future',
      lastCapturedAt: new Date(nowMs + 60_000).toISOString(),
    });

    expect(conversationsForSection([captured], 'recent', nowMs)).toEqual([captured]);
  });

  it('excludes an unparseable lastCapturedAt from Recent', () => {
    const unparseable = summary({ id: 'bad', lastCapturedAt: 'not-a-date' });
    const recent = summary({ id: 'recent' });

    expect(() => conversationsForSection([unparseable, recent], 'recent', nowMs)).not.toThrow();
    expect(conversationsForSection([unparseable, recent], 'recent', nowMs)).toEqual([recent]);
    expect(conversationsForSection([unparseable], 'all', nowMs)).toEqual([unparseable]);
  });

  it('includes an archived pinned conversation in Pinned', () => {
    const pinned = summary({ id: 'pinned', pinned: true, archived: true });
    const archivedOnly = summary({ id: 'archived', archived: true });

    expect(conversationsForSection([pinned, archivedOnly], 'pinned', nowMs)).toEqual([pinned]);
  });

  it('returns an empty list for placeholder sections', () => {
    const rows = [summary({ id: 'row', pinned: true, archived: true })];

    expect(conversationsForSection(rows, 'projects', nowMs)).toEqual([]);
    expect(conversationsForSection(rows, 'tags', nowMs)).toEqual([]);
    expect(conversationsForSection(rows, 'import-export', nowMs)).toEqual([]);
    expect(conversationsForSection(rows, 'settings', nowMs)).toEqual([]);
  });

  it('keeps a conversation while its project or tag stays selected', () => {
    const inProject = summary({
      id: 'in',
      projectId: 'project-1',
      tags: [{ id: 'tag-1', name: 'Topic' }],
    });
    const other = summary({ id: 'out' });

    expect(conversationsForSection([inProject, other], 'projects', nowMs)).toEqual([]);
    expect(
      conversationsForSection([inProject, other], 'projects', nowMs, { projectId: 'project-1' }),
    ).toEqual([inProject]);
    expect(conversationsForSection([inProject, other], 'tags', nowMs)).toEqual([]);
    expect(conversationsForSection([inProject, other], 'tags', nowMs, { tagId: 'tag-1' })).toEqual([
      inProject,
    ]);
    expect(
      conversationsForSection([inProject, other], 'all', nowMs, { projectId: 'project-1' }),
    ).toEqual([inProject, other]);
    expect(
      conversationsForSection([inProject, other], 'recent', nowMs, { projectId: 'project-1' }),
    ).toEqual([inProject, other]);
    const pinnedIn = summary({
      id: 'pinned-in',
      pinned: true,
      projectId: 'project-1',
      tags: [{ id: 'tag-1', name: 'Topic' }],
    });
    const pinnedOut = summary({ id: 'pinned-out', pinned: true });
    expect(
      conversationsForSection([pinnedIn, pinnedOut], 'pinned', nowMs, { tagId: 'tag-1' }),
    ).toEqual([pinnedIn, pinnedOut]);
  });

  it('preserves input order', () => {
    const first = summary({
      id: 'first',
      pinned: true,
      lastCapturedAt: '2026-10-01T00:00:00.000Z',
    });
    const second = summary({
      id: 'second',
      pinned: true,
      lastCapturedAt: '2026-10-20T00:00:00.000Z',
    });
    const rows = [first, second];

    expect(conversationsForSection(rows, 'all', nowMs)).toEqual(rows);
    expect(conversationsForSection(rows, 'recent', nowMs)).toEqual(rows);
    expect(conversationsForSection(rows, 'pinned', nowMs)).toEqual(rows);
  });

  it('keeps trashed chats out of the library and lists Trash by trashedAt', () => {
    const older = summary({
      id: 'b',
      title: 'Older',
      pinned: true,
      trashedAt: '2026-10-01T00:00:00.000Z',
      projectId: 'project-1',
      tags: [{ id: 'tag-1', name: 'Topic' }],
    });
    const newer = summary({ id: 'a', title: 'Newer', trashedAt: '2026-10-20T00:00:00.000Z' });
    const tie = summary({ id: 'c', title: 'Tie', trashedAt: '2026-10-20T00:00:00.000Z' });
    const active = summary({
      id: 'active',
      pinned: true,
      projectId: 'project-1',
      tags: [{ id: 'tag-1', name: 'Topic' }],
    });
    const rows = [older, newer, tie, active];

    expect(conversationsForSection(rows, 'all', nowMs)).toEqual([active]);
    expect(conversationsForSection(rows, 'recent', nowMs)).toEqual([active]);
    expect(conversationsForSection(rows, 'pinned', nowMs)).toEqual([active]);
    expect(conversationsForSection(rows, 'projects', nowMs, { projectId: 'project-1' })).toEqual([
      active,
    ]);
    expect(conversationsForSection(rows, 'tags', nowMs, { tagId: 'tag-1' })).toEqual([active]);
    expect(conversationsForSection(rows, 'trash', nowMs).map((row) => row.id)).toEqual([
      'a',
      'c',
      'b',
    ]);
  });
});
