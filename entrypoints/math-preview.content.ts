import { browser } from 'wxt/browser';
import { defineContentScript } from 'wxt/utils/define-content-script';
import temmlCss from 'temml/dist/Temml-Local.css?inline';
import { chatGptComposer } from '../src/capture/adapters/chatgpt.ts';
import { claudeComposer } from '../src/capture/adapters/claude.ts';
import { geminiComposer } from '../src/capture/adapters/gemini.ts';
import type {
  ChatChromeLocator,
  ChatRegionLocator,
  ComposerLocator,
  SentMessageLocator,
} from '../src/capture/composer-locator.ts';
import { installMathPreview } from '../src/capture/math-preview/install-math-preview.ts';
import { detectProviderPage } from '../src/capture/provider-page.ts';
import { CHATGPT_MATCHES, CLAUDE_MATCHES, GEMINI_MATCHES } from '../src/capture/provider-hosts.ts';
import type { CaptureProvider } from '../src/capture/provider-hosts.ts';

const LOCATORS: Record<
  CaptureProvider,
  ComposerLocator & ChatRegionLocator & ChatChromeLocator & SentMessageLocator
> = {
  chatgpt: chatGptComposer,
  claude: claudeComposer,
  gemini: geminiComposer,
};

export default defineContentScript({
  registration: 'runtime',
  matches: [...CHATGPT_MATCHES, ...CLAUDE_MATCHES, ...GEMINI_MATCHES],
  noScriptStartedPostMessage: true,
  main() {
    const page = detectProviderPage(location.href);
    if (page.page !== 'provider') return;
    installMathPreview({
      key: 'totalRecallMathPreview',
      locator: LOCATORS[page.provider],
      regionLocator: LOCATORS[page.provider],
      chromeLocator: LOCATORS[page.provider],
      sentLocator: LOCATORS[page.provider],
      document,
      runtime: browser.runtime,
      styles: temmlCss,
      isAlive: () => {
        try {
          // Reading the id throws once this isolated world is orphaned by an extension reload.
          return browser.runtime.id.length > 0;
        } catch {
          return false;
        }
      },
    });
  },
});
