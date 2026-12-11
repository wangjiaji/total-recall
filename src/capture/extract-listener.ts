import type { ExtractReply } from './messages.ts';

export type ExtractMessageListener = (
  message: unknown,
  sender: { id?: string | undefined },
  sendResponse: (response: unknown) => void,
) => true | undefined;

export function installExtractListener(input: {
  key: string;
  runtime: {
    id: string;
    onMessage: {
      addListener(listener: ExtractMessageListener): void;
      removeListener(listener: ExtractMessageListener): void;
    };
  };
  extract(): ExtractReply | Promise<ExtractReply>;
}): void {
  // The next evaluation of this script has to remove the listener the previous one stored.
  const slot = globalThis as Record<string, unknown>;
  const previous = slot[input.key];
  if (typeof previous === 'function') {
    input.runtime.onMessage.removeListener(previous as ExtractMessageListener);
  }
  const listener: ExtractMessageListener = (message, sender, sendResponse) => {
    if (!isExtractMessage(message) || sender.id !== input.runtime.id) return undefined;
    const pending = input.extract();
    if (isPromise(pending)) {
      void pending.then(
        (reply) => {
          sendResponse(reply);
        },
        () => {
          sendResponse({ ok: false, code: 'adapter-unavailable' });
        },
      );
      return true;
    }
    sendResponse(pending);
    return true;
  };
  input.runtime.onMessage.addListener(listener);
  slot[input.key] = listener;
}

function isExtractMessage(message: unknown): boolean {
  return (
    typeof message === 'object' &&
    message !== null &&
    'type' in message &&
    message.type === 'capture/extract'
  );
}

function isPromise(value: ExtractReply | Promise<ExtractReply>): value is Promise<ExtractReply> {
  return typeof (value as Promise<ExtractReply>).then === 'function';
}
