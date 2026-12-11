import type { MathDisplayMode } from './math-segments.ts';

export interface MathTemplate {
  id: string;
  label: string;
  /** TeX rendered as the button icon. Slot markers are already expanded. */
  icon: string;
  /** Single-line TeX. Slots are `⟦default⟧`. */
  body: string;
  display: boolean;
}

export interface MathTemplateGroup {
  id: string;
  label: string;
  icon: string;
  templates: readonly MathTemplate[];
}

export interface TemplateExpansion {
  text: string;
  selectStart: number;
  selectEnd: number;
}

const SLOT = /⟦([^⟦⟧]*)⟧/gu;

function entry(id: string, label: string, body: string, display = false): MathTemplate {
  return { id, label, icon: body.replace(SLOT, '$1'), body, display };
}

function symbols(commands: readonly string[]): MathTemplate[] {
  return commands.map((command) => {
    const id = command.slice(1);
    return entry(id, command, command);
  });
}

const BASICS: readonly MathTemplate[] = [
  entry('fraction', 'Fraction', '\\frac{⟦a⟧}{⟦b⟧}'),
  entry('square-root', 'Square root', '\\sqrt{⟦x⟧}'),
  entry('nth-root', 'nth root', '\\sqrt[⟦n⟧]{⟦x⟧}'),
  entry('superscript', 'Superscript', '⟦x⟧^{⟦2⟧}'),
  entry('subscript', 'Subscript', '⟦x⟧_{⟦i⟧}'),
  entry('subsuperscript', 'Sub and superscript', '⟦x⟧_{⟦i⟧}^{⟦2⟧}'),
  entry('parentheses', 'Parentheses', '\\left( ⟦x⟧ \\right)'),
  entry('brackets', 'Brackets', '\\left[ ⟦x⟧ \\right]'),
  entry('braces', 'Braces', '\\left\\{ ⟦x⟧ \\right\\}'),
  entry('absolute-value', 'Absolute value', '\\left| ⟦x⟧ \\right|'),
  entry('norm', 'Norm', '\\left\\| ⟦x⟧ \\right\\|'),
  entry('floor', 'Floor', '\\lfloor ⟦x⟧ \\rfloor'),
  entry('ceiling', 'Ceiling', '\\lceil ⟦x⟧ \\rceil'),
  entry('text', 'Text', '\\text{⟦text⟧}'),
];

const CALCULUS: readonly MathTemplate[] = [
  entry('derivative', 'Derivative', '\\frac{d}{d⟦x⟧} ⟦f(x)⟧'),
  entry('nth-derivative', 'nth derivative', '\\frac{d^{⟦n⟧}⟦y⟧}{d⟦x⟧^{⟦n⟧}}'),
  entry('partial-derivative', 'Partial derivative', '\\frac{\\partial ⟦f⟧}{\\partial ⟦x⟧}'),
  entry('second-partial', 'Second partial', '\\frac{\\partial^2 ⟦f⟧}{\\partial ⟦x⟧^2}'),
  entry('mixed-partial', 'Mixed partial', '\\frac{\\partial^2 ⟦f⟧}{\\partial ⟦x⟧ \\partial ⟦y⟧}'),
  entry('prime', 'Prime', "⟦f⟧'(⟦x⟧)"),
  entry('time-derivative', 'Time derivative', '\\dot{⟦x⟧}'),
  entry('gradient', 'Gradient', '\\nabla ⟦f⟧'),
  entry('divergence', 'Divergence', '\\nabla \\cdot ⟦\\mathbf{F}⟧'),
  entry('curl', 'Curl', '\\nabla \\times ⟦\\mathbf{F}⟧'),
  entry('laplacian', 'Laplacian', '\\nabla^2 ⟦f⟧'),
  entry('limit', 'Limit', '\\lim_{⟦x⟧ \\to ⟦a⟧} ⟦f(x)⟧'),
  entry('right-limit', 'Right limit', '\\lim_{⟦x⟧ \\to ⟦a⟧^{+}} ⟦f(x)⟧'),
  entry('limit-infinity', 'Limit to infinity', '\\lim_{⟦n⟧ \\to \\infty} ⟦a_n⟧'),
  entry('indefinite-integral', 'Indefinite integral', '\\int ⟦f(x)⟧\\,d⟦x⟧'),
  entry('definite-integral', 'Definite integral', '\\int_{⟦a⟧}^{⟦b⟧} ⟦f(x)⟧\\,d⟦x⟧'),
  entry('double-integral', 'Double integral', '\\iint_{⟦D⟧} ⟦f⟧\\,dA'),
  entry('triple-integral', 'Triple integral', '\\iiint_{⟦V⟧} ⟦f⟧\\,dV'),
  entry('contour-integral', 'Contour integral', '\\oint_{⟦C⟧} ⟦\\mathbf{F}⟧ \\cdot d\\mathbf{r}'),
  entry('evaluation-bar', 'Evaluation bar', '\\left. ⟦F(x)⟧ \\right|_{⟦a⟧}^{⟦b⟧}'),
];

const SUMS: readonly MathTemplate[] = [
  entry('summation', 'Summation', '\\sum_{⟦i=1⟧}^{⟦n⟧} ⟦a_i⟧'),
  entry('infinite-series', 'Infinite series', '\\sum_{⟦n=0⟧}^{\\infty} ⟦a_n⟧'),
  entry('product', 'Product', '\\prod_{⟦i=1⟧}^{⟦n⟧} ⟦a_i⟧'),
  entry('union', 'Union', '\\bigcup_{⟦i=1⟧}^{⟦n⟧} ⟦A_i⟧'),
  entry('intersection', 'Intersection', '\\bigcap_{⟦i=1⟧}^{⟦n⟧} ⟦A_i⟧'),
  entry('binomial', 'Binomial', '\\binom{⟦n⟧}{⟦k⟧}'),
  entry('factorial', 'Factorial', '⟦n⟧!'),
  entry('max', 'Max', '\\max_{⟦x \\in S⟧} ⟦f(x)⟧'),
  entry('min', 'Min', '\\min_{⟦x \\in S⟧} ⟦f(x)⟧'),
  entry('argmax', 'Argmax', '\\arg\\max_{⟦x⟧} ⟦f(x)⟧'),
];

const LINEAR_ALGEBRA: readonly MathTemplate[] = [
  entry('matrix-2', '2×2 matrix', '\\begin{pmatrix} ⟦a⟧ & ⟦b⟧ \\\\ ⟦c⟧ & ⟦d⟧ \\end{pmatrix}'),
  entry(
    'matrix-3',
    '3×3 matrix',
    '\\begin{pmatrix} ⟦a⟧ & ⟦b⟧ & ⟦c⟧ \\\\ ⟦d⟧ & ⟦e⟧ & ⟦f⟧ \\\\ ⟦g⟧ & ⟦h⟧ & ⟦i⟧ \\end{pmatrix}',
  ),
  entry(
    'bracket-matrix',
    'Bracket matrix',
    '\\begin{bmatrix} ⟦a⟧ & ⟦b⟧ \\\\ ⟦c⟧ & ⟦d⟧ \\end{bmatrix}',
  ),
  entry('determinant', 'Determinant', '\\begin{vmatrix} ⟦a⟧ & ⟦b⟧ \\\\ ⟦c⟧ & ⟦d⟧ \\end{vmatrix}'),
  entry('column-vector', 'Column vector', '\\begin{pmatrix} ⟦x⟧ \\\\ ⟦y⟧ \\\\ ⟦z⟧ \\end{pmatrix}'),
  entry('vector-arrow', 'Vector arrow', '\\vec{⟦v⟧}'),
  entry('bold-vector', 'Bold vector', '\\mathbf{⟦v⟧}'),
  entry('unit-vector', 'Unit vector', '\\hat{⟦u⟧}'),
  entry('transpose', 'Transpose', '⟦A⟧^{\\top}'),
  entry('inverse', 'Inverse', '⟦A⟧^{-1}'),
  entry('dot-product', 'Dot product', '⟦\\mathbf{u}⟧ \\cdot ⟦\\mathbf{v}⟧'),
  entry('cross-product', 'Cross product', '⟦\\mathbf{u}⟧ \\times ⟦\\mathbf{v}⟧'),
  entry('inner-product', 'Inner product', '\\langle ⟦u⟧, ⟦v⟧ \\rangle'),
  entry('trace', 'Trace', '\\operatorname{tr}(⟦A⟧)'),
  entry('det', 'Determinant function', '\\det(⟦A⟧)'),
];

const RELATIONS: readonly MathTemplate[] = symbols([
  '\\le',
  '\\ge',
  '\\neq',
  '\\approx',
  '\\equiv',
  '\\sim',
  '\\propto',
  '\\pm',
  '\\mp',
  '\\times',
  '\\div',
  '\\cdot',
  '\\circ',
  '\\to',
  '\\mapsto',
  '\\Rightarrow',
  '\\iff',
  '\\infty',
  '\\partial',
  '\\nabla',
]);

const SETS: readonly MathTemplate[] = [
  ...symbols([
    '\\in',
    '\\notin',
    '\\subset',
    '\\subseteq',
    '\\cup',
    '\\cap',
    '\\setminus',
    '\\emptyset',
    '\\forall',
    '\\exists',
    '\\neg',
    '\\land',
    '\\lor',
  ]),
  entry('set-builder', 'Set builder', '\\{ ⟦x⟧ \\mid ⟦P(x)⟧ \\}'),
  ...symbols(['\\mathbb{N}', '\\mathbb{Z}', '\\mathbb{Q}', '\\mathbb{R}', '\\mathbb{C}']),
];

const GREEK: readonly MathTemplate[] = symbols([
  '\\alpha',
  '\\beta',
  '\\gamma',
  '\\delta',
  '\\epsilon',
  '\\varepsilon',
  '\\zeta',
  '\\eta',
  '\\theta',
  '\\lambda',
  '\\mu',
  '\\pi',
  '\\rho',
  '\\sigma',
  '\\tau',
  '\\phi',
  '\\varphi',
  '\\chi',
  '\\psi',
  '\\omega',
  '\\Gamma',
  '\\Delta',
  '\\Theta',
  '\\Lambda',
  '\\Pi',
  '\\Sigma',
  '\\Phi',
  '\\Omega',
]);

const FUNCTIONS: readonly MathTemplate[] = [
  entry('sin', 'Sine', '\\sin(⟦x⟧)'),
  entry('cos', 'Cosine', '\\cos(⟦x⟧)'),
  entry('tan', 'Tangent', '\\tan(⟦x⟧)'),
  entry('arcsin', 'Arcsine', '\\arcsin(⟦x⟧)'),
  entry('sinh', 'Hyperbolic sine', '\\sinh(⟦x⟧)'),
  entry('ln', 'Natural log', '\\ln(⟦x⟧)'),
  entry('log', 'Logarithm', '\\log_{⟦b⟧}(⟦x⟧)'),
  entry('exp-power', 'Exponential', 'e^{⟦x⟧}'),
  entry('exp', 'Exp', '\\exp(⟦x⟧)'),
  entry(
    'piecewise',
    'Piecewise',
    '⟦f(x)⟧ = \\begin{cases} ⟦a⟧ & ⟦x \\ge 0⟧ \\\\ ⟦b⟧ & ⟦x < 0⟧ \\end{cases}',
    true,
  ),
];

const LAYOUT: readonly MathTemplate[] = [
  entry(
    'aligned',
    'Aligned equations',
    '\\begin{aligned} ⟦a⟧ &= ⟦b⟧ \\\\ ⟦c⟧ &= ⟦d⟧ \\end{aligned}',
    true,
  ),
  entry('bar', 'Bar', '\\bar{⟦x⟧}'),
  entry('overline', 'Overline', '\\overline{⟦AB⟧}'),
  entry('tilde', 'Tilde', '\\tilde{⟦x⟧}'),
  entry('underbrace', 'Underbrace', '\\underbrace{⟦x⟧}_{⟦\\text{label}⟧}'),
  entry('overbrace', 'Overbrace', '\\overbrace{⟦x⟧}^{⟦\\text{label}⟧}'),
  entry('boxed', 'Boxed', '\\boxed{⟦x⟧}'),
];

const PROBABILITY: readonly MathTemplate[] = [
  entry('probability', 'Probability', 'P(⟦A⟧)'),
  entry('conditional', 'Conditional probability', 'P(⟦A⟧ \\mid ⟦B⟧)'),
  entry('expectation', 'Expectation', '\\mathbb{E}[⟦X⟧]'),
  entry('variance', 'Variance', '\\operatorname{Var}(⟦X⟧)'),
  entry('covariance', 'Covariance', '\\operatorname{Cov}(⟦X⟧, ⟦Y⟧)'),
  entry('normal', 'Normal distribution', '⟦X⟧ \\sim \\mathcal{N}(⟦\\mu⟧, ⟦\\sigma^2⟧)'),
  entry('sample-mean', 'Sample mean', '\\bar{⟦x⟧}'),
  entry('independence', 'Independence', '⟦A⟧ \\perp ⟦B⟧'),
];

export function findMathTemplate(id: string): MathTemplate | undefined {
  for (const group of MATH_TEMPLATE_GROUPS) {
    const found = group.templates.find((template) => template.id === id);
    if (found !== undefined) return found;
  }
  return undefined;
}

export const MATH_TEMPLATE_GROUPS: readonly MathTemplateGroup[] = [
  { id: 'basics', label: 'Basics', icon: '\\frac{a}{b}', templates: BASICS },
  { id: 'calculus', label: 'Calculus', icon: '\\int', templates: CALCULUS },
  { id: 'sums', label: 'Sums and products', icon: '\\sum', templates: SUMS },
  { id: 'linear-algebra', label: 'Linear algebra', icon: '\\vec{v}', templates: LINEAR_ALGEBRA },
  { id: 'relations', label: 'Relations and operators', icon: '\\le', templates: RELATIONS },
  { id: 'sets', label: 'Sets and logic', icon: '\\in', templates: SETS },
  { id: 'greek', label: 'Greek', icon: '\\alpha', templates: GREEK },
  { id: 'functions', label: 'Functions', icon: 'f(x)', templates: FUNCTIONS },
  { id: 'layout', label: 'Layout and accents', icon: '\\overline{x}', templates: LAYOUT },
  { id: 'probability', label: 'Probability', icon: 'P', templates: PROBABILITY },
];

interface SlotMatch {
  defaultText: string;
  start: number;
  end: number;
}

/**
 * Expands a template for insertion at the caret.
 * In text, display templates are wrapped in `$$` and the rest in `$`.
 * Inside math the body is inserted bare. A non-empty selection replaces the
 * first slot, and the next slot or the end of the insertion is selected.
 * A trailing space keeps a control word from merging, and keeps a closing
 * `$` from being ignored when the next character is a digit.
 */
export function expandTemplate(
  template: MathTemplate,
  options: {
    context: 'text' | MathDisplayMode;
    selection: string;
    after: string | undefined;
  },
): TemplateExpansion {
  const slots = readSlots(template.body);
  const replaceFirst = options.selection.length > 0 && slots.length > 0;
  let text = '';
  let cursor = 0;
  let selectStart = 0;
  let selectEnd = 0;
  let placed = false;
  for (let index = 0; index < slots.length; index += 1) {
    const slot = slots[index];
    if (slot === undefined) continue;
    text += template.body.slice(cursor, slot.start);
    const value = replaceFirst && index === 0 ? options.selection : slot.defaultText;
    const selectThis = replaceFirst ? index === 1 : index === 0;
    if (selectThis) {
      selectStart = text.length;
      selectEnd = selectStart + value.length;
      placed = true;
    }
    text += value;
    cursor = slot.end;
  }
  text += template.body.slice(cursor);
  if (options.context === 'text') {
    const fence = template.display ? '$$' : '$';
    text = `${fence}${text}${fence}`;
    selectStart += fence.length;
    selectEnd += fence.length;
  }
  if (!placed) {
    selectStart = text.length;
    selectEnd = text.length;
  }
  if (needsTrailingSpace(text, options.after)) {
    text += ' ';
    if (!placed) {
      selectStart = text.length;
      selectEnd = text.length;
    }
  }
  return { text, selectStart, selectEnd };
}

function readSlots(body: string): SlotMatch[] {
  const slots: SlotMatch[] = [];
  const pattern = new RegExp(SLOT.source, SLOT.flags);
  for (const match of body.matchAll(pattern)) {
    const token = match[0];
    const defaultText = match[1];
    if (defaultText === undefined || token.length === 0) continue;
    const start = match.index;
    slots.push({ defaultText, start, end: start + token.length });
  }
  return slots;
}

function needsTrailingSpace(text: string, after: string | undefined): boolean {
  if (endsWithControlWord(text)) return true;
  const next = after?.[0];
  return text.endsWith('$') && next !== undefined && next >= '0' && next <= '9';
}

function endsWithControlWord(text: string): boolean {
  let index = text.length - 1;
  if (!isAsciiLetter(text[index] ?? '')) return false;
  while (index >= 0 && isAsciiLetter(text[index] ?? '')) index -= 1;
  return text[index] === '\\';
}

function isAsciiLetter(char: string): boolean {
  return (char >= 'A' && char <= 'Z') || (char >= 'a' && char <= 'z');
}
