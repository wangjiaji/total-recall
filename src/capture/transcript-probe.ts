export type CaptureGate = 'skip' | 'wait' | 'ready';

/**
 * Provider DOM cues for auto-capture. The shared session calls these and does
 * not query transcript, composer, or turn selectors itself.
 */
export interface TranscriptProbe {
  /** Identity attributes the root observer watches in addition to child and text changes. */
  readonly attributes: readonly string[];
  findRoot(document: Document): Element | null;
  inComposer(target: Node): boolean;
  identity(root: Element): unknown;
  same(left: unknown, right: unknown): boolean;
  gate(root: Element | null, href: string, hold: unknown): CaptureGate;
}
