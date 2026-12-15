import { getRawContrastRatio, normalizeHexColor } from '../contrast.js';
import type { ContrastAuditResult, ContrastCheckItem, StyleMode } from '../types.js';
import { ADMIN_CODE_THEMES, getAdminCodeThemeById } from './codeThemes.js';
import { ADMIN_PALETTE_TOKEN_KEYS, getAdminPaletteById } from './palettes.js';
import { normalizeAdminStyleConfig } from './schema.js';
import type {
  AdminAntdThemeTokens,
  AdminChromeConfig,
  AdminChromeDensity,
  AdminChromeElevation,
  AdminChromeRadius,
  AdminChromeTypography,
  AdminModeEditorTheme,
  AdminPaletteTokenKey,
  AdminPaletteTokenOverrides,
  AdminPaletteTokens,
  AdminStyleConfigV1,
  CompiledAdminStyleBundle,
} from './types.js';

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function parseHexRgb(hex: string): { r: number; g: number; b: number } | null {
  const clean = normalizeHexColor(hex);
  if (!clean) {
    return null;
  }
  const numeric = Number.parseInt(clean.slice(1), 16);
  return {
    r: (numeric >> 16) & 255,
    g: (numeric >> 8) & 255,
    b: numeric & 255,
  };
}

function toHexRgb(rgb: { r: number; g: number; b: number }): string {
  return `#${[rgb.r, rgb.g, rgb.b]
    .map((channel) => clamp(Math.round(channel), 0, 255).toString(16).padStart(2, '0'))
    .join('')}`;
}

function mixHex(base: string, overlay: string, weight: number): string {
  const left = parseHexRgb(base);
  const right = parseHexRgb(overlay);
  if (!left || !right) {
    return normalizeHexColor(base) ?? base;
  }
  const ratio = clamp(weight, 0, 1);
  return toHexRgb({
    r: left.r + (right.r - left.r) * ratio,
    g: left.g + (right.g - left.g) * ratio,
    b: left.b + (right.b - left.b) * ratio,
  });
}

function toRgba(hex: string, alpha: number): string {
  const rgb = parseHexRgb(hex);
  if (!rgb) {
    return hex;
  }
  return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${alpha})`;
}

function chooseAccessibleAccentInk(accentHex: string): string {
  const whiteContrast = getRawContrastRatio('#ffffff', accentHex);
  const darkContrast = getRawContrastRatio('#090d14', accentHex);
  return whiteContrast >= darkContrast ? '#ffffff' : '#090d14';
}

function mergeAdminPaletteTokens(
  base: AdminPaletteTokens,
  overrides: AdminPaletteTokenOverrides | undefined,
  mode: StyleMode,
): AdminPaletteTokens {
  const merged: AdminPaletteTokens = { ...base };
  if (!overrides) {
    return merged;
  }

  for (const key of ADMIN_PALETTE_TOKEN_KEYS) {
    const candidate = overrides[key];
    if (candidate) {
      const cleanHex = normalizeHexColor(candidate);
      if (cleanHex) {
        merged[key] = cleanHex;
      }
    }
  }

  const isDark = mode === 'dark';

  // Derive stepped chrome surfaces when canvas is customized without explicit surface overrides.
  if (overrides.canvas && normalizeHexColor(overrides.canvas) !== base.canvas) {
    const customCanvas = merged.canvas;
    if (!overrides.sider) {
      merged.sider = isDark
        ? mixHex(customCanvas, '#ffffff', 0.032)
        : mixHex(customCanvas, '#0f172a', 0.035);
    }
    if (!overrides.surface) {
      merged.surface = isDark
        ? mixHex(customCanvas, '#ffffff', 0.055)
        : mixHex(customCanvas, '#ffffff', 0.85);
    }
    if (!overrides.surfaceSubtle) {
      merged.surfaceSubtle = isDark
        ? mixHex(customCanvas, '#ffffff', 0.085)
        : mixHex(customCanvas, '#ffffff', 0.55);
    }
    if (!overrides.surfaceElevated) {
      merged.surfaceElevated = isDark ? mixHex(customCanvas, '#ffffff', 0.11) : '#ffffff';
    }
  }

  if (overrides.accent) {
    if (!overrides.accentInk) {
      merged.accentInk = chooseAccessibleAccentInk(merged.accent);
    }
    if (!overrides.accentSoft) {
      merged.accentSoft = isDark
        ? mixHex(merged.surface, merged.accent, 0.2)
        : mixHex(merged.surface, merged.accent, 0.11);
    }
    if (!overrides.accentHover) {
      merged.accentHover = isDark
        ? mixHex(merged.accent, '#ffffff', 0.14)
        : mixHex(merged.accent, '#0f172a', 0.12);
    }
  }

  return merged;
}

const ADMIN_CONTRAST_PAIRS: ReadonlyArray<{
  id: string;
  label: string;
  fgKey: keyof AdminPaletteTokens;
  bgKey: keyof AdminPaletteTokens;
  minRatio: number;
}> = [
  { id: 'ink-on-canvas', label: 'Primary text on canvas', fgKey: 'ink', bgKey: 'canvas', minRatio: 4.5 },
  {
    id: 'ink-on-surface',
    label: 'Primary text on card surface',
    fgKey: 'ink',
    bgKey: 'surface',
    minRatio: 4.5,
  },
  { id: 'ink-on-sider', label: 'Primary text on sidebar', fgKey: 'ink', bgKey: 'sider', minRatio: 4.5 },
  {
    id: 'secondary-on-surface',
    label: 'Secondary text on card surface',
    fgKey: 'inkSecondary',
    bgKey: 'surface',
    minRatio: 4.5,
  },
  {
    id: 'muted-on-surface',
    label: 'Muted metadata on card surface',
    fgKey: 'inkMuted',
    bgKey: 'surface',
    minRatio: 4.5,
  },
  {
    id: 'accent-on-surface',
    label: 'Accent link text on card surface',
    fgKey: 'accent',
    bgKey: 'surface',
    minRatio: 4.5,
  },
  {
    id: 'accent-on-soft',
    label: 'Selected label on soft accent pill',
    fgKey: 'accent',
    bgKey: 'accentSoft',
    minRatio: 4.5,
  },
  {
    id: 'accent-ink-on-accent',
    label: 'Button label on primary accent',
    fgKey: 'accentInk',
    bgKey: 'accent',
    minRatio: 4.5,
  },
];

export function auditAdminPaletteContrast(
  tokens: AdminPaletteTokens,
  mode: StyleMode,
): ContrastAuditResult {
  const checks: ContrastCheckItem[] = ADMIN_CONTRAST_PAIRS.map((pair) => {
    const foreground = normalizeHexColor(tokens[pair.fgKey]) ?? '#000000';
    const background = normalizeHexColor(tokens[pair.bgKey]) ?? '#ffffff';
    const rawRatio = getRawContrastRatio(foreground, background);
    const ratio = Math.floor(rawRatio * 100) / 100;
    return {
      id: pair.id,
      label: pair.label,
      foreground,
      background,
      ratio,
      minRatio: pair.minRatio,
      pass: rawRatio >= pair.minRatio,
    };
  });

  const minRatioObserved = checks.reduce(
    (lowest, item) => (item.ratio < lowest ? item.ratio : lowest),
    Number.POSITIVE_INFINITY,
  );

  return {
    mode,
    pass: checks.every((item) => item.pass),
    minRatioObserved: Number.isFinite(minRatioObserved) ? minRatioObserved : 0,
    checks,
  };
}

const RADIUS_METRICS: Record<
  AdminChromeRadius,
  { sm: number; md: number; lg: number }
> = {
  sharp: { sm: 4, md: 6, lg: 8 },
  balanced: { sm: 6, md: 8, lg: 12 },
  soft: { sm: 8, md: 12, lg: 16 },
};

const DENSITY_METRICS: Record<
  AdminChromeDensity,
  {
    controlHeight: number;
    controlHeightLG: number;
    controlHeightSM: number;
    pagePadding: string;
    cardPadding: string;
    gap: string;
  }
> = {
  compact: {
    controlHeight: 28,
    controlHeightLG: 36,
    controlHeightSM: 22,
    pagePadding: '14px',
    cardPadding: '16px',
    gap: '12px',
  },
  comfortable: {
    controlHeight: 32,
    controlHeightLG: 40,
    controlHeightSM: 24,
    pagePadding: '20px',
    cardPadding: '20px',
    gap: '16px',
  },
  relaxed: {
    controlHeight: 36,
    controlHeightLG: 44,
    controlHeightSM: 28,
    pagePadding: '24px',
    cardPadding: '24px',
    gap: '20px',
  },
};

const TYPOGRAPHY_METRICS: Record<
  AdminChromeTypography,
  {
    sans: string;
    mono: string;
    writing: string;
  }
> = {
  'sans-studio': {
    sans: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif",
    mono: "'JetBrains Mono', 'SFMono-Regular', Menlo, Monaco, Consolas, 'Liberation Mono', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', monospace",
    writing:
      "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Segoe UI', Roboto, sans-serif",
  },
  'mono-accent': {
    sans: "'Inter', -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Segoe UI', Roboto, sans-serif",
    mono: "'JetBrains Mono', 'Fira Code', 'SFMono-Regular', Menlo, Monaco, Consolas, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', monospace",
    writing:
      "'Inter', -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Segoe UI', sans-serif",
  },
  'editorial-writing': {
    sans: "-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Segoe UI', Roboto, sans-serif",
    mono: "'JetBrains Mono', 'SFMono-Regular', Menlo, Consolas, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', monospace",
    writing: "'Noto Serif SC', 'Source Han Serif SC', 'Songti SC', Georgia, 'Times New Roman', serif",
  },
};

const ELEVATION_SHADOWS: Record<
  AdminChromeElevation,
  {
    lightCard: string;
    darkCard: string;
    lightElevated: string;
    darkElevated: string;
    siderBackdrop: string;
  }
> = {
  bordered: {
    lightCard: 'none',
    darkCard: 'none',
    lightElevated: '0 8px 24px rgba(15, 23, 42, 0.08)',
    darkElevated: '0 12px 28px rgba(0, 0, 0, 0.36)',
    siderBackdrop: 'none',
  },
  elevated: {
    lightCard: '0 1px 2px rgba(15, 23, 42, 0.05), 0 6px 20px rgba(15, 23, 42, 0.04)',
    darkCard: '0 1px 2px rgba(0, 0, 0, 0.22), 0 10px 28px rgba(0, 0, 0, 0.22)',
    lightElevated: '0 14px 36px rgba(15, 23, 42, 0.11)',
    darkElevated: '0 18px 42px rgba(0, 0, 0, 0.45)',
    siderBackdrop: 'none',
  },
  translucent: {
    lightCard: '0 1px 2px rgba(15, 23, 42, 0.04), 0 4px 14px rgba(15, 23, 42, 0.03)',
    darkCard: '0 1px 2px rgba(0, 0, 0, 0.2), 0 6px 20px rgba(0, 0, 0, 0.2)',
    lightElevated: '0 16px 38px rgba(15, 23, 42, 0.1)',
    darkElevated: '0 18px 44px rgba(0, 0, 0, 0.48)',
    siderBackdrop: 'blur(14px) saturate(160%)',
  },
  brutal: {
    lightCard: '3px 3px 0 rgba(15, 23, 42, 0.82)',
    darkCard: '3px 3px 0 rgba(255, 255, 255, 0.52)',
    lightElevated: '4px 4px 0 rgba(15, 23, 42, 0.9)',
    darkElevated: '4px 4px 0 rgba(255, 255, 255, 0.6)',
    siderBackdrop: 'none',
  },
};

function buildChromeVars(config: AdminStyleConfigV1): Record<string, string> {
  const radius = RADIUS_METRICS[config.chrome.radius];
  const density = DENSITY_METRICS[config.chrome.density];
  const typo = TYPOGRAPHY_METRICS[config.chrome.typography];
  const elevation = ELEVATION_SHADOWS[config.chrome.elevation];

  return {
    '--admin-radius-sm': `${radius.sm}px`,
    '--admin-radius-md': `${radius.md}px`,
    '--admin-radius-lg': `${radius.lg}px`,
    '--admin-density-padding': density.pagePadding,
    '--admin-card-padding': density.cardPadding,
    '--admin-density-gap': density.gap,
    '--admin-font-sans': typo.sans,
    '--admin-font-mono': typo.mono,
    '--admin-font-writing': typo.writing,
    '--admin-sider-backdrop': elevation.siderBackdrop,
    '--admin-card-border-width': config.chrome.elevation === 'brutal' ? '2px' : '1px',
    '--admin-shell-canvas-radius': config.chrome.shellLayout === 'floating' ? '16px' : '0px',
    '--admin-editor-max-width': `${config.editor.maxWidthCh}ch`,
  };
}

function buildModeEditorTheme(
  tokens: AdminPaletteTokens,
  mode: StyleMode,
  config: AdminStyleConfigV1,
): AdminModeEditorTheme {
  const isDark = mode === 'dark';
  const codeDef = getAdminCodeThemeById(config.editor.codeTheme) ?? ADMIN_CODE_THEMES[0];
  const code = isDark ? codeDef.dark : codeDef.light;
  const writingSurface = isDark
    ? mixHex(tokens.surface, '#221b14', 0.28)
    : mixHex(tokens.surface, '#fbf6ea', 0.72);

  return {
    surface: tokens.surface,
    writingSurface,
    ink: tokens.ink,
    inkSecondary: tokens.inkSecondary,
    inkMuted: tokens.inkMuted,
    border: tokens.border,
    borderStrong: tokens.borderStrong,
    accent: tokens.accent,
    accentSoft: tokens.accentSoft,
    quoteBg: isDark
      ? mixHex(tokens.surface, tokens.accent, 0.1)
      : mixHex(tokens.surface, tokens.accent, 0.06),
    quoteBorder: tokens.accent,
    quoteInk: tokens.inkSecondary,
    inlineCodeBg: isDark ? tokens.surfaceSubtle : mixHex(tokens.surfaceSubtle, tokens.accent, 0.06),
    inlineCodeInk: isDark ? mixHex(tokens.accent, tokens.ink, 0.45) : tokens.accentHover,
    tableHeaderBg: tokens.surfaceSubtle,
    tableStripeBg: isDark
      ? mixHex(tokens.surface, '#ffffff', 0.025)
      : mixHex(tokens.surface, tokens.canvas, 0.45),
    cmBg: tokens.surface,
    cmGutter: tokens.surfaceSubtle,
    cmText: tokens.ink,
    cmMuted: tokens.inkMuted,
    cmHeader: tokens.accent,
    cmLink: isDark ? mixHex(tokens.accent, '#93c5fd', 0.25) : tokens.accentHover,
    cmQuote: tokens.inkSecondary,
    cmComment: tokens.inkMuted,
    cmString: isDark ? '#86efac' : '#15803d',
    cmKeyword: isDark ? '#c4b5fd' : '#6d28d9',
    code,
  };
}

function buildModeCssVars(
  tokens: AdminPaletteTokens,
  mode: StyleMode,
  chrome: AdminChromeConfig,
  editorTheme: AdminModeEditorTheme,
): Record<string, string> {
  const isDark = mode === 'dark';
  const elevation = ELEVATION_SHADOWS[chrome.elevation];
  const cardShadow = isDark ? elevation.darkCard : elevation.lightCard;
  const elevatedShadow = isDark ? elevation.darkElevated : elevation.lightElevated;
  const siderSurface =
    chrome.elevation === 'translucent' ? toRgba(tokens.sider, isDark ? 0.86 : 0.88) : tokens.sider;

  const authBackground = isDark
    ? `radial-gradient(circle at top, ${toRgba(tokens.accent, 0.14)}, transparent 45%), linear-gradient(180deg, ${tokens.sider} 0%, ${tokens.canvas} 100%)`
    : `radial-gradient(circle at top, ${toRgba(tokens.accent, 0.12)}, transparent 42%), radial-gradient(circle at bottom right, ${toRgba(tokens.accent, 0.06)}, transparent 36%), linear-gradient(180deg, ${mixHex(tokens.canvas, '#ffffff', 0.5)} 0%, ${tokens.canvas} 100%)`;

  return {
    '--admin-canvas-bg': tokens.canvas,
    '--admin-ink': tokens.ink,
    '--admin-ink-secondary': tokens.inkSecondary,
    '--admin-ink-muted': tokens.inkMuted,
    '--admin-accent': tokens.accent,
    '--admin-accent-hover': tokens.accentHover,
    '--admin-accent-ink': tokens.accentInk,
    '--admin-accent-soft': tokens.accentSoft,
    '--admin-border': tokens.border,
    '--admin-border-strong': tokens.borderStrong,
    '--admin-status-success': tokens.success,
    '--admin-status-warning': tokens.warning,
    '--admin-status-danger': tokens.danger,
    '--admin-status-info': tokens.info,
    '--admin-card-shadow': cardShadow,
    '--admin-elevated-shadow': elevatedShadow,
    '--admin-writing-paper-bg': editorTheme.writingSurface,
    '--admin-code-panel-bg': editorTheme.code.panelBg,
    '--admin-code-panel-border': editorTheme.code.panelBorder,
    '--admin-code-header-bg': editorTheme.code.headerBg,
    '--admin-code-body-text': editorTheme.code.bodyText,
    '--admin-code-muted-text': editorTheme.code.mutedText,
    '--admin-cm-bg': editorTheme.cmBg,
    '--admin-cm-gutter': editorTheme.cmGutter,
    '--admin-cm-text': editorTheme.cmText,
    '--admin-cm-muted': editorTheme.cmMuted,
    '--admin-cm-header': editorTheme.cmHeader,
    '--admin-cm-link': editorTheme.cmLink,
    '--admin-cm-quote': editorTheme.cmQuote,
    '--admin-cm-comment': editorTheme.cmComment,
    '--admin-cm-string': editorTheme.cmString,
    '--admin-cm-keyword': editorTheme.cmKeyword,

    // Legacy compatibility variables preserved across all admin modules.
    '--admin-primary': tokens.accent,
    '--admin-primary-soft-bg': tokens.accentSoft,
    '--admin-primary-soft-hover': toRgba(tokens.accent, isDark ? 0.24 : 0.16),
    '--admin-primary-soft-active': toRgba(tokens.accent, isDark ? 0.3 : 0.22),
    '--admin-primary-soft-border': toRgba(tokens.accent, isDark ? 0.32 : 0.22),
    '--admin-primary-strong-shadow': toRgba(tokens.accent, isDark ? 0.28 : 0.18),
    '--admin-primary-text': tokens.accent,
    '--admin-primary-link': tokens.accent,
    '--admin-app-background': tokens.canvas,
    '--admin-auth-background': authBackground,
    '--admin-auth-panel-bg': isDark ? tokens.surface : 'rgba(255, 255, 255, 0.92)',
    '--admin-auth-panel-border': tokens.borderStrong,
    '--admin-auth-panel-shadow': elevatedShadow,
    '--admin-auth-text': tokens.ink,
    '--admin-auth-text-secondary': tokens.inkSecondary,
    '--admin-auth-input-bg': isDark ? tokens.surfaceSubtle : tokens.surface,
    '--admin-auth-input-border': tokens.borderStrong,
    '--admin-auth-link': tokens.accent,
    '--admin-loading-color': tokens.accent,
    '--admin-surface-bg': tokens.surface,
    '--admin-surface-bg-subtle': tokens.surfaceSubtle,
    '--admin-surface-bg-elevated': tokens.surfaceElevated,
    '--admin-surface-border': tokens.border,
    '--admin-document-tree-bg': tokens.sider,
    '--admin-document-editor-bg': tokens.surface,
    '--admin-document-preview-bg-soft': tokens.accentSoft,
    '--admin-document-preview-bg': tokens.surface,
    '--admin-document-toolbar-bg': tokens.surfaceSubtle,
    '--admin-document-scroll-track': isDark ? toRgba('#ffffff', 0.04) : tokens.surfaceSubtle,
    '--admin-document-scroll-thumb': isDark ? toRgba('#ffffff', 0.16) : tokens.borderStrong,
    '--admin-document-code-btn-text': editorTheme.code.mutedText,
    '--admin-document-code-btn-hover': toRgba('#ffffff', 0.08),
    '--admin-document-code-fade': editorTheme.code.panelBg,
    '--admin-document-divider': tokens.border,
    '--admin-editor-canvas-bg': tokens.canvas,
    '--admin-editor-bg': tokens.surface,
    '--admin-editor-panel-bg': tokens.surfaceSubtle,
    '--admin-editor-panel-bg-alt': tokens.surface,
    '--admin-editor-preview-bg': tokens.surface,
    '--admin-editor-border': tokens.border,
    '--admin-editor-border-strong': tokens.borderStrong,
    '--admin-editor-text': tokens.ink,
    '--admin-editor-muted': tokens.inkSecondary,
    '--admin-editor-subtle': tokens.inkMuted,
    '--admin-editor-accent': tokens.accent,
    '--admin-editor-accent-strong': tokens.accentHover,
    '--admin-editor-hover': toRgba(tokens.accent, isDark ? 0.12 : 0.08),
    '--admin-editor-active': toRgba(tokens.accent, isDark ? 0.2 : 0.14),
    '--admin-editor-selection': toRgba(tokens.accent, isDark ? 0.22 : 0.16),
    '--admin-editor-shadow': cardShadow,
    '--admin-editor-mermaid-bg': tokens.surfaceSubtle,
    '--admin-editor-mermaid-border': tokens.borderStrong,
    '--admin-editor-mermaid-text': tokens.ink,
    '--admin-modal-bg': tokens.surfaceElevated,
    '--admin-modal-bg-subtle': tokens.surfaceSubtle,
    '--admin-modal-border': tokens.border,
    '--admin-modal-text': tokens.ink,
    '--admin-modal-text-secondary': tokens.inkSecondary,
    '--admin-modal-warning-bg': isDark
      ? toRgba(tokens.warning, 0.16)
      : toRgba(tokens.warning, 0.12),
    '--admin-modal-warning-text': tokens.warning,
    '--admin-overlay-mask': isDark ? 'rgba(0, 0, 0, 0.68)' : 'rgba(15, 23, 42, 0.2)',
    '--admin-sider-bg': siderSurface,
    '--admin-sider-text': isDark ? tokens.ink : tokens.inkSecondary,
    '--admin-sider-secondary-text': isDark ? tokens.ink : tokens.inkMuted,
    '--admin-sider-strong-text': tokens.ink,
    '--admin-sider-hover-bg': isDark ? toRgba('#ffffff', 0.055) : toRgba(tokens.ink, 0.045),
    '--admin-sider-selected-bg': tokens.accentSoft,
    '--admin-sider-selected-text': tokens.accent,
    '--admin-sider-border': tokens.border,
    '--admin-table-header-bg': tokens.surfaceSubtle,
  };
}

function buildAntdTokens(
  tokens: AdminPaletteTokens,
  mode: StyleMode,
  chrome: AdminChromeConfig,
): AdminAntdThemeTokens {
  const isDark = mode === 'dark';
  const radius = RADIUS_METRICS[chrome.radius];
  const density = DENSITY_METRICS[chrome.density];
  const typo = TYPOGRAPHY_METRICS[chrome.typography];
  const elevation = ELEVATION_SHADOWS[chrome.elevation];

  return {
    colorPrimary: tokens.accent,
    colorInfo: tokens.info,
    colorSuccess: tokens.success,
    colorWarning: tokens.warning,
    colorError: tokens.danger,
    colorBgBase: tokens.canvas,
    colorBgLayout: tokens.canvas,
    colorBgContainer: tokens.surface,
    colorBgElevated: tokens.surfaceElevated,
    colorBgSpotlight: tokens.surfaceElevated,
    colorBorder: tokens.borderStrong,
    colorBorderSecondary: tokens.border,
    colorText: tokens.ink,
    colorTextSecondary: tokens.inkSecondary,
    colorTextTertiary: tokens.inkMuted,
    colorFillSecondary: tokens.surfaceSubtle,
    colorFillTertiary: isDark ? toRgba('#ffffff', 0.04) : toRgba(tokens.ink, 0.03),
    colorLink: tokens.accent,
    colorLinkHover: tokens.accentHover,
    borderRadius: radius.md,
    borderRadiusLG: radius.lg,
    borderRadiusSM: radius.sm,
    fontFamily: typo.sans,
    fontFamilyCode: typo.mono,
    controlHeight: density.controlHeight,
    controlHeightLG: density.controlHeightLG,
    controlHeightSM: density.controlHeightSM,
    boxShadowSecondary: isDark ? elevation.darkElevated : elevation.lightElevated,
    siderBg: tokens.sider,
    siderBorder: tokens.border,
    menuItemSelectedBg: tokens.accentSoft,
    menuItemSelectedColor: tokens.accent,
    menuItemHoverBg: isDark ? toRgba('#ffffff', 0.055) : toRgba(tokens.ink, 0.045),
    tableHeaderBg: tokens.surfaceSubtle,
    tableRowHoverBg: tokens.surfaceSubtle,
    cardBg: tokens.surface,
    cardBorder: tokens.border,
  };
}

/**
 * Compiles any AdminStyleConfigV1 (or legacy 4-color payload) into resolved
 * light/dark tokens, CSS variables, Ant Design v5 tokens, editor theme tokens,
 * root data attributes, and WCAG contrast audit results.
 */
export function compileAdminStyleConfig(input?: unknown): CompiledAdminStyleBundle {
  const config = normalizeAdminStyleConfig(input);
  const lightPalette = getAdminPaletteById(config.lightPaletteId, 'light')!;
  const darkPalette = getAdminPaletteById(config.darkPaletteId, 'dark')!;

  const lightTokens = mergeAdminPaletteTokens(
    lightPalette.tokens,
    config.customTokens?.light,
    'light',
  );
  const darkTokens = mergeAdminPaletteTokens(
    darkPalette.tokens,
    config.customTokens?.dark,
    'dark',
  );

  const chromeVars = buildChromeVars(config);
  const lightEditorTheme = buildModeEditorTheme(lightTokens, 'light', config);
  const darkEditorTheme = buildModeEditorTheme(darkTokens, 'dark', config);

  const lightVars = buildModeCssVars(lightTokens, 'light', config.chrome, lightEditorTheme);
  const darkVars = buildModeCssVars(darkTokens, 'dark', config.chrome, darkEditorTheme);

  const rootDataAttributes: Record<string, string> = {
    'data-admin-preset': config.presetId,
    'data-admin-radius': config.chrome.radius,
    'data-admin-elevation': config.chrome.elevation,
    'data-admin-density': config.chrome.density,
    'data-admin-typography': config.chrome.typography,
    'data-admin-shell': config.chrome.shellLayout,
    'data-admin-preview-mode': config.editor.previewMode,
    'data-admin-code-theme': config.editor.codeTheme,
  };

  return {
    config,
    lightPalette,
    darkPalette,
    lightTokens,
    darkTokens,
    chromeVars,
    lightVars,
    darkVars,
    antdTokens: {
      light: buildAntdTokens(lightTokens, 'light', config.chrome),
      dark: buildAntdTokens(darkTokens, 'dark', config.chrome),
    },
    editorTheme: {
      light: lightEditorTheme,
      dark: darkEditorTheme,
    },
    rootDataAttributes,
    contrastAudit: {
      light: auditAdminPaletteContrast(lightTokens, 'light'),
      dark: auditAdminPaletteContrast(darkTokens, 'dark'),
    },
  };
}
