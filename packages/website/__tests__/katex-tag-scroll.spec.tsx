// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import postcss from 'postcss';
import { afterEach, describe, expect, it } from 'vitest';
import { renderMarkdownToHtml } from '../utils/renderMarkdown';

const KATEX_LONG_TAGGED = `\\[ ${Array.from({ length: 28 }, (_, i) => `x_{${i + 1}}`).join(
  ' + ',
)} \\tag{12} \\]`;
const KATEX_SHORT_TAGGED = '\\[ x = 1 \\tag{12} \\]';
const KATEX_SHORT_ALIGN_TAGGED =
  '\\[ \\begin{aligned} a &= b \\\\ c &= d \\end{aligned} \\tag{12} \\]';
const KATEX_SHORT_PLAIN = '\\[ E = mc^2 \\]';

function renderMath(markdown: string): HTMLElement {
  const inner = renderMarkdownToHtml(markdown);
  const wrapper = document.createElement('div');
  wrapper.className = 'markdown-body';
  wrapper.innerHTML = inner;
  return wrapper;
}

function loadMathStyles() {
  const katexCss = fs.readFileSync(
    path.resolve(__dirname, '../node_modules/katex/dist/katex.min.css'),
    'utf8',
  );
  const tokensCss = fs.readFileSync(
    path.resolve(__dirname, '../styles/markdown-tokens.css'),
    'utf8',
  );
  const style = document.createElement('style');
  style.setAttribute('data-katex-style', 'true');
  style.textContent = `${katexCss}\n${tokensCss}`;
  document.head.appendChild(style);
}

describe('KaTeX display formula tag scrolling layout', () => {
  afterEach(() => {
    document.head.querySelectorAll('style[data-katex-style="true"]').forEach((el) => el.remove());
  });

  it('reserves symmetric horizontal space for the absolute tag and keeps untagged formulas untouched', () => {
    loadMathStyles();

    const longTagged = renderMath(KATEX_LONG_TAGGED);
    const shortTagged = renderMath(KATEX_SHORT_TAGGED);
    const shortAlignTagged = renderMath(KATEX_SHORT_ALIGN_TAGGED);
    const shortPlain = renderMath(KATEX_SHORT_PLAIN);
    document.body.append(longTagged, shortTagged, shortAlignTagged, shortPlain);

    try {
      for (const tagged of [longTagged, shortTagged, shortAlignTagged]) {
        const display = tagged.querySelector<HTMLElement>('.katex-display')!;
        const htmlPart = tagged.querySelector<HTMLElement>('.katex-html')!;
        const tag = tagged.querySelector<HTMLElement>('.katex-tag')!;
        expect(display).not.toBeNull();
        expect(htmlPart).not.toBeNull();
        expect(tag).not.toBeNull();

        const displayStyle = getComputedStyle(display);
        expect(displayStyle.overflowX).toBe('auto');
        expect(displayStyle.maxWidth).toBe('100%');
        expect(displayStyle.textAlign).toBe('center');

        const htmlStyle = getComputedStyle(htmlPart);
        expect(htmlStyle.display).toBe('block');
        expect(htmlStyle.boxSizing).toBe('border-box');
        expect(htmlStyle.width).toBe('max-content');
        expect(htmlStyle.minWidth).toBe('100%');
        expect(htmlStyle.paddingLeft).toBe(htmlStyle.paddingRight);
        expect(parseFloat(htmlStyle.paddingLeft)).toBeGreaterThan(0);

        const tagStyle = getComputedStyle(tag);
        expect(tagStyle.position).toBe('absolute');
        expect(tagStyle.right).toBe('0px');
        expect(tagStyle.display).not.toBe('table-cell');

        const children = Array.from(htmlPart.children);
        const lastBaseIndex = children.reduce(
          (last, child, index) => (child.classList.contains('katex-base') ? index : last),
          -1,
        );
        expect(lastBaseIndex).toBeGreaterThanOrEqual(0);
        expect(children.indexOf(tag)).toBeGreaterThan(lastBaseIndex);
        expect(children[children.length - 1]).toBe(tag);
      }

      const plainDisplay = shortPlain.querySelector<HTMLElement>('.katex-display')!;
      const plainHtml = shortPlain.querySelector<HTMLElement>('.katex-html')!;
      expect(plainDisplay).not.toBeNull();
      expect(shortPlain.querySelector('.katex-tag')).toBeNull();
      expect(getComputedStyle(plainHtml).display).toBe('block');
      expect(getComputedStyle(plainHtml).width).not.toBe('max-content');
      expect(plainHtml.style.paddingLeft).toBe('');
      expect(getComputedStyle(plainDisplay).display).toBe('block');
      expect(getComputedStyle(plainDisplay).textAlign).toBe('center');
      expect(getComputedStyle(plainDisplay).overflowX).toBe('auto');
    } finally {
      longTagged.remove();
      shortTagged.remove();
      shortAlignTagged.remove();
      shortPlain.remove();
    }
  });

  it('keeps KaTeX native absolute tag positioning and balances side padding for centering', () => {
    const css = fs.readFileSync(path.resolve(__dirname, '../styles/markdown-tokens.css'), 'utf8');
    const root = postcss.parse(css);
    const htmlRules: postcss.Rule[] = [];
    const tagOverrides: postcss.Rule[] = [];
    root.walkRules((rule) => {
      if (
        rule.selector === '.markdown-body .katex-display > .katex > .katex-html:has(> .katex-tag)'
      ) {
        htmlRules.push(rule);
      }
      if (rule.selector.trim().endsWith('.katex-tag')) {
        tagOverrides.push(rule);
      }
    });

    expect(htmlRules).toHaveLength(1);
    expect(tagOverrides).toHaveLength(0);
    const declarations = htmlRules[0].nodes
      .filter((node): node is postcss.Declaration => node.type === 'decl')
      .map((decl) => `${decl.prop}: ${decl.value}`);
    expect(declarations).toContain('box-sizing: border-box');
    expect(declarations).toContain('width: max-content');
    expect(declarations).toContain('min-width: 100%');
    expect(declarations).toContain('padding-left: 3em');
    expect(declarations).toContain('padding-right: 3em');
    expect(declarations.some((line) => line.startsWith('display:'))).toBe(false);
  });
});
