import type { ArchiveRepositories } from '../../db/repositories.ts';
import { projectFieldsForStorage } from '../../domain/organization-fields.ts';
import type { Project } from '../../domain/types.ts';
import { LibraryOrganizeError, type LibraryProjectView } from './library-sections.ts';
import { rethrowOrganize } from './organize-error.ts';

type ProjectRepos = Pick<ArchiveRepositories, 'projects'>;

export async function listProjects(repositories: ProjectRepos): Promise<LibraryProjectView[]> {
  const projects = await repositories.projects.list();
  return projects.map(toProjectView);
}

export async function createProject(
  repositories: ProjectRepos,
  now: () => string,
  input: { name: string; description?: string },
): Promise<LibraryProjectView> {
  const fields = projectFieldsForStorage({
    name: input.name,
    description: input.description,
  });
  if (!fields.ok) throw new LibraryOrganizeError(fields.code);
  try {
    const timestamp = now();
    const created = await repositories.projects.create({
      name: fields.name,
      ...(fields.description !== undefined ? { description: fields.description } : {}),
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    return toProjectView(created);
  } catch (error) {
    rethrowOrganize(error);
  }
}

export async function updateProject(
  repositories: ProjectRepos,
  now: () => string,
  id: string,
  input: { name: string; description?: string },
): Promise<LibraryProjectView> {
  const fields = projectFieldsForStorage({
    name: input.name,
    description: input.description,
  });
  if (!fields.ok) throw new LibraryOrganizeError(fields.code);
  try {
    const updated = await repositories.projects.update(id, {
      name: fields.name,
      description: fields.description,
      updatedAt: now(),
    });
    if (updated === undefined) throw new LibraryOrganizeError('project-missing');
    return toProjectView(updated);
  } catch (error) {
    rethrowOrganize(error);
  }
}

export async function deleteProject(repositories: ProjectRepos, id: string): Promise<void> {
  try {
    await repositories.projects.delete(id);
  } catch (error) {
    rethrowOrganize(error);
  }
}

function toProjectView(project: Project): LibraryProjectView {
  const view: LibraryProjectView = { id: project.id, name: project.name };
  if (project.description !== undefined) view.description = project.description;
  return view;
}
