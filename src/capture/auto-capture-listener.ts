import {
  handleAutoCaptureMessage,
  type AutoCapturePorts,
  type AutoCaptureSender,
} from './handle-auto-capture.ts';

export function createAutoCaptureListener(
  getPorts: () => AutoCapturePorts | Promise<AutoCapturePorts>,
): (
  message: unknown,
  sender: AutoCaptureSender,
  sendResponse: (response: unknown) => void,
) => true | undefined {
  return (message, sender, sendResponse) => {
    if (!isAutoCaptureMessage(message)) return undefined;
    const kind = message.type;
    void Promise.resolve()
      .then(() => getPorts())
      .then((ports) => handleAutoCaptureMessage(message, sender, ports))
      .then((result) => {
        sendResponse(result);
      })
      .catch(() => {
        sendResponse(
          kind === 'capture/watch'
            ? { autoCapture: false }
            : { ok: false, outcome: 'persistence-failed' },
        );
      });
    return true;
  };
}

function isAutoCaptureMessage(
  message: unknown,
): message is { type: 'capture/watch' | 'capture/auto' } {
  return (
    typeof message === 'object' &&
    message !== null &&
    'type' in message &&
    (message.type === 'capture/watch' || message.type === 'capture/auto')
  );
}
