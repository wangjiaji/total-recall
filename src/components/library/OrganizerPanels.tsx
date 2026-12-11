import { useState, type SubmitEvent } from 'react';
import { LibraryOrganizeError } from '../../features/library/library-sections.ts';
import type {
  LibraryProjectView,
  LibraryTagView,
} from '../../features/library/library-sections.ts';
import styles from './library.module.css';

export function ProjectPanel({
  projects,
  onCreate,
  onUpdate,
  onDelete,
  onOpen,
}: {
  projects: readonly LibraryProjectView[];
  onCreate: (input: { name: string; description?: string }) => Promise<void>;
  onUpdate: (id: string, input: { name: string; description?: string }) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onOpen: (id: string) => void;
}) {
  return (
    <div className={styles.organizer}>
      <ProjectCreateForm onCreate={onCreate} />
      {projects.length === 0 ? <p>No projects yet.</p> : null}
      <ul className={styles.organizerList}>
        {projects.map((project) => (
          <li key={project.id}>
            <button
              type="button"
              onClick={() => {
                onOpen(project.id);
              }}
            >
              {project.name}
            </button>
            {project.description !== undefined ? <p>{project.description}</p> : null}
            <ProjectRenameForm project={project} onUpdate={onUpdate} />
            <ConfirmDelete
              label="Delete project"
              accessibleName={`Delete project ${project.name}`}
              confirm="Delete this project? Its conversations stay in the library with no project."
              onDelete={() => onDelete(project.id)}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}

export function TagPanel({
  tags,
  onCreate,
  onRename,
  onDelete,
  onOpen,
}: {
  tags: readonly LibraryTagView[];
  onCreate: (name: string) => Promise<void>;
  onRename: (id: string, name: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onOpen: (id: string) => void;
}) {
  return (
    <div className={styles.organizer}>
      <TagCreateForm onCreate={onCreate} />
      {tags.length === 0 ? <p>No tags yet.</p> : null}
      <ul className={styles.organizerList}>
        {tags.map((tag) => (
          <li key={tag.id}>
            <button
              type="button"
              onClick={() => {
                onOpen(tag.id);
              }}
            >
              {tag.name}
            </button>
            <TagRenameForm tag={tag} onRename={onRename} />
            <ConfirmDelete
              label="Delete tag"
              accessibleName={`Delete tag ${tag.name}`}
              confirm="Delete this tag? It will be removed from every conversation."
              onDelete={() => onDelete(tag.id)}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ConfirmDelete({
  label,
  accessibleName,
  confirm,
  disabled = false,
  onDelete,
}: {
  label: string;
  accessibleName?: string;
  confirm: string;
  disabled?: boolean;
  onDelete: () => Promise<void>;
}) {
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!confirming) {
    return (
      <button
        type="button"
        aria-label={accessibleName}
        disabled={disabled}
        onClick={() => {
          setError(null);
          setConfirming(true);
        }}
      >
        {label}
      </button>
    );
  }

  return (
    <div>
      <p>{confirm}</p>
      {error ? <p role="alert">{error}</p> : null}
      <button
        type="button"
        disabled={saving || disabled}
        onClick={() => {
          setSaving(true);
          setError(null);
          void onDelete().then(
            () => {
              setConfirming(false);
              setSaving(false);
            },
            (caught: unknown) => {
              setSaving(false);
              setError(organizeMessage(caught));
            },
          );
        }}
      >
        Confirm delete
      </button>
      <button
        type="button"
        disabled={saving}
        onClick={() => {
          setConfirming(false);
          setError(null);
        }}
      >
        Cancel
      </button>
    </div>
  );
}

function ProjectCreateForm({
  onCreate,
}: {
  onCreate: (input: { name: string; description?: string }) => Promise<void>;
}) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: SubmitEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      await onCreate({ name, description });
      setName('');
      setDescription('');
    } catch (caught) {
      setError(organizeMessage(caught));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      onSubmit={(event) => {
        void submit(event);
      }}
    >
      <label>
        Project name
        <input
          value={name}
          onChange={(event) => {
            setName(event.target.value);
          }}
        />
      </label>
      <label>
        Description
        <textarea
          value={description}
          onChange={(event) => {
            setDescription(event.target.value);
          }}
        />
      </label>
      <button type="submit" disabled={saving}>
        Create project
      </button>
      {error ? <p role="alert">{error}</p> : null}
    </form>
  );
}

function ProjectRenameForm({
  project,
  onUpdate,
}: {
  project: LibraryProjectView;
  onUpdate: (id: string, input: { name: string; description?: string }) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(project.name);
  const [description, setDescription] = useState(project.description ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!editing) {
    return (
      <button
        type="button"
        aria-label={`Rename project ${project.name}`}
        onClick={() => {
          setName(project.name);
          setDescription(project.description ?? '');
          setError(null);
          setEditing(true);
        }}
      >
        Rename project
      </button>
    );
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (saving) return;
        setSaving(true);
        setError(null);
        void onUpdate(project.id, { name, description }).then(
          () => {
            setSaving(false);
            setEditing(false);
          },
          (caught: unknown) => {
            setSaving(false);
            setError(organizeMessage(caught));
          },
        );
      }}
    >
      <label>
        Project name
        <input
          aria-label={`New name for project ${project.name}`}
          value={name}
          onChange={(event) => {
            setName(event.target.value);
          }}
        />
      </label>
      <label>
        Description
        <textarea
          aria-label={`New description for project ${project.name}`}
          value={description}
          onChange={(event) => {
            setDescription(event.target.value);
          }}
        />
      </label>
      <button type="submit" disabled={saving}>
        Save project
      </button>
      <button
        type="button"
        onClick={() => {
          setEditing(false);
          setError(null);
        }}
      >
        Cancel
      </button>
      {error ? <p role="alert">{error}</p> : null}
    </form>
  );
}

function TagCreateForm({ onCreate }: { onCreate: (name: string) => Promise<void> }) {
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (saving) return;
        setSaving(true);
        setError(null);
        void onCreate(name).then(
          () => {
            setName('');
            setSaving(false);
          },
          (caught: unknown) => {
            setSaving(false);
            setError(organizeMessage(caught));
          },
        );
      }}
    >
      <label>
        Tag name
        <input
          value={name}
          onChange={(event) => {
            setName(event.target.value);
          }}
        />
      </label>
      <button type="submit" disabled={saving}>
        Create tag
      </button>
      {error ? <p role="alert">{error}</p> : null}
    </form>
  );
}

function TagRenameForm({
  tag,
  onRename,
}: {
  tag: LibraryTagView;
  onRename: (id: string, name: string) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(tag.name);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!editing) {
    return (
      <button
        type="button"
        aria-label={`Rename tag ${tag.name}`}
        onClick={() => {
          setName(tag.name);
          setError(null);
          setEditing(true);
        }}
      >
        Rename tag
      </button>
    );
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (saving) return;
        setSaving(true);
        setError(null);
        void onRename(tag.id, name).then(
          () => {
            setSaving(false);
            setEditing(false);
          },
          (caught: unknown) => {
            setSaving(false);
            setError(organizeMessage(caught));
          },
        );
      }}
    >
      <label>
        Tag name
        <input
          aria-label={`New name for tag ${tag.name}`}
          value={name}
          onChange={(event) => {
            setName(event.target.value);
          }}
        />
      </label>
      <button type="submit" disabled={saving}>
        Save tag
      </button>
      <button
        type="button"
        onClick={() => {
          setEditing(false);
          setError(null);
        }}
      >
        Cancel
      </button>
      {error ? <p role="alert">{error}</p> : null}
    </form>
  );
}

export function organizeMessage(error: unknown): string {
  if (error instanceof LibraryOrganizeError) return error.message;
  return 'Could not save that change.';
}
