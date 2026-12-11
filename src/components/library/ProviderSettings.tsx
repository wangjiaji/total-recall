import { useEffect, useState } from 'react';
import type { CaptureProvider } from '../../capture/provider-page.ts';
import {
  MATH_PREVIEW_FONT_MAX,
  MATH_PREVIEW_FONT_MIN,
  MATH_PREVIEW_FONT_STEP,
  type MathPreviewStyle,
} from '../../domain/types.ts';
import type { ProviderConsentResult } from '../../features/settings/provider-consent.ts';
import type { ProviderConsentView } from '../../features/settings/extension-consent.ts';
import styles from './library.module.css';

const PREVIEW_FONT_SIZES = Array.from(
  { length: (MATH_PREVIEW_FONT_MAX - MATH_PREVIEW_FONT_MIN) / MATH_PREVIEW_FONT_STEP + 1 },
  (_, index) => MATH_PREVIEW_FONT_MIN + index * MATH_PREVIEW_FONT_STEP,
);

const PROVIDERS = [
  { id: 'chatgpt', label: 'ChatGPT' },
  { id: 'claude', label: 'Claude' },
  { id: 'gemini', label: 'Gemini' },
] as const;

export interface LibraryConsent {
  load(): Promise<ProviderConsentView>;
  enable(provider: CaptureProvider): Promise<ProviderConsentResult>;
  disable(provider: CaptureProvider): Promise<ProviderConsentResult>;
  retry(provider: CaptureProvider): Promise<ProviderConsentResult>;
  syncScripts(): Promise<unknown>;
  setAutoCapture(provider: CaptureProvider, autoCapture: boolean): Promise<void>;
  syncWatch(): Promise<unknown>;
  setMathPreview(provider: CaptureProvider, mathPreview: boolean): Promise<void>;
  setMathPreviewStyle(patch: Partial<MathPreviewStyle>): Promise<void>;
  allowImages(provider: CaptureProvider): Promise<boolean>;
}

type RowNote = 'denied' | 'request-failed' | 'sync-failed' | 'disable-sync-failed' | 'turned-off';

type AutoNote = 'save-failed' | 'watch-failed';

type MathNote = 'math-save-failed' | 'math-sync-failed';

type ImageNote = 'denied' | 'request-failed';

type StyleNote = 'style-save-failed' | 'style-sync-failed';

const PERMISSION_STAYS =
  "Capture stops. Chrome's site permission stays granted until you remove it in Chrome's extension settings.";

export function ProviderSettings({ consent }: { consent: LibraryConsent }) {
  const [view, setView] = useState<ProviderConsentView | 'loading' | 'error'>('loading');
  const [notes, setNotes] = useState<Partial<Record<CaptureProvider, RowNote>>>({});
  const [autoNotes, setAutoNotes] = useState<Partial<Record<CaptureProvider, AutoNote>>>({});
  const [mathNotes, setMathNotes] = useState<Partial<Record<CaptureProvider, MathNote>>>({});
  const [imageNotes, setImageNotes] = useState<Partial<Record<CaptureProvider, ImageNote>>>({});
  const [styleNote, setStyleNote] = useState<StyleNote | undefined>();
  const [stylePending, setStylePending] = useState(false);
  const [pending, setPending] = useState<Partial<Record<CaptureProvider, boolean>>>({});

  useEffect(() => {
    let active = true;
    void consent.load().then(
      (next) => {
        if (active) setView(next);
      },
      () => {
        if (active) setView('error');
      },
    );
    return () => {
      active = false;
    };
  }, [consent]);

  if (view === 'loading') return <p className={styles.listMessage}>Loading capture settings.</p>;
  if (view === 'error') {
    return (
      <p className={styles.listMessage} role="alert">
        Could not load capture settings.
      </p>
    );
  }

  return (
    <div className={styles.settings}>
      {PROVIDERS.map((provider) => {
        const row = rowState(provider, view, notes[provider.id]);
        return (
          <section key={provider.id} aria-label={provider.label} className={styles.settingsRow}>
            <h2 className={styles.title}>{provider.label}</h2>
            <p>
              Total Recall reads the visible conversation on {provider.label} and saves it in this
              browser. It does not save or send unsent prompts, and it does not read other sites or
              your account.
            </p>
            <p>{row.status}</p>
            {row.detail ? <p role={row.alert ? 'alert' : undefined}>{row.detail}</p> : null}
            {row.status === 'On' ? (
              <label>
                <input
                  type="checkbox"
                  checked={view.autoCapture[provider.id]}
                  disabled={pending[provider.id] === true}
                  onChange={(event) => {
                    const next = event.currentTarget.checked;
                    if (pending[provider.id]) return;
                    setPending((current) => ({ ...current, [provider.id]: true }));
                    void saveAutoCapture(provider.id, next, setView, setAutoNotes, consent).finally(
                      () => {
                        setPending((current) => ({ ...current, [provider.id]: false }));
                      },
                    );
                  }}
                />
                Auto-capture
              </label>
            ) : null}
            {row.status === 'On' ? (
              <label>
                <input
                  type="checkbox"
                  checked={view.mathPreview[provider.id]}
                  disabled={pending[provider.id] === true}
                  onChange={(event) => {
                    const next = event.currentTarget.checked;
                    if (pending[provider.id]) return;
                    setPending((current) => ({ ...current, [provider.id]: true }));
                    void saveMathPreview(provider.id, next, setView, setMathNotes, consent).finally(
                      () => {
                        setPending((current) => ({ ...current, [provider.id]: false }));
                      },
                    );
                  }}
                />
                Math preview while typing
              </label>
            ) : null}
            {row.status === 'On' && !view.imagesGranted[provider.id] ? (
              <button
                type="button"
                disabled={pending[provider.id] === true}
                onClick={() => {
                  if (pending[provider.id]) return;
                  setPending((current) => ({ ...current, [provider.id]: true }));
                  void allowImages(provider.id, setView, setImageNotes, consent).finally(() => {
                    setPending((current) => ({ ...current, [provider.id]: false }));
                  });
                }}
              >
                {`Allow ${provider.label} images`}
              </button>
            ) : null}
            {imageNotes[provider.id] === 'denied' ? (
              <p role="alert">Permission was not granted.</p>
            ) : null}
            {imageNotes[provider.id] === 'request-failed' ? (
              <p role="alert">Could not request permission.</p>
            ) : null}
            {autoNotes[provider.id] === 'save-failed' ? (
              <p role="alert">Could not save auto-capture.</p>
            ) : null}
            {autoNotes[provider.id] === 'watch-failed' ? (
              <p role="alert">Could not update open tabs.</p>
            ) : null}
            {mathNotes[provider.id] === 'math-save-failed' ? (
              <p role="alert">Could not save math preview.</p>
            ) : null}
            {mathNotes[provider.id] === 'math-sync-failed' ? (
              <p role="alert">Could not update open tabs.</p>
            ) : null}
            <button
              type="button"
              disabled={pending[provider.id] === true}
              onClick={() => {
                if (pending[provider.id]) return;
                setPending((current) => ({ ...current, [provider.id]: true }));
                void runAction(
                  provider.id,
                  row.action,
                  view.enabled[provider.id],
                  setView,
                  setNotes,
                  setAutoNotes,
                  setMathNotes,
                  setImageNotes,
                  consent,
                ).finally(() => {
                  setPending((current) => ({ ...current, [provider.id]: false }));
                });
              }}
            >
              {row.button}
            </button>
          </section>
        );
      })}
      {PROVIDERS.some((provider) => view.mathPreview[provider.id]) ? (
        <section aria-label="Math preview appearance" className={styles.settingsRow}>
          <h2 className={styles.title}>Math preview appearance</h2>
          <label>
            Font size
            <select
              value={String(view.previewStyle.fontSizePx)}
              disabled={stylePending}
              onChange={(event) => {
                const fontSizePx = Number(event.currentTarget.value);
                if (!Number.isFinite(fontSizePx) || stylePending) return;
                setStylePending(true);
                void savePreviewStyle({ fontSizePx }, setView, setStyleNote, consent).finally(
                  () => {
                    setStylePending(false);
                  },
                );
              }}
            >
              {PREVIEW_FONT_SIZES.map((size) => (
                <option key={size} value={String(size)}>
                  {size}
                </option>
              ))}
            </select>
          </label>
          <label>
            <input
              type="checkbox"
              checked={view.previewStyle.glass}
              disabled={stylePending}
              onChange={(event) => {
                if (stylePending) return;
                const glass = event.currentTarget.checked;
                setStylePending(true);
                void savePreviewStyle({ glass }, setView, setStyleNote, consent).finally(() => {
                  setStylePending(false);
                });
              }}
            />
            Liquid glass background
          </label>
          <label>
            <input
              type="checkbox"
              checked={view.previewStyle.toolbar}
              disabled={stylePending}
              onChange={(event) => {
                if (stylePending) return;
                const toolbar = event.currentTarget.checked;
                setStylePending(true);
                void savePreviewStyle({ toolbar }, setView, setStyleNote, consent).finally(() => {
                  setStylePending(false);
                });
              }}
            />
            Show math insert toolbar
          </label>
          {styleNote === 'style-save-failed' ? (
            <p role="alert">Could not save preview style.</p>
          ) : null}
          {styleNote === 'style-sync-failed' ? (
            <p role="alert">Could not update open tabs.</p>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

function rowState(
  provider: (typeof PROVIDERS)[number],
  view: ProviderConsentView,
  note: RowNote | undefined,
): {
  status: string;
  detail: string;
  button: string;
  action: 'enable' | 'disable' | 'retry';
  alert: boolean;
} {
  const enabled = view.enabled[provider.id];
  const granted = view.granted[provider.id];
  if (!enabled && note === 'disable-sync-failed') {
    return {
      status: 'Off',
      detail: `${provider.label} capture is off. The page script may still be present until sync succeeds.`,
      button: 'Retry',
      action: 'retry',
      alert: true,
    };
  }
  if (!enabled) {
    return {
      status: 'Off',
      detail:
        note === 'denied'
          ? 'Permission was not granted.'
          : note === 'request-failed'
            ? 'Could not request permission.'
            : note === 'turned-off'
              ? PERMISSION_STAYS
              : '',
      button: `Enable ${provider.label}`,
      action: 'enable',
      alert: note === 'denied' || note === 'request-failed',
    };
  }
  if (!granted) {
    return {
      status: 'Permission missing',
      detail:
        note === 'denied'
          ? 'Permission was not granted.'
          : note === 'request-failed'
            ? 'Could not request permission.'
            : '',
      button: `Allow ${provider.label}`,
      action: 'enable',
      alert: note === 'denied' || note === 'request-failed',
    };
  }
  if (note === 'sync-failed') {
    return {
      status: 'On',
      detail: 'Could not start capture.',
      button: 'Retry',
      action: 'retry',
      alert: true,
    };
  }
  return {
    status: 'On',
    detail: PERMISSION_STAYS,
    button: `Turn off ${provider.label}`,
    action: 'disable',
    alert: false,
  };
}

async function saveAutoCapture(
  provider: CaptureProvider,
  autoCapture: boolean,
  setView: (
    update: (
      current: ProviderConsentView | 'loading' | 'error',
    ) => ProviderConsentView | 'loading' | 'error',
  ) => void,
  setAutoNotes: (
    update: (
      current: Partial<Record<CaptureProvider, AutoNote>>,
    ) => Partial<Record<CaptureProvider, AutoNote>>,
  ) => void,
  consent: LibraryConsent,
): Promise<void> {
  try {
    await consent.setAutoCapture(provider, autoCapture);
  } catch {
    setAutoNotes((current) => ({ ...current, [provider]: 'save-failed' }));
    return;
  }
  setAutoNotes((current) => ({ ...current, [provider]: undefined }));
  setView((current) => {
    if (current === 'loading' || current === 'error') return current;
    return {
      ...current,
      autoCapture: { ...current.autoCapture, [provider]: autoCapture },
    };
  });
  try {
    const reply = await consent.syncWatch();
    if (watchSyncFailed(reply)) {
      setAutoNotes((current) => ({ ...current, [provider]: 'watch-failed' }));
    }
  } catch {
    setAutoNotes((current) => ({ ...current, [provider]: 'watch-failed' }));
  }
}

function clearWatchAlert(
  provider: CaptureProvider,
  setAutoNotes: (
    update: (
      current: Partial<Record<CaptureProvider, AutoNote>>,
    ) => Partial<Record<CaptureProvider, AutoNote>>,
  ) => void,
): void {
  setAutoNotes((current) => {
    if (current[provider] !== 'watch-failed') return current;
    return { ...current, [provider]: undefined };
  });
}

function clearMathSyncAlert(
  provider: CaptureProvider,
  setMathNotes: (
    update: (
      current: Partial<Record<CaptureProvider, MathNote>>,
    ) => Partial<Record<CaptureProvider, MathNote>>,
  ) => void,
): void {
  setMathNotes((current) => {
    if (current[provider] !== 'math-sync-failed') return current;
    return { ...current, [provider]: undefined };
  });
}

async function saveMathPreview(
  provider: CaptureProvider,
  mathPreview: boolean,
  setView: (
    update: (
      current: ProviderConsentView | 'loading' | 'error',
    ) => ProviderConsentView | 'loading' | 'error',
  ) => void,
  setMathNotes: (
    update: (
      current: Partial<Record<CaptureProvider, MathNote>>,
    ) => Partial<Record<CaptureProvider, MathNote>>,
  ) => void,
  consent: LibraryConsent,
): Promise<void> {
  try {
    await consent.setMathPreview(provider, mathPreview);
  } catch {
    setMathNotes((current) => ({ ...current, [provider]: 'math-save-failed' }));
    return;
  }
  setMathNotes((current) => ({ ...current, [provider]: undefined }));
  setView((current) => {
    if (current === 'loading' || current === 'error') return current;
    return {
      ...current,
      mathPreview: { ...current.mathPreview, [provider]: mathPreview },
    };
  });
  try {
    const reply = await consent.syncScripts();
    if (watchSyncFailed(reply)) {
      setMathNotes((current) => ({ ...current, [provider]: 'math-sync-failed' }));
    }
  } catch {
    setMathNotes((current) => ({ ...current, [provider]: 'math-sync-failed' }));
  }
}

async function savePreviewStyle(
  patch: Partial<MathPreviewStyle>,
  setView: (
    update: (
      current: ProviderConsentView | 'loading' | 'error',
    ) => ProviderConsentView | 'loading' | 'error',
  ) => void,
  setStyleNote: (note: StyleNote | undefined) => void,
  consent: LibraryConsent,
): Promise<void> {
  try {
    await consent.setMathPreviewStyle(patch);
  } catch {
    setStyleNote('style-save-failed');
    return;
  }
  setStyleNote(undefined);
  setView((current) => {
    if (current === 'loading' || current === 'error') return current;
    return {
      ...current,
      previewStyle: { ...current.previewStyle, ...patch },
    };
  });
  try {
    const reply = await consent.syncWatch();
    if (watchSyncFailed(reply)) setStyleNote('style-sync-failed');
  } catch {
    setStyleNote('style-sync-failed');
  }
}

async function allowImages(
  provider: CaptureProvider,
  setView: (
    update: (
      current: ProviderConsentView | 'loading' | 'error',
    ) => ProviderConsentView | 'loading' | 'error',
  ) => void,
  setImageNotes: (
    update: (
      current: Partial<Record<CaptureProvider, ImageNote>>,
    ) => Partial<Record<CaptureProvider, ImageNote>>,
  ) => void,
  consent: LibraryConsent,
): Promise<void> {
  let granted: boolean;
  try {
    granted = await consent.allowImages(provider);
  } catch {
    setImageNotes((current) => ({ ...current, [provider]: 'request-failed' }));
    return;
  }
  if (!granted) {
    setImageNotes((current) => ({ ...current, [provider]: 'denied' }));
    return;
  }
  setImageNotes((current) => ({ ...current, [provider]: undefined }));
  setView((current) => {
    if (current === 'loading' || current === 'error') return current;
    return {
      ...current,
      imagesGranted: { ...current.imagesGranted, [provider]: true },
    };
  });
}

function watchSyncFailed(reply: unknown): boolean {
  return typeof reply === 'object' && reply !== null && 'ok' in reply && reply.ok === false;
}

async function runAction(
  provider: CaptureProvider,
  action: 'enable' | 'disable' | 'retry',
  enabled: boolean,
  setView: (
    update: (
      current: ProviderConsentView | 'loading' | 'error',
    ) => ProviderConsentView | 'loading' | 'error',
  ) => void,
  setNotes: (
    update: (
      current: Partial<Record<CaptureProvider, RowNote>>,
    ) => Partial<Record<CaptureProvider, RowNote>>,
  ) => void,
  setAutoNotes: (
    update: (
      current: Partial<Record<CaptureProvider, AutoNote>>,
    ) => Partial<Record<CaptureProvider, AutoNote>>,
  ) => void,
  setMathNotes: (
    update: (
      current: Partial<Record<CaptureProvider, MathNote>>,
    ) => Partial<Record<CaptureProvider, MathNote>>,
  ) => void,
  setImageNotes: (
    update: (
      current: Partial<Record<CaptureProvider, ImageNote>>,
    ) => Partial<Record<CaptureProvider, ImageNote>>,
  ) => void,
  consent: LibraryConsent,
): Promise<void> {
  if (action === 'retry') {
    const result = await consent.retry(provider);
    setNotes((notes) => ({
      ...notes,
      [provider]:
        result.status === 'synced' ? undefined : enabled ? 'sync-failed' : 'disable-sync-failed',
    }));
    if (result.status === 'synced') {
      clearWatchAlert(provider, setAutoNotes);
      clearMathSyncAlert(provider, setMathNotes);
    }
    return;
  }
  if (action === 'disable') {
    const result = await consent.disable(provider);
    if (result.status === 'disabled') {
      clearWatchAlert(provider, setAutoNotes);
      clearMathSyncAlert(provider, setMathNotes);
    }
    if (result.status === 'disabled' || result.status === 'disable-sync-failed') {
      setImageNotes((current) => ({ ...current, [provider]: undefined }));
      setView((current) => {
        if (current === 'loading' || current === 'error') return current;
        return { ...current, enabled: { ...current.enabled, [provider]: false } };
      });
    }
    setNotes((current) => ({
      ...current,
      [provider]: result.status === 'disable-sync-failed' ? 'disable-sync-failed' : 'turned-off',
    }));
    return;
  }
  const result = await consent.enable(provider);
  if (result.status === 'enabled') {
    clearWatchAlert(provider, setAutoNotes);
    clearMathSyncAlert(provider, setMathNotes);
  }
  if (result.status === 'enabled' || result.status === 'sync-failed') {
    setImageNotes((current) => ({ ...current, [provider]: undefined }));
    setView((current) => {
      if (current === 'loading' || current === 'error') return current;
      return {
        ...current,
        enabled: { ...current.enabled, [provider]: true },
        granted: { ...current.granted, [provider]: true },
        imagesGranted: { ...current.imagesGranted, [provider]: true },
      };
    });
  }
  setNotes((current) => ({
    ...current,
    [provider]:
      result.status === 'sync-failed'
        ? 'sync-failed'
        : result.status === 'denied'
          ? 'denied'
          : result.status === 'request-failed'
            ? 'request-failed'
            : undefined,
  }));
}
