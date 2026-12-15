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
  it('gives the markdown body its own 16px size instead of the 14px mobile wrapper', () => {
    const sizes: string[] = [];
    postcss.parse(read('../styles/markdown-tokens.css')).walkRules(/\.markdown-body/, (rule) => {
      if (!rule.selectors.some((selector) => selector === '.markdown-body')) return;
      rule.walkDecls('font-size', (declaration) => {
        sizes.push(declaration.value);
      });
    });
    expect(sizes).toEqual(['16px']);
  });

  it('keeps headings on the compact 28/24/20/18/16px scale and body >= 16px', () => {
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
      h1: '1.75em',
      h2: '1.5em',
      h3: '1.25em',
      h4: '1.125em',
      h5: '1em',
      h6: '1em',
    });
    for (const size of bodySizes) {
      expect(size).toBeGreaterThanOrEqual(16);
    }
    expect(toPx(headingSizes.h1)).toBeLessThanOrEqual(28.8);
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

  it('compiles all 30 built-in style-engine palettes cleanly with passing contrast audits', () => {
    expect(BUILT_IN_PALETTES).toHaveLength(30);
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
});
