import { describe, expect, it } from 'vitest';
import { UnsafeUrlError, openExternalUrl } from '../../../src/platform/open-external-url.ts';

describe('openExternalUrl', () => {
  it('opens a canonical https URL without tracking parameters or a hash', async () => {
    const opened: string[] = [];

    await openExternalUrl('https://Example.com/a/?utm_source=x#top', (url) => {
      opened.push(url);
      return Promise.resolve(undefined);
    });

    expect(opened).toEqual(['https://example.com/a']);
  });

  it('strips credentials before opening an https URL', async () => {
    const opened: string[] = [];

    await openExternalUrl('https://user:pass@example.com/a', (url) => {
      opened.push(url);
      return Promise.resolve(undefined);
    });

    expect(opened).toEqual(['https://example.com/a']);
  });

  it('refuses a javascript URL without calling createTab or echoing the input', async () => {
    const input = 'javascript:alert(1)';
    let calls = 0;

    const failure = await openExternalUrl(input, () => {
      calls += 1;
      return Promise.resolve(undefined);
    }).then(
      () => undefined,
      (error: unknown) => error,
    );

    expect(calls).toBe(0);
    expect(failure).toBeInstanceOf(UnsafeUrlError);
    expect(failure).toMatchObject({
      name: 'UnsafeUrlError',
      message: 'This address cannot be opened.',
      code: 'unsafe-url',
    });
    expect(failure instanceof Error ? failure.message : '').not.toContain(input);
  });

  it('propagates a createTab rejection', async () => {
    await expect(
      openExternalUrl('https://example.com/a', () => Promise.reject(new Error('blocked'))),
    ).rejects.toThrow('blocked');
  });
});
