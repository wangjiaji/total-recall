import { browser } from 'wxt/browser';
import { defineContentScript } from 'wxt/utils/define-content-script';
import { createGeminiAdapter, geminiProbe } from '../src/capture/adapters/gemini.ts';
import { createAttachmentReader } from '../src/capture/attachment-reader.ts';
import {
  withAttachmentBytes,
  withExtractedAttachments,
} from '../src/capture/attachment-transport.ts';
import { extractGeminiPage } from '../src/capture/extract-gemini.ts';
import { geminiImageRemote } from '../src/capture/gemini-image-bytes.ts';
import { installAutoCapture } from '../src/capture/install-auto-capture.ts';
import { installExtractListener } from '../src/capture/extract-listener.ts';
import { GEMINI_MATCHES } from '../src/capture/provider-hosts.ts';

const geminiAttachmentReader = createAttachmentReader({
  remote: geminiImageRemote((message) => browser.runtime.sendMessage(message)),
});

export default defineContentScript({
  registration: 'runtime',
  matches: [...GEMINI_MATCHES],
  noScriptStartedPostMessage: true,
  main() {
    const adapter = createGeminiAdapter();
    installExtractListener({
      key: 'totalRecallGeminiExtractListener',
      runtime: browser.runtime,
      extract: () =>
        withExtractedAttachments(
          extractGeminiPage(document, location.href),
          geminiAttachmentReader,
        ),
    });
    installAutoCapture({
      key: 'totalRecallGeminiAutoCapture',
      probe: geminiProbe,
      document,
      href: () => location.href,
      extract: () => adapter.extract(document, new URL(location.href)),
      prepare: (snapshot) => withAttachmentBytes(snapshot, geminiAttachmentReader),
      runtime: browser.runtime,
    });
  },
});
