import { describe, expect, it } from 'vitest';
import { openLibraryTab } from '../../../src/platform/open-library.ts';

describe('open library tab', () => {
  it('creates a tab at the library page URL', async () => {
    const created: string[] = [];

    await openLibraryTab({
      getURL: (path) => `chrome-extension://abc${path}`,
      createTab: (url) => {
        created.push(url);
        return Promise.resolve(undefined);
      },
    });

    expect(created).toEqual(['chrome-extension://abc/library.html']);
  });

  it('rejects when createTab rejects', async () => {
    await expect(
      openLibraryTab({
        getURL: (path) => path,
        createTab: () => Promise.reject(new Error('blocked')),
      }),
    ).rejects.toThrow('blocked');
  });
});
