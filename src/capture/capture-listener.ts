import { handleCaptureMessage, type CapturePorts, type CaptureSender } from './handle-capture.ts';
import { readCaptureMessage } from './messages.ts';

export function createCaptureListener(
  getPorts: () => CapturePorts | Promise<CapturePorts>,
): (
  message: unknown,
  sender: CaptureSender,
  sendResponse: (response: unknown) => void,
) => true | undefined {
  return (message, sender, sendResponse) => {
    if (!readCaptureMessage(message).owned) return undefined;
    void Promise.resolve()
      .then(() => getPorts())
      .then((ports) => handleCaptureMessage(message, sender, ports))
      .then((result) => {
        sendResponse(result);
      })
      .catch(() => {
        sendResponse({ ok: false, outcome: 'persistence-failed' });
      });
    return true;
  };
}
