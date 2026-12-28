// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import postcss from 'postcss';
import { afterEach, describe, expect, it } from 'vitest';
import { renderMarkdownToHtml } from '../utils/renderMarkdown';

const KATEX_LONG_TAGGED = `\\[ ${Array.from({ length: 28 }, (_, i) => `x_{${i + 1}}`).join(' + ')} \\tag{12} \\]`;
const KATEX_SHORT_TAGGED = '\\[ E = mc^2 \\tag{12} \\]';
const KATEX_SHORT_PLAIN = '\\[ E = mc^2 \\]';

function renderMath(markdown: string): HTMLElement {
  const inner = renderMarkdownToHtml(markdown);
  const wrapper = document.createElement('div');
  wrapper.className = 'markdown-body';
  wrapper.innerHTML = inner;
  return wrapper;
}

describe('KaTeX display formula tag scrolling layout', () => {
  afterEach(() => {
    document.head.querySelectorAll('style[data-katex-style="true"]').forEach((el) => el.remove());
  });

  it('keeps tagged formulas in a shared max-content table with an in-flow tag cell and leaves plain formulas untouched', () => {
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

    const longTagged = renderMath(KATEX_LONG_TAGGED);
    const shortTagged = renderMath(KATEX_SHORT_TAGGED);
    const shortPlain = renderMath(KATEX_SHORT_PLAIN);
    document.body.append(longTagged, shortTagged, shortPlain);

    try {
      for (const tagged of [longTagged, shortTagged]) {
        const display = tagged.querySelector<HTMLElement>('.katex-display')!;
        const htmlPart = tagged.querySelector<HTMLElement>('.katex-html')!;
        const tag = tagged.querySelector<HTMLElement>('.katex-tag')!;
        expect(display).not.toBeNull();
        expect(htmlPart).not.toBeNull();
        expect(tag).not.toBeNull();

        const displayStyle = getComputedStyle(display);
        expect(displayStyle.overflowX).toBe('auto');
        expect(displayStyle.maxWidth).toBe('100%');

        const htmlStyle = getComputedStyle(htmlPart);
        expect(htmlStyle.display).toBe('table');
        expect(htmlStyle.width).toBe('max-content');
        expect(htmlStyle.minWidth).toBe('100%');

        const tagStyle = getComputedStyle(tag);
        expect(tagStyle.position).toBe('static');
        expect(tagStyle.display).toBe('table-cell');
        expect(tagStyle.right).toBe('auto');
        expect(tagStyle.paddingLeft).toBe('2em');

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
      expect(getComputedStyle(plainDisplay).display).toBe('block');
      expect(getComputedStyle(plainDisplay).textAlign).toBe('center');
      expect(getComputedStyle(plainDisplay).overflowX).toBe('auto');
    } finally {
      longTagged.remove();
      shortTagged.remove();
      shortPlain.remove();
    }
  });

  it('declares the tag rules with higher specificity than katex base absolute positioning', () => {
    const css = fs.readFileSync(
      path.resolve(__dirname, '../styles/markdown-tokens.css'),
      'utf8',
    );
    const root = postcss.parse(css);
    const tagRules: postcss.Rule[] = [];
    const htmlRules: postcss.Rule[] = [];
    root.walkRules((rule) => {
      if (rule.selector === '.markdown-body .katex-display > .katex > .katex-html > .katex-tag') {
        tagRules.push(rule);
      }
      if (rule.selector === '.markdown-body .katex-display > .katex > .katex-html:has(> .katex-tag)') {
        htmlRules.push(rule);
      }
    });

    expect(tagRules).toHaveLength(1);
    expect(htmlRules).toHaveLength(1);
    expect(tagRules[0].toString()).toContain('position: static');
    expect(tagRules[0].toString()).toContain('display: table-cell');
    expect(htmlRules[0].toString()).toContain('width: max-content');
  });
});
