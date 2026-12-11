export const RECENT_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

export function isRecent(lastCapturedAt: string, nowMs: number): boolean {
  const parsed = Date.parse(lastCapturedAt);
  return !Number.isNaN(parsed) && nowMs - parsed <= RECENT_WINDOW_MS;
}
