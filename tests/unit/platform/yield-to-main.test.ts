import { afterEach, describe, expect, it, vi } from 'vitest';
import { yieldToMain } from '../../../src/platform/yield-to-main.ts';

describe('yieldToMain', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'scheduler');

  afterEach(() => {
    if (original) Object.defineProperty(globalThis, 'scheduler', original);
    else Reflect.deleteProperty(globalThis, 'scheduler');
    vi.useRealTimers();
  });

  it('prefers scheduler.yield when it exists', async () => {
    const calls: string[] = [];
    const timeout = vi.spyOn(globalThis, 'setTimeout');
    const scheduler = {
      yield(this: unknown) {
        calls.push(this === scheduler ? 'yield' : 'detached');
        return Promise.resolve();
      },
    };
    Object.defineProperty(globalThis, 'scheduler', {
      configurable: true,
      value: scheduler,
    });

    await yieldToMain();

    expect(calls).toEqual(['yield']);
    expect(timeout).not.toHaveBeenCalled();
  });

  it('falls back to setTimeout when scheduler.yield is absent', async () => {
    Reflect.deleteProperty(globalThis, 'scheduler');
    vi.useFakeTimers();
    let done = false;
    const pending = yieldToMain().then(() => {
      done = true;
    });
    await Promise.resolve();
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(0);
    await pending;
    expect(done).toBe(true);
  });
});
