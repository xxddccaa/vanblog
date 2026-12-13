import { theme as antdTheme, type ThemeConfig } from 'antd';
import {
  compileAdminStyleConfig,
  DEFAULT_ADMIN_STYLE_CONFIG,
  normalizeAdminStyleConfig,
  type AdminStyleConfigV1,
} from '@vanblog/style-engine';

export type AdminThemeConfig = AdminStyleConfigV1;

export interface AdminThemeSyncMeta {
  source: 'workbench' | 'command-palette' | 'editor' | 'init' | 'external';
  persisted: boolean;
  runtimeVersion: number;
  persistedVersion: number;
}

export const ADMIN_THEME_STORAGE_KEY = 'vanblog.admin.theme.config';

export const DEFAULT_ADMIN_THEME_CONFIG: AdminThemeConfig = DEFAULT_ADMIN_STYLE_CONFIG;

let adminThemeRuntimeVersion = 0;
let adminThemePersistedVersion = 0;

export const getAdminThemeSyncVersions = () => ({
  runtimeVersion: adminThemeRuntimeVersion,
  persistedVersion: adminThemePersistedVersion,
});

export const bumpAdminThemeRuntimeVersion = (): number => {
  adminThemeRuntimeVersion += 1;
  return adminThemeRuntimeVersion;
};

export const markAdminThemePersisted = () => {
  adminThemeRuntimeVersion += 1;
  adminThemePersistedVersion += 1;
  return {
    runtimeVersion: adminThemeRuntimeVersion,
    persistedVersion: adminThemePersistedVersion,
  };
};

export const resetAdminThemeSyncVersions = () => {
  adminThemeRuntimeVersion = 0;
  adminThemePersistedVersion = 0;
};

export const resolveAdminThemeMode = (theme?: string | null): 'light' | 'dark' =>
  theme === 'dark' || theme === 'realDark' ? 'dark' : 'light';

export const normalizeAdminThemeConfig = (value?: unknown): AdminThemeConfig =>
  normalizeAdminStyleConfig(value);

export const getAdminPrimaryColor = (
  theme: string | null | undefined,
  value?: unknown,
): string => {
  const compiled = compileAdminStyleConfig(value);
  return resolveAdminThemeMode(theme) === 'dark'
    ? compiled.darkTokens.accent
    : compiled.lightTokens.accent;
};

export const getAdminBackgroundColor = (
  theme: string | null | undefined,
  value?: unknown,
): string => {
  const compiled = compileAdminStyleConfig(value);
  return resolveAdminThemeMode(theme) === 'dark'
    ? compiled.darkTokens.canvas
    : compiled.lightTokens.canvas;
};

export const buildAntdThemeConfig = (
  theme: string | null | undefined,
  value?: unknown,
): ThemeConfig => {
  const themeMode = resolveAdminThemeMode(theme);
  const compiled = compileAdminStyleConfig(value);
  const paletteTokens = themeMode === 'dark' ? compiled.darkTokens : compiled.lightTokens;
  const tokens =
    themeMode === 'dark' ? compiled.antdTokens.dark : compiled.antdTokens.light;
  const isDark = themeMode === 'dark';

  const algorithm = [isDark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm];
  if (compiled.config.chrome.density === 'compact') {
    algorithm.push(antdTheme.compactAlgorithm);
  }

  return {
    algorithm,
    token: {
      colorPrimary: tokens.colorPrimary,
      colorInfo: tokens.colorInfo,
      colorSuccess: tokens.colorSuccess,
      colorWarning: tokens.colorWarning,
      colorError: tokens.colorError,
      colorBgBase: tokens.colorBgBase,
      colorBgLayout: tokens.colorBgLayout,
      colorBgContainer: tokens.colorBgContainer,
      colorBgElevated: tokens.colorBgElevated,
      colorBgSpotlight: tokens.colorBgSpotlight,
      colorBorder: tokens.colorBorder,
      colorBorderSecondary: tokens.colorBorderSecondary,
      colorText: tokens.colorText,
      colorTextSecondary: tokens.colorTextSecondary,
      colorTextTertiary: tokens.colorTextTertiary,
      colorFillSecondary: tokens.colorFillSecondary,
      colorFillTertiary: tokens.colorFillTertiary,
      colorLink: tokens.colorLink,
      colorLinkHover: tokens.colorLinkHover,
      borderRadius: tokens.borderRadius,
      borderRadiusLG: tokens.borderRadiusLG,
      borderRadiusSM: tokens.borderRadiusSM,
      fontFamily: tokens.fontFamily,
      fontFamilyCode: tokens.fontFamilyCode,
      controlHeight: tokens.controlHeight,
      controlHeightLG: tokens.controlHeightLG,
      controlHeightSM: tokens.controlHeightSM,
      boxShadowSecondary: tokens.boxShadowSecondary,
    },
    components: {
      Layout: {
        bodyBg: tokens.colorBgLayout,
        siderBg: tokens.siderBg,
        headerBg: tokens.cardBg,
      },
      Menu: {
        itemSelectedBg: tokens.menuItemSelectedBg,
        itemSelectedColor: tokens.menuItemSelectedColor,
        itemHoverBg: tokens.menuItemHoverBg,
        subMenuItemBg: 'transparent',
        darkItemBg: 'transparent',
        itemBg: 'transparent',
      },
      Card: {
        colorBgContainer: tokens.cardBg,
        colorBorderSecondary: tokens.cardBorder,
        borderRadiusLG: tokens.borderRadiusLG,
      },
      Table: {
        headerBg: tokens.tableHeaderBg,
        headerColor: tokens.colorText,
        rowHoverBg: tokens.tableRowHoverBg,
        borderColor: tokens.colorBorderSecondary,
        colorBgContainer: tokens.cardBg,
      },
      Button: {
        borderRadius: tokens.borderRadius,
        controlHeight: tokens.controlHeight,
        controlHeightLG: tokens.controlHeightLG,
        controlHeightSM: tokens.controlHeightSM,
        primaryColor: paletteTokens.accentInk,
        primaryShadow: 'none',
        defaultShadow: 'none',
      },
      Input: {
        borderRadius: tokens.borderRadius,
        activeBorderColor: tokens.colorPrimary,
        hoverBorderColor: tokens.colorBorder,
        colorBgContainer: isDark ? tokens.colorBgElevated : tokens.cardBg,
      },
      Select: {
        borderRadius: tokens.borderRadius,
        optionSelectedBg: tokens.menuItemSelectedBg,
        colorBgContainer: isDark ? tokens.colorBgElevated : tokens.cardBg,
        colorBgElevated: tokens.colorBgElevated,
      },
      Modal: {
        contentBg: tokens.colorBgElevated,
        headerBg: tokens.colorBgElevated,
        footerBg: tokens.colorBgElevated,
        borderRadiusLG: tokens.borderRadiusLG,
      },
      Tabs: {
        itemActiveColor: tokens.colorPrimary,
        itemSelectedColor: tokens.colorPrimary,
        inkBarColor: tokens.colorPrimary,
      },
      Segmented: {
        trackBg: tokens.colorFillSecondary,
        itemSelectedBg: tokens.cardBg,
        itemSelectedColor: tokens.colorText,
        borderRadius: tokens.borderRadius,
        borderRadiusSM: tokens.borderRadiusSM,
      },
      Tag: {
        borderRadiusSM: tokens.borderRadiusSM,
      },
      Tooltip: isDark
        ? {
            colorBgSpotlight: tokens.colorBgElevated,
            colorTextLightSolid: tokens.colorText,
            borderRadius: tokens.borderRadius,
          }
        : {
            colorBgSpotlight: '#181c24',
            colorTextLightSolid: '#f8fafc',
            borderRadius: tokens.borderRadius,
          },
      Popover: {
        colorBgElevated: tokens.colorBgElevated,
        borderRadiusLG: tokens.borderRadiusLG,
      },
    },
  };
};

export const getAdminLayoutToken = (
  theme: string | null | undefined,
  value?: unknown,
) => {
  const themeMode = resolveAdminThemeMode(theme);
  const compiled = compileAdminStyleConfig(value);
  const tokens =
    themeMode === 'dark' ? compiled.antdTokens.dark : compiled.antdTokens.light;

  return {
    layout: {
      bgLayout: tokens.colorBgLayout,
      sider: {
        colorMenuBackground: tokens.siderBg,
        colorBgCollapsedButton: tokens.cardBg,
        colorTextCollapsedButton: tokens.colorTextSecondary,
        colorTextCollapsedButtonHover: tokens.colorPrimary,
        colorMenuItemDivider: tokens.siderBorder,
        colorTextMenu: tokens.colorTextSecondary,
        colorTextMenuSecondary: tokens.colorTextTertiary,
        colorTextMenuTitle: tokens.colorText,
        colorTextMenuItemHover: tokens.colorText,
        colorTextMenuActive: tokens.colorPrimary,
        colorTextMenuSelected: tokens.menuItemSelectedColor,
        colorBgMenuItemHover: tokens.menuItemHoverBg,
        colorBgMenuItemSelected: tokens.menuItemSelectedBg,
      },
    },
  };
};

const ensureThemeColorMeta = () => {
  if (typeof document === 'undefined') {
    return null;
  }

  let meta = document.head.querySelector('meta[name="theme-color"]');
  if (!meta) {
    meta = document.createElement('meta');
    meta.setAttribute('name', 'theme-color');
    document.head.appendChild(meta);
  }

  return meta;
};

export const readStoredAdminThemeConfig = (): AdminThemeConfig => {
  if (typeof window === 'undefined') {
    return DEFAULT_ADMIN_THEME_CONFIG;
  }

  try {
    const raw = window.localStorage.getItem(ADMIN_THEME_STORAGE_KEY);
    if (!raw) {
      return DEFAULT_ADMIN_THEME_CONFIG;
    }
    return normalizeAdminThemeConfig(JSON.parse(raw));
  } catch (error) {
    return DEFAULT_ADMIN_THEME_CONFIG;
  }
};

export const storeAdminThemeConfig = (value?: unknown): AdminThemeConfig => {
  const config = normalizeAdminThemeConfig(value);
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(ADMIN_THEME_STORAGE_KEY, JSON.stringify(config));
  }
  return config;
};

export const applyAdminTheme = (
  theme: string | null | undefined,
  value?: unknown,
  options?: { persist?: boolean },
): AdminThemeConfig => {
  const themeMode = resolveAdminThemeMode(theme);
  const compiled = compileAdminStyleConfig(value ?? readStoredAdminThemeConfig());
  const modeVars = themeMode === 'dark' ? compiled.darkVars : compiled.lightVars;
  const primaryColor = getAdminPrimaryColor(themeMode, compiled.config);

  if (options?.persist !== false) {
    storeAdminThemeConfig(compiled.config);
  }

  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    Object.entries(compiled.chromeVars).forEach(([key, currentValue]) => {
      root.style.setProperty(key, currentValue);
    });
    Object.entries(modeVars).forEach(([key, currentValue]) => {
      root.style.setProperty(key, currentValue);
    });
    Object.entries(compiled.rootDataAttributes).forEach(([attr, attrValue]) => {
      root.setAttribute(attr, attrValue);
    });

    const meta = ensureThemeColorMeta();
    if (meta) {
      meta.setAttribute('content', primaryColor);
    }
  }

  return compiled.config;
};
