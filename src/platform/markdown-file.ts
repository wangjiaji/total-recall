export type MarkdownFileCheck = { ok: true } | { ok: false; message: string };

const MARKDOWN_TYPES = new Set(['', 'text/plain', 'text/markdown', 'text/x-markdown']);

export function checkMarkdownFile(
  file: { name: string; type: string; size: number },
  maxArchiveBytes: number,
): MarkdownFileCheck {
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase();
  if (!(name.endsWith('.md') || name.endsWith('.markdown')) || !MARKDOWN_TYPES.has(type)) {
    return { ok: false, message: 'Choose a .md or .markdown file.' };
  }
  if (file.size > maxArchiveBytes) {
    return { ok: false, message: 'The file is larger than the archive limit.' };
  }
  return { ok: true };
}
