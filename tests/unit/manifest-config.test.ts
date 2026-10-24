import { describe, expect, it } from 'vitest';
import config from '../../wxt.config.ts';

describe('extension manifest config', () => {
  const manifest = config.manifest;

  it('is a static object so permissions can be audited', () => {
    expect(typeof manifest).toBe('object');
    expect(manifest).not.toBeInstanceOf(Promise);
  });

  it('targets MV3 for every browser so optional host permissions are available', () => {
    expect(config.manifestVersion).toBe(3);
  });

  it('requests no host access or static content scripts at install time', () => {
    if (typeof manifest !== 'object' || manifest instanceof Promise) {
      throw new Error('manifest must be a static object');
    }
    expect(manifest.permissions).toEqual([]);
    expect(manifest.host_permissions).toBeUndefined();
    expect(manifest.content_scripts).toBeUndefined();
  });
});
