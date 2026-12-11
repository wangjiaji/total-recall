import { canonicalUrl } from '../domain/source-key.ts';

export class UnsafeUrlError extends Error {
  readonly code: 'unsafe-url';

  constructor() {
    super('This address cannot be opened.');
    this.name = 'UnsafeUrlError';
    this.code = 'unsafe-url';
  }
}

export async function openExternalUrl(
  url: string,
  createTab: (url: string) => Promise<unknown>,
): Promise<void> {
  const safe = canonicalUrl(url);
  if (safe === undefined) {
    throw new UnsafeUrlError();
  }
  await createTab(safe);
}
