import type { ArchiveRepositories } from '../../db/repositories.ts';
import { tagNameForStorage } from '../../domain/tag-name.ts';
import type { Tag } from '../../domain/types.ts';
import { LibraryOrganizeError, type LibraryTagView } from './library-sections.ts';
import { rethrowOrganize } from './organize-error.ts';

type TagRepos = Pick<ArchiveRepositories, 'tags'>;

export async function listTags(repositories: TagRepos): Promise<LibraryTagView[]> {
  const tags = await repositories.tags.list();
  return tags.map(toTagView);
}

export async function createTag(
  repositories: TagRepos,
  now: () => string,
  name: string,
): Promise<LibraryTagView> {
  const parsed = tagNameForStorage(name.trim());
  if (!parsed.ok) throw new LibraryOrganizeError(parsed.code);
  try {
    const created = await repositories.tags.create({ name: parsed.name, createdAt: now() });
    return toTagView(created);
  } catch (error) {
    rethrowOrganize(error);
  }
}

export async function renameTag(
  repositories: TagRepos,
  id: string,
  name: string,
): Promise<LibraryTagView> {
  const parsed = tagNameForStorage(name.trim());
  if (!parsed.ok) throw new LibraryOrganizeError(parsed.code);
  try {
    const renamed = await repositories.tags.rename(id, parsed.name);
    if (renamed === undefined) throw new LibraryOrganizeError('tag-missing');
    return toTagView(renamed);
  } catch (error) {
    rethrowOrganize(error);
  }
}

export async function deleteTag(repositories: TagRepos, id: string): Promise<void> {
  try {
    await repositories.tags.delete(id);
  } catch (error) {
    rethrowOrganize(error);
  }
}

function toTagView(tag: Tag): LibraryTagView {
  return { id: tag.id, name: tag.name };
}
