import { useEffect, useMemo } from 'react';
import {
  compileStyleConfig,
  type CompiledStyleBundle,
  type StyleConfigV1,
} from '@vanblog/style-engine';

export const MARKDOWN_THEME_PLAIN_PRESET = '__vanblog_plain__';

export const MARKDOWN_THEME_DEFAULTS = {
  light: 'observatory-light',
  dark: 'observatory-dark',
} as const;

type MarkdownThemeMode = 'light' | 'dark';

export type MarkdownThemeConfig = {
  styleConfig?: StyleConfigV1 | null;
  markdownLightThemeUrl?: string;
  markdownDarkThemeUrl?: string;
  markdownLightThemePreset?: string;
  markdownDarkThemePreset?: string;
};

const MANAGED_STYLE_ELEMENT_SELECTOR = 'style[data-vanblog-admin-style-tokens="true"]';
const LEGACY_THEME_LINK_SELECTOR =
  'link[data-vanblog-admin-markdown-theme-link], link[data-vanblog-admin-markdown-theme-hotfix]';

function formatDeclarations(declarations: Record<string, string>): string {
  return Object.entries(declarations)
    .map(([prop, value]) => `  ${prop}: ${value};`)
    .join('\n');
}

export function buildAdminMarkdownTokenCss(compiled: CompiledStyleBundle): string {
  const adminScopes = [
    '.document-viewer .markdown-body',
    '.document-viewer.light .markdown-body',
    '.document-viewer.dark .markdown-body',
    '.document-viewer.dark > .markdown-body',
    '.document-viewer.dark .bytemd-viewer .markdown-body',
    '.light .document-viewer .markdown-body',
    '.dark .document-viewer .markdown-body',
    '.bytemd-preview .markdown-body',
    '.light .bytemd-preview .markdown-body',
    '.dark .bytemd-preview .markdown-body',
    'html.dark .bytemd-preview .markdown-body.markdown-body',
    '.dark .bytemd-preview .markdown-body.markdown-body',
  ].join(',\n');

  const lightCodeScopes = [
    '.document-viewer.light',
    '.light .editor-wrapper',
    '.light .bytemd-preview',
  ];

  const scopedRule = (selectors: string[], body: string) => `${selectors.join(',\n')} {\n${body}\n}`;

  return [
    `:root,\n.document-viewer.light,\n.light .editor-wrapper,\n.light .bytemd-preview {\n  color-scheme: light;\n${formatDeclarations({
      ...compiled.surfaceVars,
      ...compiled.lightVars,
    })}\n}`,
    `html.dark,\n.document-viewer.dark,\n.dark .editor-wrapper,\n.dark .bytemd-preview {\n  color-scheme: dark;\n${formatDeclarations(
      compiled.darkVars,
    )}\n}`,
    `.light .bytemd-preview,\n.dark .bytemd-preview,\nhtml.dark .bytemd-preview {\n  background: var(--vb-color-surface) !important;\n  background-color: var(--vb-color-surface) !important;\n}`,
    `${adminScopes} {
  --color-fg-default: var(--vb-color-ink) !important;
  --color-fg-muted: var(--vb-color-ink-secondary) !important;
  --color-fg-subtle: var(--vb-color-ink-muted) !important;
  --color-canvas-default: var(--vb-color-surface) !important;
  --color-canvas-subtle: var(--vb-color-surface-muted) !important;
  --color-border-default: var(--vb-color-border) !important;
  --color-border-muted: var(--vb-color-border) !important;
  --color-neutral-muted: rgb(var(--vb-color-ink-rgb) / 0.1) !important;
  --color-accent-fg: var(--vb-color-accent) !important;
  --color-accent-emphasis: var(--vb-color-accent) !important;
  --vb-md-code-panel-bg: var(--vb-color-code-bg);
  --vb-md-code-panel-border: var(--vb-color-code-border);
  --vb-md-code-panel-shadow: var(--vb-shadow-card, none);
  --vb-md-code-header-bg: rgb(var(--vb-color-code-ink-rgb) / 0.06);
  --vb-md-code-header-border: var(--vb-color-code-border);
  --vb-md-code-header-text: var(--vb-color-code-ink);
  --vb-md-code-language-bg: rgb(var(--vb-color-code-ink-rgb) / 0.12);
  --vb-md-code-language-text: var(--vb-color-code-ink);
  --vb-md-code-btn-bg: rgb(var(--vb-color-code-ink-rgb) / 0.08);
  --vb-md-code-btn-border: rgb(var(--vb-color-code-ink-rgb) / 0.18);
  --vb-md-code-btn-text: var(--vb-color-code-ink);
  --vb-md-code-btn-hover: rgb(var(--vb-color-code-ink-rgb) / 0.16);
  --vb-md-code-btn-active: var(--vb-color-accent-soft);
  --vb-md-code-btn-active-text: var(--vb-color-accent);
  --vb-md-code-body-text: var(--vb-color-code-ink);
  --vb-md-code-muted-text: rgb(var(--vb-color-code-ink-rgb) / 0.65);
  --vb-md-code-fade: var(--vb-color-code-bg);
  --vb-md-code-selection-bg: var(--vb-color-selection-bg);
  --vb-md-code-selection-text: var(--vb-color-selection-ink);
  --vb-md-code-added-shadow: rgb(134 239 172 / 0.32);
  --vb-md-code-added-text: #86efac;
  --vb-md-code-deleted-shadow: rgb(253 164 175 / 0.32);
  --vb-md-code-deleted-text: #fda4af;
  color: var(--vb-color-ink) !important;
  font-family: var(--vb-font-body) !important;
  line-height: var(--vb-prose-line-height, 1.78);
}`,
    `.document-viewer .markdown-body h1,
.document-viewer .markdown-body h2,
.document-viewer .markdown-body h3,
.document-viewer .markdown-body h4,
.document-viewer .markdown-body h5,
.document-viewer .markdown-body h6,
.bytemd-preview .markdown-body h1,
.bytemd-preview .markdown-body h2,
.bytemd-preview .markdown-body h3,
.bytemd-preview .markdown-body h4,
.bytemd-preview .markdown-body h5,
.bytemd-preview .markdown-body h6 {
  font-family: var(--vb-font-heading) !important;
  color: var(--vb-color-ink);
  border-bottom-color: var(--vb-color-border);
}`,
    `.document-viewer .markdown-body a,
.bytemd-preview .markdown-body a {
  color: var(--vb-color-accent) !important;
}`,
    `.document-viewer .markdown-body blockquote,
.bytemd-preview .markdown-body blockquote {
  background-color: var(--vb-color-quote-bg);
  border-left: 3px solid var(--vb-color-quote-border);
  color: var(--vb-color-quote-ink);
  border-radius: var(--vb-radius-sm, 4px);
  padding: 0.75em 1em;
}`,
    `.document-viewer .markdown-body :not(pre) > :is(code, tt),
.bytemd-preview .markdown-body :not(pre) > :is(code, tt) {
  background-color: var(--vb-color-inline-code-bg);
  color: var(--vb-color-inline-code-ink);
  font-family: var(--vb-font-mono);
}`,
    `.document-viewer .markdown-body pre code,
.bytemd-preview .markdown-body pre code {
  font-family: var(--vb-font-mono);
  color: var(--vb-color-code-ink);
}`,
    scopedRule(
      lightCodeScopes.flatMap((scope) => [
        `${scope} .hljs-comment`,
        `${scope} .hljs-quote`,
      ]),
      '  color: #86efac;\n  font-style: italic;',
    ),
    scopedRule(
      lightCodeScopes.flatMap((scope) => [
        `${scope} .hljs-built_in`,
        `${scope} .hljs-keyword`,
        `${scope} .hljs-name`,
        `${scope} .hljs-selector-tag`,
        `${scope} .hljs-tag`,
      ]),
      '  color: #7dd3fc;',
    ),
    scopedRule(
      lightCodeScopes.flatMap((scope) => [
        `${scope} .hljs.language-markdown .hljs-code`,
        `${scope} .hljs.language-md .hljs-code`,
        `${scope} .hljs-addition`,
        `${scope} .hljs-attribute`,
        `${scope} .hljs-literal`,
        `${scope} .hljs-section`,
        `${scope} .hljs-string`,
        `${scope} .hljs-template-tag`,
        `${scope} .hljs-template-variable`,
        `${scope} .hljs-title`,
        `${scope} .hljs-type`,
      ]),
      '  color: #fde68a;',
    ),
    scopedRule(
      lightCodeScopes.flatMap((scope) => [
        `${scope} .hljs-attr`,
        `${scope} .hljs-deletion`,
        `${scope} .hljs-variable`,
      ]),
      '  color: #fda4af;',
    ),
    scopedRule(
      lightCodeScopes.flatMap((scope) => [
        `${scope} .hljs-doctag`,
      ]),
      '  color: #cbd5e1;',
    ),
    scopedRule(
      lightCodeScopes.flatMap((scope) => [
        `${scope} .hljs-bullet`,
        `${scope} .hljs-link`,
        `${scope} .hljs-symbol`,
        `${scope} .hljs-meta`,
        `${scope} .hljs-selector-attr`,
        `${scope} .hljs-selector-pseudo`,
      ]),
      '  color: #5eead4;',
    ),
  ].join('\n\n');
}

export const resolveMarkdownThemeUrl = (
  theme: MarkdownThemeMode,
  config?: MarkdownThemeConfig,
) => {
  const compiled = compileStyleConfig(config?.styleConfig);
  return theme === 'light' ? compiled.lightPalette.id : compiled.darkPalette.id;
};

export const resolveMarkdownThemeConfig = (config?: MarkdownThemeConfig) => {
  const compiled = compileStyleConfig(config?.styleConfig);
  return {
    markdownLightThemeUrl: compiled.lightPalette.id,
    markdownDarkThemeUrl: compiled.darkPalette.id,
  };
};

export const getMarkdownThemeId = (value?: string) => {
  if (!value) {
    return '';
  }
  const normalized = value.split('?')[0].split('#')[0].split('/').pop() || '';
  return normalized.replace(/\.css$/i, '');
};

const syncAdminStyleTokens = (cssText: string) => {
  if (typeof document === 'undefined') {
    return;
  }

  document.head.querySelectorAll(LEGACY_THEME_LINK_SELECTOR).forEach((el) => el.remove());

  let styleEl = document.head.querySelector(
    MANAGED_STYLE_ELEMENT_SELECTOR,
  ) as HTMLStyleElement | null;
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.setAttribute('data-vanblog-admin-style-tokens', 'true');
    document.head.appendChild(styleEl);
  }
  if (styleEl.textContent !== cssText) {
    styleEl.textContent = cssText;
  }
};

export const useAdminMarkdownTheme = (config?: MarkdownThemeConfig) => {
  const styleSignature = JSON.stringify(config?.styleConfig ?? null);
  const compiled = useMemo(
    () => compileStyleConfig(config?.styleConfig),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [styleSignature],
  );
  const tokenCss = useMemo(() => buildAdminMarkdownTokenCss(compiled), [compiled]);

  useEffect(() => {
    syncAdminStyleTokens(tokenCss);
  }, [tokenCss]);

  return {
    markdownLightThemeUrl: compiled.lightPalette.id,
    markdownDarkThemeUrl: compiled.darkPalette.id,
    compiled,
  };
};
