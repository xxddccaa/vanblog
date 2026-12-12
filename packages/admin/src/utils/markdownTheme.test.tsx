import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { compileStyleConfig, STYLE_PRESETS } from '@vanblog/style-engine';
// @ts-expect-error Vite ?inline asset import compiled for real stylesheet cascade verification.
import githubMarkdownCss from '../style/github-markdown.css?inline';
// @ts-expect-error Vite ?inline asset import compiled for real stylesheet cascade verification.
import editorLessCss from '../components/Editor/index.less?inline';
// @ts-expect-error Vite ?inline asset import compiled for real stylesheet cascade verification.
import documentViewerLessCss from '../components/DocumentViewer/index.less?inline';
import { buildAdminMarkdownTokenCss, useAdminMarkdownTheme } from './markdownTheme';

function Harness({
  config,
  mode,
}: {
  config?: Parameters<typeof useAdminMarkdownTheme>[0];
  mode: 'light' | 'dark';
}) {
  useAdminMarkdownTheme(config);
  return (
    <div>
      <div className={`document-viewer ${mode}`}>
        <div className="bytemd-viewer">
          <div className="markdown-body" data-testid="doc-viewer-md">
            <a href="#top" data-testid="doc-viewer-link">
              link
            </a>
            <p>viewer text</p>
          </div>
        </div>
      </div>
      <div className={mode}>
        <div className="editor-wrapper">
          <div className="bytemd">
            <div className="bytemd-preview" data-testid="bytemd-preview">
              <div className="markdown-body" data-testid="bytemd-md">
                <a href="#top" data-testid="bytemd-link">
                  link
                </a>
                <p>editor preview text</p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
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

function resolveCssValue(el: HTMLElement, valueOrVarName: string): string {
  const styles = window.getComputedStyle(el);
  let current = valueOrVarName.startsWith('--')
    ? styles.getPropertyValue(valueOrVarName).trim()
    : valueOrVarName.trim();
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
    current = next || fallback;
  }

  return normalizeHexOrRgb(current);
}

afterEach(() => {
  cleanup();
  document.documentElement.className = '';
  document.head.innerHTML = '';
});

describe('admin markdownTheme style-engine bridge', () => {
  it('bridges DocumentViewer and Bytemd preview vars from compiled style tokens', () => {
    const geekPreset = STYLE_PRESETS.find((item) => item.id === 'geek-terminal')!;
    const compiled = compileStyleConfig(geekPreset.config);
    const css = buildAdminMarkdownTokenCss(compiled);

    expect(css).toContain('.document-viewer.light');
    expect(css).toContain('.document-viewer.dark');
    expect(css).toContain('.document-viewer .markdown-body');
    expect(css).toContain('.document-viewer.dark .markdown-body');
    expect(css).toContain('.bytemd-preview .markdown-body');
    expect(css).toContain('--color-fg-default: var(--vb-color-ink) !important;');
    expect(css).toContain('--color-canvas-default: var(--vb-color-surface) !important;');
    expect(css).toContain('--vb-md-code-panel-bg: var(--vb-color-code-bg);');
    expect(css).toContain('--vb-md-code-added-text: #86efac;');
    expect(css).toContain('font-family: var(--vb-font-body) !important;');
    expect(css).toContain(compiled.darkVars['--vb-color-accent']);
    expect(css).toContain(compiled.surfaceVars['--vb-font-body']);
  });

  it('wins real CSS and LESS cascade across both light and dark modes in DocumentViewer and Bytemd', () => {
    for (const cssText of [githubMarkdownCss, editorLessCss, documentViewerLessCss]) {
      const el = document.createElement('style');
      el.textContent = cssText;
      document.head.appendChild(el);
    }

    const nordicPreset = STYLE_PRESETS.find((item) => item.id === 'nordic-citron')!;
    const geekPreset = STYLE_PRESETS.find((item) => item.id === 'geek-terminal')!;
    const compiledNordic = compileStyleConfig(nordicPreset.config);
    const compiledGeek = compileStyleConfig(geekPreset.config);

    const view = render(<Harness mode="light" config={{ styleConfig: nordicPreset.config }} />);

    const lightBytemdMd = view.getByTestId('bytemd-md');
    const lightViewerMd = view.getByTestId('doc-viewer-md');
    expect(resolveCssValue(lightBytemdMd, '--color-accent-fg')).toBe(
      compiledNordic.lightTokens.accent,
    );
    expect(resolveCssValue(lightViewerMd, '--color-fg-default')).toBe(
      compiledNordic.lightTokens.ink,
    );
    const normalizeFontList = (fontList: string) => fontList.toLowerCase().replace(/,\s+/g, ',');
    expect(
      normalizeFontList(
        resolveCssValue(lightBytemdMd, window.getComputedStyle(lightBytemdMd).fontFamily),
      ),
    ).toBe(normalizeFontList(compiledNordic.surfaceVars['--vb-font-body']));

    document.documentElement.classList.add('dark');
    view.rerender(<Harness mode="dark" config={{ styleConfig: geekPreset.config }} />);

    const darkBytemdPreview = view.getByTestId('bytemd-preview');
    const darkBytemdMd = view.getByTestId('bytemd-md');
    const darkViewerMd = view.getByTestId('doc-viewer-md');

    expect(resolveCssValue(darkBytemdMd, window.getComputedStyle(darkBytemdMd).color)).toBe(
      compiledGeek.darkTokens.ink,
    );
    expect(resolveCssValue(darkViewerMd, window.getComputedStyle(darkViewerMd).color)).toBe(
      compiledGeek.darkTokens.ink,
    );
    expect(resolveCssValue(darkBytemdMd, '--color-fg-default')).toBe(compiledGeek.darkTokens.ink);
    expect(resolveCssValue(darkViewerMd, '--color-fg-default')).toBe(compiledGeek.darkTokens.ink);
    expect(resolveCssValue(darkBytemdMd, '--color-canvas-default')).toBe(
      compiledGeek.darkTokens.surface,
    );
    expect(resolveCssValue(darkViewerMd, '--color-canvas-default')).toBe(
      compiledGeek.darkTokens.surface,
    );
    expect(resolveCssValue(darkBytemdMd, '--color-accent-fg')).toBe(compiledGeek.darkTokens.accent);
    expect(
      resolveCssValue(darkBytemdPreview, window.getComputedStyle(darkBytemdPreview).backgroundColor),
    ).toBe(compiledGeek.darkTokens.surface);
  });
});
