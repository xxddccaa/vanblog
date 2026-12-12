// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import postcss from 'postcss';
import { afterEach, describe, expect, it } from 'vitest';

const GLOBALS_CSS = readFileSync(new URL('../styles/globals.css', import.meta.url), 'utf8');

function extractNavbarCascadeCss() {
  const root = postcss.parse(GLOBALS_CSS);
  const baseRules: string[] = [];
  const highContrastRules: string[] = [];
  let hasHtmlScopedContrastSelector = false;
  let hasWebkitBackdropNone = false;

  root.each((node) => {
    if (node.type === 'rule' && node.selector.includes('#nav')) {
      baseRules.push(node.toString());
    }
    if (node.type === 'atrule' && node.name === 'media' && node.params.includes('prefers-contrast: more')) {
      node.each((child) => {
        if (child.type === 'rule') {
          highContrastRules.push(child.toString());
          if (child.selectors.some((sel) => sel === 'html[data-vb-navbar-style] #nav')) {
            hasHtmlScopedContrastSelector = true;
            child.walkDecls('-webkit-backdrop-filter', (decl) => {
              if (decl.value.trim() === 'none') {
                hasWebkitBackdropNone = true;
              }
            });
          }
        }
      });
    }
  });

  return {
    baseCss: baseRules.join('\n'),
    highContrastCss: `${baseRules.join('\n')}\n${highContrastRules.join('\n')}`,
    hasHtmlScopedContrastSelector,
    hasWebkitBackdropNone,
  };
}

describe('navbar accessibility contrast fallback', () => {
  afterEach(() => {
    document.head.innerHTML = '';
    document.body.innerHTML = '';
    document.documentElement.removeAttribute('data-vb-navbar-style');
  });

  it('disables backdrop-filter blur for sticky-blur and minimal navbars under prefers-contrast: more', () => {
    const {
      baseCss,
      highContrastCss,
      hasHtmlScopedContrastSelector,
      hasWebkitBackdropNone,
    } = extractNavbarCascadeCss();
    expect(baseCss).toContain('html[data-vb-navbar-style="sticky-blur"] #nav');
    expect(baseCss).toContain('html[data-vb-navbar-style="minimal"] #nav');
    expect(highContrastCss).not.toContain('prefers-reduced-transparency');
    // jsdom cssstyle omits vendor-prefixed -webkit-backdrop-filter, so verify it via CSS AST alongside backdrop-filter cascade.
    expect(hasHtmlScopedContrastSelector).toBe(true);
    expect(hasWebkitBackdropNone).toBe(true);

    const styleEl = document.createElement('style');
    document.head.appendChild(styleEl);

    const nav = document.createElement('div');
    nav.id = 'nav';
    document.body.appendChild(nav);

    for (const variant of ['sticky-blur', 'minimal'] as const) {
      document.documentElement.setAttribute('data-vb-navbar-style', variant);
      nav.setAttribute('data-vb-navbar-style', variant);

      styleEl.textContent = baseCss;
      const baseStyle = getComputedStyle(nav);
      expect(baseStyle.getPropertyValue('backdrop-filter')).toContain('blur(');

      styleEl.textContent = highContrastCss;
      const contrastStyle = getComputedStyle(nav);
      expect(contrastStyle.getPropertyValue('backdrop-filter')).toBe('none');

      // Also verify when only html carries data-vb-navbar-style.
      nav.removeAttribute('data-vb-navbar-style');
      const htmlOnlyContrastStyle = getComputedStyle(nav);
      expect(htmlOnlyContrastStyle.getPropertyValue('backdrop-filter')).toBe('none');
    }
  });
});
