export const CAPTURE_PROVIDERS = ['chatgpt', 'claude', 'gemini'] as const;

export type CaptureProvider = (typeof CAPTURE_PROVIDERS)[number];

export interface ProviderHostScript {
  provider: CaptureProvider;
  id: string;
  js: string;
  hostnames: readonly string[];
  matches: readonly string[];
}

const CHATGPT_HOSTS = ['chatgpt.com', 'www.chatgpt.com', 'chat.openai.com'] as const;
const CLAUDE_HOSTS = ['claude.ai', 'www.claude.ai'] as const;
const GEMINI_HOSTS = ['gemini.google.com'] as const;

function matchPatterns(hostnames: readonly string[]): string[] {
  return hostnames.map((hostname) => `https://${hostname}/*`);
}

export const CHATGPT_MATCHES: readonly string[] = matchPatterns(CHATGPT_HOSTS);
export const CLAUDE_MATCHES: readonly string[] = matchPatterns(CLAUDE_HOSTS);
export const GEMINI_MATCHES: readonly string[] = matchPatterns(GEMINI_HOSTS);

export const PROVIDER_HOST_SCRIPTS: readonly ProviderHostScript[] = [
  {
    provider: 'chatgpt',
    id: 'total-recall-chatgpt',
    js: 'content-scripts/chatgpt.js',
    hostnames: CHATGPT_HOSTS,
    matches: CHATGPT_MATCHES,
  },
  {
    provider: 'claude',
    id: 'total-recall-claude',
    js: 'content-scripts/claude.js',
    hostnames: CLAUDE_HOSTS,
    matches: CLAUDE_MATCHES,
  },
  {
    provider: 'gemini',
    id: 'total-recall-gemini',
    js: 'content-scripts/gemini.js',
    hostnames: GEMINI_HOSTS,
    matches: GEMINI_MATCHES,
  },
];

/**
 * CDN origins whose bytes a capture may re-fetch. Exact hosts only.
 * `*.googleusercontent.com` also covers Drive and Docs and is not used.
 */
export const PROVIDER_IMAGE_HOSTS: Readonly<Record<CaptureProvider, readonly string[]>> = {
  chatgpt: [],
  claude: [],
  gemini: ['https://lh3.googleusercontent.com/*'],
};

export const OPTIONAL_HOST_PERMISSIONS: readonly string[] = [
  ...PROVIDER_HOST_SCRIPTS.flatMap((script) => [...script.matches]),
  ...CAPTURE_PROVIDERS.flatMap((provider) => [...PROVIDER_IMAGE_HOSTS[provider]]),
];

/** https URL on that provider's image host: no port and no userinfo. */
export function isProviderImageUrl(provider: CaptureProvider, raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.port !== '' || url.username !== '' || url.password !== '') {
    return false;
  }
  return imageHostnames(provider).includes(url.hostname);
}

function imageHostnames(provider: CaptureProvider): readonly string[] {
  return PROVIDER_IMAGE_HOSTS[provider].flatMap((pattern) => {
    const star = pattern.indexOf('/*');
    const origin = star === -1 ? pattern : pattern.slice(0, star);
    try {
      return [new URL(origin.endsWith('/') ? origin : `${origin}/`).hostname];
    } catch {
      return [];
    }
  });
}

/**
 * Opt-in composer preview. Kept off `PROVIDER_HOST_SCRIPTS` so host-permission
 * lists and capture-script registration do not treat it as a capture script.
 */
export const MATH_PREVIEW_SCRIPTS: readonly {
  provider: CaptureProvider;
  id: string;
  js: string;
  matches: readonly string[];
}[] = [
  {
    provider: 'chatgpt',
    id: 'total-recall-math-chatgpt',
    js: 'content-scripts/math-preview.js',
    matches: CHATGPT_MATCHES,
  },
  {
    provider: 'claude',
    id: 'total-recall-math-claude',
    js: 'content-scripts/math-preview.js',
    matches: CLAUDE_MATCHES,
  },
  {
    provider: 'gemini',
    id: 'total-recall-math-gemini',
    js: 'content-scripts/math-preview.js',
    matches: GEMINI_MATCHES,
  },
];

const PROVIDER_PATTERNS = new Set<string>(OPTIONAL_HOST_PERMISSIONS);

export const PROVIDER_BY_HOSTNAME: Readonly<Record<string, CaptureProvider>> = hostnameMap();

export interface HostPermissionManifest {
  host_permissions?: string[] | undefined;
  optional_host_permissions?: string[] | undefined;
  optional_permissions?: string[] | undefined;
}

export function providerHostScript(provider: CaptureProvider): ProviderHostScript {
  const script = PROVIDER_HOST_SCRIPTS.find((item) => item.provider === provider);
  if (!script) throw new Error('Unknown capture provider.');
  return script;
}

export function stripProviderHostPermissions(manifest: HostPermissionManifest): void {
  if (manifest.host_permissions === undefined) return;
  const kept = manifest.host_permissions.filter((pattern) => !PROVIDER_PATTERNS.has(pattern));
  if (kept.length === 0) delete manifest.host_permissions;
  else manifest.host_permissions = kept;
}

function hostnameMap(): Readonly<Record<string, CaptureProvider>> {
  const map: Record<string, CaptureProvider> = {};
  for (const script of PROVIDER_HOST_SCRIPTS) {
    for (const hostname of script.hostnames) map[hostname] = script.provider;
  }
  return map;
}
