import type { CaptureProvider } from './provider-page.ts';
import type { CaptureResult, PageAssessment } from './messages.ts';

const PROVIDER_LABEL: Record<CaptureProvider, string> = {
  chatgpt: 'ChatGPT',
  claude: 'Claude',
  gemini: 'Gemini',
};

const NO_TAB = "Total Recall can't see this tab. Open it from the page you want to capture.";

export function providerLine(page: PageAssessment): string {
  if (page.page === 'provider') return PROVIDER_LABEL[page.provider];
  if (page.page === 'unsupported' || page.page === 'no-tab') return 'Unsupported page.';
  return '';
}

export function accessLine(page: PageAssessment): string {
  if (page.page === 'no-tab') return NO_TAB;
  if (page.page === 'check-failed') return 'Could not check this page.';
  if (page.page !== 'provider' || page.access === 'ready') return '';
  if (page.access === 'not-enabled') return `${PROVIDER_LABEL[page.provider]} capture is off.`;
  return `Allow Total Recall to read ${PROVIDER_LABEL[page.provider]}, then try again.`;
}

export function resultLine(result: CaptureResult): string {
  switch (result.outcome) {
    case 'captured':
      return 'Saved.';
    case 'diverged':
      return 'Not updated. This page no longer matches the saved copy, so the saved copy was kept.';
    case 'not-enabled':
      return `${PROVIDER_LABEL[result.provider]} capture is off.`;
    case 'permission-missing':
      return `Allow Total Recall to read ${PROVIDER_LABEL[result.provider]}, then try again.`;
    case 'no-conversation':
      return 'No conversation detected on this page.';
    case 'layout-changed':
      return 'Could not read this conversation—provider layout may have changed.';
    case 'adapter-unavailable':
      return `Reload this ${PROVIDER_LABEL[result.provider]} tab, then try again.`;
    case 'invalid-snapshot':
      return 'Could not save this conversation. The page did not contain a valid transcript.';
    case 'stale-snapshot':
      return 'This page is older than the saved conversation.';
    case 'no-tab':
      return NO_TAB;
    case 'unsupported-page':
      return 'Unsupported page.';
    case 'persistence-failed':
    case 'invalid-message':
      return 'Could not save this conversation. Try again.';
    case 'in-trash':
      return 'This chat is in Trash. Restore it in the library to save it again.';
    default: {
      const unreachable: never = result;
      return unreachable;
    }
  }
}
