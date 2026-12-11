export type ArchiveFileCheck = { ok: true } | { ok: false; message: string };

const JSON_TYPES = new Set(['', 'application/json', 'text/json']);
const ZIP_TYPES = new Set(['', 'application/zip', 'application/x-zip-compressed']);

export function checkArchiveFile(
  file: { name: string; type: string; size: number },
  maxArchiveBytes: number,
): ArchiveFileCheck {
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase().split(';', 1)[0]?.trim() ?? '';
  if (!name.endsWith('.json') || !JSON_TYPES.has(type)) {
    return { ok: false, message: 'Choose a .json archive.' };
  }
  if (file.size > maxArchiveBytes) {
    return { ok: false, message: 'The file is larger than the archive limit.' };
  }
  return { ok: true };
}

export function checkZipFile(
  file: { name: string; type: string; size: number },
  maxZipBytes: number,
): ArchiveFileCheck {
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase().split(';', 1)[0]?.trim() ?? '';
  if (!name.endsWith('.zip') || !ZIP_TYPES.has(type)) {
    return { ok: false, message: 'Choose a .zip archive.' };
  }
  if (file.size > maxZipBytes) {
    return { ok: false, message: 'The file is larger than the archive limit.' };
  }
  return { ok: true };
}

export function downloadFileName(
  name: string,
  extension: '.json' | '.md' | '.zip',
): string | undefined {
  if (name.length === 0 || name.trim().length === 0) return undefined;
  if (name.includes('/') || name.includes('\\') || hasControl(name)) return undefined;
  if (!name.toLowerCase().endsWith(extension)) return undefined;
  const stem = name.slice(0, -extension.length);
  if (stem.length === 0 || stem === '.' || stem === '..') return undefined;
  return name;
}

function hasControl(value: string): boolean {
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code <= 31 || code === 127) return true;
  }
  return false;
}
