import { useEffect, useMemo } from 'react';
import {
  compileAdminStyleConfig,
  compileStyleConfig,
  getAdaptiveSyntaxTokens,
  type AdminCodeThemeSyntaxTokens,
  type AdminEditorPreviewMode,
  type AdminStyleConfigV1,
  type CompiledAdminStyleBundle,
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

function scopedRule(selectors: readonly string[], body: string): string {
  return `${selectors.join(',\n')} {\n${body}\n}`;
}

function buildCodeSyntaxRules(
  scopes: readonly string[],
  syntax: AdminCodeThemeSyntaxTokens,
  options?: { useSitePanelVars?: boolean; languageTagColor?: string },
): string {
  const panelBgDecl = options?.useSitePanelVars
    ? 'var(--vb-color-code-bg)'
    : syntax.panelBg;
  const panelBorderDecl = options?.useSitePanelVars
    ? 'var(--vb-color-code-border)'
    : syntax.panelBorder;
  const languageTagDecl = options?.languageTagColor ?? syntax.title;

  const scopeVars = options?.useSitePanelVars
    ? ''
    : scopedRule(
        scopes,
        [
          `  --vb-md-code-panel-bg: ${syntax.panelBg};`,
          `  --vb-md-code-panel-border: ${syntax.panelBorder};`,
          '  --vb-md-code-panel-shadow: var(--admin-card-shadow, none);',
          `  --vb-md-code-header-bg: ${syntax.headerBg};`,
          `  --vb-md-code-header-border: ${syntax.panelBorder};`,
          `  --vb-md-code-header-text: ${syntax.mutedText};`,
          '  --vb-md-code-language-bg: transparent;',
          `  --vb-md-code-language-text: ${languageTagDecl};`,
          '  --vb-md-code-btn-bg: transparent;',
          `  --vb-md-code-btn-border: ${syntax.panelBorder};`,
          `  --vb-md-code-btn-text: ${syntax.mutedText};`,
          '  --vb-md-code-btn-hover: rgba(128, 128, 128, 0.14);',
          '  --vb-md-code-btn-active: rgba(128, 128, 128, 0.22);',
          `  --vb-md-code-btn-active-text: ${syntax.bodyText};`,
          `  --vb-md-code-body-text: ${syntax.bodyText};`,
          `  --vb-md-code-muted-text: ${syntax.mutedText};`,
          `  --vb-md-code-fade: ${syntax.panelBg};`,
          '  --vb-md-code-added-shadow: rgba(134, 239, 172, 0.32);',
          `  --vb-md-code-added-text: ${syntax.addition};`,
          '  --vb-md-code-deleted-shadow: rgba(253, 164, 175, 0.32);',
          `  --vb-md-code-deleted-text: ${syntax.deletion};`,
        ].join('\n'),
      );

  const codeWrapperRule = scopedRule(
    scopes.map((scope) => `${scope} .markdown-body pre .code-block-wrapper`),
    [
      `  --vb-md-code-language-text: ${languageTagDecl};`,
      `  background: ${panelBgDecl} !important;`,
      `  border: 1px solid ${panelBorderDecl} !important;`,
      '  border-radius: var(--admin-radius-lg, 12px) !important;',
      '  box-shadow: none !important;',
    ].join('\n'),
  );

  const languageTagRule = scopedRule(
    scopes.map((scope) => `${scope} .markdown-body .language-tag`),
    `  color: ${languageTagDecl} !important;`,
  );

  const plainPreRule = scopedRule(
    scopes.flatMap((scope) => [
      `${scope} .markdown-body pre:not(:has(.code-block-wrapper))`,
      `${scope} .markdown-body pre code`,
      `${scope} .hljs`,
    ]),
    `  color: ${options?.useSitePanelVars ? 'var(--vb-color-code-ink)' : syntax.bodyText} !important;`,
  );

  const standalonePreSurface = scopedRule(
    scopes.map((scope) => `${scope} .markdown-body pre:not(:has(.code-block-wrapper))`),
    [
      `  background: ${panelBgDecl} !important;`,
      `  border: 1px solid ${panelBorderDecl} !important;`,
      '  border-radius: var(--admin-radius-lg, 12px) !important;',
    ].join('\n'),
  );

  const tokenRules = [
    scopedRule(
      scopes.flatMap((scope) => [`${scope} .hljs-comment`, `${scope} .hljs-quote`]),
      `  color: ${syntax.comment} !important;\n  font-style: italic;`,
    ),
    scopedRule(
      scopes.flatMap((scope) => [
        `${scope} .hljs-built_in`,
        `${scope} .hljs-keyword`,
        `${scope} .hljs-name`,
        `${scope} .hljs-selector-tag`,
        `${scope} .hljs-tag`,
      ]),
      `  color: ${syntax.keyword} !important;`,
    ),
    scopedRule(
      scopes.flatMap((scope) => [
        `${scope} .hljs.language-markdown .hljs-code`,
        `${scope} .hljs.language-md .hljs-code`,
        `${scope} .hljs-addition`,
        `${scope} .hljs-attribute`,
        `${scope} .hljs-literal`,
        `${scope} .hljs-section`,
        `${scope} .hljs-string`,
        `${scope} .hljs-template-tag`,
        `${scope} .hljs-template-variable`,
        `${scope} .hljs-type`,
      ]),
      `  color: ${syntax.string} !important;`,
    ),
    scopedRule(
      scopes.flatMap((scope) => [
        `${scope} .hljs-number`,
        `${scope} .hljs-variable`,
        `${scope} .hljs-class`,
      ]),
      `  color: ${syntax.number} !important;`,
    ),
    scopedRule(
      scopes.flatMap((scope) => [
        `${scope} .hljs-title`,
        `${scope} .hljs-function`,
        `${scope} .hljs-params`,
      ]),
      `  color: ${syntax.title} !important;`,
    ),
    scopedRule(
      scopes.flatMap((scope) => [`${scope} .hljs-attr`]),
      `  color: ${syntax.attr} !important;`,
    ),
    scopedRule(
      scopes.flatMap((scope) => [`${scope} .hljs-deletion`]),
      `  color: ${syntax.deletion} !important;`,
    ),
    scopedRule(
      scopes.flatMap((scope) => [`${scope} .hljs-doctag`]),
      `  color: ${syntax.mutedText} !important;`,
    ),
    scopedRule(
      scopes.flatMap((scope) => [
        `${scope} .hljs-bullet`,
        `${scope} .hljs-link`,
        `${scope} .hljs-symbol`,
        `${scope} .hljs-meta`,
        `${scope} .hljs-selector-attr`,
        `${scope} .hljs-selector-pseudo`,
      ]),
      `  color: ${syntax.meta} !important;`,
    ),
  ];

  return [
    scopeVars,
    codeWrapperRule,
    languageTagRule,
    plainPreRule,
    standalonePreSurface,
    ...tokenRules,
  ]
    .filter(Boolean)
    .join('\n\n');
}

function buildCodeMirrorTokenCss(compiledAdmin: CompiledAdminStyleBundle): string {
  const lightCm = compiledAdmin.editorTheme.light;
  const darkCm = compiledAdmin.editorTheme.dark;

  return [
    scopedRule(
      [':root', '.light .editor-wrapper'],
      [
        `  --admin-cm-bg: ${lightCm.cmBg};`,
        `  --admin-cm-gutter: ${lightCm.cmGutter};`,
        `  --admin-cm-text: ${lightCm.cmText};`,
        `  --admin-cm-muted: ${lightCm.cmMuted};`,
        `  --admin-cm-header: ${lightCm.cmHeader};`,
        `  --admin-cm-link: ${lightCm.cmLink};`,
        `  --admin-cm-quote: ${lightCm.cmQuote};`,
        `  --admin-cm-comment: ${lightCm.cmComment};`,
        `  --admin-cm-string: ${lightCm.cmString};`,
        `  --admin-cm-keyword: ${lightCm.cmKeyword};`,
      ].join('\n'),
    ),
    scopedRule(
      ['html.dark', 'html[data-theme="dark"]', '.dark .editor-wrapper'],
      [
        `  --admin-cm-bg: ${darkCm.cmBg};`,
        `  --admin-cm-gutter: ${darkCm.cmGutter};`,
        `  --admin-cm-text: ${darkCm.cmText};`,
        `  --admin-cm-muted: ${darkCm.cmMuted};`,
        `  --admin-cm-header: ${darkCm.cmHeader};`,
        `  --admin-cm-link: ${darkCm.cmLink};`,
        `  --admin-cm-quote: ${darkCm.cmQuote};`,
        `  --admin-cm-comment: ${darkCm.cmComment};`,
        `  --admin-cm-string: ${darkCm.cmString};`,
        `  --admin-cm-keyword: ${darkCm.cmKeyword};`,
      ].join('\n'),
    ),
  ].join('\n\n');
}

export function buildAdminMarkdownTokenCss(
  compiledSite: CompiledStyleBundle,
  compiledAdmin?: CompiledAdminStyleBundle,
  previewModeOverride?: AdminEditorPreviewMode,
): string {
  const effectivePreviewMode: AdminEditorPreviewMode =
    previewModeOverride ?? compiledAdmin?.config.editor.previewMode ?? 'match-site';
  const resolvedAdmin = compiledAdmin ?? compileAdminStyleConfig(undefined);

  const lightScopes = [
    '.document-viewer.light',
    '.light .editor-wrapper',
    '.light .bytemd-preview',
  ];
  const darkScopes = [
    '.document-viewer.dark',
    '.dark .editor-wrapper',
    '.dark .bytemd-preview',
    'html.dark .bytemd-preview',
  ];
  const adminMarkdownScopes = [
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

  const codeMirrorCss = buildCodeMirrorTokenCss(resolvedAdmin);

  const editorSplitAlignmentCss = [
    `:root {\n  --vb-editor-font-size: 15px;\n}`,
    `.editor-wrapper .bytemd-editor .CodeMirror,
.editor-wrapper .bytemd-preview .markdown-body,
.vb-milkdown-editor .milkdown .editor,
.vb-milkdown-editor__pane--preview .document-viewer .markdown-body {
  font-size: var(--vb-editor-font-size, 15px) !important;
}`,
    `.editor-wrapper .bytemd-preview .markdown-body {
  max-width: none !important;
  width: 100% !important;
  margin: 0 !important;
  padding: 0 !important;
}`,
    `.vb-milkdown-editor__pane--preview .document-viewer .markdown-body {
  max-width: none !important;
  width: 100% !important;
  margin: 0 !important;
}`,
  ].join('\n\n');

  if (effectivePreviewMode === 'match-site') {
    const lightCodeSyntax = getAdaptiveSyntaxTokens(
      compiledSite.lightTokens.codeBg,
      compiledSite.lightTokens.codeInk,
      compiledSite.lightTokens.codeBorder,
    );
    const darkCodeSyntax = getAdaptiveSyntaxTokens(
      compiledSite.darkTokens.codeBg,
      compiledSite.darkTokens.codeInk,
      compiledSite.darkTokens.codeBorder,
    );

    return [
      codeMirrorCss,
      `:root,\n.document-viewer.light,\n.light .editor-wrapper,\n.light .bytemd-preview {\n  color-scheme: light;\n${formatDeclarations(
        {
          ...compiledSite.surfaceVars,
          ...compiledSite.lightVars,
        },
      )}\n}`,
      `html.dark,\n.document-viewer.dark,\n.dark .editor-wrapper,\n.dark .bytemd-preview {\n  color-scheme: dark;\n${formatDeclarations(
        compiledSite.darkVars,
      )}\n}`,
      `.light .bytemd-preview,\n.dark .bytemd-preview,\nhtml.dark .bytemd-preview,\nhtml body .dark .bytemd-preview {\n  background-color: var(--vb-color-surface) !important;\n}`,
      `${adminMarkdownScopes} {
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
  line-height: var(--vb-prose-line-height, 1.68);
}`,
      editorSplitAlignmentCss,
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
  font-weight: 600;
  line-height: 1.42;
}`,
      `.document-viewer .markdown-body :is(h1, h2),
.bytemd-preview .markdown-body :is(h1, h2) {
  border-bottom: 0;
  padding-bottom: 0;
}`,
      ...[
        [1, '1.333em'],
        [2, '1.2em'],
        [3, '1.1em'],
        [4, '1.033em'],
        [5, '1em'],
        [6, '0.933em'],
      ].map(
        ([level, size]) =>
          `.document-viewer .markdown-body h${level},\n.bytemd-preview .markdown-body h${level} {\n  color: var(--vb-color-md-heading-${level}, var(--vb-color-ink));\n  font-size: ${size};\n}`,
      ),
      `.document-viewer .markdown-body a,
.bytemd-preview .markdown-body a {
  color: var(--vb-color-accent) !important;
}`,
      `.document-viewer .markdown-body :is(strong, b),
.bytemd-preview .markdown-body :is(strong, b) {
  color: var(--vb-md-prose-strong, inherit);
  font-weight: 600;
}
.document-viewer .markdown-body :is(h1, h2, h3, h4, h5, h6, a) :is(strong, b),
.bytemd-preview .markdown-body :is(h1, h2, h3, h4, h5, h6, a) :is(strong, b) {
  color: inherit;
}`,
      `.document-viewer .markdown-body em,
.bytemd-preview .markdown-body em {
  color: var(--vb-md-prose-emphasis, inherit);
}
.document-viewer .markdown-body :is(h1, h2, h3, h4, h5, h6, a) em,
.bytemd-preview .markdown-body :is(h1, h2, h3, h4, h5, h6, a) em {
  color: inherit;
}`,
      `.document-viewer .markdown-body li::marker,
.bytemd-preview .markdown-body li::marker {
  color: var(--vb-md-prose-list-marker, currentColor);
}`,
      `.document-viewer .markdown-body table th,
.bytemd-preview .markdown-body table th {
  background-color: var(--vb-md-table-th-bg, transparent);
  color: var(--vb-color-md-heading-2, var(--vb-color-ink));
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
  border: 1px solid rgb(var(--vb-color-border-rgb) / 0.55);
  font-family: var(--vb-font-mono);
  font-size: 0.88em;
}`,
      `.document-viewer .markdown-body pre code,
.bytemd-preview .markdown-body pre code {
  font-family: var(--vb-font-mono);
}`,
      buildCodeSyntaxRules(lightScopes, lightCodeSyntax, {
        useSitePanelVars: true,
        languageTagColor: lightCodeSyntax.title,
      }),
      buildCodeSyntaxRules(darkScopes, darkCodeSyntax, {
        useSitePanelVars: true,
        languageTagColor: darkCodeSyntax.title,
      }),
    ].join('\n\n');
  }

  const isPaperMode = effectivePreviewMode === 'writing-paper';
  const lightEditor = resolvedAdmin.editorTheme.light;
  const darkEditor = resolvedAdmin.editorTheme.dark;
  const lightSurface = isPaperMode ? lightEditor.writingSurface : lightEditor.surface;
  const darkSurface = isPaperMode ? darkEditor.writingSurface : darkEditor.surface;
  const bodyFont = isPaperMode ? 'var(--admin-font-writing)' : 'var(--admin-font-sans)';
  const lineHeight = isPaperMode ? '1.84' : '1.75';

  const makeAdminModeVars = (editor: typeof lightEditor, surface: string) => ({
    '--vb-color-bg': surface,
    '--vb-color-surface': surface,
    '--vb-color-surface-muted': editor.tableHeaderBg,
    '--vb-color-ink': editor.ink,
    '--vb-color-ink-secondary': editor.inkSecondary,
    '--vb-color-ink-muted': editor.inkMuted,
    '--vb-color-border': editor.border,
    '--vb-color-accent': editor.accent,
    '--vb-color-accent-soft': editor.accentSoft,
    '--vb-color-quote-bg': editor.quoteBg,
    '--vb-color-quote-border': editor.quoteBorder,
    '--vb-color-quote-ink': editor.quoteInk,
    '--vb-color-inline-code-bg': editor.inlineCodeBg,
    '--vb-color-inline-code-ink': editor.inlineCodeInk,
    '--vb-table-stripe-bg': editor.tableStripeBg,
    '--vb-font-body': bodyFont,
    '--vb-font-heading': bodyFont,
    '--vb-font-mono': 'var(--admin-font-mono)',
    '--vb-prose-line-height': lineHeight,
  });

  const paperLayoutRule = isPaperMode
    ? `.document-viewer .markdown-body {\n  max-width: ${resolvedAdmin.config.editor.maxWidthCh}ch !important;\n  margin: 0 auto !important;\n  padding: 28px 24px 48px !important;\n}`
    : '';

  return [
    codeMirrorCss,
    `${lightScopes.join(',\n')} {\n  color-scheme: light;\n${formatDeclarations(
      makeAdminModeVars(lightEditor, lightSurface),
    )}\n}`,
    `${darkScopes.join(',\n')} {\n  color-scheme: dark;\n${formatDeclarations(
      makeAdminModeVars(darkEditor, darkSurface),
    )}\n}`,
    `.light .bytemd-preview,\n.document-viewer.light {\n  background: ${lightSurface} !important;\n  background-color: ${lightSurface} !important;\n}`,
    `.dark .bytemd-preview,\nhtml.dark .bytemd-preview,\nhtml body .dark .bytemd-preview,\n.document-viewer.dark {\n  background-color: ${darkSurface} !important;\n}`,
    `${adminMarkdownScopes} {
  --color-fg-default: var(--vb-color-ink) !important;
  --color-fg-muted: var(--vb-color-ink-secondary) !important;
  --color-fg-subtle: var(--vb-color-ink-muted) !important;
  --color-canvas-default: var(--vb-color-surface) !important;
  --color-canvas-subtle: var(--vb-color-surface-muted) !important;
  --color-border-default: var(--vb-color-border) !important;
  --color-border-muted: var(--vb-color-border) !important;
  --color-neutral-muted: var(--vb-color-surface-muted) !important;
  --color-accent-fg: var(--vb-color-accent) !important;
  --color-accent-emphasis: var(--vb-color-accent) !important;
  color: var(--vb-color-ink) !important;
  font-family: var(--vb-font-body) !important;
  line-height: var(--vb-prose-line-height, 1.75) !important;
}`,
    paperLayoutRule,
    editorSplitAlignmentCss,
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
  color: var(--vb-color-ink) !important;
  border-bottom-color: var(--vb-color-border) !important;
  letter-spacing: -0.015em;
}`,
    `.document-viewer .markdown-body a,
.bytemd-preview .markdown-body a {
  color: var(--vb-color-accent) !important;
}`,
    `.document-viewer .markdown-body blockquote,
.bytemd-preview .markdown-body blockquote {
  background-color: var(--vb-color-quote-bg) !important;
  border-left: 3px solid var(--vb-color-quote-border) !important;
  color: var(--vb-color-quote-ink) !important;
  border-radius: var(--admin-radius-sm, 6px);
  padding: 0.75em 1em;
}`,
    `.document-viewer .markdown-body :not(pre) > :is(code, tt),
.bytemd-preview .markdown-body :not(pre) > :is(code, tt) {
  background-color: var(--vb-color-inline-code-bg) !important;
  color: var(--vb-color-inline-code-ink) !important;
  border-radius: var(--admin-radius-sm, 6px);
  padding: 0.16em 0.42em;
  font-family: var(--admin-font-mono);
}`,
    `.document-viewer .markdown-body table tr,
.bytemd-preview .markdown-body table tr {
  background-color: var(--vb-color-surface) !important;
  border-top-color: var(--vb-color-border) !important;
}
.document-viewer .markdown-body table tr:nth-child(2n),
.bytemd-preview .markdown-body table tr:nth-child(2n) {
  background-color: var(--vb-table-stripe-bg) !important;
}
.document-viewer .markdown-body table th,
.bytemd-preview .markdown-body table th {
  background-color: var(--vb-color-surface-muted) !important;
}
.document-viewer .markdown-body table th,
.document-viewer .markdown-body table td,
.bytemd-preview .markdown-body table th,
.bytemd-preview .markdown-body table td {
  border-color: var(--vb-color-border) !important;
}`,
    `.document-viewer .markdown-body pre code,
.bytemd-preview .markdown-body pre code {
  font-family: var(--admin-font-mono);
}`,
    buildCodeSyntaxRules(lightScopes, lightEditor.code, {
      languageTagColor: lightEditor.code.title,
    }),
    buildCodeSyntaxRules(darkScopes, darkEditor.code, {
      languageTagColor: darkEditor.code.title,
    }),
  ]
    .filter(Boolean)
    .join('\n\n');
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

export const useAdminMarkdownTheme = (
  config?: MarkdownThemeConfig,
  adminStyleConfig?: Partial<AdminStyleConfigV1> | null,
  previewModeOverride?: AdminEditorPreviewMode,
) => {
  const styleSignature = JSON.stringify(config?.styleConfig ?? null);
  const adminStyleSignature = JSON.stringify(adminStyleConfig ?? null);

  const compiled = useMemo(
    () => compileStyleConfig(config?.styleConfig),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [styleSignature],
  );
  const compiledAdmin = useMemo(
    () => (adminStyleConfig === undefined ? undefined : compileAdminStyleConfig(adminStyleConfig)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [adminStyleSignature],
  );
  const effectivePreviewMode: AdminEditorPreviewMode =
    previewModeOverride ?? compiledAdmin?.config.editor.previewMode ?? 'match-site';

  const tokenCss = useMemo(
    () => buildAdminMarkdownTokenCss(compiled, compiledAdmin, previewModeOverride),
    [compiled, compiledAdmin, previewModeOverride],
  );

  useEffect(() => {
    syncAdminStyleTokens(tokenCss);
  }, [tokenCss]);

  return {
    markdownLightThemeUrl: compiled.lightPalette.id,
    markdownDarkThemeUrl: compiled.darkPalette.id,
    previewMode: effectivePreviewMode,
    compiled,
    compiledAdmin,
  };
};
