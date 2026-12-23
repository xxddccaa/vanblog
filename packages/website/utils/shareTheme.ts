import {
  compileStyleConfig,
  getRawContrastRatio,
  normalizeHexColor,
  normalizeStyleConfig,
  type StyleConfigV1,
  type SurfaceElevation,
  type SurfaceId,
  type SurfaceTypography,
} from '@vanblog/style-engine';

export type PosterThemeMode = 'light' | 'dark';
export type PosterModeOverride = 'auto' | 'light' | 'dark';
export type PosterMotif = 'grid' | 'glow' | 'editorial' | 'dots';

export interface SharePalette {
  bg: string;
  surface: string;
  surfaceMuted: string;
  surfaceElevated: string;
  ink: string;
  inkSecondary: string;
  inkMuted: string;
  border: string;
  borderStrong: string;
  accent: string;
  accentHover: string;
  accentInk: string;
  accentSoft: string;
  quoteBg: string;
  quoteBorder: string;
  quoteInk: string;
  codeBg: string;
  codeInk: string;
}

export interface ResolvedShareTheme {
  mode: PosterThemeMode;
  presetId: string;
  surfaceId: SurfaceId;
  typography: SurfaceTypography;
  elevation: SurfaceElevation;
  motif: PosterMotif;
  radius: {
    sm: number;
    md: number;
    lg: number;
    pill: number;
  };
  palette: SharePalette;
  qr: {
    bg: string;
    fg: string;
  };
  fonts: {
    heading: string;
    body: string;
    mono: string;
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function normalizeColorToHex(value: unknown): string | null {
  const direct = normalizeHexColor(value);
  if (direct) {
    return direct;
  }
  if (typeof value !== 'string') {
    return null;
  }
  const rgbMatch = value
    .trim()
    .match(/^rgba?\(\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})(?:\s*[,/]\s*[\d.]+)?\s*\)$/i);
  if (!rgbMatch) {
    return null;
  }
  const channels = [rgbMatch[1], rgbMatch[2], rgbMatch[3]].map((part) =>
    clamp(Number.parseInt(part, 10), 0, 255),
  );
  return `#${channels.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`;
}

function hexToRgbChannels(hex: string): [number, number, number] {
  const safe = normalizeHexColor(hex) ?? '#0f172a';
  return [
    Number.parseInt(safe.slice(1, 3), 16),
    Number.parseInt(safe.slice(3, 5), 16),
    Number.parseInt(safe.slice(5, 7), 16),
  ];
}

export function hexWithAlpha(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgbChannels(hex);
  const clamped = clamp(alpha, 0, 1);
  return `rgba(${r}, ${g}, ${b}, ${Number(clamped.toFixed(3))})`;
}

export function mixHexColors(baseHex: string, targetHex: string, weight: number): string {
  const t = clamp(weight, 0, 1);
  const [r1, g1, b1] = hexToRgbChannels(baseHex);
  const [r2, g2, b2] = hexToRgbChannels(targetHex);
  const r = Math.round(r1 + (r2 - r1) * t);
  const g = Math.round(g1 + (g2 - g1) * t);
  const b = Math.round(b1 + (b2 - b1) * t);
  return `#${[r, g, b].map((channel) => clamp(channel, 0, 255).toString(16).padStart(2, '0')).join('')}`;
}

export function resolveContrastSafeColor(
  preferredFg: string,
  backgroundHex: string,
  minRatio = 4.5,
  lightFallback = '#f8fafc',
  darkFallback = '#0f172a',
): string {
  const safeBg = normalizeHexColor(backgroundHex) ?? '#ffffff';
  const safeFg = normalizeHexColor(preferredFg);
  if (safeFg && getRawContrastRatio(safeFg, safeBg) >= minRatio) {
    return safeFg;
  }
  const lightRatio = getRawContrastRatio(lightFallback, safeBg);
  const darkRatio = getRawContrastRatio(darkFallback, safeBg);
  return lightRatio >= darkRatio ? lightFallback : darkFallback;
}

export function resolveQrColors(palette: SharePalette, mode: PosterThemeMode): { bg: string; fg: string } {
  // Always keep a bright quiet zone so mobile scanners read reliably across dark and neon themes.
  const qrBg =
    mode === 'light'
      ? mixHexColors('#ffffff', palette.surfaceMuted, 0.2)
      : '#ffffff';
  const preferredFg = mode === 'light' ? palette.ink : palette.bg;
  const fg = resolveContrastSafeColor(preferredFg, qrBg, 7, '#0f172a', '#0f172a');
  return { bg: qrBg, fg };
}

export function parsePxValue(raw: unknown, fallback: number): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.max(0, raw);
  }
  if (typeof raw !== 'string') {
    return fallback;
  }
  const parsed = Number.parseFloat(raw.trim());
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  return Math.max(0, parsed);
}

export function resolveSurfaceMotif(surfaceId: SurfaceId): PosterMotif {
  switch (surfaceId) {
    case 'paper-editorial':
      return 'editorial';
    case 'card-soft':
      return 'glow';
    case 'glass-modern':
      return 'dots';
    case 'crisp':
    default:
      return 'grid';
  }
}

export function resolveTargetMode(
  override: PosterModeOverride | undefined,
  activeMode: PosterThemeMode,
): PosterThemeMode {
  if (override === 'light' || override === 'dark') {
    return override;
  }
  return activeMode;
}

function stableSerializeStyleConfig(config: StyleConfigV1): string {
  const sortTokenMap = (map?: Record<string, string>) => {
    if (!map) {
      return [];
    }
    return Object.keys(map)
      .sort()
      .map((key) => [key, map[key]]);
  };
  return JSON.stringify({
    v: config.version,
    p: config.presetId,
    m: config.defaultMode,
    s: config.surfaceId,
    sf: config.surface,
    lp: config.lightPaletteId,
    dp: config.darkPaletteId,
    cl: sortTokenMap(config.customTokens?.light),
    cd: sortTokenMap(config.customTokens?.dark),
  });
}

export function getStyleThemeDigest(
  styleConfig?: unknown,
  legacyDefaultTheme?: unknown,
): string {
  const normalized = normalizeStyleConfig(styleConfig, {
    defaultTheme:
      legacyDefaultTheme === 'light' || legacyDefaultTheme === 'dark'
        ? legacyDefaultTheme
        : undefined,
  });
  const seed = stableSerializeStyleConfig(normalized);
  let hash = 0x811c9dc5;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function buildShareThemeFromStyleConfig(
  styleConfig?: unknown,
  modeOverride: PosterModeOverride = 'auto',
  fallbackMode?: PosterThemeMode,
): ResolvedShareTheme {
  const compiled = compileStyleConfig(styleConfig);
  const baseMode: PosterThemeMode = fallbackMode ?? compiled.config.defaultMode;
  const mode = resolveTargetMode(modeOverride, baseMode);
  const rawTokens = mode === 'dark' ? compiled.darkTokens : compiled.lightTokens;
  const surfaceVars = compiled.surfaceVars;

  const palette: SharePalette = {
    bg: normalizeHexColor(rawTokens.bg) ?? (mode === 'dark' ? '#0b1120' : '#f8fafc'),
    surface: normalizeHexColor(rawTokens.surface) ?? (mode === 'dark' ? '#111827' : '#ffffff'),
    surfaceMuted:
      normalizeHexColor(rawTokens.surfaceMuted) ?? (mode === 'dark' ? '#1e293b' : '#f1f5f9'),
    surfaceElevated:
      normalizeHexColor(rawTokens.surfaceElevated) ?? (mode === 'dark' ? '#1f2937' : '#ffffff'),
    ink: normalizeHexColor(rawTokens.ink) ?? (mode === 'dark' ? '#f8fafc' : '#0f172a'),
    inkSecondary:
      normalizeHexColor(rawTokens.inkSecondary) ?? (mode === 'dark' ? '#cbd5e1' : '#334155'),
    inkMuted:
      normalizeHexColor(rawTokens.inkMuted) ?? (mode === 'dark' ? '#94a3b8' : '#64748b'),
    border: normalizeHexColor(rawTokens.border) ?? (mode === 'dark' ? '#334155' : '#e2e8f0'),
    borderStrong:
      normalizeHexColor(rawTokens.borderStrong) ?? (mode === 'dark' ? '#475569' : '#cbd5e1'),
    accent: normalizeHexColor(rawTokens.accent) ?? '#4f46e5',
    accentHover: normalizeHexColor(rawTokens.accentHover) ?? '#4338ca',
    accentInk: '#ffffff',
    accentSoft:
      normalizeHexColor(rawTokens.accentSoft) ?? (mode === 'dark' ? '#1e293b' : '#eef2ff'),
    quoteBg:
      normalizeHexColor(rawTokens.quoteBg) ?? (mode === 'dark' ? '#172033' : '#f8fafc'),
    quoteBorder: normalizeHexColor(rawTokens.quoteBorder) ?? '#4f46e5',
    quoteInk:
      normalizeHexColor(rawTokens.quoteInk) ?? (mode === 'dark' ? '#cbd5e1' : '#475569'),
    codeBg: normalizeHexColor(rawTokens.codeBg) ?? '#0f172a',
    codeInk: normalizeHexColor(rawTokens.codeInk) ?? '#e2e8f0',
  };

  palette.accentInk = resolveContrastSafeColor(
    normalizeHexColor(rawTokens.accentInk) ?? '#ffffff',
    palette.accent,
    4.5,
  );

  return {
    mode,
    presetId: compiled.config.presetId,
    surfaceId: compiled.config.surfaceId,
    typography: compiled.config.surface.typography,
    elevation: compiled.config.surface.elevation,
    motif: resolveSurfaceMotif(compiled.config.surfaceId),
    radius: {
      sm: parsePxValue(surfaceVars['--vb-radius-sm'], 6),
      md: parsePxValue(surfaceVars['--vb-radius-md'], 10),
      lg: parsePxValue(surfaceVars['--vb-radius-lg'], 14),
      pill: parsePxValue(surfaceVars['--vb-radius-pill'], 9999),
    },
    palette,
    qr: resolveQrColors(palette, mode),
    fonts: {
      heading: surfaceVars['--vb-font-heading'] || surfaceVars['--vb-font-sans'] || 'system-ui, sans-serif',
      body: surfaceVars['--vb-font-body'] || surfaceVars['--vb-font-sans'] || 'system-ui, sans-serif',
      mono: surfaceVars['--vb-font-mono'] || 'ui-monospace, SFMono-Regular, Menlo, monospace',
    },
  };
}
