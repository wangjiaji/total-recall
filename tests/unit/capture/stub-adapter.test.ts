import { describe, expect, it } from 'vitest';
import { stubAdapter } from '../../../src/capture/adapters/stub.ts';

describe('stub capture adapter', () => {
  it('names the other provider and never matches a ChatGPT URL', () => {
    expect(stubAdapter.provider).toBe('other');
    expect(stubAdapter.matches(new URL('https://chatgpt.com/c/1'))).toBe(false);
  });

  it('returns adapter-unavailable without reading or echoing document text', () => {
    let reads = 0;
    const document = new Proxy({} as Document, {
      get(target, property, receiver): unknown {
        reads += 1;
        return Reflect.get(target, property, receiver) as unknown;
      },
    });

    const result = stubAdapter.extract(document, new URL('https://chatgpt.com/c/1'));

    expect(result).toEqual({ code: 'adapter-unavailable' });
    expect(reads).toBe(0);
    expect(JSON.stringify(result)).not.toContain('chatgpt.com');
  });
});
