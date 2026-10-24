import { describe, expect, it } from 'vitest';

describe('test harness', () => {
  it('runs TypeScript tests under Vitest', () => {
    const value: number = 1 + 1;
    expect(value).toBe(2);
  });
});
