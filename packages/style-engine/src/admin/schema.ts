import { isValidHexColor, normalizeHexColor } from '../contrast.js';
import { ADMIN_PALETTE_TOKEN_KEYS, getAdminPaletteById } from './palettes.js';
import {
  ADMIN_CHROME_DENSITY_OPTIONS,
  ADMIN_CHROME_ELEVATION_OPTIONS,
  ADMIN_CHROME_RADIUS_OPTIONS,
  ADMIN_CHROME_SHELL_LAYOUT_OPTIONS,
  ADMIN_CHROME_TYPOGRAPHY_OPTIONS,
  ADMIN_CODE_THEME_OPTIONS,
  ADMIN_EDITOR_PREVIEW_OPTIONS,
  DEFAULT_ADMIN_STYLE_CONFIG,
  getAdminStylePresetById,
} from './presets.js';
import type {
  AdminChromeDensity,
  AdminChromeElevation,
  AdminChromeRadius,
  AdminChromeShellLayout,
  AdminChromeTypography,
  AdminCodeThemeId,
  AdminCustomPaletteOverrides,
  AdminEditorPreviewMode,
  AdminPaletteTokenKey,
  AdminPaletteTokenOverrides,
  AdminStrictValidationResult,
  AdminStyleConfigV1,
} from './types.js';

const RADIUS_SET = new Set<string>(ADMIN_CHROME_RADIUS_OPTIONS.map((item) => item.id));
const ELEVATION_SET = new Set<string>(ADMIN_CHROME_ELEVATION_OPTIONS.map((item) => item.id));
const SHELL_LAYOUT_SET = new Set<string>(ADMIN_CHROME_SHELL_LAYOUT_OPTIONS.map((item) => item.id));
const DENSITY_SET = new Set<string>(ADMIN_CHROME_DENSITY_OPTIONS.map((item) => item.id));
const TYPOGRAPHY_SET = new Set<string>(ADMIN_CHROME_TYPOGRAPHY_OPTIONS.map((item) => item.id));
const PREVIEW_MODE_SET = new Set<string>(ADMIN_EDITOR_PREVIEW_OPTIONS.map((item) => item.id));
const CODE_THEME_SET = new Set<string>(ADMIN_CODE_THEME_OPTIONS.map((item) => item.id));
const ADMIN_PALETTE_KEY_SET = new Set<string>(ADMIN_PALETTE_TOKEN_KEYS);

const ALLOWED_TOP_KEYS = new Set([
  'version',
  'presetId',
  'lightPaletteId',
  'darkPaletteId',
  'chrome',
  'editor',
  'customTokens',
  'lightPrimaryColor',
  'darkPrimaryColor',
  'lightBackgroundColor',
  'darkBackgroundColor',
]);

const MAX_JSON_BYTES = 65536;
export const ADMIN_EDITOR_MAX_WIDTH_MIN = 64;
export const ADMIN_EDITOR_MAX_WIDTH_MAX = 96;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clampEditorMaxWidthCh(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  const rounded = Math.round(value);
  return Math.min(ADMIN_EDITOR_MAX_WIDTH_MAX, Math.max(ADMIN_EDITOR_MAX_WIDTH_MIN, rounded));
}

function sanitizeTokenOverrides(raw: unknown): AdminPaletteTokenOverrides | undefined {
  if (!isPlainRecord(raw)) {
    return undefined;
  }
  const clean: AdminPaletteTokenOverrides = {};
  let count = 0;
  for (const [key, value] of Object.entries(raw)) {
    if (!ADMIN_PALETTE_KEY_SET.has(key)) {
      continue;
    }
    const cleanHex = normalizeHexColor(value);
    if (cleanHex) {
      clean[key as AdminPaletteTokenKey] = cleanHex;
      count += 1;
    }
  }
  return count > 0 ? clean : undefined;
}

function sanitizeCustomTokens(raw: unknown): AdminCustomPaletteOverrides | undefined {
  if (!isPlainRecord(raw)) {
    return undefined;
  }
  const light = sanitizeTokenOverrides(raw.light);
  const dark = sanitizeTokenOverrides(raw.dark);
  if (!light && !dark) {
    return undefined;
  }
  const result: AdminCustomPaletteOverrides = {};
  if (light) {
    result.light = light;
  }
  if (dark) {
    result.dark = dark;
  }
  return result;
}

function isLegacyFourColorOnlyInput(input: Record<string, unknown>): boolean {
  const hasV1Shape =
    input.version === 1 ||
    typeof input.presetId === 'string' ||
    typeof input.lightPaletteId === 'string' ||
    typeof input.darkPaletteId === 'string' ||
    isPlainRecord(input.chrome) ||
    isPlainRecord(input.editor) ||
    isPlainRecord(input.customTokens);

  if (hasV1Shape) {
    return false;
  }

  return (
    'lightPrimaryColor' in input ||
    'darkPrimaryColor' in input ||
    'lightBackgroundColor' in input ||
    'darkBackgroundColor' in input
  );
}

function matchesLegacyDefaultFourColors(colors: {
  lightPrimaryColor: string;
  darkPrimaryColor: string;
  lightBackgroundColor: string;
  darkBackgroundColor: string;
}): boolean {
  const isCurrentLegacyDefault =
    colors.lightPrimaryColor === '#1772b4' &&
    colors.darkPrimaryColor === '#60a5fa' &&
    colors.lightBackgroundColor === '#f4f8fb' &&
    colors.darkBackgroundColor === '#111315';

  const isOldBlueDarkDefault =
    colors.lightPrimaryColor === '#1772b4' &&
    colors.darkPrimaryColor === '#60a5fa' &&
    colors.lightBackgroundColor === '#f4f8fb' &&
    colors.darkBackgroundColor === '#111827';

  return isCurrentLegacyDefault || isOldBlueDarkDefault;
}

function syncMirrorColors(config: Omit<AdminStyleConfigV1, 'lightPrimaryColor' | 'darkPrimaryColor' | 'lightBackgroundColor' | 'darkBackgroundColor'>): AdminStyleConfigV1 {
  const lightPalette = getAdminPaletteById(config.lightPaletteId, 'light')!;
  const darkPalette = getAdminPaletteById(config.darkPaletteId, 'dark')!;

  return {
    ...config,
    lightPrimaryColor: config.customTokens?.light?.accent ?? lightPalette.tokens.accent,
    darkPrimaryColor: config.customTokens?.dark?.accent ?? darkPalette.tokens.accent,
    lightBackgroundColor: config.customTokens?.light?.canvas ?? lightPalette.tokens.canvas,
    darkBackgroundColor: config.customTokens?.dark?.canvas ?? darkPalette.tokens.canvas,
  };
}

/**
 * Normalizes any Admin theme payload (v1, partial, invalid, or legacy 4-color
 * object) into a complete, self-consistent AdminStyleConfigV1 without throwing.
 */
export function normalizeAdminStyleConfig(input?: unknown): AdminStyleConfigV1 {
  if (!isPlainRecord(input)) {
    return syncMirrorColors({
      version: 1,
      presetId: DEFAULT_ADMIN_STYLE_CONFIG.presetId,
      lightPaletteId: DEFAULT_ADMIN_STYLE_CONFIG.lightPaletteId,
      darkPaletteId: DEFAULT_ADMIN_STYLE_CONFIG.darkPaletteId,
      chrome: { ...DEFAULT_ADMIN_STYLE_CONFIG.chrome },
      editor: { ...DEFAULT_ADMIN_STYLE_CONFIG.editor },
    });
  }

  if (isLegacyFourColorOnlyInput(input)) {
    const legacyLightPrimary =
      normalizeHexColor(input.lightPrimaryColor) ?? DEFAULT_ADMIN_STYLE_CONFIG.lightPrimaryColor;
    const legacyDarkPrimary =
      normalizeHexColor(input.darkPrimaryColor) ?? DEFAULT_ADMIN_STYLE_CONFIG.darkPrimaryColor;
    const legacyLightBg =
      normalizeHexColor(input.lightBackgroundColor) ??
      DEFAULT_ADMIN_STYLE_CONFIG.lightBackgroundColor;
    const legacyDarkBg =
      normalizeHexColor(input.darkBackgroundColor) ??
      DEFAULT_ADMIN_STYLE_CONFIG.darkBackgroundColor;

    if (
      matchesLegacyDefaultFourColors({
        lightPrimaryColor: legacyLightPrimary,
        darkPrimaryColor: legacyDarkPrimary,
        lightBackgroundColor: legacyLightBg,
        darkBackgroundColor: legacyDarkBg,
      })
    ) {
      return syncMirrorColors({
        version: 1,
        presetId: DEFAULT_ADMIN_STYLE_CONFIG.presetId,
        lightPaletteId: DEFAULT_ADMIN_STYLE_CONFIG.lightPaletteId,
        darkPaletteId: DEFAULT_ADMIN_STYLE_CONFIG.darkPaletteId,
        chrome: { ...DEFAULT_ADMIN_STYLE_CONFIG.chrome },
        editor: { ...DEFAULT_ADMIN_STYLE_CONFIG.editor },
      });
    }

    const lightOverrides: AdminPaletteTokenOverrides = {};
    const darkOverrides: AdminPaletteTokenOverrides = {};
    if (legacyLightPrimary !== DEFAULT_ADMIN_STYLE_CONFIG.lightPrimaryColor) {
      lightOverrides.accent = legacyLightPrimary;
    }
    if (legacyLightBg !== DEFAULT_ADMIN_STYLE_CONFIG.lightBackgroundColor) {
      lightOverrides.canvas = legacyLightBg;
    }
    if (legacyDarkPrimary !== DEFAULT_ADMIN_STYLE_CONFIG.darkPrimaryColor) {
      darkOverrides.accent = legacyDarkPrimary;
    }
    if (legacyDarkBg !== DEFAULT_ADMIN_STYLE_CONFIG.darkBackgroundColor) {
      darkOverrides.canvas = legacyDarkBg;
    }

    const customTokens: AdminCustomPaletteOverrides = {};
    if (Object.keys(lightOverrides).length > 0) {
      customTokens.light = lightOverrides;
    }
    if (Object.keys(darkOverrides).length > 0) {
      customTokens.dark = darkOverrides;
    }

    const hasCustomColors = Object.keys(customTokens).length > 0;
    return syncMirrorColors({
      version: 1,
      presetId: hasCustomColors ? 'custom' : DEFAULT_ADMIN_STYLE_CONFIG.presetId,
      lightPaletteId: DEFAULT_ADMIN_STYLE_CONFIG.lightPaletteId,
      darkPaletteId: DEFAULT_ADMIN_STYLE_CONFIG.darkPaletteId,
      chrome: { ...DEFAULT_ADMIN_STYLE_CONFIG.chrome },
      editor: { ...DEFAULT_ADMIN_STYLE_CONFIG.editor },
      ...(hasCustomColors ? { customTokens } : {}),
    });
  }

  const matchedPreset =
    typeof input.presetId === 'string' ? getAdminStylePresetById(input.presetId) : undefined;
  const base = matchedPreset?.config ?? DEFAULT_ADMIN_STYLE_CONFIG;

  const lightPaletteId =
    typeof input.lightPaletteId === 'string' && getAdminPaletteById(input.lightPaletteId, 'light')
      ? input.lightPaletteId
      : base.lightPaletteId;

  const darkPaletteId =
    typeof input.darkPaletteId === 'string' && getAdminPaletteById(input.darkPaletteId, 'dark')
      ? input.darkPaletteId
      : base.darkPaletteId;

  const rawChrome = isPlainRecord(input.chrome) ? input.chrome : {};
  const chrome = {
    radius:
      typeof rawChrome.radius === 'string' && RADIUS_SET.has(rawChrome.radius)
        ? (rawChrome.radius as AdminChromeRadius)
        : base.chrome.radius,
    elevation:
      typeof rawChrome.elevation === 'string' && ELEVATION_SET.has(rawChrome.elevation)
        ? (rawChrome.elevation as AdminChromeElevation)
        : base.chrome.elevation,
    density:
      typeof rawChrome.density === 'string' && DENSITY_SET.has(rawChrome.density)
        ? (rawChrome.density as AdminChromeDensity)
        : base.chrome.density,
    typography:
      typeof rawChrome.typography === 'string' && TYPOGRAPHY_SET.has(rawChrome.typography)
        ? (rawChrome.typography as AdminChromeTypography)
        : base.chrome.typography,
    // Legacy exports predate this field, so an omitted value inherits the preset default.
    shellLayout:
      typeof rawChrome.shellLayout === 'string' && SHELL_LAYOUT_SET.has(rawChrome.shellLayout)
        ? (rawChrome.shellLayout as AdminChromeShellLayout)
        : base.chrome.shellLayout,
  };

  const rawEditor = isPlainRecord(input.editor) ? input.editor : {};
  const editor = {
    previewMode:
      typeof rawEditor.previewMode === 'string' && PREVIEW_MODE_SET.has(rawEditor.previewMode)
        ? (rawEditor.previewMode as AdminEditorPreviewMode)
        : base.editor.previewMode,
    codeTheme:
      typeof rawEditor.codeTheme === 'string' && CODE_THEME_SET.has(rawEditor.codeTheme)
        ? (rawEditor.codeTheme as AdminCodeThemeId)
        : base.editor.codeTheme,
    maxWidthCh: clampEditorMaxWidthCh(rawEditor.maxWidthCh, base.editor.maxWidthCh),
  };

  const customTokens = sanitizeCustomTokens(input.customTokens);

  const deviatesFromPreset =
    Boolean(customTokens) ||
    lightPaletteId !== base.lightPaletteId ||
    darkPaletteId !== base.darkPaletteId ||
    chrome.radius !== base.chrome.radius ||
    chrome.elevation !== base.chrome.elevation ||
    chrome.density !== base.chrome.density ||
    chrome.typography !== base.chrome.typography ||
    chrome.shellLayout !== base.chrome.shellLayout;

  const presetId: AdminStyleConfigV1['presetId'] = deviatesFromPreset
    ? 'custom'
    : matchedPreset
      ? matchedPreset.id
      : input.presetId === 'custom'
        ? 'custom'
        : base.presetId;

  return syncMirrorColors({
    version: 1,
    presetId,
    lightPaletteId,
    darkPaletteId,
    chrome,
    editor,
    ...(customTokens ? { customTokens } : {}),
  });
}

function validateStrictTokenOverrides(
  raw: unknown,
  pathPrefix: string,
  errors: string[],
): void {
  if (raw === undefined) {
    return;
  }
  if (!isPlainRecord(raw)) {
    errors.push(`${pathPrefix}: expected object mapping token names to hex colors`);
    return;
  }
  for (const [key, val] of Object.entries(raw)) {
    if (!ADMIN_PALETTE_KEY_SET.has(key)) {
      errors.push(`${pathPrefix}.${key}: unknown admin palette token key`);
      continue;
    }
    if (!isValidHexColor(val)) {
      errors.push(`${pathPrefix}.${key}: expected #RGB or #RRGGBB hex color`);
    }
  }
}

/**
 * Strictly validates an AdminStyleConfigV1 JSON payload before save or import.
 */
export function validateAdminStyleConfigStrict(input: unknown): AdminStrictValidationResult {
  const errors: string[] = [];
  if (!isPlainRecord(input)) {
    return { valid: false, errors: ['AdminStyleConfig root must be a JSON object'] };
  }

  for (const key of Object.keys(input)) {
    if (!ALLOWED_TOP_KEYS.has(key)) {
      errors.push(`Unknown top-level field: ${key}`);
    }
  }

  if (input.version !== 1) {
    errors.push('version: must equal 1');
  }

  if (
    typeof input.presetId !== 'string' ||
    (!getAdminStylePresetById(input.presetId) && input.presetId !== 'custom')
  ) {
    errors.push('presetId: must be a recognized preset id or "custom"');
  }

  if (
    typeof input.lightPaletteId !== 'string' ||
    !getAdminPaletteById(input.lightPaletteId, 'light')
  ) {
    errors.push('lightPaletteId: must be a recognized light palette id');
  }

  if (
    typeof input.darkPaletteId !== 'string' ||
    !getAdminPaletteById(input.darkPaletteId, 'dark')
  ) {
    errors.push('darkPaletteId: must be a recognized dark palette id');
  }

  if (!isPlainRecord(input.chrome)) {
    errors.push('chrome: must be an object');
  } else {
    if (typeof input.chrome.radius !== 'string' || !RADIUS_SET.has(input.chrome.radius)) {
      errors.push('chrome.radius: must be "sharp", "balanced", or "soft"');
    }
    if (
      typeof input.chrome.elevation !== 'string' ||
      !ELEVATION_SET.has(input.chrome.elevation)
    ) {
      errors.push('chrome.elevation: must be "bordered", "elevated", "translucent", or "brutal"');
    }
    if (typeof input.chrome.density !== 'string' || !DENSITY_SET.has(input.chrome.density)) {
      errors.push('chrome.density: must be "compact", "comfortable", or "relaxed"');
    }
    if (
      typeof input.chrome.typography !== 'string' ||
      !TYPOGRAPHY_SET.has(input.chrome.typography)
    ) {
      errors.push('chrome.typography: must be "sans-studio", "mono-accent", or "editorial-writing"');
    }
    // Legacy exports omit shellLayout entirely; only an explicitly supplied invalid value is rejected.
    if (
      input.chrome.shellLayout !== undefined &&
      (typeof input.chrome.shellLayout !== 'string' ||
        !SHELL_LAYOUT_SET.has(input.chrome.shellLayout))
    ) {
      errors.push('chrome.shellLayout: must be "classic" or "floating"');
    }
  }

  if (!isPlainRecord(input.editor)) {
    errors.push('editor: must be an object');
  } else {
    if (
      typeof input.editor.previewMode !== 'string' ||
      !PREVIEW_MODE_SET.has(input.editor.previewMode)
    ) {
      errors.push('editor.previewMode: must be "follow-admin", "writing-paper", or "match-site"');
    }
    if (typeof input.editor.codeTheme !== 'string' || !CODE_THEME_SET.has(input.editor.codeTheme)) {
      errors.push(
        `editor.codeTheme: must be one of ${ADMIN_CODE_THEME_OPTIONS.map((item) => `"${item.id}"`).join(', ')}`,
      );
    }
    if (
      typeof input.editor.maxWidthCh !== 'number' ||
      !Number.isFinite(input.editor.maxWidthCh) ||
      input.editor.maxWidthCh < ADMIN_EDITOR_MAX_WIDTH_MIN ||
      input.editor.maxWidthCh > ADMIN_EDITOR_MAX_WIDTH_MAX
    ) {
      errors.push(
        `editor.maxWidthCh: must be a number between ${ADMIN_EDITOR_MAX_WIDTH_MIN} and ${ADMIN_EDITOR_MAX_WIDTH_MAX}`,
      );
    }
  }

  if (input.customTokens !== undefined) {
    if (!isPlainRecord(input.customTokens)) {
      errors.push('customTokens: must be an object');
    } else {
      for (const modeKey of Object.keys(input.customTokens)) {
        if (modeKey !== 'light' && modeKey !== 'dark') {
          errors.push(`customTokens.${modeKey}: only "light" and "dark" keys are allowed`);
        }
      }
      validateStrictTokenOverrides(input.customTokens.light, 'customTokens.light', errors);
      validateStrictTokenOverrides(input.customTokens.dark, 'customTokens.dark', errors);
    }
  }

  for (const legacyField of [
    'lightPrimaryColor',
    'darkPrimaryColor',
    'lightBackgroundColor',
    'darkBackgroundColor',
  ] as const) {
    if (input[legacyField] !== undefined && !isValidHexColor(input[legacyField])) {
      errors.push(`${legacyField}: expected #RGB or #RRGGBB hex color`);
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    config: normalizeAdminStyleConfig(input),
  };
}

export function serializeAdminStyleConfigJson(config: AdminStyleConfigV1): string {
  return JSON.stringify(normalizeAdminStyleConfig(config), null, 2);
}

export function parseAdminStyleConfigJson(raw: string): AdminStrictValidationResult {
  if (typeof raw !== 'string') {
    return { valid: false, errors: ['Expected JSON string'] };
  }
  if (raw.length > MAX_JSON_BYTES) {
    return { valid: false, errors: ['Style JSON exceeds 64KB size limit'] };
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    return validateAdminStyleConfigStrict(parsed);
  } catch (error) {
    return {
      valid: false,
      errors: [error instanceof Error ? `Invalid JSON: ${error.message}` : 'Invalid JSON syntax'],
    };
  }
}
