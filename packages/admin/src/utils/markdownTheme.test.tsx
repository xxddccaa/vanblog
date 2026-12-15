import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ADMIN_STYLE_PRESETS,
  compileAdminStyleConfig,
  compileStyleConfig,
  DEFAULT_ADMIN_STYLE_CONFIG,
  getAdaptiveSyntaxTokens,
  getContrastRatio,
  STYLE_PRESETS,
  type AdminEditorPreviewMode,
  type AdminStyleConfigV1,
} from '@vanblog/style-engine';
// @ts-expect-error Vite ?inline asset import compiled for real stylesheet cascade verification.
import githubMarkdownCss from '../style/github-markdown.css?inline';
// @ts-expect-error Vite ?inline asset import compiled for real stylesheet cascade verification.
import codeLightCss from '../style/code-light.css?inline';
// @ts-expect-error Vite ?inline asset import compiled for real stylesheet cascade verification.
import codeDarkCss from '../style/code-dark.css?inline';
// @ts-expect-error Vite ?inline asset import compiled for real stylesheet cascade verification.
import editorLessCss from '../components/Editor/index.less?inline';
// @ts-expect-error Vite ?inline asset import compiled for real stylesheet cascade verification.
import bytemdCss from 'bytemd/dist/index.css?inline';
// @ts-expect-error Vite ?inline asset import compiled for real stylesheet cascade verification.
import documentViewerLessCss from '../components/DocumentViewer/index.less?inline';
import { buildAdminMarkdownTokenCss, useAdminMarkdownTheme } from './markdownTheme';

function Harness({
  config,
  adminStyleConfig,
  previewModeOverride,
  mode,
}: {
  config?: Parameters<typeof useAdminMarkdownTheme>[0];
  adminStyleConfig?: Partial<AdminStyleConfigV1> | null;
  previewModeOverride?: AdminEditorPreviewMode;
  mode: 'light' | 'dark';
}) {
  useAdminMarkdownTheme(config, adminStyleConfig, previewModeOverride);
  return (
    <div>
      <div className={`document-viewer ${mode}`}>
        <div className="bytemd-viewer">
          <div className="markdown-body" data-testid="doc-viewer-md">
            <h1 data-testid="doc-viewer-h1">h1</h1>
            <h3 data-testid="doc-viewer-h3">h3</h3>
            <a href="#top" data-testid="doc-viewer-link">
              link
            </a>
            <p>
              viewer <strong data-testid="doc-viewer-strong">bold</strong>{' '}
              <em data-testid="doc-viewer-em">italic</em>
            </p>
            <blockquote data-testid="doc-viewer-quote">
              <p>
                <strong data-testid="doc-viewer-quote-strong">qbold</strong>{' '}
                <em data-testid="doc-viewer-quote-em">qem</em>
              </p>
              <ul>
                <li data-testid="doc-viewer-quote-li">qitem</li>
              </ul>
            </blockquote>
            <table>
              <thead>
                <tr>
                  <th data-testid="doc-viewer-th">col</th>
                </tr>
              </thead>
            </table>
          </div>
        </div>
      </div>
      <div className={mode}>
        <div className="editor-wrapper">
          <div className="bytemd">
            <div className="bytemd-editor">
              <div className="CodeMirror" data-testid="bytemd-cm">
                markdown source
                <pre className="CodeMirror-line">
                  <span className="cm-comment" data-testid="bytemd-cm-comment">
                    code fence
                  </span>
                </pre>
              </div>
            </div>
            <div className="bytemd-preview" data-testid="bytemd-preview">
              <div className="markdown-body" data-testid="bytemd-md">
                <a href="#top" data-testid="bytemd-link">
                  link
                </a>
                <p>editor preview text</p>
                <pre>
                  <div className="code-block-wrapper" data-testid="bytemd-code-wrapper">
                    <span className="language-tag" data-testid="bytemd-lang-tag">
                      ts
                    </span>
                    <code className="hljs">
                      <span className="hljs-keyword" data-testid="bytemd-hljs-keyword">
                        const
                      </span>
                    </code>
                  </div>
                </pre>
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
  document.documentElement.style.cssText = '';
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

  it('switches cleanly between follow-admin, writing-paper, and match-site preview modes across CSS cascade', () => {
    for (const cssText of [
      githubMarkdownCss,
      codeLightCss,
      codeDarkCss,
      editorLessCss,
      documentViewerLessCss,
    ]) {
      const el = document.createElement('style');
      el.textContent = cssText;
      document.head.appendChild(el);
    }

    const warmAdminPreset = ADMIN_STYLE_PRESETS.find((item) => item.id === 'warm-paper')!;
    const macosAdminPreset = ADMIN_STYLE_PRESETS.find((item) => item.id === 'macos-studio')!;
    const siteNordic = STYLE_PRESETS.find((item) => item.id === 'nordic-citron')!;
    const compiledWarmAdmin = compileAdminStyleConfig(warmAdminPreset.config);
    const compiledMacosAdmin = compileAdminStyleConfig({
      ...macosAdminPreset.config,
      editor: { previewMode: 'follow-admin', codeTheme: 'github-clean', maxWidthCh: 74 },
    });
    const compiledSiteNordic = compileStyleConfig(siteNordic.config);

    // 1. follow-admin mode uses admin surface & codeTheme (github-clean light background)
    const view = render(
      <Harness
        mode="light"
        config={{ styleConfig: siteNordic.config }}
        adminStyleConfig={compiledMacosAdmin.config}
        previewModeOverride="follow-admin"
      />,
    );

    const preview = view.getByTestId('bytemd-preview');
    const codeWrapper = view.getByTestId('bytemd-code-wrapper');
    const keywordEl = view.getByTestId('bytemd-hljs-keyword');
    const cmEl = view.getByTestId('bytemd-cm');
    const mdBody = view.getByTestId('bytemd-md');
    const docViewerMd = view.getByTestId('doc-viewer-md');
    expect(resolveCssValue(preview, window.getComputedStyle(preview).backgroundColor)).toBe(
      compiledMacosAdmin.editorTheme.light.surface,
    );
    expect(resolveCssValue(codeWrapper, window.getComputedStyle(codeWrapper).backgroundColor)).toBe(
      '#f6f8fa',
    );
    expect(resolveCssValue(keywordEl, window.getComputedStyle(keywordEl).color)).toBe('#cf222e');
    expect(window.getComputedStyle(mdBody).fontSize).toBe(window.getComputedStyle(cmEl).fontSize);
    expect(window.getComputedStyle(mdBody).maxWidth).toBe('none');

    // 2. writing-paper mode applies paper surface & maxWidth measure on DocumentViewer while keeping split preview full-width
    view.rerender(
      <Harness
        mode="light"
        config={{ styleConfig: siteNordic.config }}
        adminStyleConfig={compiledWarmAdmin.config}
        previewModeOverride="writing-paper"
      />,
    );
    expect(resolveCssValue(preview, window.getComputedStyle(preview).backgroundColor)).toBe(
      compiledWarmAdmin.editorTheme.light.writingSurface,
    );
    expect(window.getComputedStyle(docViewerMd).maxWidth).toBe(
      `${compiledWarmAdmin.config.editor.maxWidthCh}ch`,
    );
    expect(window.getComputedStyle(mdBody).maxWidth).toBe('none');
    expect(window.getComputedStyle(mdBody).fontSize).toBe(window.getComputedStyle(cmEl).fontSize);

    // 3. match-site mode switches to reader surface and picks adaptive syntax contrast for site codeBg
    view.rerender(
      <Harness
        mode="light"
        config={{ styleConfig: siteNordic.config }}
        adminStyleConfig={compiledMacosAdmin.config}
        previewModeOverride="match-site"
      />,
    );
    expect(resolveCssValue(preview, window.getComputedStyle(preview).backgroundColor)).toBe(
      compiledSiteNordic.lightTokens.surface,
    );
    expect(resolveCssValue(keywordEl, window.getComputedStyle(keywordEl).color)).toBe(
      getAdaptiveSyntaxTokens(compiledSiteNordic.lightTokens.codeBg).keyword,
    );
    expect(window.getComputedStyle(mdBody).maxWidth).toBe('none');
    expect(window.getComputedStyle(mdBody).fontSize).toBe(window.getComputedStyle(cmEl).fontSize);

    // 4. match-site with a light-panel site style picks dark high-contrast syntax colors automatically
    view.rerender(
      <Harness
        mode="light"
        config={{
          styleConfig: {
            ...siteNordic.config,
            customTokens: {
              light: { codeBg: '#f6f8fa', codeInk: '#24292f', codeBorder: '#d0d7de' },
            },
          },
        }}
        adminStyleConfig={compiledMacosAdmin.config}
        previewModeOverride="match-site"
      />,
    );
    expect(resolveCssValue(keywordEl, window.getComputedStyle(keywordEl).color)).toBe('#cf222e');
  });

  it('wins real CSS and LESS cascade across both light and dark modes in DocumentViewer and Bytemd', () => {
    expect(editorLessCss.length).toBeGreaterThan(0);
    expect(bytemdCss.length).toBeGreaterThan(0);
    // Load bytemdCss after editorLessCss to mirror engines/bytemd.tsx import order.
    for (const cssText of [githubMarkdownCss, editorLessCss, bytemdCss, documentViewerLessCss]) {
      const el = document.createElement('style');
      el.textContent = cssText;
      document.head.appendChild(el);
    }

    const compiledDefaultAdmin = compileAdminStyleConfig(DEFAULT_ADMIN_STYLE_CONFIG);
    Object.entries(compiledDefaultAdmin.chromeVars).forEach(([key, val]) => {
      document.documentElement.style.setProperty(key, val);
    });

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

    const darkBytemdCm = view.getByTestId('bytemd-cm');
    const darkBytemdCmComment = view.getByTestId('bytemd-cm-comment');
    const darkViewerH1 = view.getByTestId('doc-viewer-h1');
    const darkViewerStrong = view.getByTestId('doc-viewer-strong');

    expect(resolveCssValue(darkBytemdCm, window.getComputedStyle(darkBytemdCm).color)).toBe(
      '#ffffff',
    );
    expect(
      resolveCssValue(darkBytemdCmComment, window.getComputedStyle(darkBytemdCmComment).color),
    ).toBe('#ffffff');
    expect(resolveCssValue(darkBytemdMd, window.getComputedStyle(darkBytemdMd).color)).toBe(
      '#ffffff',
    );
    expect(resolveCssValue(darkViewerMd, window.getComputedStyle(darkViewerMd).color)).toBe(
      '#ffffff',
    );
    expect(
      normalizeFontList(
        resolveCssValue(darkBytemdCm, window.getComputedStyle(darkBytemdCm).fontFamily),
      ),
    ).toBe(normalizeFontList(compiledDefaultAdmin.chromeVars['--admin-font-sans']));
    expect(
      normalizeFontList(
        resolveCssValue(darkBytemdCmComment, window.getComputedStyle(darkBytemdCmComment).fontFamily),
      ),
    ).toBe(normalizeFontList(compiledDefaultAdmin.chromeVars['--admin-font-mono']));
    expect(
      normalizeFontList(
        resolveCssValue(darkBytemdMd, window.getComputedStyle(darkBytemdMd).fontFamily),
      ),
    ).toBe(normalizeFontList(compiledGeek.surfaceVars['--vb-font-body']));
    expect(resolveCssValue(darkBytemdMd, '--color-fg-default')).toBe(compiledGeek.darkTokens.ink);
    expect(resolveCssValue(darkViewerMd, '--color-fg-default')).toBe(compiledGeek.darkTokens.ink);
    expect(resolveCssValue(darkViewerH1, window.getComputedStyle(darkViewerH1).color)).toBe(
      compiledGeek.darkTokens.ink,
    );
    expect(resolveCssValue(darkViewerStrong, window.getComputedStyle(darkViewerStrong).color)).toBe(
      'inherit',
    );

    // Follow-admin mode also keeps left CodeMirror and right preview crisp white in dark mode.
    view.rerender(
      <Harness
        mode="dark"
        config={{ styleConfig: geekPreset.config }}
        previewModeOverride="follow-admin"
      />,
    );
    expect(resolveCssValue(darkBytemdCm, window.getComputedStyle(darkBytemdCm).color)).toBe(
      '#ffffff',
    );
    expect(
      resolveCssValue(darkBytemdCmComment, window.getComputedStyle(darkBytemdCmComment).color),
    ).toBe('#ffffff');
    expect(resolveCssValue(darkBytemdMd, window.getComputedStyle(darkBytemdMd).color)).toBe(
      '#ffffff',
    );
    expect(resolveCssValue(darkViewerMd, window.getComputedStyle(darkViewerMd).color)).toBe(
      '#ffffff',
    );
    expect(
      normalizeFontList(
        resolveCssValue(darkBytemdCm, window.getComputedStyle(darkBytemdCm).fontFamily),
      ),
    ).toBe(normalizeFontList(compiledDefaultAdmin.chromeVars['--admin-font-sans']));
    expect(
      normalizeFontList(
        resolveCssValue(darkBytemdCmComment, window.getComputedStyle(darkBytemdCmComment).fontFamily),
      ),
    ).toBe(normalizeFontList(compiledDefaultAdmin.chromeVars['--admin-font-mono']));
    expect(
      normalizeFontList(
        resolveCssValue(darkBytemdMd, window.getComputedStyle(darkBytemdMd).fontFamily),
      ),
    ).toBe(normalizeFontList(compiledDefaultAdmin.chromeVars['--admin-font-sans']));
    view.rerender(<Harness mode="dark" config={{ styleConfig: geekPreset.config }} />);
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

  it('keeps code-block language tag readable on dark syntax panels under light admin chrome', () => {
    for (const cssText of [
      githubMarkdownCss,
      codeLightCss,
      codeDarkCss,
      editorLessCss,
      documentViewerLessCss,
    ]) {
      const el = document.createElement('style');
      el.textContent = cssText;
      document.head.appendChild(el);
    }

    const siteNordic = STYLE_PRESETS.find((item) => item.id === 'nordic-citron')!;
    const compiledDefaultAdmin = compileAdminStyleConfig(DEFAULT_ADMIN_STYLE_CONFIG);

    const view = render(
      <Harness
        mode="light"
        config={{ styleConfig: siteNordic.config }}
        adminStyleConfig={DEFAULT_ADMIN_STYLE_CONFIG}
        previewModeOverride="follow-admin"
      />,
    );

    const codeWrapper = view.getByTestId('bytemd-code-wrapper');
    const langTagEl = view.getByTestId('bytemd-lang-tag');
    const expectedTagColor = compiledDefaultAdmin.editorTheme.light.code.title;

    expect(resolveCssValue(codeWrapper, '--vb-md-code-language-text')).toBe(expectedTagColor);
    expect(resolveCssValue(codeWrapper, '--vb-md-code-language-text')).not.toBe(
      compiledDefaultAdmin.lightTokens.accent,
    );
    expect(resolveCssValue(langTagEl, window.getComputedStyle(langTagEl).color)).toBe(
      expectedTagColor,
    );
    expect(
      getContrastRatio(expectedTagColor, compiledDefaultAdmin.editorTheme.light.code.panelBg),
    ).toBeGreaterThanOrEqual(4.5);

    view.rerender(
      <Harness
        mode="light"
        config={{
          styleConfig: {
            ...siteNordic.config,
            customTokens: {
              light: { codeBg: '#f6f8fa', codeInk: '#24292f', codeBorder: '#d0d7de' },
            },
          },
        }}
        adminStyleConfig={DEFAULT_ADMIN_STYLE_CONFIG}
        previewModeOverride="match-site"
      />,
    );

    const adaptiveTagColor = getAdaptiveSyntaxTokens('#f6f8fa').title;
    expect(resolveCssValue(codeWrapper, '--vb-md-code-language-text')).toBe(adaptiveTagColor);
    expect(resolveCssValue(langTagEl, window.getComputedStyle(langTagEl).color)).toBe(
      adaptiveTagColor,
    );
    expect(getContrastRatio(adaptiveTagColor, '#f6f8fa')).toBeGreaterThanOrEqual(4.5);
  });

  it('emits prose rules that preserve legacy quote inheritance and table headers while styling obsidian-prism', () => {
    for (const cssText of [githubMarkdownCss, editorLessCss, documentViewerLessCss]) {
      const el = document.createElement('style');
      el.textContent = cssText;
      document.head.appendChild(el);
    }

    const prismPreset = STYLE_PRESETS.find((item) => item.id === 'obsidian-prism')!;
    const compiledDefault = compileStyleConfig(STYLE_PRESETS[0].config);
    const compiledPrism = compileStyleConfig(prismPreset.config);
    const css = buildAdminMarkdownTokenCss(compiledPrism, undefined, 'match-site');

    for (let level = 1; level <= 6; level += 1) {
      expect(css).toContain(`--vb-color-md-heading-${level}`);
    }
    expect(css).toContain('--vb-color-md-heading-1: #8bb3ff');
    expect(css).toContain('--vb-color-md-heading-3: #d2a8ff');
    expect(css).toContain('--vb-md-prose-strong: #f2cc60');
    expect(css).toContain('--vb-md-prose-emphasis: #d2a8ff');
    expect(css).toContain('--vb-md-prose-list-marker: #8bb3ff');
    expect(css).toContain('--vb-md-table-th-bg: var(--vb-color-surface-muted)');
    expect(css).toContain('color: var(--vb-md-prose-strong, inherit);');
    expect(css).toContain('color: var(--vb-md-prose-emphasis, inherit);');
    expect(css).toContain('color: var(--vb-md-prose-list-marker, currentColor);');
    expect(css).toContain('background-color: var(--vb-md-table-th-bg, transparent);');
    expect(css).toContain('color: var(--vb-color-md-heading-2, var(--vb-color-ink));');

    // Verify computed cascade on standard observatory preset keeps blockquote emphasis inheriting quoteInk and th transparent.
    const view = render(<Harness mode="light" config={{ styleConfig: compiledDefault.config }} />);
    const lightQuoteStrong = view.getByTestId('doc-viewer-quote-strong');
    const lightQuoteEm = view.getByTestId('doc-viewer-quote-em');
    const lightTh = view.getByTestId('doc-viewer-th');
    const lightMd = view.getByTestId('doc-viewer-md');
    expect(window.getComputedStyle(lightMd).getPropertyValue('--vb-md-prose-strong').trim()).toBe('');
    expect(resolveCssValue(lightMd, '--vb-md-table-th-bg')).toBe('transparent');
    expect(
      resolveCssValue(lightQuoteStrong, window.getComputedStyle(lightQuoteStrong).color),
    ).toBe('inherit');
    expect(resolveCssValue(lightQuoteEm, window.getComputedStyle(lightQuoteEm).color)).toBe(
      'inherit',
    );
    expect(resolveCssValue(lightTh, window.getComputedStyle(lightTh).backgroundColor)).toBe(
      'transparent',
    );

    // Switch to obsidian-prism dark mode: heading colors, strong/em, and th background apply distinctly.
    document.documentElement.classList.add('dark');
    view.rerender(<Harness mode="dark" config={{ styleConfig: prismPreset.config }} />);
    const darkMd = view.getByTestId('doc-viewer-md');
    const darkH1 = view.getByTestId('doc-viewer-h1');
    const darkH3 = view.getByTestId('doc-viewer-h3');
    const darkQuoteStrong = view.getByTestId('doc-viewer-quote-strong');
    const darkTh = view.getByTestId('doc-viewer-th');
    expect(resolveCssValue(darkMd, '--vb-md-prose-strong')).toBe('#f2cc60');
    expect(resolveCssValue(darkH1, window.getComputedStyle(darkH1).color)).toBe('#8bb3ff');
    expect(resolveCssValue(darkH3, window.getComputedStyle(darkH3).color)).toBe('#d2a8ff');
    expect(
      resolveCssValue(darkQuoteStrong, window.getComputedStyle(darkQuoteStrong).color),
    ).toBe('#f2cc60');
    expect(resolveCssValue(darkTh, window.getComputedStyle(darkTh).backgroundColor)).toBe(
      compiledPrism.darkTokens.surfaceMuted,
    );
    expect(resolveCssValue(darkTh, window.getComputedStyle(darkTh).color)).toBe('#8bb3ff');
  });
});
