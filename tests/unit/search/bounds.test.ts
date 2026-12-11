import { describe, expect, it } from 'vitest';
import { localDayBounds } from '../../../src/search/bounds.ts';

const plus480 = (year: number, monthIndex: number, day: number): number =>
  Date.UTC(year, monthIndex, day) - 8 * 60 * 60 * 1000;

describe('localDayBounds', () => {
  it('uses the injected midnight function for a fixed offset', () => {
    expect(localDayBounds('2026-10-25', plus480)).toEqual({
      startMs: Date.parse('2026-10-24T16:00:00.000Z'),
      endExclusiveMs: Date.parse('2026-10-25T16:00:00.000Z'),
    });
  });

  it('keeps a 23-hour day from a synthetic daylight-saving function', () => {
    const synthetic = (year: number, monthIndex: number, day: number): number => {
      const utc = Date.UTC(year, monthIndex, day);
      if (monthIndex === 9 && day >= 26) return utc - 60 * 60 * 1000;
      return utc;
    };
    const bounds = localDayBounds('2026-10-25', synthetic);
    expect(bounds).toBeDefined();
    expect((bounds?.endExclusiveMs ?? 0) - (bounds?.startMs ?? 0)).toBe(23 * 60 * 60 * 1000);
  });

  it('rejects dates that do not round-trip', () => {
    const midnight = (): number => 0;
    expect(localDayBounds('2026-02-30', midnight)).toBeUndefined();
    expect(localDayBounds('2026-13-01', midnight)).toBeUndefined();
    expect(localDayBounds('10-25-2026', midnight)).toBeUndefined();
    expect(localDayBounds('2026-1-01', midnight)).toBeUndefined();
    expect(localDayBounds('', midnight)).toBeUndefined();
  });
});
