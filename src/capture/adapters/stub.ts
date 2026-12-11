import type { CaptureSnapshot } from '../../domain/snapshot.ts';
import type { SourceProvider } from '../../domain/types.ts';

export interface CaptureFailure {
  code: 'no-conversation' | 'layout-changed' | 'adapter-unavailable';
}

export interface CaptureAdapter {
  id: string;
  provider: SourceProvider;
  matches(url: URL): boolean;
  extract(document: Document, url: URL): CaptureSnapshot | CaptureFailure;
}

export const stubAdapter: CaptureAdapter = {
  id: 'stub',
  provider: 'other',
  matches() {
    return false;
  },
  extract() {
    return { code: 'adapter-unavailable' };
  },
};
