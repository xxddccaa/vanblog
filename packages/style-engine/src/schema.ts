import { normalizeHexColor } from './contrast.js';
import { HOME_LAYOUTS, NAVBAR_STYLES, POST_LAYOUTS } from './layouts.js';
import { getPaletteById, PALETTE_TOKEN_KEYS } from './palettes.js';
import { DEFAULT_STYLE_CONFIG, getStylePresetById } from './presets.js';
import {
  DENSITY_TOKEN_MAP,
  ELEVATION_TOKEN_MAP,
  getSurfacePresetById,
  RADIUS_TOKEN_MAP,
  SURFACE_PRESETS,
  TYPOGRAPHY_TOKEN_MAP,
} from './surfaces.js';
import type {
  CustomPaletteOverrides,
  PaletteTokenKey,
  PaletteTokenOverrides,
  StrictValidationResult,
  StyleConfigV1,
  StyleMode,
  VisitorSwitchMode,
} from './types.js';

const STYLE_MODES = new Set<string>(['light', 'dark']);
const VISITOR_SWITCH_MODES = new Set<string>(['light-dark', 'presets', 'locked']);
const SURFACE_IDS = new Set<string>(SURFACE_PRESETS.map((s) => s.id));
const SURFACE_RADIUS_SET = new Set<string>(Object.keys(RADIUS_TOKEN_MAP));
const SURFACE_ELEVATION_SET = new Set<string>(Object.keys(ELEVATION_TOKEN_MAP));
const SURFACE_TYPOGRAPHY_SET = new Set<string>(Object.keys(TYPOGRAPHY_TOKEN_MAP));
const SURFACE_DENSITY_SET = new Set<string>(Object.keys(DENSITY_TOKEN_MAP));
const HOME_LAYOUT_SET = new Set<string>(HOME_LAYOUTS.map((item) => item.id));
const POST_LAYOUT_SET = new Set<string>(POST_LAYOUTS.map((item) => item.id));
const NAVBAR_STYLE_SET = new Set<string>(NAVBAR_STYLES.map((item) => item.id));
const PALETTE_KEY_SET = new Set<string>(PALETTE_TOKEN_KEYS);

const ALLOWED_TOP_KEYS = new Set([
  'version',
  'presetId',
  'defaultMode',
  'visitorSwitch',
  'lightPaletteId',
  'darkPaletteId',
  'surfaceId',
  'surface',
  'layout',
  'customTokens',
]);

const MAX_JSON_BYTES = 65536;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sanitizeTokenOverrides(raw: unknown): PaletteTokenOverrides | undefined {
  if (!isPlainRecord(raw)) {
    return undefined;
  }
  const clean: PaletteTokenOverrides = {};
  let hasEntries = false;
  for (const [key, value] of Object.entries(raw)) {
    if (!PALETTE_KEY_SET.has(key)) {
      continue;
    }
    const normalized = normalizeHexColor(value);
    if (normalized) {
      clean[key as PaletteTokenKey] = normalized;
      hasEntries = true;
    }
  }
  return hasEntries ? clean : undefined;
}

function sanitizeCustomTokens(raw: unknown): CustomPaletteOverrides | undefined {
  if (!isPlainRecord(raw)) {
    return undefined;
  }
  const light = sanitizeTokenOverrides(raw.light);
  const dark = sanitizeTokenOverrides(raw.dark);
  if (!light && !dark) {
    return undefined;
  }
  const result: CustomPaletteOverrides = {};
  if (light) {
    result.light = light;
  }
  if (dark) {
    result.dark = dark;
  }
  return result;
}

export interface LegacyStyleHints {
  defaultTheme?: unknown;
}

/**
 * Safely normalizes any stored, partial, or legacy style payload into a complete
 * and self-consistent StyleConfigV1 without throwing at runtime.
 */
export function normalizeStyleConfig(
  input: unknown,
  legacyHints?: LegacyStyleHints,
): StyleConfigV1 {
  const legacyMode: StyleMode =
    legacyHints?.defaultTheme === 'dark' ? 'dark' : DEFAULT_STYLE_CONFIG.defaultMode;

  if (!isPlainRecord(input)) {
    return {
      ...DEFAULT_STYLE_CONFIG,
      defaultMode: legacyMode,
      surface: { ...DEFAULT_STYLE_CONFIG.surface },
      layout: { ...DEFAULT_STYLE_CONFIG.layout },
    };
  }

  const matchedPreset =
    typeof input.presetId === 'string' ? getStylePresetById(input.presetId) : undefined;
  const base = matchedPreset?.config ?? DEFAULT_STYLE_CONFIG;

  const presetId =
    typeof input.presetId === 'string' && (matchedPreset || input.presetId === 'custom')
      ? input.presetId
      : base.presetId;

  const defaultMode: StyleMode = STYLE_MODES.has(input.defaultMode as StyleMode)
    ? (input.defaultMode as StyleMode)
    : matchedPreset
      ? base.defaultMode
      : legacyMode;

  const visitorSwitch: VisitorSwitchMode = VISITOR_SWITCH_MODES.has(
    input.visitorSwitch as VisitorSwitchMode,
  )
    ? (input.visitorSwitch as VisitorSwitchMode)
    : base.visitorSwitch;

  const lightPaletteId =
    typeof input.lightPaletteId === 'string' && getPaletteById(input.lightPaletteId, 'light')
      ? input.lightPaletteId
      : base.lightPaletteId;

  const darkPaletteId =
    typeof input.darkPaletteId === 'string' && getPaletteById(input.darkPaletteId, 'dark')
      ? input.darkPaletteId
      : base.darkPaletteId;

  const surfacePreset =
    typeof input.surfaceId === 'string' && SURFACE_IDS.has(input.surfaceId)
      ? getSurfacePresetById(input.surfaceId)
      : undefined;
  const surfaceBase = surfacePreset?.config ?? base.surface;
  const surfaceId = surfacePreset?.id ?? base.surfaceId;

  const rawSurface = isPlainRecord(input.surface) ? input.surface : {};
  const surface = {
    radius:
      typeof rawSurface.radius === 'string' && SURFACE_RADIUS_SET.has(rawSurface.radius)
        ? (rawSurface.radius as typeof base.surface.radius)
        : surfaceBase.radius,
    elevation:
      typeof rawSurface.elevation === 'string' && SURFACE_ELEVATION_SET.has(rawSurface.elevation)
        ? (rawSurface.elevation as typeof base.surface.elevation)
        : surfaceBase.elevation,
    typography:
      typeof rawSurface.typography === 'string' &&
      SURFACE_TYPOGRAPHY_SET.has(rawSurface.typography)
        ? (rawSurface.typography as typeof base.surface.typography)
        : surfaceBase.typography,
    density:
      typeof rawSurface.density === 'string' && SURFACE_DENSITY_SET.has(rawSurface.density)
        ? (rawSurface.density as typeof base.surface.density)
        : surfaceBase.density,
  };

  const rawLayout = isPlainRecord(input.layout) ? input.layout : {};
  const layout = {
    home:
      typeof rawLayout.home === 'string' && HOME_LAYOUT_SET.has(rawLayout.home)
        ? (rawLayout.home as typeof base.layout.home)
        : base.layout.home,
    post:
      typeof rawLayout.post === 'string' && POST_LAYOUT_SET.has(rawLayout.post)
        ? (rawLayout.post as typeof base.layout.post)
        : base.layout.post,
    navbar:
      typeof rawLayout.navbar === 'string' && NAVBAR_STYLE_SET.has(rawLayout.navbar)
        ? (rawLayout.navbar as typeof base.layout.navbar)
        : base.layout.navbar,
  };

  const customTokens = sanitizeCustomTokens(input.customTokens);

  const normalized: StyleConfigV1 = {
    version: 1,
    presetId,
    defaultMode,
    visitorSwitch,
    lightPaletteId,
    darkPaletteId,
    surfaceId,
    surface,
    layout,
  };

  if (customTokens) {
    normalized.customTokens = customTokens;
  }

  return normalized;
}

function validateStrictTokenOverrides(
  raw: unknown,
  pathPrefix: string,
  errors: string[],
): PaletteTokenOverrides | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (!isPlainRecord(raw)) {
    errors.push(`${pathPrefix}: expected object mapping token names to hex colors`);
    return undefined;
  }
  const clean: PaletteTokenOverrides = {};
  let count = 0;
  for (const [key, val] of Object.entries(raw)) {
    if (!PALETTE_KEY_SET.has(key)) {
      errors.push(`${pathPrefix}.${key}: unknown palette token key`);
      continue;
    }
    const normalized = normalizeHexColor(val);
    if (!normalized) {
      errors.push(`${pathPrefix}.${key}: expected #RGB or #RRGGBB hex color`);
      continue;
    }
    clean[key as PaletteTokenKey] = normalized;
    count += 1;
  }
  return count > 0 ? clean : undefined;
}

/**
 * Strictly validates an incoming StyleConfig payload (e.g., from admin PUT API
 * or JSON import), rejecting unknown fields, invalid enum IDs, or non-hex values.
 */
export function validateStyleConfigStrict(input: unknown): StrictValidationResult {
  const errors: string[] = [];
  if (!isPlainRecord(input)) {
    return { valid: false, errors: ['StyleConfig root must be a JSON object'] };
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
    (!getStylePresetById(input.presetId) && input.presetId !== 'custom')
  ) {
    errors.push('presetId: must be a recognized preset id or "custom"');
  }

  if (!STYLE_MODES.has(input.defaultMode as StyleMode)) {
    errors.push('defaultMode: must be "light" or "dark"');
  }

  if (!VISITOR_SWITCH_MODES.has(input.visitorSwitch as VisitorSwitchMode)) {
    errors.push('visitorSwitch: must be "light-dark", "presets", or "locked"');
  }

  if (
    typeof input.lightPaletteId !== 'string' ||
    !getPaletteById(input.lightPaletteId, 'light')
  ) {
    errors.push('lightPaletteId: must be a recognized light palette id');
  }

  if (
    typeof input.darkPaletteId !== 'string' ||
    !getPaletteById(input.darkPaletteId, 'dark')
  ) {
    errors.push('darkPaletteId: must be a recognized dark palette id');
  }

  if (
    typeof input.surfaceId !== 'string' ||
    !SURFACE_IDS.has(input.surfaceId as typeof DEFAULT_STYLE_CONFIG.surfaceId)
  ) {
    errors.push('surfaceId: must be a recognized surface preset id');
  }

  if (!isPlainRecord(input.surface)) {
    errors.push('surface: must be an object');
  } else {
    for (const key of Object.keys(input.surface)) {
      if (!['radius', 'elevation', 'typography', 'density'].includes(key)) {
        errors.push(`surface.${key}: unknown field`);
      }
    }
    if (typeof input.surface.radius !== 'string' || !SURFACE_RADIUS_SET.has(input.surface.radius)) {
      errors.push('surface.radius: must be one of none, sm, md, lg');
    }
    if (
      typeof input.surface.elevation !== 'string' ||
      !SURFACE_ELEVATION_SET.has(input.surface.elevation)
    ) {
      errors.push('surface.elevation: must be one of flat, subtle, floating');
    }
    if (
      typeof input.surface.typography !== 'string' ||
      !SURFACE_TYPOGRAPHY_SET.has(input.surface.typography)
    ) {
      errors.push(
        'surface.typography: must be one of sans-editorial, serif-editorial, mono-technical',
      );
    }
    if (
      typeof input.surface.density !== 'string' ||
      !SURFACE_DENSITY_SET.has(input.surface.density)
    ) {
      errors.push('surface.density: must be one of compact, comfortable, relaxed');
    }
  }

  if (!isPlainRecord(input.layout)) {
    errors.push('layout: must be an object');
  } else {
    for (const key of Object.keys(input.layout)) {
      if (!['home', 'post', 'navbar'].includes(key)) {
        errors.push(`layout.${key}: unknown field`);
      }
    }
    if (typeof input.layout.home !== 'string' || !HOME_LAYOUT_SET.has(input.layout.home)) {
      errors.push('layout.home: must be one of classic-sidebar, minimal-list, magazine-grid');
    }
    if (typeof input.layout.post !== 'string' || !POST_LAYOUT_SET.has(input.layout.post)) {
      errors.push('layout.post: must be one of with-toc, focus');
    }
    if (typeof input.layout.navbar !== 'string' || !NAVBAR_STYLE_SET.has(input.layout.navbar)) {
      errors.push('layout.navbar: must be one of sticky-blur, solid, minimal');
    }
  }

  if (input.customTokens !== undefined) {
    if (!isPlainRecord(input.customTokens)) {
      errors.push('customTokens: must be an object with optional light and dark overrides');
    } else {
      for (const key of Object.keys(input.customTokens)) {
        if (key !== 'light' && key !== 'dark') {
          errors.push(`customTokens.${key}: only "light" and "dark" keys are allowed`);
        }
      }
      validateStrictTokenOverrides(input.customTokens.light, 'customTokens.light', errors);
      validateStrictTokenOverrides(input.customTokens.dark, 'customTokens.dark', errors);
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    config: normalizeStyleConfig(input),
  };
}

/**
 * Parses and strictly validates a JSON string containing a StyleConfigV1 document.
 */
export function parseStyleConfigJson(jsonText: string): StrictValidationResult {
  if (typeof jsonText !== 'string') {
    return { valid: false, errors: ['StyleConfig JSON payload must be a string'] };
  }
  if (new TextEncoder().encode(jsonText).byteLength > MAX_JSON_BYTES) {
    return { valid: false, errors: [`StyleConfig JSON exceeds maximum ${MAX_JSON_BYTES} bytes`] };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Invalid JSON syntax';
    return { valid: false, errors: [`JSON parse failed: ${message}`] };
  }
  return validateStyleConfigStrict(parsed);
}

/**
 * Serializes any StyleConfig-like object into formatted, normalized StyleConfigV1 JSON.
 */
export function serializeStyleConfigJson(config: unknown): string {
  return JSON.stringify(normalizeStyleConfig(config), null, 2);
}
