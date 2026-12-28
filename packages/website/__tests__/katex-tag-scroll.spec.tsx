// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import fs from 'node:fs';
import path from 'node:path';
import postcss from 'postcss';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderMarkdownToHtml } from '../utils/renderMarkdown';
import RenderedMarkdown from '../components/RenderedMarkdown';
import {
  KATEX_TAG_SPACE_VAR,
  enhanceKatexTagSpace,
  syncKatexTagSpace,
} from '../components/Markdown/katexTagSpace';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const KATEX_LONG_WIDE_TAGGED = `\\[ ${Array.from({ length: 28 }, (_, i) => `x_{${i + 1}}`).join(
  ' + ',
)} \\tag{12.34.56} \\]`;
const KATEX_SIX_TERM_TAGGED = `\\[ ${Array.from({ length: 6 }, (_, i) => `x_{${i + 1}}`).join(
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

function mockTagWidth(tag: HTMLElement, width: number) {
  return vi.spyOn(tag, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    left: 0,
    right: width,
    top: 0,
    bottom: 20,
    width,
    height: 20,
    toJSON: () => ({}),
  } as DOMRect);
}

describe('KaTeX display formula tag scrolling layout', () => {
  afterEach(() => {
    document.head.querySelectorAll('style[data-katex-style="true"]').forEach((el) => el.remove());
    document.body.innerHTML = '';
  });

  it('keeps native inline-block centering and absolute tag positioning with symmetric tag-width space', () => {
    loadMathStyles();

    const longTagged = renderMath(KATEX_LONG_WIDE_TAGGED);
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
      expect(shortPlain.querySelector('.katex-tag')).toBeNull();
      expect(getComputedStyle(plainHtml).display).toBe('block');
      expect(getComputedStyle(plainHtml).width).not.toBe('max-content');
      expect(getComputedStyle(plainDisplay).textAlign).toBe('center');
      expect(getComputedStyle(plainDisplay).overflowX).toBe('auto');
    } finally {
      longTagged.remove();
      shortTagged.remove();
      shortAlignTagged.remove();
      shortPlain.remove();
    }
  });

  it('sizes symmetric padding from actual tag width instead of a fixed value', () => {
    const wideTagged = renderMath(KATEX_LONG_WIDE_TAGGED);
    const sixTermTagged = renderMath(KATEX_SIX_TERM_TAGGED);
    const shortPlain = renderMath(KATEX_SHORT_PLAIN);
    document.body.append(wideTagged, sixTermTagged, shortPlain);

    try {
      const wideTag = wideTagged.querySelector<HTMLElement>('.katex-tag')!;
      const wideHtml = wideTagged.querySelector<HTMLElement>('.katex-html')!;
      const sixTag = sixTermTagged.querySelector<HTMLElement>('.katex-tag')!;
      const sixHtml = sixTermTagged.querySelector<HTMLElement>('.katex-html')!;
      const plainHtml = shortPlain.querySelector<HTMLElement>('.katex-html')!;
      wideHtml.style.fontSize = '20px';
      sixHtml.style.fontSize = '20px';

      const wideSpy = mockTagWidth(wideTag, 84);
      const sixSpy = mockTagWidth(sixTag, 32.3);

      try {
        syncKatexTagSpace(document.body);
        expect(wideHtml.style.getPropertyValue(KATEX_TAG_SPACE_VAR)).toBe('94px');
        expect(sixHtml.style.getPropertyValue(KATEX_TAG_SPACE_VAR)).toBe('43px');
        expect(plainHtml.style.getPropertyValue(KATEX_TAG_SPACE_VAR)).toBe('');

        sixSpy.mockRestore();
        const zeroSpy = mockTagWidth(sixTag, 0);
        sixHtml.style.removeProperty(KATEX_TAG_SPACE_VAR);
        syncKatexTagSpace(document.body);
        expect(sixHtml.style.getPropertyValue(KATEX_TAG_SPACE_VAR)).toBe('');
        zeroSpy.mockRestore();
      } finally {
        wideSpy.mockRestore();
        sixSpy.mockRestore();
      }
    } finally {
      wideTagged.remove();
      sixTermTagged.remove();
      shortPlain.remove();
    }
  });

  it('re-syncs on resize via requestAnimationFrame and cancels pending sync after cleanup', async () => {
    const tagged = renderMath(KATEX_SIX_TERM_TAGGED);
    document.body.appendChild(tagged);
    const tag = tagged.querySelector<HTMLElement>('.katex-tag')!;
    const htmlPart = tagged.querySelector<HTMLElement>('.katex-html')!;
    htmlPart.style.fontSize = '20px';
    const spy = mockTagWidth(tag, 30);

    const flushFrame = () =>
      new Promise<void>((resolve) => {
        window.requestAnimationFrame(() => resolve());
      });

    const cleanup = enhanceKatexTagSpace(tagged);
    try {
      expect(htmlPart.style.getPropertyValue(KATEX_TAG_SPACE_VAR)).toBe('40px');

      spy.mockReturnValue({
        x: 0,
        y: 0,
        left: 0,
        right: 60,
        top: 0,
        bottom: 20,
        width: 60,
        height: 20,
        toJSON: () => ({}),
      } as DOMRect);
      window.dispatchEvent(new Event('resize'));
      await flushFrame();
      expect(htmlPart.style.getPropertyValue(KATEX_TAG_SPACE_VAR)).toBe('70px');

      spy.mockReturnValue({
        x: 0,
        y: 0,
        left: 0,
        right: 100,
        top: 0,
        bottom: 20,
        width: 100,
        height: 20,
        toJSON: () => ({}),
      } as DOMRect);
      // Queue a resize sync and clean up before the frame fires.
      window.dispatchEvent(new Event('resize'));
      cleanup();
      await flushFrame();
      expect(htmlPart.style.getPropertyValue(KATEX_TAG_SPACE_VAR)).toBe('70px');
    } finally {
      cleanup();
      spy.mockRestore();
      tagged.remove();
    }
  });

  it('applies measured tag space when mounted through RenderedMarkdown', async () => {
    const rectSpy = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        if (this.classList.contains('katex-tag')) {
          return {
            x: 0,
            y: 0,
            left: 0,
            right: 80,
            top: 0,
            bottom: 20,
            width: 80,
            height: 20,
            toJSON: () => ({}),
          } as DOMRect;
        }
        return {
          x: 0,
          y: 0,
          left: 0,
          right: 326,
          top: 0,
          bottom: 24,
          width: 326,
          height: 24,
          toJSON: () => ({}),
        } as DOMRect;
      });

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root: Root = createRoot(host);
    try {
      await act(async () => {
        root.render(<RenderedMarkdown html={renderMarkdownToHtml(KATEX_LONG_WIDE_TAGGED)} />);
      });
      const htmlPart = host.querySelector<HTMLElement>('.katex-html');
      expect(htmlPart).not.toBeNull();
      const space = parseFloat(htmlPart!.style.getPropertyValue(KATEX_TAG_SPACE_VAR));
      expect(space).toBeGreaterThan(80);
    } finally {
      await act(async () => {
        root.unmount();
      });
      host.remove();
      rectSpy.mockRestore();
    }
  });

  it('declares full tag-side padding with a narrow-phone cap on the opposite side and leaves KaTeX tag rules untouched', () => {
    const css = fs.readFileSync(path.resolve(__dirname, '../styles/markdown-tokens.css'), 'utf8');
    const root = postcss.parse(css);
    const htmlRules: postcss.Rule[] = [];
    const mobileHtmlRules: postcss.Rule[] = [];
    const mobileLeqnoRules: postcss.Rule[] = [];
    const tagOverrides: postcss.Rule[] = [];
    root.walkRules((rule) => {
      const inMobileMedia =
        rule.parent?.type === 'atrule' &&
        rule.parent.name === 'media' &&
        rule.parent.params.includes('max-width: 640px');
      if (
        rule.selector === '.markdown-body .katex-display > .katex > .katex-html:has(> .katex-tag)'
      ) {
        if (inMobileMedia) {
          mobileHtmlRules.push(rule);
        } else {
          htmlRules.push(rule);
        }
      }
      if (
        inMobileMedia &&
        rule.selector ===
          '.markdown-body .katex-display.leqno > .katex > .katex-html:has(> .katex-tag)'
      ) {
        mobileLeqnoRules.push(rule);
      }
      if (rule.selector.trim().endsWith('.katex-tag')) {
        tagOverrides.push(rule);
      }
    });

    expect(htmlRules).toHaveLength(1);
    expect(mobileHtmlRules).toHaveLength(1);
    expect(mobileLeqnoRules).toHaveLength(1);
    expect(tagOverrides).toHaveLength(0);
    const declarations = htmlRules[0].nodes
      .filter((node): node is postcss.Declaration => node.type === 'decl')
      .map((decl) => `${decl.prop}: ${decl.value}`);
    expect(declarations).toContain('box-sizing: border-box');
    expect(declarations).toContain('width: max-content');
    expect(declarations).toContain('min-width: 100%');
    expect(declarations).toContain('padding-left: var(--vb-katex-tag-space, 3em)');
    expect(declarations).toContain('padding-right: var(--vb-katex-tag-space, 3em)');
    expect(declarations.some((line) => line.startsWith('display:'))).toBe(false);

    const mobileDeclarations = mobileHtmlRules[0].nodes
      .filter((node): node is postcss.Declaration => node.type === 'decl')
      .map((decl) => `${decl.prop}: ${decl.value}`);
    expect(mobileDeclarations).toContain('padding-left: min(var(--vb-katex-tag-space, 3em), 8vw)');
    expect(mobileDeclarations).toContain('padding-right: var(--vb-katex-tag-space, 3em)');

    const mobileLeqnoDeclarations = mobileLeqnoRules[0].nodes
      .filter((node): node is postcss.Declaration => node.type === 'decl')
      .map((decl) => `${decl.prop}: ${decl.value}`);
    expect(mobileLeqnoDeclarations).toContain('padding-left: var(--vb-katex-tag-space, 3em)');
    expect(mobileLeqnoDeclarations).toContain(
      'padding-right: min(var(--vb-katex-tag-space, 3em), 8vw)',
    );
  });
});
