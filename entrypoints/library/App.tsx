import { browser } from 'wxt/browser';
import { LibraryApp } from '../../src/components/library/LibraryApp.tsx';
import { createArchiveTransferPort } from '../../src/features/library/archive-transfer-port.ts';
import { createChatGptImportPort } from '../../src/features/library/chatgpt-import-port.ts';
import { createMarkdownImportPort } from '../../src/features/library/markdown-import-port.ts';
import { createLibraryClient } from '../../src/features/library/load-library.ts';
import { watchLibraryArchive } from '../../src/features/library/watch-archive.ts';
import {
  allowProviderImages,
  disableCaptureProvider,
  enableCaptureProvider,
  loadProviderConsent,
  retryCaptureProvider,
  setCaptureAutoCapture,
  setCaptureMathPreview,
  setCaptureMathPreviewStyle,
  syncCaptureScripts,
  syncCaptureWatch,
} from '../../src/features/settings/extension-consent.ts';
import { openExternalUrl } from '../../src/platform/open-external-url.ts';

const client = createLibraryClient();
const archiveTransfer = createArchiveTransferPort();
const chatGptImport = createChatGptImportPort();
const markdownImport = createMarkdownImportPort();
const consent = {
  load: loadProviderConsent,
  enable: enableCaptureProvider,
  disable: disableCaptureProvider,
  retry: () => retryCaptureProvider(),
  syncScripts: syncCaptureScripts,
  setAutoCapture: setCaptureAutoCapture,
  syncWatch: syncCaptureWatch,
  setMathPreview: setCaptureMathPreview,
  setMathPreviewStyle: setCaptureMathPreviewStyle,
  allowImages: allowProviderImages,
};

export function App() {
  return (
    <LibraryApp
      client={client}
      now={Date.now}
      openUrl={(url) => openExternalUrl(url, (safe) => browser.tabs.create({ url: safe }))}
      consent={consent}
      watchArchive={watchLibraryArchive}
      archiveTransfer={archiveTransfer}
      chatGptImport={chatGptImport}
      markdownImport={markdownImport}
    />
  );
}
