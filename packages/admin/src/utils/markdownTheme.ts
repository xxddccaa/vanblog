import { useEffect, useMemo } from 'react';
import { compileStyleConfig, type StyleConfigV1 } from '@vanblog/style-engine';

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

  useEffect(() => {
    syncAdminStyleTokens(compiled.cssText);
  }, [compiled.cssText]);

  return {
    markdownLightThemeUrl: compiled.lightPalette.id,
    markdownDarkThemeUrl: compiled.darkPalette.id,
    compiled,
  };
};
