import { useEffect, useRef, useState } from 'react';
import type { CaptureProvider } from '../../capture/provider-page.ts';
import {
  parseCaptureResult,
  parsePageAssessment,
  type PageAssessment,
} from '../../capture/messages.ts';
import { accessLine, providerLine, resultLine } from '../../capture/status-copy.ts';
import type { ProviderConsentResult } from '../../features/settings/provider-consent.ts';
import styles from './popup.module.css';

const CHECK_FAILED = 'Could not check this page.';
const SAVE_FAILED = 'Could not save this conversation. Try again.';
const SITE_EXPLANATION =
  'Total Recall reads the visible conversation on this site and saves it in this browser. It does not save or send unsent prompts, and it does not read other sites or your account.';
const PROVIDER_LABEL: Record<CaptureProvider, string> = {
  chatgpt: 'ChatGPT',
  claude: 'Claude',
  gemini: 'Gemini',
};

type ShownResult = { text: string; role: 'status' | 'alert' };

function shownResult(value: unknown): ShownResult {
  const parsed = parseCaptureResult(value);
  if (!parsed) return { text: SAVE_FAILED, role: 'alert' };
  const text = resultLine(parsed);
  return parsed.outcome === 'captured' ? { text, role: 'status' } : { text, role: 'alert' };
}

export function PopupApp({
  openLibrary,
  loadStatus,
  captureNow,
  enableProvider,
}: {
  openLibrary: () => Promise<void>;
  loadStatus: () => Promise<unknown>;
  captureNow: () => Promise<unknown>;
  enableProvider?: (provider: CaptureProvider) => Promise<ProviderConsentResult>;
}) {
  const [openFailed, setOpenFailed] = useState(false);
  const [page, setPage] = useState<PageAssessment | 'unparsed' | 'pending'>('pending');
  const [result, setResult] = useState<ShownResult | null>(null);
  const [consentError, setConsentError] = useState<string | null>(null);
  const openSeq = useRef(0);
  const statusSeq = useRef(0);
  const captureSeq = useRef(0);
  const enableSeq = useRef(0);
  const enableInFlight = useRef(false);

  useEffect(() => {
    const requestId = ++statusSeq.current;
    void Promise.resolve()
      .then(() => loadStatus())
      .then(
        (value) => {
          if (requestId !== statusSeq.current) return;
          setPage(parsePageAssessment(value) ?? 'unparsed');
        },
        () => {
          if (requestId !== statusSeq.current) return;
          setPage('unparsed');
        },
      );
  }, [loadStatus]);

  function onOpen(): void {
    const requestId = ++openSeq.current;
    void openLibrary().then(
      () => {
        if (requestId !== openSeq.current) return;
        setOpenFailed(false);
      },
      () => {
        if (requestId !== openSeq.current) return;
        setOpenFailed(true);
      },
    );
  }

  function onEnable(provider: CaptureProvider): void {
    if (!enableProvider || enableInFlight.current) return;
    enableInFlight.current = true;
    const requestId = ++enableSeq.current;
    void enableProvider(provider)
      .then(
        (outcome) => {
          if (requestId !== enableSeq.current) return;
          if (outcome.status === 'enabled') setConsentError(null);
          else if (outcome.status === 'request-failed')
            setConsentError('Could not request permission.');
          else if (outcome.status === 'sync-failed') setConsentError('Could not start capture.');
          else if (outcome.status === 'denied') setConsentError('Permission was not granted.');
          const statusId = ++statusSeq.current;
          void loadStatus().then(
            (value) => {
              if (requestId !== enableSeq.current || statusId !== statusSeq.current) return;
              setPage(parsePageAssessment(value) ?? 'unparsed');
            },
            () => {
              if (requestId !== enableSeq.current || statusId !== statusSeq.current) return;
              setPage('unparsed');
            },
          );
        },
        () => {
          if (requestId !== enableSeq.current) return;
          setConsentError('Could not request permission.');
        },
      )
      .finally(() => {
        enableInFlight.current = false;
      });
  }

  function onCapture(): void {
    const requestId = ++captureSeq.current;
    setResult(null);
    void Promise.resolve()
      .then(() => captureNow())
      .then(
        (value) => {
          if (requestId !== captureSeq.current) return;
          setResult(shownResult(value));
        },
        () => {
          if (requestId !== captureSeq.current) return;
          setResult({ text: SAVE_FAILED, role: 'alert' });
        },
      );
  }

  const providerText = page === 'pending' || page === 'unparsed' ? '' : providerLine(page);
  const accessText =
    page === 'pending' ? '' : page === 'unparsed' ? CHECK_FAILED : accessLine(page);
  const consentProvider =
    page !== 'pending' && page !== 'unparsed' && page.page === 'provider' ? page : null;
  const showConsent =
    enableProvider !== undefined &&
    consentProvider !== null &&
    (consentProvider.access === 'not-enabled' || consentProvider.access === 'permission-missing');
  const consentLabel = consentProvider === null ? '' : PROVIDER_LABEL[consentProvider.provider];
  const consentButton =
    consentProvider?.access === 'permission-missing'
      ? `Allow ${consentLabel}`
      : `Enable ${consentLabel}`;

  return (
    <main className={styles.popup}>
      <h1 className={styles.title}>Total Recall</h1>
      <p className={styles.privacy}>Local archive. No AI API is configured.</p>
      {providerText ? <p className={styles.provider}>{providerText}</p> : null}
      {showConsent ? <p className={styles.access}>{SITE_EXPLANATION}</p> : null}
      {accessText ? <p className={styles.access}>{accessText}</p> : null}
      {showConsent ? (
        <button
          type="button"
          className={styles.capture}
          onClick={() => {
            onEnable(consentProvider.provider);
          }}
        >
          {consentButton}
        </button>
      ) : null}
      {consentError ? (
        <p className={styles.error} role="alert">
          {consentError}
        </p>
      ) : null}
      <button type="button" className={styles.capture} onClick={onCapture}>
        Capture now
      </button>
      {result ? (
        <p className={styles.result} role={result.role}>
          {result.text}
        </p>
      ) : null}
      <button type="button" className={styles.open} onClick={onOpen}>
        Open Library
      </button>
      {openFailed ? (
        <p className={styles.error} role="alert">
          Could not open the library.
        </p>
      ) : null}
    </main>
  );
}
