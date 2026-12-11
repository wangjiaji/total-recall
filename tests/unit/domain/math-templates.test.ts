// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { splitMathSegments } from '../../../src/domain/math-segments.ts';
import {
  MATH_TEMPLATE_GROUPS,
  expandTemplate,
  type MathTemplate,
} from '../../../src/domain/math-templates.ts';
import { renderMathInto } from '../../../src/render/render-math.ts';

const SLOT = /⟦([^⟦⟧]*)⟧/gu;

function bareBody(body: string): string {
  return body.replace(SLOT, '$1');
}

function slotProblems(body: string): string[] {
  const problems: string[] = [];
  let openAt = -1;
  for (let index = 0; index < body.length; index += 1) {
    const char = body[index];
    if (char === '⟦') {
      if (openAt !== -1) problems.push('nested');
      openAt = index;
      continue;
    }
    if (char !== '⟧') continue;
    if (openAt === -1) {
      problems.push('unbalanced');
      continue;
    }
    if (index === openAt + 1) problems.push('empty');
    openAt = -1;
  }
  if (openAt !== -1) problems.push('unbalanced');
  return problems;
}

function byId(id: string): MathTemplate {
  const template = MATH_TEMPLATE_GROUPS.flatMap((group) => group.templates).find(
    (entry) => entry.id === id,
  );
  if (template === undefined) throw new Error(`missing template ${id}`);
  return template;
}

describe('math template catalog', () => {
  it('gives every template one rendered math segment in a text context', () => {
    const ids = new Set<string>();
    expect(MATH_TEMPLATE_GROUPS).toHaveLength(10);
    for (const group of MATH_TEMPLATE_GROUPS) {
      expect(group.templates.length).toBeGreaterThan(0);
      for (const template of group.templates) {
        expect(ids.has(template.id), template.id).toBe(false);
        ids.add(template.id);
        expect(template.body, template.id).not.toMatch(/[\n\r]/u);
        expect(slotProblems(template.body), template.id).toEqual([]);
        const bare = bareBody(template.body);
        const expanded = expandTemplate(template, {
          context: 'text',
          selection: '',
          after: undefined,
        });
        const math = splitMathSegments(expanded.text.trimEnd(), { singleDollar: true }).filter(
          (segment) => segment.kind === 'math',
        );
        expect(math, template.id).toHaveLength(1);
        expect(math[0], template.id).toMatchObject({
          body: bare,
          displayMode: template.display ? 'block' : 'inline',
        });
        const host = document.createElement('div');
        renderMathInto(host, {
          source: bare,
          tex: bare,
          displayMode: template.display ? 'block' : 'inline',
        });
        expect(
          host.querySelector('[data-math-state="unrendered"]'),
          `${template.id}: ${bare}`,
        ).toBeNull();
      }
    }
  });
});

describe('expandTemplate', () => {
  it('wraps a text context and leaves an open math context bare', () => {
    const fraction = byId('fraction');
    expect(
      expandTemplate(fraction, { context: 'text', selection: '', after: undefined }).text,
    ).toBe('$\\frac{a}{b}$');
    expect(
      expandTemplate(fraction, { context: 'inline', selection: '', after: undefined }).text,
    ).toBe('\\frac{a}{b}');
    expect(
      expandTemplate(fraction, { context: 'block', selection: '', after: undefined }).text,
    ).toBe('\\frac{a}{b}');
  });

  it('wraps display templates in double dollars only in a text context', () => {
    const aligned = byId('aligned');
    const text = expandTemplate(aligned, { context: 'text', selection: '', after: undefined }).text;
    expect(text.startsWith('$$')).toBe(true);
    expect(text.endsWith('$$')).toBe(true);
    const inside = expandTemplate(aligned, {
      context: 'block',
      selection: '',
      after: undefined,
    }).text;
    expect(inside.startsWith('\\begin{aligned}')).toBe(true);
    const piecewise = expandTemplate(byId('piecewise'), {
      context: 'text',
      selection: '',
      after: undefined,
    });
    expect(piecewise.text.startsWith('$$')).toBe(true);
    expect(piecewise.text.endsWith('$$')).toBe(true);
    const selected = expandTemplate(aligned, { context: 'text', selection: 'z', after: undefined });
    expect(selected.text.slice(selected.selectStart, selected.selectEnd)).toBe('b');
    expect(selected.selectStart).toBeGreaterThan(2);
  });

  it('puts a selection in the first slot and selects the next slot', () => {
    const fraction = byId('fraction');
    const expanded = expandTemplate(fraction, {
      context: 'inline',
      selection: 'n',
      after: undefined,
    });
    expect(expanded.text).toBe('\\frac{n}{b}');
    expect(expanded.text.slice(expanded.selectStart, expanded.selectEnd)).toBe('b');
  });

  it('selects the end of the insertion when a selection fills the only slot', () => {
    const root = byId('square-root');
    const expanded = expandTemplate(root, { context: 'text', selection: 'y', after: undefined });
    expect(expanded.text).toBe('$\\sqrt{y}$');
    expect(expanded.selectStart).toBe(expanded.text.length);
    expect(expanded.selectEnd).toBe(expanded.text.length);
  });

  it('selects the first slot when nothing is selected', () => {
    const fraction = byId('fraction');
    const expanded = expandTemplate(fraction, { context: 'text', selection: '', after: undefined });
    expect(expanded.text.slice(expanded.selectStart, expanded.selectEnd)).toBe('a');
  });

  it('appends a space after a control word and after a closing dollar before a digit', () => {
    const le = byId('le');
    expect(expandTemplate(le, { context: 'inline', selection: '', after: 'x' }).text).toBe('\\le ');
    expect(expandTemplate(le, { context: 'text', selection: '', after: 'x' }).text).toBe('$\\le$');
    const infinity = byId('infty');
    expect(
      expandTemplate(infinity, { context: 'block', selection: '', after: undefined }).text,
    ).toBe('\\infty ');
    const fraction = byId('fraction');
    expect(expandTemplate(fraction, { context: 'text', selection: '', after: '5' }).text).toBe(
      '$\\frac{a}{b}$ ',
    );
    expect(expandTemplate(fraction, { context: 'inline', selection: '', after: '5' }).text).toBe(
      '\\frac{a}{b}',
    );
  });
});
