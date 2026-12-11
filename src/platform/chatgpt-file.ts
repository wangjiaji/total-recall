export type ChatGptFileCheck = { ok: true } | { ok: false; message: string };

const JSON_TYPES = new Set([
  '',
  'application/json',
  'text/json',
  'text/plain',
  'application/octet-stream',
]);

export function checkChatGptFile(
  file: { name: string; type: string; size: number },
  maxArchiveBytes: number,
): ChatGptFileCheck {
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase().split(';', 1)[0]?.trim() ?? '';
  if (!name.endsWith('.json') || !JSON_TYPES.has(type)) {
    return {
      ok: false,
      message: 'Choose conversations.json from the ChatGPT export, not the zip.',
    };
  }
  if (file.size > maxArchiveBytes) {
    return { ok: false, message: 'The file is larger than the archive limit.' };
  }
  return { ok: true };
}
