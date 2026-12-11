import {
  MATH_PREVIEW_SCRIPTS,
  PROVIDER_HOST_SCRIPTS,
  type CaptureProvider,
} from './provider-hosts.ts';

export type ProviderFlagMap = Record<CaptureProvider, boolean>;

export interface ContentScriptRegistration {
  id: string;
  js: [string];
  matches: string[];
  persistAcrossSessions: true;
  world: 'ISOLATED';
  runAt: 'document_idle';
}

export interface ScriptInjection {
  provider: CaptureProvider;
  file: string;
  matches: readonly string[];
}

export interface ScriptSyncPlan {
  register: ContentScriptRegistration[];
  unregisterIds: string[];
  inject: ScriptInjection[];
}

interface SyncScript {
  provider: CaptureProvider;
  id: string;
  js: string;
  matches: readonly string[];
}

const SCRIPT_PREFIX = 'total-recall-';

export function planScriptSync(input: {
  enabled: ProviderFlagMap;
  mathPreview: ProviderFlagMap;
  granted: ProviderFlagMap;
  registeredIds: readonly string[];
  injectAll: boolean;
}): ScriptSyncPlan {
  const desired: SyncScript[] = [
    ...PROVIDER_HOST_SCRIPTS.filter(
      (script) => input.enabled[script.provider] && input.granted[script.provider],
    ),
    ...MATH_PREVIEW_SCRIPTS.filter(
      (script) =>
        input.enabled[script.provider] &&
        input.granted[script.provider] &&
        input.mathPreview[script.provider],
    ),
  ];
  const desiredIds = new Set(desired.map((script) => script.id));
  const registered = new Set(input.registeredIds);
  const added = desired.filter((script) => !registered.has(script.id));
  const register = added.map((script) => contentScriptRegistration(script));
  const unregisterIds = input.registeredIds.filter(
    (id) => id.startsWith(SCRIPT_PREFIX) && !desiredIds.has(id),
  );
  const inject = (input.injectAll ? desired : added).map((script) => ({
    provider: script.provider,
    file: script.js,
    matches: script.matches,
  }));
  return { register, unregisterIds, inject };
}

function contentScriptRegistration(script: SyncScript): ContentScriptRegistration {
  return {
    id: script.id,
    js: [script.js],
    matches: [...script.matches],
    persistAcrossSessions: true,
    world: 'ISOLATED',
    runAt: 'document_idle',
  };
}
