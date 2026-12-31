import { auditPaletteContrast, hexToRgbTriplet, normalizeHexColor } from './contrast.js';
import {
  CORE_PALETTE_TOKEN_KEYS,
  getPaletteById,
  PALETTE_TOKEN_KEYS,
  PROSE_PALETTE_TOKEN_KEYS,
} from './palettes.js';
import { normalizeStyleConfig, type LegacyStyleHints } from './schema.js';
import { getSurfaceCssVars } from './surfaces.js';
import type {
  CompiledStyleBundle,
  PaletteDefinition,
  PaletteTokenKey,
  PaletteTokenOverrides,
  PaletteTokens,
  StyleMode,
} from './types.js';

export function tokenKeyToCssVar(key: PaletteTokenKey): string {
  const kebab = key
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/([a-z])([0-9])/g, '$1-$2')
    .toLowerCase();
  return `--vb-color-${kebab}`;
}

export function getPaletteCssVars(tokens: PaletteTokens): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const key of PALETTE_TOKEN_KEYS) {
    const cssVar = tokenKeyToCssVar(key);
    const hex = normalizeHexColor(tokens[key]) ?? tokens[key];
    vars[cssVar] = hex;
    vars[`${cssVar}-rgb`] = hexToRgbTriplet(hex);
  }
  // Compatibility aliases preserved for existing templates referencing legacy tokens.
  vars['--vb-front-bg'] = vars['--vb-color-bg'];
  vars['--vb-front-surface'] = vars['--vb-color-surface'];
  return vars;
}

function mergePaletteTokens(
  palette: PaletteDefinition,
  overrides?: PaletteTokenOverrides,
): PaletteTokens {
  const merged: PaletteTokens = { ...palette.tokens };
  for (const key of CORE_PALETTE_TOKEN_KEYS) {
    const candidate = overrides?.[key];
    if (candidate) {
      const cleanHex = normalizeHexColor(candidate);
      if (cleanHex) {
        merged[key] = cleanHex;
      }
    }
  }
  for (const key of PROSE_PALETTE_TOKEN_KEYS) {
    const candidate = overrides?.[key];
    const cleanOverride = candidate ? normalizeHexColor(candidate) : null;
    if (cleanOverride) {
      merged[key] = cleanOverride;
    } else if (palette.proseTokens?.[key]) {
      merged[key] = normalizeHexColor(palette.proseTokens[key]) ?? palette.tokens[key];
    } else {
      // Standard palettes inherit unspecified Markdown prose colors from the resolved ink token.
      merged[key] = merged.ink;
    }
  }
  return merged;
}

function getProsePresentationVars(
  palette: PaletteDefinition,
  tokens: PaletteTokens,
  overrides?: PaletteTokenOverrides,
): Record<string, string> {
  const isExplicitProse = (key: keyof NonNullable<PaletteDefinition['proseTokens']>): boolean =>
    Boolean(palette.proseTokens?.[key] || (overrides?.[key] && normalizeHexColor(overrides[key])));

  // Standard palettes reset inline emphasis via CSS-wide `initial` so var(--vb-md-prose-*, inherit)
  // triggers its fallback even across nested light/dark preview containers (never leaking :root overrides),
  // and keep table headers transparent unless explicit proseTokens or per-token overrides opt in.
  return {
    '--vb-md-prose-strong': isExplicitProse('mdStrong') ? tokens.mdStrong : 'initial',
    '--vb-md-prose-emphasis': isExplicitProse('mdEmphasis') ? tokens.mdEmphasis : 'initial',
    '--vb-md-prose-list-marker': isExplicitProse('mdListMarker')
      ? tokens.mdListMarker
      : 'currentColor',
    '--vb-md-table-th-bg': palette.proseTokens ? 'var(--vb-color-surface-muted)' : 'transparent',
  };
}

function formatCssDeclarationBlock(
  selector: string,
  declarations: Record<string, string>,
): string {
  const lines = Object.entries(declarations).map(([prop, value]) => `  ${prop}: ${value};`);
  return `${selector} {\n${lines.join('\n')}\n}`;
}

export interface CompileStyleOptions extends LegacyStyleHints {
  skipContrastAudit?: boolean;
}

const SKIPPED_CONTRAST_AUDIT: CompiledStyleBundle['contrastAudit'] = Object.freeze({
  light: Object.freeze({
    mode: 'light',
    pass: false,
    skipped: true,
    minRatioObserved: 0,
    checks: Object.freeze([]) as unknown as CompiledStyleBundle['contrastAudit']['light']['checks'],
  }),
  dark: Object.freeze({
    mode: 'dark',
    pass: false,
    skipped: true,
    minRatioObserved: 0,
    checks: Object.freeze([]) as unknown as CompiledStyleBundle['contrastAudit']['dark']['checks'],
  }),
});

/**
 * Compiles a StyleConfig (or raw/legacy input) into resolved light & dark tokens,
 * scoped CSS variable maps, SSR `<style>` CSS text, root data attributes,
 * and WCAG AA contrast audit reports for both modes.
 */
export function compileStyleConfig(
  input?: unknown,
  options?: CompileStyleOptions,
): CompiledStyleBundle {
  const config = normalizeStyleConfig(input, options);
  const lightPalette = getPaletteById(config.lightPaletteId, 'light')!;
  const darkPalette = getPaletteById(config.darkPaletteId, 'dark')!;

  const lightTokens = mergePaletteTokens(lightPalette, config.customTokens?.light);
  const darkTokens = mergePaletteTokens(darkPalette, config.customTokens?.dark);

  const surfaceVars = getSurfaceCssVars(config.surface);
  const lightVars = {
    ...getPaletteCssVars(lightTokens),
    ...getProsePresentationVars(lightPalette, lightTokens, config.customTokens?.light),
  };
  const darkVars = {
    ...getPaletteCssVars(darkTokens),
    ...getProsePresentationVars(darkPalette, darkTokens, config.customTokens?.dark),
  };

  const rootDataAttributes: Record<string, string> = {
    'data-vb-preset': config.presetId,
    'data-vb-surface': config.surfaceId,
    'data-vb-home-layout': config.layout.home,
    'data-vb-post-layout': config.layout.post,
    'data-vb-navbar-style': config.layout.navbar,
    'data-vb-radius': config.surface.radius,
    'data-vb-elevation': config.surface.elevation,
    'data-vb-typography': config.surface.typography,
    'data-vb-density': config.surface.density,
  };

  const lightBlock = formatCssDeclarationBlock(':root', {
    'color-scheme': 'light',
    ...surfaceVars,
    ...lightVars,
  });

  const darkBlock = formatCssDeclarationBlock('html.dark', {
    'color-scheme': 'dark',
    ...darkVars,
  });

  const cssText = `${lightBlock}\n\n${darkBlock}`;

  return {
    config,
    lightPalette,
    darkPalette,
    lightTokens,
    darkTokens,
    lightVars,
    darkVars,
    surfaceVars,
    rootDataAttributes,
    cssText,
    contrastAudit: options?.skipContrastAudit
      ? SKIPPED_CONTRAST_AUDIT
      : {
          light: auditPaletteContrast(lightTokens, 'light'),
          dark: auditPaletteContrast(darkTokens, 'dark'),
        },
  };
}

/**
 * Returns a flat CSS variable dictionary suitable for React inline `style={...}`
 * on a scoped preview container inside Admin without mutating `:root`.
 */
export function getScopedPreviewStyleVars(
  input: unknown,
  mode: StyleMode,
): Record<string, string> {
  const compiled = compileStyleConfig(input);
  return {
    ...compiled.surfaceVars,
    ...(mode === 'dark' ? compiled.darkVars : compiled.lightVars),
  };
}
