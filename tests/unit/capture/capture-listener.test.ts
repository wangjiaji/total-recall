import { describe, expect, it, vi } from 'vitest';
import { createCaptureListener } from '../../../src/capture/capture-listener.ts';
import { createTestDatabase } from '../../integration/helpers.ts';

describe('createCaptureListener', () => {
  it('returns true and later calls sendResponse once with the handler result', async () => {
    const db = createTestDatabase();
    const listener = createCaptureListener(() => ({
      ownExtensionId: 'ext',
      extensionOrigin: 'chrome-extension://ext/',
      readTab: () => Promise.resolve(undefined),
      extract: () => Promise.reject(new Error('extract should not run')),
      hasPermission: () => Promise.resolve(false),
      db,
    }));
    const sendResponse = vi.fn();

    const returned = listener(
      { type: 'capture/status', tabId: 3 },
      { id: 'ext', url: 'chrome-extension://ext/popup.html' },
      sendResponse,
    );

    expect(returned).toBe(true);
    expect(returned).not.toBeInstanceOf(Promise);
    expect(sendResponse).not.toHaveBeenCalled();
    await vi.waitFor(() => {
      expect(sendResponse).toHaveBeenCalledTimes(1);
    });
    expect(sendResponse).toHaveBeenCalledWith({ page: 'no-tab' });
  });

  it('returns undefined for an unowned message and never calls sendResponse', async () => {
    const listener = createCaptureListener(() => {
      throw new Error('ports should not be built');
    });
    const sendResponse = vi.fn();

    const returned = listener(
      { type: 'library/open' },
      { id: 'ext', url: 'chrome-extension://ext/popup.html' },
      sendResponse,
    );

    expect(returned).toBeUndefined();
    expect(returned).not.toBeInstanceOf(Promise);
    await Promise.resolve();
    await Promise.resolve();
    expect(sendResponse).not.toHaveBeenCalled();
  });

  it('does not answer capture/watch or capture/auto', async () => {
    const listener = createCaptureListener(() => {
      throw new Error('ports should not be built');
    });
    const sendResponse = vi.fn();

    expect(listener({ type: 'capture/watch' }, { id: 'ext' }, sendResponse)).toBeUndefined();
    expect(
      listener(
        { type: 'capture/auto', snapshot: { title: 'secret' } },
        { id: 'ext' },
        sendResponse,
      ),
    ).toBeUndefined();
    await Promise.resolve();
    expect(sendResponse).not.toHaveBeenCalled();
  });
});
