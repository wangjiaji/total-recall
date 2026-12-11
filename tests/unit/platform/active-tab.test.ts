import { describe, expect, it, vi } from 'vitest';
import { queryActiveTabId, readTabUrl } from '../../../src/platform/active-tab.ts';

describe('active tab wrappers', () => {
  it('queries the active tab in the current window and returns only the id', async () => {
    const query = vi.fn(() =>
      Promise.resolve([{ id: 4, url: 'https://chatgpt.com/c/1', title: 'secret title' }]),
    );

    await expect(queryActiveTabId({ query })).resolves.toBe(4);
    expect(query).toHaveBeenCalledWith({ active: true, currentWindow: true });
  });

  it('returns undefined when there is no tab or no id', async () => {
    await expect(queryActiveTabId({ query: () => Promise.resolve([]) })).resolves.toBeUndefined();
    await expect(queryActiveTabId({ query: () => Promise.resolve([{}]) })).resolves.toBeUndefined();
  });

  it('returns only the tab url', async () => {
    const get = vi.fn((tabId: number) => {
      expect(tabId).toBe(4);
      return Promise.resolve({ id: 4, url: 'https://chatgpt.com/c/1', title: 'secret title' });
    });

    await expect(readTabUrl({ get }, 4)).resolves.toEqual({ url: 'https://chatgpt.com/c/1' });
  });
});
