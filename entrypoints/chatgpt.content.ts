import { browser } from 'wxt/browser';
import { defineContentScript } from 'wxt/utils/define-content-script';
import { chatGptProbe, extractActiveChatGptSnapshot } from '../src/capture/adapters/chatgpt.ts';
import {
  withAttachmentBytes,
  withExtractedAttachments,
} from '../src/capture/attachment-transport.ts';
import { extractChatGptPage } from '../src/capture/extract-chatgpt.ts';
import { installAutoCapture } from '../src/capture/install-auto-capture.ts';
import { installExtractListener } from '../src/capture/extract-listener.ts';
import { CHATGPT_MATCHES } from '../src/capture/provider-hosts.ts';

export default defineContentScript({
  registration: 'runtime',
  matches: [...CHATGPT_MATCHES],
  noScriptStartedPostMessage: true,
  main() {
    installExtractListener({
      key: 'totalRecallChatgptExtractListener',
      runtime: browser.runtime,
      extract: () => withExtractedAttachments(extractChatGptPage(document, location.href)),
    });
    installAutoCapture({
      key: 'totalRecallChatgptAutoCapture',
      probe: chatGptProbe,
      document,
      href: () => location.href,
      extract: () => extractActiveChatGptSnapshot(document, location.href),
      prepare: (snapshot) => withAttachmentBytes(snapshot),
      runtime: browser.runtime,
    });
  },
});
