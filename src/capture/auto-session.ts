import type { CaptureSnapshot } from '../domain/snapshot.ts';
import type { CaptureFailure } from './adapters/stub.ts';
import type { TranscriptProbe } from './transcript-probe.ts';

export const AUTO_CAPTURE_DEBOUNCE_MS = 750;

export interface AutoCaptureClock {
  set(callback: () => void, delayMs: number): void;
  clear(): void;
}

export type AutoExtractResult = CaptureSnapshot | CaptureFailure;

export type AutoSendResult =
  | { ok: true; write: 'created' | 'updated' | 'unchanged' }
  | {
      ok: false;
      outcome:
        | 'diverged'
        | 'invalid-snapshot'
        | 'stale-snapshot'
        | 'persistence-failed'
        | 'not-enabled'
        | 'permission-missing'
        | 'in-trash';
    };

export interface AutoCaptureSession {
  start(): void;
  stop(): void;
  urlChanged(): void;
  mutated(): void;
  rootAttached(): void;
}

const REMEMBERED_FAILURES = new Set(['diverged', 'invalid-snapshot', 'stale-snapshot', 'in-trash']);

export function createAutoCaptureSession(input: {
  probe: TranscriptProbe;
  document: Document;
  href: () => string;
  clock: AutoCaptureClock;
  extract: () => AutoExtractResult;
  send: (snapshot: CaptureSnapshot) => Promise<AutoSendResult>;
  onStop?: () => void;
}): AutoCaptureSession {
  let stopped = false;
  let epoch = 0;
  let settling = false;
  let settleAgain = false;
  let sampled = false;
  let draft = false;
  let holdActive = false;
  let sampledHref = '';
  let sampledIdentity: unknown;
  let hold: unknown;
  let seenFingerprint: string | undefined;

  function connectedRoot(): Element | null {
    const root = input.probe.findRoot(input.document);
    if (root === null || !root.isConnected) return null;
    return root;
  }

  function schedule(): void {
    if (stopped) return;
    input.clock.clear();
    input.clock.set(() => {
      void settle();
    }, AUTO_CAPTURE_DEBOUNCE_MS);
  }

  function sampleCurrent(href: string): void {
    const root = connectedRoot();
    sampledHref = href;
    if (root === null) {
      sampled = false;
      sampledIdentity = undefined;
    } else {
      sampled = true;
      sampledIdentity = input.probe.identity(root);
    }
    draft = input.probe.gate(root, href, undefined) === 'skip';
  }

  /**
   * The identity already stored is the hold for the previous URL. A draft URL
   * keeps no hold: the provider assigns the id to the thread already on screen.
   * This does not read the DOM of the URL we just entered.
   */
  function freeze(href: string): void {
    if (href === sampledHref) return;
    if (draft || !sampled) {
      hold = undefined;
      holdActive = false;
    } else {
      hold = sampledIdentity;
      holdActive = true;
    }
    input.clock.clear();
    sampledHref = href;
    draft = input.probe.gate(null, href, undefined) === 'skip';
  }

  function stop(): void {
    const wasRunning = !stopped;
    stopped = true;
    input.clock.clear();
    if (wasRunning) input.onStop?.();
  }

  function isStopped(): boolean {
    return stopped;
  }

  async function settle(): Promise<void> {
    if (stopped) return;
    const run = epoch;
    if (settling) {
      settleAgain = true;
      return;
    }
    const href = input.href();
    if (href !== sampledHref) {
      freeze(href);
      schedule();
      return;
    }
    settling = true;
    try {
      const root = connectedRoot();
      const decision = input.probe.gate(root, href, holdActive ? hold : undefined);
      draft = decision === 'skip';
      if (decision === 'ready' && root !== null) {
        sampled = true;
        sampledIdentity = input.probe.identity(root);
        holdActive = false;
      }
      if (decision !== 'ready' || root === null) return;
      let extracted: AutoExtractResult;
      try {
        extracted = input.extract();
      } catch {
        return;
      }
      if ('code' in extracted) return;
      if (run !== epoch || input.href() !== href || isStopped()) return;
      const nextFingerprint = fingerprint(extracted);
      if (nextFingerprint === seenFingerprint) return;
      let result: AutoSendResult;
      try {
        result = await input.send(extracted);
      } catch {
        if (run !== epoch) return;
        stop();
        return;
      }
      if (run !== epoch || isStopped() || input.href() !== href) return;
      if (
        !result.ok &&
        (result.outcome === 'not-enabled' || result.outcome === 'permission-missing')
      ) {
        stop();
        return;
      }
      if (!result.ok && result.outcome === 'persistence-failed') return;
      if (result.ok || REMEMBERED_FAILURES.has(result.outcome)) {
        seenFingerprint = nextFingerprint;
      }
    } finally {
      if (run === epoch) {
        settling = false;
        if (settleAgain && !isStopped()) {
          settleAgain = false;
          schedule();
        }
      }
    }
  }

  return {
    start() {
      epoch += 1;
      settling = false;
      settleAgain = false;
      stopped = false;
      seenFingerprint = undefined;
      hold = undefined;
      holdActive = false;
      sampleCurrent(input.href());
      if (connectedRoot() !== null) schedule();
    },
    stop,
    urlChanged() {
      if (stopped) return;
      const href = input.href();
      if (href === sampledHref) return;
      freeze(href);
      schedule();
    },
    mutated() {
      if (stopped) return;
      const href = input.href();
      if (href !== sampledHref) {
        freeze(href);
        schedule();
        return;
      }
      const root = connectedRoot();
      const decision = input.probe.gate(root, href, holdActive ? hold : undefined);
      draft = decision === 'skip';
      if (decision === 'ready' && root !== null) {
        sampled = true;
        sampledIdentity = input.probe.identity(root);
      }
      schedule();
    },
    rootAttached() {
      if (stopped) return;
      const href = input.href();
      if (href !== sampledHref) freeze(href);
      schedule();
    },
  };
}

function fingerprint(snapshot: CaptureSnapshot): string {
  return JSON.stringify({
    sourceProvider: snapshot.sourceProvider,
    sourceConversationId: snapshot.sourceConversationId ?? null,
    sourceTitle: snapshot.sourceTitle ?? null,
    messages: snapshot.messages,
  });
}
