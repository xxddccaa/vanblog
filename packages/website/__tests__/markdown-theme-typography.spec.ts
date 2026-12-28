import { readFileSync } from 'node:fs';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';
import {
  BUILT_IN_PALETTES,
  DEFAULT_STYLE_CONFIG,
  compileStyleConfig,
} from '@vanblog/style-engine';

const read = (relativePath: string) => readFileSync(new URL(relativePath, import.meta.url), 'utf8');

const toPx = (value: string) => {
  const match = value.trim().match(/^([\d.]+)(px|em|rem|%)$/);
  if (!match) return Number.NaN;
  const amount = Number(match[1]);
  if (match[2] === 'px') return amount;
  if (match[2] === '%') return (amount / 100) * 16;
  return amount * 16;
};

describe('markdown theme typography', () => {
  it('gives the markdown body its own 16px size instead of the 14px mobile wrapper and preserves subpixel CJK smoothing', () => {
    const sizes: string[] = [];
    const smoothings: string[] = [];
    postcss.parse(read('../styles/markdown-tokens.css')).walkRules(/\.markdown-body/, (rule) => {
      if (!rule.selectors.some((selector) => selector === '.markdown-body')) return;
      rule.walkDecls('font-size', (declaration) => {
        sizes.push(declaration.value);
      });
      rule.walkDecls('-webkit-font-smoothing', (declaration) => {
        smoothings.push(declaration.value);
      });
    });
    expect(sizes).toEqual(['16px']);
    expect(smoothings).toEqual(['subpixel-antialiased']);
    expect(read('../styles/globals.css')).not.toContain('-webkit-font-smoothing: antialiased');
  });

  it('keeps headings on the calibrated em scale and body >= 16px with a comfortable 46rem measure', () => {
    const tokensCss = postcss.parse(read('../styles/markdown-tokens.css'));
    const headingSizes: Record<string, string> = {};
    const bodySizes: number[] = [];

    tokensCss.walkDecls('font-size', (declaration) => {
      const rule = declaration.parent as postcss.Rule;
      for (const selector of rule.selectors) {
        if (selector.startsWith('.markdown-body h') && selector.length === '.markdown-body h1'.length) {
          headingSizes[selector.slice('.markdown-body '.length)] = declaration.value;
        }
        if (/^\.markdown-body\s+(p|li|ul|ol|blockquote)$/.test(selector) || selector === '.markdown-body') {
          bodySizes.push(toPx(declaration.value));
        }
      }
    });

    expect(headingSizes).toEqual({
      h1: '1.333em',
      h2: '1.2em',
      h3: '1.1em',
      h4: '1.033em',
      h5: '1em',
      h6: '0.933em',
    });
    for (const size of bodySizes) {
      expect(size).toBeGreaterThanOrEqual(16);
    }
    expect(toPx(headingSizes.h1)).toBeLessThanOrEqual(28.8);
  });

  it('balances h1-h4 line wraps and keeps embedded excerpt sizes compact', () => {
    const tokensCss = postcss.parse(read('../styles/markdown-tokens.css'));
    for (const level of [1, 2, 3, 4]) {
      let balance = false;
      tokensCss.walkRules((rule) => {
        if (rule.selector === `.markdown-body h${level}`) {
          rule.walkDecls('text-wrap', (decl) => {
            if (decl.value === 'balance') balance = true;
          });
        }
      });
      expect(balance).toBe(true);
    }

    const bodyRule = tokensCss.nodes.find(
      (node): node is postcss.Rule =>
        node.type === 'rule' && node.selector.includes('.markdown-body p') && node.selector.includes('.markdown-body blockquote'),
    );
    expect(bodyRule?.toString()).toContain('max-width: 46rem');

    const globalsCss = postcss.parse(read('../styles/globals.css'));
    const titleRule = globalsCss.nodes.find(
      (node): node is postcss.Rule => node.type === 'rule' && node.selector === '.vb-article-title',
    );
    expect(titleRule?.toString()).toContain('text-wrap: balance');
  });

  it('keeps embedded preview headings compact so they stay smaller than card titles', () => {
    const tokensCss = postcss.parse(read('../styles/markdown-tokens.css'));
    const h1Sizes: number[] = [];
    tokensCss.walkRules((rule) => {
      if (!rule.selectors.some((selector) => selector.includes('.vb-embedded-markdown h1'))) return;
      rule.walkDecls('font-size', (decl) => {
        h1Sizes.push(toPx(decl.value.replace(/\s*!important$/i, '')));
      });
    });

    expect(h1Sizes.length).toBeGreaterThan(0);
    for (const size of h1Sizes) {
      expect(size).toBeLessThanOrEqual(18);
    }
  });

  it('inherits the 14px embedded font size on child blocks inside embedded markdown', () => {
    const tokensCss = postcss.parse(read('../styles/markdown-tokens.css'));
    let embeddedSize: string | undefined;
    let embeddedChildSize: string | undefined;

    tokensCss.walkRules((rule) => {
      if (rule.selector === '#write.vb-embedded-markdown') {
        rule.walkDecls('font-size', (decl) => {
          embeddedSize = decl.value;
        });
      }
      if (rule.selector === '#write.vb-embedded-markdown :is(p, li, ul, ol, blockquote)') {
        rule.walkDecls('font-size', (decl) => {
          embeddedChildSize = decl.value;
        });
      }
    });

    expect(embeddedSize).toBe('14px');
    expect(embeddedChildSize).toBe('inherit');
  });

  it('compiles all 31 built-in style-engine palettes cleanly with passing contrast audits', () => {
    expect(BUILT_IN_PALETTES).toHaveLength(31);
    for (const palette of BUILT_IN_PALETTES) {
      const compiled = compileStyleConfig({
        ...DEFAULT_STYLE_CONFIG,
        presetId: 'custom',
        ...(palette.mode === 'light'
          ? { lightPaletteId: palette.id }
          : { darkPaletteId: palette.id }),
      });
      expect(compiled.contrastAudit.light.pass).toBe(true);
      expect(compiled.contrastAudit.dark.pass).toBe(true);
    }
  });

  it('wires prose semantic color variables without affecting embedded excerpts or heading strong inheritance', () => {
    const cssText = read('../styles/markdown-tokens.css');
    const tokensCss = postcss.parse(cssText);
    const rules = new Map<string, Record<string, string>>();

    tokensCss.walkRules((rule) => {
      const declarations: Record<string, string> = {};
      rule.walkDecls((decl) => {
        declarations[decl.prop] = decl.value;
      });
      for (const selector of rule.selectors) {
        rules.set(selector, { ...(rules.get(selector) ?? {}), ...declarations });
      }
    });

    for (let level = 1; level <= 6; level += 1) {
      expect(rules.get(`.markdown-body h${level}`)?.color).toBe(
        `var(--vb-color-md-heading-${level}, var(--vb-color-ink))`,
      );
    }
    expect(rules.get('.markdown-body')?.color).toBe('var(--vb-color-ink)');
    expect(rules.get('#write.vb-embedded-markdown')?.color).toBe('var(--vb-color-ink-secondary)');
    expect(rules.get('.markdown-body :is(strong, b)')?.color).toBe(
      'var(--vb-md-prose-strong, inherit)',
    );
    expect(rules.get('.markdown-body em')?.color).toBe('var(--vb-md-prose-emphasis, inherit)');
    expect(rules.get('.markdown-body li::marker')?.color).toBe(
      'var(--vb-md-prose-list-marker, currentColor)',
    );
    expect(rules.get('.markdown-body :is(h1, h2, h3, h4, h5, h6, a) :is(strong, b)')?.color).toBe(
      'inherit',
    );
    expect(rules.get('#write.vb-embedded-markdown :is(strong, b)')?.color).toBe('inherit');
    expect(rules.get('.markdown-body.vb-embedded-markdown :is(strong, b)')?.color).toBe('inherit');
    expect(rules.get('#write.vb-embedded-markdown li::marker')?.color).toBe('currentColor');
    expect(rules.get('.markdown-body.vb-embedded-markdown li::marker')?.color).toBe(
      'currentColor',
    );
    expect(rules.get('.markdown-body table th')?.['background-color']).toBe(
      'var(--vb-md-table-th-bg, transparent)',
    );
    expect(rules.get('.markdown-body table th')?.color).toBe(
      'var(--vb-color-md-heading-2, var(--vb-color-ink))',
    );
    expect(rules.get('#write.vb-embedded-markdown table th')?.['background-color']).toBe(
      'transparent',
    );
    expect(rules.get('#write.vb-embedded-markdown table th')?.color).toBe('inherit');
    expect(rules.get('.markdown-body.vb-embedded-markdown table th')?.['background-color']).toBe(
      'transparent',
    );
    expect(rules.get('.markdown-body.vb-embedded-markdown table th')?.color).toBe('inherit');

    // Legacy palettes keep quote inheritance and transparent table headers unchanged.
    const compiledDefault = compileStyleConfig(DEFAULT_STYLE_CONFIG);
    expect(compiledDefault.lightVars['--vb-md-prose-strong']).toBe('initial');
    expect(compiledDefault.lightVars['--vb-md-table-th-bg']).toBe('transparent');
    expect(compiledDefault.darkVars['--vb-md-prose-strong']).toBe('initial');
    expect(compiledDefault.darkVars['--vb-md-table-th-bg']).toBe('transparent');
  });
});
