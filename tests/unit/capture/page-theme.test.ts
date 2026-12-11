// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import {
  detectPageTheme,
  parseCssColor,
  relativeLuminance,
  type PageThemeView,
} from '../../../src/capture/math-preview/page-theme.ts';

describe('parseCssColor', () => {
  it('parses both rgb syntaxes and rejects other colours', () => {
    expect(parseCssColor('rgb(1, 2, 3)')).toEqual({ r: 1, g: 2, b: 3, a: 1 });
    expect(parseCssColor('rgba(1, 2, 3, 0.5)')).toEqual({ r: 1, g: 2, b: 3, a: 0.5 });
    expect(parseCssColor('rgb(1 2 3)')).toEqual({ r: 1, g: 2, b: 3, a: 1 });
    expect(parseCssColor('rgb(1 2 3 / 0.25)')).toEqual({ r: 1, g: 2, b: 3, a: 0.25 });
    expect(parseCssColor('oklch(0.5 0.1 180)')).toBeUndefined();
    expect(parseCssColor('transparent')).toBeUndefined();
  });
});

describe('relativeLuminance', () => {
  it('treats #999 as light and #333 as dark at the 0.179 threshold', () => {
    const light = parseCssColor('rgb(153, 153, 153)');
    const dark = parseCssColor('rgb(51, 51, 51)');
    expect(light).toBeDefined();
    expect(dark).toBeDefined();
    if (light === undefined || dark === undefined) return;
    expect(relativeLuminance(light)).toBeGreaterThanOrEqual(0.179);
    expect(relativeLuminance(dark)).toBeLessThan(0.179);
    expect(relativeLuminance({ r: 0, g: 0, b: 0 })).toBe(0);
    expect(relativeLuminance({ r: 255, g: 255, b: 255 })).toBeCloseTo(1);
  });
});

describe('detectPageTheme', () => {
  it('skips translucent and unparseable ancestors', () => {
    const composer = document.createElement('div');
    const mid = document.createElement('div');
    const outer = document.createElement('div');
    mid.append(composer);
    outer.append(mid);
    document.body.append(outer);
    const view = themeView((element) => {
      if (element === composer) return 'rgba(255, 255, 255, 0.2)';
      if (element === mid) return 'hsl(0 0% 20%)';
      if (element === outer) return 'rgb(51, 51, 51)';
      return 'rgba(0, 0, 0, 0)';
    }, true);

    expect(detectPageTheme(composer, view)).toBe('dark');
  });

  it('falls back to prefers-color-scheme when no opaque rgb background qualifies', () => {
    const composer = document.createElement('div');
    document.body.append(composer);
    expect(
      detectPageTheme(
        composer,
        themeView(() => 'transparent', true),
      ),
    ).toBe('dark');
    expect(
      detectPageTheme(
        composer,
        themeView(() => 'rgba(0, 0, 0, 0)', false),
      ),
    ).toBe('light');
  });

  it('reads a light opaque ancestor', () => {
    const composer = document.createElement('div');
    const outer = document.createElement('div');
    outer.append(composer);
    document.body.append(outer);
    const view = themeView((element) => {
      if (element === outer) return 'rgb(153, 153, 153)';
      return 'rgba(0, 0, 0, 0)';
    }, true);

    expect(detectPageTheme(composer, view)).toBe('light');
  });

  it('reads oklch, oklab, and color(srgb) backgrounds', () => {
    expect(themeOf('oklch(0.2 0 0)', false)).toBe('dark');
    expect(themeOf('oklch(0.95 0 0)', true)).toBe('light');
    expect(themeOf('oklch(20% 0 0)', false)).toBe('dark');
    expect(themeOf('oklab(0.95 0 0)', true)).toBe('light');
    expect(themeOf('color(srgb 0.13 0.13 0.13)', false)).toBe('dark');
  });

  it('skips a translucent oklch background', () => {
    const composer = document.createElement('div');
    const outer = document.createElement('div');
    outer.append(composer);
    document.body.append(outer);
    const view = themeView((element) => {
      if (element === composer) return 'oklch(0.2 0 0 / 0.4)';
      if (element === outer) return 'rgb(153, 153, 153)';
      return 'transparent';
    }, true);

    expect(detectPageTheme(composer, view)).toBe('light');
  });

  it('treats light composer text as a dark page when every background is transparent', () => {
    const composer = document.createElement('div');
    document.body.append(composer);
    const view = themeView(
      () => 'transparent',
      false,
      (element) =>
        element === composer
          ? { color: 'rgb(244, 244, 245)', colorScheme: 'light' }
          : { colorScheme: 'light' },
    );

    expect(detectPageTheme(composer, view)).toBe('dark');
  });

  it('uses html color-scheme when the composer text colour cannot be parsed', () => {
    const composer = document.createElement('div');
    document.body.append(composer);
    const view = themeView(
      () => 'rgba(0, 0, 0, 0)',
      false,
      (element) => {
        if (element === document.documentElement) return { colorScheme: 'dark' };
        return { color: 'canvastext' };
      },
    );

    expect(detectPageTheme(composer, view)).toBe('dark');
  });

  it('uses the media query only when nothing else decides', () => {
    const composer = document.createElement('div');
    document.body.append(composer);
    const view = (schemeDark: boolean): PageThemeView =>
      themeView(
        () => 'transparent',
        schemeDark,
        () => ({
          color: 'inherit',
          colorScheme: 'light dark',
        }),
      );

    expect(detectPageTheme(composer, view(true))).toBe('dark');
    expect(detectPageTheme(composer, view(false))).toBe('light');
  });
});

function themeOf(background: string, schemeDark: boolean): 'dark' | 'light' {
  const composer = document.createElement('div');
  document.body.append(composer);
  return detectPageTheme(
    composer,
    themeView(() => background, schemeDark),
  );
}

function themeView(
  background: (element: Element) => string,
  schemeDark: boolean,
  style?: (element: Element) => { color?: string; colorScheme?: string },
): PageThemeView {
  return {
    document,
    getComputedStyle(element) {
      const extra = style?.(element);
      return {
        backgroundColor: background(element),
        color: extra?.color ?? '',
        colorScheme: extra?.colorScheme ?? '',
      };
    },
    matchMedia() {
      return { matches: schemeDark };
    },
  };
}
