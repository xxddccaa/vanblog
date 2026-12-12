export const MARKDOWN_THEME_PLAIN_PRESET = '__vanblog_plain__';
export const MARKDOWN_THEME_HOTFIX_URL = '/markdown-themes/vanblog-theme-hotfix.css';
export const MARKDOWN_THEME_CACHE_BUST_PARAM = 'vbv';
export const MARKDOWN_THEME_ASSET_VERSION =
  process.env.NEXT_PUBLIC_MARKDOWN_THEME_ASSET_VERSION || 'dev';

export const MARKDOWN_THEME_DEFAULTS = {
  light: '/markdown-themes/vanblog-observatory-light-only.css',
  dark: '/markdown-themes/vanblog-observatory-dark-only.css',
} as const;

export type MarkdownThemeMode = 'light' | 'dark';

export type MarkdownThemeConfig = {
  markdownLightThemeUrl?: string;
  markdownDarkThemeUrl?: string;
  markdownLightThemePreset?: string;
  markdownDarkThemePreset?: string;
};

const isManagedMarkdownThemeAsset = (href: string) => {
  try {
    const pathname = new URL(href, 'https://vanblog.local').pathname;
    return pathname.startsWith('/markdown-themes/');
  } catch (error) {
    return href.startsWith('/markdown-themes/');
  }
};

export const withMarkdownThemeAssetVersion = (href?: string) => {
  if (!href || !isManagedMarkdownThemeAsset(href)) {
    return href || '';
  }

  try {
    const url = new URL(href, 'https://vanblog.local');
    url.searchParams.set(MARKDOWN_THEME_CACHE_BUST_PARAM, MARKDOWN_THEME_ASSET_VERSION);
    return href.startsWith('http://') || href.startsWith('https://')
      ? url.toString()
      : `${url.pathname}${url.search}${url.hash}`;
  } catch (error) {
    return href;
  }
};

export const resolveMarkdownThemeUrl = (
  theme: MarkdownThemeMode,
  config?: MarkdownThemeConfig,
) => {
  const customUrl =
    theme === 'light' ? config?.markdownLightThemeUrl : config?.markdownDarkThemeUrl;
  const preset =
    theme === 'light'
      ? config?.markdownLightThemePreset
      : config?.markdownDarkThemePreset;

  if (customUrl) {
    return customUrl;
  }

  if (preset === MARKDOWN_THEME_PLAIN_PRESET) {
    return theme === 'light'
      ? '/markdown-themes/vanblog-plain-light-only.css'
      : '/markdown-themes/vanblog-plain-dark-only.css';
  }

  if (preset) {
    return preset;
  }

  return MARKDOWN_THEME_DEFAULTS[theme];
};

export const resolveMarkdownThemeConfig = (config?: MarkdownThemeConfig) => ({
  markdownLightThemeUrl: resolveMarkdownThemeUrl('light', config),
  markdownDarkThemeUrl: resolveMarkdownThemeUrl('dark', config),
});

export const getMarkdownThemeId = (href?: string) => {
  if (!href) {
    return '';
  }

  try {
    const pathname = new URL(href, 'https://vanblog.local').pathname;
    const fileName = pathname.split('/').pop() || '';
    return fileName.replace(/\.css$/i, '');
  } catch (error) {
    const fileName = href.split('/').pop()?.split('?')[0]?.split('#')[0] || '';
    return fileName.replace(/\.css$/i, '');
  }
};
