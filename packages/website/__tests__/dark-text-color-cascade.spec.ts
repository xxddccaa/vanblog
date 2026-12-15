// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import {
  DARK_PALETTES,
  DEFAULT_STYLE_CONFIG,
  compileStyleConfig,
} from '@vanblog/style-engine';
import postcss from 'postcss';
import { afterEach, describe, expect, it } from 'vitest';

const read = (relativePath: string) => readFileSync(new URL(relativePath, import.meta.url), 'utf8');

function compileGlobalsCssForJsdom(rawGlobalsCss: string): string {
  const root = postcss.parse(rawGlobalsCss);
  root.walkAtRules((atRule) => {
    if (atRule.name === 'tailwind') {
      atRule.remove();
      return;
    }
    if (atRule.name === 'layer') {
      atRule.replaceWith(atRule.nodes ?? []);
    }
  });
  return `${root.toString()}\n.text-vb-ink { color: var(--vb-color-ink); }\n.text-vb-ink-secondary { color: var(--vb-color-ink-secondary); }`;
}

function normalizeHexOrRgb(raw: string): string {
  const value = raw.trim().toLowerCase();
  const rgbMatch = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*1\s*)?\)$/.exec(value);
  if (rgbMatch) {
    const toHex = (n: string) => Number(n).toString(16).padStart(2, '0');
    return `#${toHex(rgbMatch[1])}${toHex(rgbMatch[2])}${toHex(rgbMatch[3])}`;
  }
  return value;
}

function resolveComputedColor(el: HTMLElement): string {
  const resolveVars = (node: HTMLElement, initial: string): string => {
    const styles = window.getComputedStyle(node);
    let current = initial.trim();
    const seen = new Set<string>();

    while (current.startsWith('var(')) {
      const inner = current.slice(4, -1);
      const commaIdx = inner.indexOf(',');
      const propName = (commaIdx === -1 ? inner : inner.slice(0, commaIdx)).trim();
      const fallback = commaIdx === -1 ? '' : inner.slice(commaIdx + 1).trim();
      if (seen.has(propName)) {
        break;
      }
      seen.add(propName);
      const next = styles.getPropertyValue(propName).trim();
      current = next && next !== 'initial' ? next : fallback;
    }

    return current;
  };

  let node: HTMLElement | null = el;
  while (node) {
    const candidate = resolveVars(node, window.getComputedStyle(node).color);
    if (candidate && candidate !== 'inherit') {
      return normalizeHexOrRgb(candidate);
    }
    node = node.parentElement;
  }

  return '';
}

function appendStyle(cssText: string) {
  const el = document.createElement('style');
  el.textContent = cssText;
  document.head.appendChild(el);
}

describe('dark mode full-article pure white cascade', () => {
  afterEach(() => {
    document.head.replaceChildren();
    document.body.replaceChildren();
    document.documentElement.className = '';
    delete document.documentElement.dataset.theme;
  });

  it('keeps full-article prose pure #ffffff across all 16 dark palettes while keeping embedded excerpts soft', () => {
    const globalsCss = compileGlobalsCssForJsdom(read('../styles/globals.css'));
    const githubMarkdownCss = read('../styles/github-markdown.css');
    const codeDarkCss = read('../styles/code-dark.css');
    const markdownRuntimeCss = read('../styles/markdown-runtime.css');
    const markdownTokensCss = read('../styles/markdown-tokens.css');

    for (const palette of DARK_PALETTES) {
      document.head.replaceChildren();
      document.body.replaceChildren();
      document.documentElement.className = 'dark';
      document.documentElement.dataset.theme = 'dark';

      const compiled = compileStyleConfig({
        ...DEFAULT_STYLE_CONFIG,
        presetId: 'custom',
        defaultMode: 'dark',
        darkPaletteId: palette.id,
      });

      appendStyle(compiled.cssText);
      appendStyle(globalsCss);
      appendStyle(githubMarkdownCss);
      appendStyle(codeDarkCss);
      appendStyle(markdownRuntimeCss);
      appendStyle(markdownTokensCss);

      document.body.innerHTML = `
        <article class="post-card vb-surface-card">
          <h1 class="vb-article-title text-vb-ink" data-testid="article-title">Article Title</h1>
          <div class="vanblog-prose">
            <div id="write" class="markdown-body" data-testid="article-md">
              <h2 data-testid="article-h2">Heading 2</h2>
              <p data-testid="article-p">Body prose <strong data-testid="article-strong">bold text</strong></p>
              <ul><li data-testid="article-li">List item</li></ul>
              <table><tbody><tr><td data-testid="article-td">Table cell</td></tr></tbody></table>
            </div>
          </div>
        </article>
        <article class="post-card vb-surface-card">
          <div id="write" class="markdown-body vb-embedded-markdown" data-testid="excerpt-md">
            <p data-testid="excerpt-p">Homepage summary excerpt</p>
          </div>
        </article>
      `;

      const titleEl = document.querySelector<HTMLElement>('[data-testid="article-title"]')!;
      const mdEl = document.querySelector<HTMLElement>('[data-testid="article-md"]')!;
      const h2El = document.querySelector<HTMLElement>('[data-testid="article-h2"]')!;
      const pEl = document.querySelector<HTMLElement>('[data-testid="article-p"]')!;
      const strongEl = document.querySelector<HTMLElement>('[data-testid="article-strong"]')!;
      const liEl = document.querySelector<HTMLElement>('[data-testid="article-li"]')!;
      const tdEl = document.querySelector<HTMLElement>('[data-testid="article-td"]')!;
      const excerptMdEl = document.querySelector<HTMLElement>('[data-testid="excerpt-md"]')!;
      const excerptPEl = document.querySelector<HTMLElement>('[data-testid="excerpt-p"]')!;

      expect(resolveComputedColor(titleEl), `${palette.id} article title`).toBe('#ffffff');
      expect(resolveComputedColor(mdEl), `${palette.id} markdown body`).toBe('#ffffff');
      expect(resolveComputedColor(pEl), `${palette.id} paragraph`).toBe('#ffffff');
      expect(resolveComputedColor(liEl), `${palette.id} list item`).toBe('#ffffff');
      expect(resolveComputedColor(tdEl), `${palette.id} table cell`).toBe('#ffffff');

      expect(resolveComputedColor(excerptMdEl), `${palette.id} embedded excerpt`).toBe(
        palette.tokens.inkSecondary,
      );
      expect(resolveComputedColor(excerptPEl), `${palette.id} embedded paragraph`).toBe(
        palette.tokens.inkSecondary,
      );

      if (palette.id === 'obsidian-prism') {
        expect(resolveComputedColor(h2El)).toBe('#8bb3ff');
        expect(resolveComputedColor(strongEl)).toBe('#f2cc60');
      } else {
        expect(resolveComputedColor(h2El)).toBe('#ffffff');
        expect(resolveComputedColor(strongEl)).toBe('#ffffff');
      }
    }
  });
});
