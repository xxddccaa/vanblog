import type { ContrastAuditResult, StyleMode } from '../types.js';

export type AdminStylePresetId =
  | 'macos-studio'
  | 'linear-graphite'
  | 'warm-paper'
  | 'nordic-mist'
  | 'botanical-sage'
  | 'high-contrast-mono'
  | 'pop-bento'
  | 'neo-brutal'
  | 'aurora-glass'
  | 'acid-terminal'
  | 'catppuccin-lavender'
  | 'rose-pine'
  | 'tokyo-night'
  | 'sakura-studio'
  | 'terracotta-craft'
  | 'espresso-ink'
  | 'cobalt-blueprint'
  | 'solarized-craft'
  | 'custom';

export type BuiltInAdminStylePresetId = Exclude<AdminStylePresetId, 'custom'>;

export type AdminStylePresetCategory = 'minimal' | 'editorial' | 'expressive';

export type AdminChromeRadius = 'sharp' | 'balanced' | 'soft';

export type AdminChromeShellLayout = 'classic' | 'floating';

export type AdminChromeElevation = 'bordered' | 'elevated' | 'translucent' | 'brutal';

export type AdminChromeDensity = 'compact' | 'comfortable' | 'relaxed';

export type AdminChromeTypography = 'sans-studio' | 'mono-accent' | 'editorial-writing';

export type AdminEditorPreviewMode = 'follow-admin' | 'writing-paper' | 'match-site';

export type AdminCodeThemeId =
  | 'github-clean'
  | 'one-dark-pro'
  | 'nord-frost'
  | 'warm-ink'
  | 'catppuccin'
  | 'rose-pine'
  | 'tokyo-night'
  | 'solarized-craft';

export type AdminPaletteTokenKey =
  | 'canvas'
  | 'sider'
  | 'surface'
  | 'surfaceSubtle'
  | 'surfaceElevated'
  | 'ink'
  | 'inkSecondary'
  | 'inkMuted'
  | 'border'
  | 'borderStrong'
  | 'accent'
  | 'accentHover'
  | 'accentInk'
  | 'accentSoft'
  | 'success'
  | 'warning'
  | 'danger'
  | 'info';

export type AdminPaletteTokens = Record<AdminPaletteTokenKey, string>;

export type AdminPaletteTokenOverrides = Partial<Record<AdminPaletteTokenKey, string>>;

export interface AdminPaletteDefinition {
  id: string;
  mode: StyleMode;
  label: string;
  englishLabel: string;
  description: string;
  swatches: [string, string, string, string];
  tokens: AdminPaletteTokens;
}

export interface AdminChromeConfig {
  radius: AdminChromeRadius;
  elevation: AdminChromeElevation;
  density: AdminChromeDensity;
  typography: AdminChromeTypography;
  shellLayout: AdminChromeShellLayout;
}

export interface AdminEditorStyleConfig {
  previewMode: AdminEditorPreviewMode;
  codeTheme: AdminCodeThemeId;
  maxWidthCh: number;
}

export interface AdminCustomPaletteOverrides {
  light?: AdminPaletteTokenOverrides;
  dark?: AdminPaletteTokenOverrides;
}

export interface AdminStyleConfigV1 {
  version: 1;
  presetId: AdminStylePresetId;
  lightPaletteId: string;
  darkPaletteId: string;
  chrome: AdminChromeConfig;
  editor: AdminEditorStyleConfig;
  customTokens?: AdminCustomPaletteOverrides;
  /** Backwards-compatible mirror fields for legacy consumers and API checks. */
  lightPrimaryColor: string;
  darkPrimaryColor: string;
  lightBackgroundColor: string;
  darkBackgroundColor: string;
}

export interface AdminStylePresetDefinition {
  id: BuiltInAdminStylePresetId;
  label: string;
  description: string;
  category: AdminStylePresetCategory;
  config: AdminStyleConfigV1;
}

export interface AdminAntdThemeTokens {
  colorPrimary: string;
  colorInfo: string;
  colorSuccess: string;
  colorWarning: string;
  colorError: string;
  colorBgBase: string;
  colorBgLayout: string;
  colorBgContainer: string;
  colorBgElevated: string;
  colorBgSpotlight: string;
  colorBorder: string;
  colorBorderSecondary: string;
  colorText: string;
  colorTextSecondary: string;
  colorTextTertiary: string;
  colorFillSecondary: string;
  colorFillTertiary: string;
  colorLink: string;
  colorLinkHover: string;
  borderRadius: number;
  borderRadiusLG: number;
  borderRadiusSM: number;
  fontFamily: string;
  fontFamilyCode: string;
  controlHeight: number;
  controlHeightLG: number;
  controlHeightSM: number;
  boxShadowSecondary: string;
  siderBg: string;
  siderBorder: string;
  menuItemSelectedBg: string;
  menuItemSelectedColor: string;
  menuItemHoverBg: string;
  tableHeaderBg: string;
  tableRowHoverBg: string;
  cardBg: string;
  cardBorder: string;
}

export interface AdminCodeThemeSyntaxTokens {
  panelBg: string;
  panelBorder: string;
  headerBg: string;
  bodyText: string;
  mutedText: string;
  comment: string;
  keyword: string;
  string: string;
  number: string;
  title: string;
  attr: string;
  variable: string;
  addition: string;
  deletion: string;
  meta: string;
}

export interface AdminCodeThemeDefinition {
  id: AdminCodeThemeId;
  label: string;
  description: string;
  light: AdminCodeThemeSyntaxTokens;
  dark: AdminCodeThemeSyntaxTokens;
}

export interface AdminModeEditorTheme {
  surface: string;
  writingSurface: string;
  ink: string;
  inkSecondary: string;
  inkMuted: string;
  border: string;
  borderStrong: string;
  accent: string;
  accentSoft: string;
  quoteBg: string;
  quoteBorder: string;
  quoteInk: string;
  inlineCodeBg: string;
  inlineCodeInk: string;
  tableHeaderBg: string;
  tableStripeBg: string;
  cmBg: string;
  cmGutter: string;
  cmText: string;
  cmMuted: string;
  cmHeader: string;
  cmLink: string;
  cmQuote: string;
  cmComment: string;
  cmString: string;
  cmKeyword: string;
  code: AdminCodeThemeSyntaxTokens;
}

export interface CompiledAdminStyleBundle {
  config: AdminStyleConfigV1;
  lightPalette: AdminPaletteDefinition;
  darkPalette: AdminPaletteDefinition;
  lightTokens: AdminPaletteTokens;
  darkTokens: AdminPaletteTokens;
  chromeVars: Record<string, string>;
  lightVars: Record<string, string>;
  darkVars: Record<string, string>;
  antdTokens: {
    light: AdminAntdThemeTokens;
    dark: AdminAntdThemeTokens;
  };
  editorTheme: {
    light: AdminModeEditorTheme;
    dark: AdminModeEditorTheme;
  };
  rootDataAttributes: Record<string, string>;
  contrastAudit: {
    light: ContrastAuditResult;
    dark: ContrastAuditResult;
  };
}

export type AdminStrictValidationResult =
  | { valid: true; config: AdminStyleConfigV1 }
  | { valid: false; errors: string[] };
