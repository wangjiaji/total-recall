export interface CssColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

export interface PageThemeView {
  document: Document;
  getComputedStyle(element: Element): {
    backgroundColor: string;
    color: string;
    colorScheme: string;
  };
  matchMedia(query: string): { matches: boolean };
}

export interface ColorLuminance {
  luminance: number;
  alpha: number;
}

/** White and black text have equal contrast below this relative luminance. */
const DARK_BELOW = 0.179;

const COMMA_COLOR =
  /^rgba?\(\s*([0-9]*\.?[0-9]+)\s*,\s*([0-9]*\.?[0-9]+)\s*,\s*([0-9]*\.?[0-9]+)\s*(?:,\s*([0-9]*\.?[0-9]+%?)\s*)?\)$/iu;
const SPACE_COLOR =
  /^rgba?\(\s*([0-9]*\.?[0-9]+)\s+([0-9]*\.?[0-9]+)\s+([0-9]*\.?[0-9]+)\s*(?:\/\s*([0-9]*\.?[0-9]+%?)\s*)?\)$/iu;

/**
 * Parses `rgb()` and `rgba()`, including the space-separated form.
 * Anything else, including `oklch()` and `transparent`, is undefined.
 */
export function parseCssColor(input: string): CssColor | undefined {
  const match = COMMA_COLOR.exec(input.trim()) ?? SPACE_COLOR.exec(input.trim());
  if (match === null) return undefined;
  const red = Number(match[1]);
  const green = Number(match[2]);
  const blue = Number(match[3]);
  const alpha = parseAlpha(match[4]);
  if (
    !Number.isFinite(red) ||
    !Number.isFinite(green) ||
    !Number.isFinite(blue) ||
    alpha === undefined
  ) {
    return undefined;
  }
  return { r: red, g: green, b: blue, a: alpha };
}

/** WCAG relative luminance for an sRGB channel triple in the 0–255 range. */
export function relativeLuminance(color: { r: number; g: number; b: number }): number {
  return 0.2126 * linearize(color.r) + 0.7152 * linearize(color.g) + 0.0722 * linearize(color.b);
}

const SRGB_COLOR = /^color\(\s*srgb\s+([^)]*)\)$/iu;
const OK_LIGHTNESS = /^ok(?:lab|lch)\(\s*([^)]*)\)$/iu;

/**
 * Luminance and alpha for `rgb()`, `color(srgb ...)`, `oklab()`, and `oklch()`.
 * OK lightness is approximated as `L^3`. Anything else is undefined.
 */
export function colorLuminance(input: string): ColorLuminance | undefined {
  const rgb = parseCssColor(input);
  if (rgb !== undefined) return { luminance: relativeLuminance(rgb), alpha: rgb.a };
  return parseSrgbColor(input) ?? parseOkLightness(input);
}

/**
 * Uses the first opaque background on the composer, its ancestors, body, or
 * html. Then the composer's text colour (light text means a dark page), then
 * html `color-scheme` when it is only light or only dark. The colour scheme
 * media query is the last fallback.
 */
export function detectPageTheme(composer: Element, view: PageThemeView): 'dark' | 'light' {
  for (const element of themeElements(composer, view.document)) {
    const sample = colorLuminance(view.getComputedStyle(element).backgroundColor);
    if (sample === undefined || sample.alpha !== 1) continue;
    return sample.luminance < DARK_BELOW ? 'dark' : 'light';
  }
  const text = colorLuminance(view.getComputedStyle(composer).color);
  if (text !== undefined && text.alpha > 0) {
    return text.luminance < DARK_BELOW ? 'light' : 'dark';
  }
  const scheme = onlyColorScheme(view.getComputedStyle(view.document.documentElement).colorScheme);
  if (scheme !== undefined) return scheme;
  return view.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function themeElements(composer: Element, document: Document): Element[] {
  const chain: Element[] = [];
  const seen = new Set<Element>();
  let current: Element | null = composer;
  while (current !== null && !seen.has(current)) {
    seen.add(current);
    chain.push(current);
    current = current.parentElement;
  }
  const extras = [document.body, document.documentElement];
  for (const extra of extras) {
    if (seen.has(extra)) continue;
    seen.add(extra);
    chain.push(extra);
  }
  return chain;
}

function parseAlpha(raw: string | undefined): number | undefined {
  if (raw === undefined) return 1;
  if (raw.endsWith('%')) {
    const percent = Number(raw.slice(0, -1));
    if (!Number.isFinite(percent)) return undefined;
    return percent / 100;
  }
  const value = Number(raw);
  return Number.isFinite(value) ? value : undefined;
}

function linearize(channel: number): number {
  const scaled = channel / 255;
  return scaled <= 0.04045 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
}

function parseSrgbColor(input: string): ColorLuminance | undefined {
  const match = SRGB_COLOR.exec(input.trim());
  const body = match?.[1];
  if (body === undefined || hasUnsupportedColorSyntax(body)) return undefined;
  const slash = body.indexOf('/');
  const channels = (slash === -1 ? body : body.slice(0, slash)).trim().split(/\s+/u);
  if (channels.length !== 3) return undefined;
  const red = parseUnitInterval(channels[0]);
  const green = parseUnitInterval(channels[1]);
  const blue = parseUnitInterval(channels[2]);
  if (red === undefined || green === undefined || blue === undefined) return undefined;
  const alpha = slash === -1 ? 1 : parseAlpha(body.slice(slash + 1).trim());
  if (alpha === undefined) return undefined;
  return {
    luminance: relativeLuminance({ r: red * 255, g: green * 255, b: blue * 255 }),
    alpha,
  };
}

function parseOkLightness(input: string): ColorLuminance | undefined {
  const match = OK_LIGHTNESS.exec(input.trim());
  const body = match?.[1];
  if (body === undefined || hasUnsupportedColorSyntax(body)) return undefined;
  const slash = body.indexOf('/');
  const first = (slash === -1 ? body : body.slice(0, slash)).trim().split(/\s+/u)[0];
  const lightness = parseLightness(first);
  if (lightness === undefined) return undefined;
  const alpha = slash === -1 ? 1 : parseAlpha(body.slice(slash + 1).trim());
  if (alpha === undefined) return undefined;
  return { luminance: lightness ** 3, alpha };
}

function parseUnitInterval(token: string | undefined): number | undefined {
  if (token === undefined) return undefined;
  if (token.endsWith('%')) {
    const percent = Number(token.slice(0, -1));
    if (!Number.isFinite(percent)) return undefined;
    const value = percent / 100;
    return value >= 0 && value <= 1 ? value : undefined;
  }
  const value = Number(token);
  if (!Number.isFinite(value) || value < 0 || value > 1) return undefined;
  return value;
}

function parseLightness(token: string | undefined): number | undefined {
  if (token === undefined || token.length === 0) return undefined;
  if (token.endsWith('%')) {
    const percent = Number(token.slice(0, -1));
    if (!Number.isFinite(percent)) return undefined;
    return percent / 100;
  }
  const value = Number(token);
  return Number.isFinite(value) ? value : undefined;
}

function hasUnsupportedColorSyntax(body: string): boolean {
  return /\b(?:from|var|none|calc)\b/iu.test(body);
}

/** `dark` or `light`, including the CSS `only` marker. Mixed schemes are undefined. */
function onlyColorScheme(value: string): 'dark' | 'light' | undefined {
  const tokens = value
    .trim()
    .toLowerCase()
    .split(/\s+/u)
    .filter((token) => token.length > 0 && token !== 'only');
  if (tokens.length === 0) return undefined;
  if (tokens.every((token) => token === 'dark')) return 'dark';
  if (tokens.every((token) => token === 'light')) return 'light';
  return undefined;
}
