import { browser } from 'wxt/browser';
import { defineContentScript } from 'wxt/utils/define-content-script';
import { claudeProbe, createClaudeAdapter } from '../src/capture/adapters/claude.ts';
import {
  withAttachmentBytes,
  withExtractedAttachments,
} from '../src/capture/attachment-transport.ts';
import { extractClaudePage } from '../src/capture/extract-claude.ts';
import { installAutoCapture } from '../src/capture/install-auto-capture.ts';
import { installExtractListener } from '../src/capture/extract-listener.ts';
import { CLAUDE_MATCHES } from '../src/capture/provider-hosts.ts';

export default defineContentScript({
  registration: 'runtime',
  matches: [...CLAUDE_MATCHES],
  noScriptStartedPostMessage: true,
  main() {
    const adapter = createClaudeAdapter();
    installExtractListener({
      key: 'totalRecallClaudeExtractListener',
      runtime: browser.runtime,
      extract: () => withExtractedAttachments(extractClaudePage(document, location.href)),
    });
    installAutoCapture({
      key: 'totalRecallClaudeAutoCapture',
      probe: claudeProbe,
      document,
      href: () => location.href,
      extract: () => adapter.extract(document, new URL(location.href)),
      prepare: (snapshot) => withAttachmentBytes(snapshot),
      runtime: browser.runtime,
    });
  },
});
