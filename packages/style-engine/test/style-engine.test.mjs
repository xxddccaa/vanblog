import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

import * as esmEngine from '../dist/esm/index.js';

const require = createRequire(import.meta.url);
const cjsEngine = require('../dist/cjs/index.js');

const {
  BUILT_IN_PALETTES,
  LIGHT_PALETTES,
  DARK_PALETTES,
  PALETTE_TOKEN_KEYS,
  SURFACE_PRESETS,
  HOME_LAYOUTS,
  POST_LAYOUTS,
  NAVBAR_STYLES,
  STYLE_PRESETS,
  DEFAULT_STYLE_CONFIG,
  auditPaletteContrast,
  compileStyleConfig,
  getPaletteCssVars,
  getScopedPreviewStyleVars,
  isValidHexColor,
  normalizeHexColor,
  normalizeStyleConfig,
  parseStyleConfigJson,
  serializeStyleConfigJson,
  validateStyleConfigStrict,
} = esmEngine;

test('exports identical built-in catalogs across ESM and CJS entrypoints', () => {
  assert.equal(BUILT_IN_PALETTES.length, 14);
  assert.equal(LIGHT_PALETTES.length, 7);
  assert.equal(DARK_PALETTES.length, 7);
  assert.equal(SURFACE_PRESETS.length, 4);
  assert.equal(STYLE_PRESETS.length, 10);

  assert.equal(cjsEngine.BUILT_IN_PALETTES.length, 14);
  assert.equal(cjsEngine.STYLE_PRESETS.length, 10);
  assert.deepEqual(cjsEngine.DEFAULT_STYLE_CONFIG, DEFAULT_STYLE_CONFIG);

  const compiledFromCjs = cjsEngine.compileStyleConfig(DEFAULT_STYLE_CONFIG);
  const compiledFromEsm = compileStyleConfig(DEFAULT_STYLE_CONFIG);
  assert.equal(compiledFromCjs.cssText, compiledFromEsm.cssText);
});

test('all 14 built-in palettes have unique ids, valid hex tokens, and pass 11-pair WCAG AA contrast audit', () => {
  const seenIds = new Set();

  for (const palette of BUILT_IN_PALETTES) {
    assert.equal(seenIds.has(palette.id), false, `Duplicate palette id: ${palette.id}`);
    seenIds.add(palette.id);

    for (const key of PALETTE_TOKEN_KEYS) {
      assert.ok(
        isValidHexColor(palette.tokens[key]),
        `Palette ${palette.id} token ${key} is not a valid hex color: ${palette.tokens[key]}`,
      );
    }

    const audit = auditPaletteContrast(palette.tokens, palette.mode);
    const failedChecks = audit.checks.filter((item) => !item.pass);
    assert.equal(
      audit.pass,
      true,
      `Palette ${palette.id} failed WCAG AA checks: ${JSON.stringify(failedChecks)}`,
    );
  }
});

test('all 10 style presets validate strictly, pass contrast audit, and cover every surface and layout mode', () => {
  const seenSurfaces = new Set();
  const seenHomeLayouts = new Set();
  const seenPostLayouts = new Set();
  const seenNavbarStyles = new Set();

  for (const preset of STYLE_PRESETS) {
    const strictResult = validateStyleConfigStrict(preset.config);
    assert.equal(
      strictResult.valid,
      true,
      `Preset ${preset.id} failed strict validation: ${
        !strictResult.valid ? strictResult.errors.join('; ') : ''
      }`,
    );

    const compiled = compileStyleConfig(preset.config);
    assert.equal(compiled.contrastAudit.light.pass, true, `Preset ${preset.id} light failed audit`);
    assert.equal(compiled.contrastAudit.dark.pass, true, `Preset ${preset.id} dark failed audit`);

    seenSurfaces.add(preset.config.surfaceId);
    seenHomeLayouts.add(preset.config.layout.home);
    seenPostLayouts.add(preset.config.layout.post);
    seenNavbarStyles.add(preset.config.layout.navbar);
  }

  assert.equal(seenSurfaces.size, SURFACE_PRESETS.length);
  assert.equal(seenHomeLayouts.size, HOME_LAYOUTS.length);
  assert.equal(seenPostLayouts.size, POST_LAYOUTS.length);
  assert.equal(seenNavbarStyles.size, NAVBAR_STYLES.length);
});

test('normalizeStyleConfig handles nullish, legacy defaultTheme, and malformed customTokens safely', () => {
  const fromNull = normalizeStyleConfig(null);
  assert.deepEqual(fromNull, DEFAULT_STYLE_CONFIG);

  const fromLegacyDark = normalizeStyleConfig(undefined, { defaultTheme: 'dark' });
  assert.equal(fromLegacyDark.defaultMode, 'dark');
  assert.equal(fromLegacyDark.presetId, DEFAULT_STYLE_CONFIG.presetId);

  const maliciousInput = JSON.parse(`{
    "version": 999,
    "presetId": "unknown-preset",
    "defaultMode": "neon",
    "lightPaletteId": "obsidian-emerald",
    "darkPaletteId": "warm-ink",
    "surface": { "radius": "huge", "elevation": "floating" },
    "layout": { "home": "masonry", "post": "focus" },
    "customTokens": {
      "light": {
        "bg": "#FFF",
        "accent": "red; background: url(javascript:alert(1))",
        "unknownKey": "#123456"
      },
      "__proto__": { "polluted": "#000000" }
    }
  }`);

  const normalized = normalizeStyleConfig(maliciousInput);
  assert.equal(normalized.version, 1);
  assert.equal(normalized.presetId, DEFAULT_STYLE_CONFIG.presetId);
  assert.equal(normalized.defaultMode, 'light');
  assert.equal(normalized.lightPaletteId, DEFAULT_STYLE_CONFIG.lightPaletteId);
  assert.equal(normalized.darkPaletteId, DEFAULT_STYLE_CONFIG.darkPaletteId);
  assert.equal(normalized.surface.radius, DEFAULT_STYLE_CONFIG.surface.radius);
  assert.equal(normalized.surface.elevation, 'floating');
  assert.equal(normalized.layout.home, DEFAULT_STYLE_CONFIG.layout.home);
  assert.equal(normalized.layout.post, 'focus');
  assert.deepEqual(normalized.customTokens, {
    light: {
      bg: '#ffffff',
    },
  });
});

test('validateStyleConfigStrict and parseStyleConfigJson reject invalid schemas and CSS injection payloads', () => {
  const wrongModeSwap = {
    ...DEFAULT_STYLE_CONFIG,
    lightPaletteId: 'obsidian-emerald',
  };
  const swapResult = validateStyleConfigStrict(wrongModeSwap);
  assert.equal(swapResult.valid, false);
  assert.ok(swapResult.errors.some((err) => err.includes('lightPaletteId')));

  const unknownTopField = {
    ...DEFAULT_STYLE_CONFIG,
    extraField: true,
  };
  const extraResult = validateStyleConfigStrict(unknownTopField);
  assert.equal(extraResult.valid, false);
  assert.ok(extraResult.errors.some((err) => err.includes('extraField')));

  const cssInjection = {
    ...DEFAULT_STYLE_CONFIG,
    customTokens: {
      dark: {
        bg: '#000000; } body { display: none',
      },
    },
  };
  const injectionResult = validateStyleConfigStrict(cssInjection);
  assert.equal(injectionResult.valid, false);
  assert.ok(injectionResult.errors.some((err) => err.includes('customTokens.dark.bg')));

  const invalidJson = parseStyleConfigJson('{ invalid json');
  assert.equal(invalidJson.valid, false);

  const oversizedJson = parseStyleConfigJson(' '.repeat(70000));
  assert.equal(oversizedJson.valid, false);

  const serialized = serializeStyleConfigJson(DEFAULT_STYLE_CONFIG);
  const reparsed = parseStyleConfigJson(serialized);
  assert.equal(reparsed.valid, true);
  assert.deepEqual(reparsed.config, DEFAULT_STYLE_CONFIG);
});

test('compileStyleConfig and getScopedPreviewStyleVars emit complete CSS vars, data attributes, and overrides', () => {
  const customConfig = {
    ...DEFAULT_STYLE_CONFIG,
    presetId: 'custom',
    lightPaletteId: 'warm-ink',
    darkPaletteId: 'obsidian-emerald',
    surfaceId: 'card-soft',
    surface: {
      radius: 'lg',
      elevation: 'floating',
      typography: 'serif-editorial',
      density: 'relaxed',
    },
    layout: {
      home: 'magazine-grid',
      post: 'focus',
      navbar: 'minimal',
    },
    customTokens: {
      light: {
        accent: '#0f766e',
      },
    },
  };

  const compiled = compileStyleConfig(customConfig);
  assert.equal(compiled.lightTokens.accent, '#0f766e');
  assert.equal(compiled.lightVars['--vb-color-accent'], '#0f766e');
  assert.equal(compiled.lightVars['--vb-color-accent-rgb'], '15 118 110');
  assert.equal(compiled.lightVars['--vb-front-bg'], '#f7f3eb');
  assert.equal(compiled.surfaceVars['--vb-radius-lg'], '24px');

  assert.deepEqual(compiled.rootDataAttributes, {
    'data-vb-preset': 'custom',
    'data-vb-surface': 'card-soft',
    'data-vb-home-layout': 'magazine-grid',
    'data-vb-post-layout': 'focus',
    'data-vb-navbar-style': 'minimal',
    'data-vb-radius': 'lg',
    'data-vb-elevation': 'floating',
    'data-vb-typography': 'serif-editorial',
    'data-vb-density': 'relaxed',
  });

  assert.match(compiled.cssText, /:root \{[\s\S]*--vb-color-accent: #0f766e;/);
  assert.match(compiled.cssText, /html\.dark \{[\s\S]*--vb-color-accent: #4ade80;/);

  const previewDarkVars = getScopedPreviewStyleVars(customConfig, 'dark');
  assert.equal(previewDarkVars['--vb-color-bg'], '#060807');
  assert.equal(previewDarkVars['--vb-radius-md'], '18px');

  const varsFromPalette = getPaletteCssVars(compiled.darkTokens);
  assert.equal(varsFromPalette['--vb-color-bg-rgb'], '6 8 7');
  assert.equal(normalizeHexColor('#ABC'), '#aabbcc');
});

test('auditPaletteContrast enforces exact WCAG AA thresholds without rounding borderline failures into passes', () => {
  const baseLight = BUILT_IN_PALETTES.find((palette) => palette.id === 'observatory-light');
  assert.ok(baseLight, 'Expected built-in observatory-light palette');

  const borderlineTokens = {
    ...baseLight.tokens,
    surface: '#ffffff',
    inkSecondary: '#737874',
  };

  const audit = auditPaletteContrast(borderlineTokens, 'light');
  const surfaceCheck = audit.checks.find((item) => item.id === 'secondary-on-surface');
  assert.ok(surfaceCheck);
  assert.equal(surfaceCheck.ratio, 4.49);
  assert.equal(surfaceCheck.pass, false);
  assert.equal(audit.pass, false);
});
