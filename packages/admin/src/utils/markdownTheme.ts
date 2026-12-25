import { useEffect, useMemo } from 'react';
import {
  compileAdminStyleConfig,
  compileStyleConfig,
  type AdminEditorPreviewMode,
  type AdminStyleConfigV1,
} from '@vanblog/style-engine';
import {
  MARKDOWN_THEME_DEFAULTS,
  MARKDOWN_THEME_PLAIN_PRESET,
  buildAdminMarkdownTokenCss,
  getMarkdownThemeId,
  resolveMarkdownThemeConfig,
  resolveMarkdownThemeUrl,
  type MarkdownThemeConfig,
} from '@vanblog/markdown-plugins/markdown-theme';

export {
  MARKDOWN_THEME_DEFAULTS,
  MARKDOWN_THEME_PLAIN_PRESET,
  buildAdminMarkdownTokenCss,
  getMarkdownThemeId,
  resolveMarkdownThemeConfig,
  resolveMarkdownThemeUrl,
  type MarkdownThemeConfig,
};

const MANAGED_STYLE_ELEMENT_SELECTOR = 'style[data-vanblog-admin-style-tokens="true"]';
const LEGACY_THEME_LINK_SELECTOR =
  'link[data-vanblog-admin-markdown-theme-link], link[data-vanblog-admin-markdown-theme-hotfix]';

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
  const adminStyleSignature =
    adminStyleConfig === undefined ? undefined : JSON.stringify(adminStyleConfig ?? null);

  const compiled = useMemo(
    () => compileStyleConfig(JSON.parse(styleSignature)),
    [styleSignature],
  );
  const compiledAdmin = useMemo(
    () =>
      adminStyleSignature === undefined
        ? undefined
        : compileAdminStyleConfig(JSON.parse(adminStyleSignature)),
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
