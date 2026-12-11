import type { ContentBlock } from '../../domain/types.ts';

const TEX_ANNOTATION = 'annotation[encoding="application/x-tex"]';

/**
 * TeX from a KaTeX host or a bare MathML element.
 * `.katex-display` is classified before its inner `.katex` because the walk is top-down.
 * Returns undefined when no annotation text exists so the walk can continue.
 */
export function katexMath(element: Element): ContentBlock | undefined {
  if (!isKatexHost(element)) return undefined;
  const text = annotationText(element);
  if (text === undefined) return undefined;
  return { type: 'math', text, displayMode: katexDisplayMode(element) };
}

/**
 * True when a visible `math` element has no TeX annotation and the provider
 * source check is false. KaTeX recovered from its annotation does not warn.
 */
export function hasMissingMathSource(
  root: Element,
  hasProviderSource: (math: Element) => boolean,
): boolean {
  for (const math of root.querySelectorAll('math')) {
    if (isHidden(math)) continue;
    if (hasProviderSource(math)) continue;
    if (annotationText(math) !== undefined) continue;
    return true;
  }
  return false;
}

function isKatexHost(element: Element): boolean {
  return (
    element.classList.contains('katex-display') ||
    element.classList.contains('katex') ||
    element.localName === 'math'
  );
}

function annotationText(element: Element): string | undefined {
  const annotation = element.matches(TEX_ANNOTATION)
    ? element
    : element.querySelector(TEX_ANNOTATION);
  const text = annotation?.textContent ?? '';
  return text.length > 0 ? text : undefined;
}

function katexDisplayMode(element: Element): 'inline' | 'block' {
  if (element.closest('.katex-display') !== null) return 'block';
  if (element.localName === 'math' && element.getAttribute('display') === 'block') return 'block';
  return 'inline';
}

function isHidden(element: Element): boolean {
  return element.closest('[hidden], [aria-hidden="true"]') !== null;
}
