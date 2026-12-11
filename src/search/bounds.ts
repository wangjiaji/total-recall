export interface LocalDayBounds {
  readonly startMs: number;
  readonly endExclusiveMs: number;
}

export type LocalMidnightMs = (year: number, monthIndex: number, day: number) => number;

export function localDayBounds(
  isoDate: string,
  localMidnightMs: LocalMidnightMs,
): LocalDayBounds | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return undefined;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day))
    return undefined;
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return undefined;
  }
  return {
    startMs: localMidnightMs(year, month - 1, day),
    endExclusiveMs: localMidnightMs(year, month - 1, day + 1),
  };
}
