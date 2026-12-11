import temml from 'temml';

/** TeX longer than this is shown as source and is not passed to Temml. */
export const MAX_MATH_SOURCE_CHARS = 10_000;

const MATHML_NAMESPACE = 'http://www.w3.org/1998/Math/MathML';

const MATHML_TAGS = new Set([
  'math',
  'semantics',
  'mrow',
  'mi',
  'mn',
  'mo',
  'mtext',
  'mspace',
  'msup',
  'msub',
  'msubsup',
  'mfrac',
  'msqrt',
  'mroot',
  'mover',
  'munder',
  'munderover',
  'mtable',
  'mtr',
  'mtd',
  'mpadded',
  'mphantom',
  'mstyle',
  'menclose',
  'mmultiscripts',
  'mprescripts',
  'none',
]);

const PRESENTATION_ATTRIBUTES = new Set([
  'accent',
  'accentunder',
  'align',
  'class',
  'columnalign',
  'columnspacing',
  'depth',
  'dir',
  'display',
  'displaystyle',
  'fence',
  'form',
  'frame',
  'framespacing',
  'height',
  'indentalign',
  'indentshift',
  'largeop',
  'linebreak',
  'linebreakstyle',
  'linethickness',
  'lspace',
  'mathbackground',
  'mathcolor',
  'mathsize',
  'mathvariant',
  'maxsize',
  'minsize',
  'movablelimits',
  'notation',
  'rowalign',
  'rowspacing',
  'rspace',
  'scriptlevel',
  'separator',
  'side',
  'stretchy',
  'style',
  'symmetric',
  'title',
  'voffset',
  'width',
  'xmlns',
]);

const COLOR_ATTRIBUTES = new Set(['style', 'mathcolor', 'mathbackground', 'color', 'background']);

const UNSAFE_VALUE = /url\s*\(|expression\s*\(|@import/iu;

export interface RenderedMath {
  source: string;
  tex: string;
  displayMode: 'inline' | 'block';
}

/**
 * Renders TeX into `host` after a detached allow-list check.
 * A parse error, a rejected tree, or an oversized source leaves the original
 * source in a `<code data-math-state="unrendered">` child.
 */
export function renderMathInto(host: HTMLElement, math: RenderedMath): void {
  if (math.tex.length > MAX_MATH_SOURCE_CHARS) {
    showUnrendered(host, math.source);
    return;
  }
  const detached = document.createElement('span');
  try {
    temml.render(math.tex, detached, {
      displayMode: math.displayMode === 'block',
      throwOnError: true,
      trust: false,
      strict: false,
      annotate: false,
      maxExpand: 1000,
      maxSize: [50, 600],
    });
    dropEmptyEquationSpans(detached);
    if (!isSafeMathTree(detached)) {
      showUnrendered(host, math.source);
      return;
    }
    host.replaceChildren(...detached.childNodes);
  } catch {
    showUnrendered(host, math.source);
  }
}

/**
 * True when every element under `root` is an allow-listed MathML element.
 * `href`, `id`, `on*`, `data-*`, and style or colour values containing
 * `url(`, `expression`, or `@import` are rejected. The root itself is the
 * detached host and is not required to be MathML.
 */
export function isSafeMathTree(root: ParentNode): boolean {
  let sawMath = false;
  const visit = (node: Node): boolean => {
    if (node.nodeType === Node.TEXT_NODE) return true;
    if (!(node instanceof Element)) return false;
    if (node.namespaceURI !== MATHML_NAMESPACE) return false;
    if (!MATHML_TAGS.has(node.localName)) return false;
    if (node.localName === 'math') sawMath = true;
    for (const name of node.getAttributeNames()) {
      if (!attributeAllowed(name, node.getAttribute(name) ?? '')) return false;
    }
    for (const child of node.childNodes) {
      if (!visit(child)) return false;
    }
    return true;
  };
  for (const child of root.childNodes) {
    if (!visit(child)) return false;
  }
  return sawMath;
}

function attributeAllowed(name: string, value: string): boolean {
  const key = name.toLowerCase();
  if (key.startsWith('on') || key.startsWith('data-') || key === 'href' || key === 'id') {
    return false;
  }
  if (!PRESENTATION_ATTRIBUTES.has(key)) return false;
  if (COLOR_ATTRIBUTES.has(key) && UNSAFE_VALUE.test(value)) return false;
  return true;
}

/**
 * AMS align inserts an empty HTML `span.tml-eqn` for an equation number.
 * It has no text. Dropping it keeps the moved tree in the MathML namespace.
 * Any other HTML element, including the anchor from `\ref`, still fails the check.
 */
function dropEmptyEquationSpans(root: ParentNode): void {
  for (const span of [...root.querySelectorAll('span')]) {
    if (!isEmptyEquationSpan(span)) continue;
    span.remove();
  }
}

function isEmptyEquationSpan(span: Element): boolean {
  if (span.namespaceURI === MATHML_NAMESPACE || span.localName !== 'span') return false;
  if (span.childNodes.length !== 0) return false;
  const names = span.getAttributeNames();
  if (names.length !== 1 || names[0] !== 'class') return false;
  const tokens = (span.getAttribute('class') ?? '')
    .split(/\s+/u)
    .filter((token) => token.length > 0);
  return tokens.length > 0 && tokens.every((token) => /^tml-[A-Za-z0-9_-]+$/u.test(token));
}

function showUnrendered(host: HTMLElement, source: string): void {
  const code = document.createElement('code');
  code.setAttribute('data-math-state', 'unrendered');
  code.textContent = source;
  host.replaceChildren(code);
}
