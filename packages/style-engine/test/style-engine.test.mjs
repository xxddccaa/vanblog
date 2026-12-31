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
  assert.equal(BUILT_IN_PALETTES.length, 31);
  assert.equal(LIGHT_PALETTES.length, 15);
  assert.equal(DARK_PALETTES.length, 16);
  assert.equal(SURFACE_PRESETS.length, 4);
  assert.equal(STYLE_PRESETS.length, 19);

  assert.equal(cjsEngine.BUILT_IN_PALETTES.length, 31);
  assert.equal(cjsEngine.STYLE_PRESETS.length, 19);
  assert.deepEqual(cjsEngine.DEFAULT_STYLE_CONFIG, DEFAULT_STYLE_CONFIG);

  const compiledFromCjs = cjsEngine.compileStyleConfig(DEFAULT_STYLE_CONFIG);
  const compiledFromEsm = compileStyleConfig(DEFAULT_STYLE_CONFIG);
  assert.equal(compiledFromCjs.cssText, compiledFromEsm.cssText);
});

test('all 31 built-in palettes have unique ids, valid hex tokens, and pass 38-pair WCAG AA contrast audit', () => {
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

  for (const darkPalette of DARK_PALETTES) {
    assert.equal(
      darkPalette.tokens.ink,
      '#ffffff',
      `Dark palette ${darkPalette.id} must anchor ink to crisp #ffffff`,
    );
    assert.notEqual(
      darkPalette.tokens.inkSecondary,
      '#ffffff',
      `Dark palette ${darkPalette.id} should keep inkSecondary softer than #ffffff`,
    );
  }
});

test('all 19 style presets validate strictly, pass contrast audit, and cover every surface and layout mode', () => {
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

test('compiles prose semantic tokens cleanly for obsidian-prism, ink propagation, and custom overrides', () => {
  const { getStylePresetById } = esmEngine;
  const prismPreset = getStylePresetById('obsidian-prism');
  assert.ok(prismPreset, 'Expected built-in obsidian-prism preset');
  assert.equal(validateStyleConfigStrict(prismPreset.config).valid, true);

  const compiledPrism = compileStyleConfig(prismPreset.config);
  assert.equal(compiledPrism.contrastAudit.light.pass, true);
  assert.equal(compiledPrism.contrastAudit.dark.pass, true);
  assert.equal(compiledPrism.darkTokens.bg, '#0d0f0e');
  assert.equal(compiledPrism.darkTokens.surface, '#151816');
  assert.equal(compiledPrism.darkTokens.mdHeading1, '#8bb3ff');
  assert.equal(compiledPrism.darkTokens.mdHeading2, '#8bb3ff');
  assert.equal(compiledPrism.darkTokens.mdHeading3, '#d2a8ff');
  assert.equal(compiledPrism.darkTokens.mdHeading4, '#ffa657');
  assert.equal(compiledPrism.darkTokens.mdHeading5, '#7ee787');
  assert.equal(compiledPrism.darkTokens.mdHeading6, '#ff7b72');
  assert.equal(compiledPrism.darkTokens.mdStrong, '#f2cc60');
  assert.equal(compiledPrism.darkTokens.mdEmphasis, '#d2a8ff');
  assert.equal(compiledPrism.darkTokens.mdListMarker, '#8bb3ff');
  assert.equal(compiledPrism.darkTokens.inlineCodeBg, '#1b1f1c');
  assert.equal(compiledPrism.darkTokens.inlineCodeInk, '#a5d6ff');
  assert.equal(compiledPrism.darkVars['--vb-color-md-heading-1'], '#8bb3ff');
  assert.equal(compiledPrism.darkVars['--vb-color-md-heading-3'], '#d2a8ff');
  assert.equal(compiledPrism.darkVars['--vb-color-md-strong'], '#f2cc60');
  assert.equal(compiledPrism.darkVars['--vb-color-md-list-marker'], '#8bb3ff');
  assert.equal(compiledPrism.darkVars['--vb-md-prose-strong'], '#f2cc60');
  assert.equal(compiledPrism.darkVars['--vb-md-prose-emphasis'], '#d2a8ff');
  assert.equal(compiledPrism.darkVars['--vb-md-prose-list-marker'], '#8bb3ff');
  assert.equal(compiledPrism.darkVars['--vb-md-table-th-bg'], 'var(--vb-color-surface-muted)');
  assert.equal(compiledPrism.lightVars['--vb-md-prose-strong'], 'initial');
  assert.equal(compiledPrism.lightVars['--vb-md-prose-emphasis'], 'initial');
  assert.equal(compiledPrism.lightVars['--vb-md-prose-list-marker'], 'currentColor');
  assert.equal(compiledPrism.lightVars['--vb-md-table-th-bg'], 'transparent');

  // Ensure both :root (light) and html.dark emit all prose variables so modes stay isolated.
  assert.match(compiledPrism.cssText, /:root \{[\s\S]*--vb-color-md-strong: #0f172a;/);
  assert.match(compiledPrism.cssText, /html\.dark \{[\s\S]*--vb-color-md-strong: #f2cc60;/);

  // Overriding ink on a standard palette propagates to unspecified prose tokens while keeping quote inheritance intact.
  const compiledInkOverride = compileStyleConfig({
    ...DEFAULT_STYLE_CONFIG,
    presetId: 'custom',
    customTokens: {
      light: { ink: '#121212' },
      dark: { ink: '#fafafa' },
    },
  });
  assert.equal(compiledInkOverride.lightTokens.mdHeading1, '#121212');
  assert.equal(compiledInkOverride.lightTokens.mdStrong, '#121212');
  assert.equal(compiledInkOverride.darkTokens.mdHeading3, '#fafafa');
  assert.equal(compiledInkOverride.darkTokens.mdListMarker, '#fafafa');
  assert.equal(compiledInkOverride.lightVars['--vb-md-prose-strong'], 'initial');
  assert.equal(compiledInkOverride.darkVars['--vb-md-prose-emphasis'], 'initial');
  assert.equal(compiledInkOverride.darkVars['--vb-md-table-th-bg'], 'transparent');

  // Explicit prose token overrides pass strict validation, opt into presentation vars, and undergo WCAG audit.
  const customProseConfig = {
    ...DEFAULT_STYLE_CONFIG,
    presetId: 'custom',
    customTokens: {
      dark: {
        mdHeading3: '#d2a8ff',
        mdStrong: '#f2cc60',
        mdListMarker: '#8bb3ff',
      },
    },
  };
  assert.equal(validateStyleConfigStrict(customProseConfig).valid, true);
  const compiledCustomProse = compileStyleConfig(customProseConfig);
  assert.equal(compiledCustomProse.darkTokens.mdHeading3, '#d2a8ff');
  assert.equal(compiledCustomProse.darkTokens.mdStrong, '#f2cc60');
  assert.equal(compiledCustomProse.darkTokens.mdListMarker, '#8bb3ff');
  assert.equal(compiledCustomProse.darkTokens.mdHeading1, compiledCustomProse.darkTokens.ink);
  assert.equal(compiledCustomProse.darkVars['--vb-md-prose-strong'], '#f2cc60');
  assert.equal(compiledCustomProse.darkVars['--vb-md-prose-emphasis'], 'initial');
  assert.equal(compiledCustomProse.darkVars['--vb-md-prose-list-marker'], '#8bb3ff');
  assert.equal(compiledCustomProse.darkVars['--vb-md-table-th-bg'], 'transparent');

  // Counter-example: #767676 passes white surface (4.54:1) yet fails muted/quote #f1f5f9 (4.15:1).
  const mutedQuoteFailProse = compileStyleConfig({
    ...DEFAULT_STYLE_CONFIG,
    presetId: 'custom',
    customTokens: {
      light: {
        mdHeading2: '#767676',
        mdStrong: '#767676',
        mdEmphasis: '#767676',
        mdListMarker: '#767676',
      },
    },
  });
  assert.equal(mutedQuoteFailProse.contrastAudit.light.pass, false);
  for (const checkId of [
    'md-heading-2-on-surface-muted',
    'md-strong-on-surface-muted',
    'md-emphasis-on-surface-muted',
    'md-list-marker-on-surface-muted',
    'md-heading-2-on-quote-bg',
    'md-strong-on-quote-bg',
    'md-emphasis-on-quote-bg',
    'md-list-marker-on-quote-bg',
  ]) {
    assert.equal(
      mutedQuoteFailProse.contrastAudit.light.checks.find((item) => item.id === checkId)?.pass,
      false,
      `Expected ${checkId} to fail WCAG AA contrast against #f1f5f9`,
    );
  }

  const lowContrastProse = compileStyleConfig({
    ...DEFAULT_STYLE_CONFIG,
    presetId: 'custom',
    customTokens: {
      dark: {
        surface: '#151816',
        mdStrong: '#202422',
      },
    },
  });
  assert.equal(lowContrastProse.contrastAudit.dark.pass, false);
  assert.equal(
    lowContrastProse.contrastAudit.dark.checks.find((item) => item.id === 'md-strong-on-surface')
      ?.pass,
    false,
  );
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

test('all 36 built-in admin palettes, 18 admin presets, and 8 code themes pass WCAG contrast and strict validation', () => {
  const {
    ADMIN_LIGHT_PALETTES,
    ADMIN_DARK_PALETTES,
    BUILT_IN_ADMIN_PALETTES,
    ADMIN_PALETTE_TOKEN_KEYS,
    ADMIN_STYLE_PRESETS,
    ADMIN_CODE_THEMES,
    DEFAULT_ADMIN_STYLE_CONFIG,
    auditAdminPaletteContrast,
    compileAdminStyleConfig,
    validateAdminStyleConfigStrict,
  } = esmEngine;

  assert.equal(ADMIN_LIGHT_PALETTES.length, 18);
  assert.equal(ADMIN_DARK_PALETTES.length, 18);
  assert.equal(BUILT_IN_ADMIN_PALETTES.length, 36);
  assert.equal(ADMIN_STYLE_PRESETS.length, 18);
  assert.equal(ADMIN_CODE_THEMES.length, 8);
  assert.equal(DEFAULT_ADMIN_STYLE_CONFIG.presetId, 'macos-studio');
  assert.equal(DEFAULT_ADMIN_STYLE_CONFIG.chrome.shellLayout, 'floating');
  assert.equal(DEFAULT_ADMIN_STYLE_CONFIG.editor.previewMode, 'follow-admin');
  assert.equal(cjsEngine.DEFAULT_ADMIN_STYLE_CONFIG.presetId, 'macos-studio');

  const validPresetCategories = new Set(['minimal', 'editorial', 'expressive']);
  const seenIds = new Set();
  for (const palette of BUILT_IN_ADMIN_PALETTES) {
    assert.equal(seenIds.has(palette.id), false, `Duplicate admin palette: ${palette.id}`);
    seenIds.add(palette.id);

    for (const key of ADMIN_PALETTE_TOKEN_KEYS) {
      assert.ok(
        isValidHexColor(palette.tokens[key]),
        `Admin palette ${palette.id} token ${key} invalid: ${palette.tokens[key]}`,
      );
    }

    const audit = auditAdminPaletteContrast(palette.tokens, palette.mode);
    const failed = audit.checks.filter((check) => !check.pass);
    assert.equal(
      audit.pass,
      true,
      `Admin palette ${palette.id} failed WCAG audit: ${JSON.stringify(failed)}`,
    );
  }

  for (const darkAdminPalette of ADMIN_DARK_PALETTES) {
    assert.equal(
      darkAdminPalette.tokens.ink,
      '#ffffff',
      `Admin dark palette ${darkAdminPalette.id} must anchor ink to crisp #ffffff`,
    );
    assert.notEqual(
      darkAdminPalette.tokens.inkSecondary,
      '#ffffff',
      `Admin dark palette ${darkAdminPalette.id} should keep inkSecondary softer than #ffffff`,
    );
    const compiledPalette = compileAdminStyleConfig({
      ...DEFAULT_ADMIN_STYLE_CONFIG,
      presetId: 'custom',
      darkPaletteId: darkAdminPalette.id,
    });
    assert.equal(
      compiledPalette.darkVars['--admin-sider-text'],
      '#ffffff',
      `Admin dark palette ${darkAdminPalette.id} must resolve --admin-sider-text to #ffffff`,
    );
    assert.equal(
      compiledPalette.darkVars['--admin-sider-secondary-text'],
      '#ffffff',
      `Admin dark palette ${darkAdminPalette.id} must resolve --admin-sider-secondary-text to #ffffff`,
    );
  }

  for (const preset of ADMIN_STYLE_PRESETS) {
    assert.ok(
      validPresetCategories.has(preset.category),
      `Admin preset ${preset.id} has invalid category: ${preset.category}`,
    );
    const strict = validateAdminStyleConfigStrict(preset.config);
    assert.equal(
      strict.valid,
      true,
      `Admin preset ${preset.id} failed strict validation: ${
        !strict.valid ? strict.errors.join('; ') : ''
      }`,
    );

    const compiled = compileAdminStyleConfig(preset.config);
    assert.equal(compiled.contrastAudit.light.pass, true, `Preset ${preset.id} light failed audit`);
    assert.equal(compiled.contrastAudit.dark.pass, true, `Preset ${preset.id} dark failed audit`);
    assert.equal(
      compiled.darkVars['--admin-sider-text'],
      '#ffffff',
      `Admin preset ${preset.id} dark sider text must stay #ffffff`,
    );
    assert.equal(
      compiled.darkVars['--admin-sider-secondary-text'],
      '#ffffff',
      `Admin preset ${preset.id} dark sider secondary text must stay #ffffff`,
    );
    assert.equal(
      compiled.lightVars['--admin-sider-text'],
      compiled.lightTokens.inkSecondary,
      `Admin preset ${preset.id} light sider text should keep inkSecondary hierarchy`,
    );
    assert.ok(
      compiled.chromeVars['--admin-font-sans'].includes("'PingFang SC'") &&
        compiled.chromeVars['--admin-font-sans'].includes("'Hiragino Sans GB'") &&
        compiled.chromeVars['--admin-font-sans'].includes("'Microsoft YaHei'"),
      `Admin preset ${preset.id} --admin-font-sans must include CJK sans stack`,
    );
    assert.ok(
      compiled.chromeVars['--admin-font-mono'].includes("'PingFang SC'") &&
        compiled.chromeVars['--admin-font-mono'].includes("'Hiragino Sans GB'") &&
        compiled.chromeVars['--admin-font-mono'].includes("'Microsoft YaHei'"),
      `Admin preset ${preset.id} --admin-font-mono must include CJK fallback stack`,
    );
  }
});

test('normalizeAdminStyleConfig migrates legacy 4-color payloads cleanly and handles malformed input', () => {
  const {
    DEFAULT_ADMIN_STYLE_CONFIG,
    normalizeAdminStyleConfig,
    parseAdminStyleConfigJson,
    serializeAdminStyleConfigJson,
    validateAdminStyleConfigStrict,
  } = esmEngine;

  assert.deepEqual(normalizeAdminStyleConfig(null), DEFAULT_ADMIN_STYLE_CONFIG);

  // Built-in legacy 4-color presets auto-upgrade to macOS Studio default.
  const legacyDefault = normalizeAdminStyleConfig({
    lightPrimaryColor: '#1772b4',
    darkPrimaryColor: '#60a5fa',
    lightBackgroundColor: '#f4f8fb',
    darkBackgroundColor: '#111827',
  });
  assert.deepEqual(legacyDefault, DEFAULT_ADMIN_STYLE_CONFIG);

  const legacyCurrentDefault = normalizeAdminStyleConfig({
    lightPrimaryColor: '#1772b4',
    darkPrimaryColor: '#60a5fa',
    lightBackgroundColor: '#f4f8fb',
    darkBackgroundColor: '#111315',
  });
  assert.deepEqual(legacyCurrentDefault, DEFAULT_ADMIN_STYLE_CONFIG);

  // Custom legacy 4-color payloads keep valid custom colors and normalize invalid ones.
  const customLegacy = normalizeAdminStyleConfig({
    lightPrimaryColor: 'invalid-hex',
    darkPrimaryColor: '#ABCDEF',
    lightBackgroundColor: '#F5F7FA',
    darkBackgroundColor: 'bad-dark',
  });
  assert.equal(customLegacy.presetId, 'custom');
  assert.equal(customLegacy.lightPrimaryColor, DEFAULT_ADMIN_STYLE_CONFIG.lightPrimaryColor);
  assert.equal(customLegacy.darkPrimaryColor, '#abcdef');
  assert.equal(customLegacy.lightBackgroundColor, '#f5f7fa');
  assert.equal(customLegacy.darkBackgroundColor, DEFAULT_ADMIN_STYLE_CONFIG.darkBackgroundColor);
  assert.deepEqual(customLegacy.customTokens, {
    light: { canvas: '#f5f7fa' },
    dark: { accent: '#abcdef' },
  });

  // Malformed v1 input clamps bounds and rejects unsafe hex values.
  const normalizedMalicious = normalizeAdminStyleConfig({
    version: 1,
    presetId: 'unknown',
    lightPaletteId: 'macos-studio-dark',
    darkPaletteId: 'nonexistent',
    chrome: { radius: 'huge', elevation: 'bordered', density: 'compact', typography: 'mono-accent' },
    editor: { previewMode: 'bad', codeTheme: 'nord-frost', maxWidthCh: 200 },
    customTokens: {
      light: {
        accent: 'red; behavior: url(x)',
        ink: '#112233',
      },
    },
  });
  assert.equal(normalizedMalicious.presetId, 'custom');
  assert.equal(normalizedMalicious.lightPaletteId, 'macos-studio-light');
  assert.equal(normalizedMalicious.chrome.radius, 'balanced');
  assert.equal(normalizedMalicious.chrome.elevation, 'bordered');
  assert.equal(normalizedMalicious.editor.previewMode, 'follow-admin');
  assert.equal(normalizedMalicious.editor.codeTheme, 'nord-frost');
  assert.equal(normalizedMalicious.editor.maxWidthCh, 96);
  assert.deepEqual(normalizedMalicious.customTokens, { light: { ink: '#112233' } });

  const invalidStrict = validateAdminStyleConfigStrict({
    ...DEFAULT_ADMIN_STYLE_CONFIG,
    unknownKey: true,
    editor: { ...DEFAULT_ADMIN_STYLE_CONFIG.editor, maxWidthCh: 40 },
  });
  assert.equal(invalidStrict.valid, false);
  assert.ok(invalidStrict.errors.some((err) => err.includes('unknownKey')));
  assert.ok(invalidStrict.errors.some((err) => err.includes('maxWidthCh')));

  const roundTrip = parseAdminStyleConfigJson(serializeAdminStyleConfigJson(DEFAULT_ADMIN_STYLE_CONFIG));
  assert.equal(roundTrip.valid, true);
  assert.deepEqual(roundTrip.config, DEFAULT_ADMIN_STYLE_CONFIG);
});

test('compileAdminStyleConfig derives accentInk/surfaces on custom overrides and adaptive code tokens', () => {
  const {
    DEFAULT_ADMIN_STYLE_CONFIG,
    compileAdminStyleConfig,
    getAdaptiveSyntaxTokens,
  } = esmEngine;

  const compiled = compileAdminStyleConfig({
    ...DEFAULT_ADMIN_STYLE_CONFIG,
    presetId: 'custom',
    chrome: {
      radius: 'sharp',
      elevation: 'bordered',
      density: 'compact',
      typography: 'mono-accent',
    },
    editor: {
      previewMode: 'writing-paper',
      codeTheme: 'warm-ink',
      maxWidthCh: 70,
    },
    customTokens: {
      light: {
        accent: '#fef08a',
        canvas: '#eef2f6',
      },
      dark: {
        accent: '#0f172a',
        canvas: '#080b10',
      },
    },
  });

  // Bright yellow accent automatically pairs with dark accentInk; deep navy pairs with white.
  assert.equal(compiled.lightTokens.accentInk, '#090d14');
  assert.equal(compiled.darkTokens.accentInk, '#ffffff');
  assert.equal(compiled.lightVars['--admin-primary'], '#fef08a');
  assert.equal(compiled.darkVars['--admin-app-background'], '#080b10');
  assert.equal(compiled.chromeVars['--admin-radius-md'], '6px');
  assert.equal(compiled.chromeVars['--admin-editor-max-width'], '70ch');
  assert.equal(compiled.antdTokens.light.controlHeight, 28);
  assert.equal(compiled.antdTokens.light.borderRadius, 6);
  assert.equal(compiled.rootDataAttributes['data-admin-preview-mode'], 'writing-paper');
  assert.equal(compiled.rootDataAttributes['data-admin-code-theme'], 'warm-ink');

  const lightCodeTokens = getAdaptiveSyntaxTokens('#f8fafc');
  const darkCodeTokens = getAdaptiveSyntaxTokens('#14171f');
  assert.equal(lightCodeTokens.keyword, '#cf222e');
  assert.equal(darkCodeTokens.keyword, '#7dd3fc');
});

test('enforces strict WCAG AA checks on muted/accent pairs, strict enum typing, mid-tone code syntax contrast, and custom presetId consistency', () => {
  const {
    DEFAULT_ADMIN_STYLE_CONFIG,
    ADMIN_CODE_THEMES,
    ADMIN_LIGHT_PALETTES,
    auditAdminPaletteContrast,
    getAdaptiveSyntaxTokens,
    getRawContrastRatio,
    normalizeAdminStyleConfig,
    validateAdminStyleConfigStrict,
  } = esmEngine;

  // R1-A8: unreadable white accent on white surface & sub-4.5 muted text both fail audit.
  const baseLight = ADMIN_LIGHT_PALETTES[0].tokens;
  const whiteAccentAudit = auditAdminPaletteContrast(
    { ...baseLight, surface: '#ffffff', accent: '#ffffff' },
    'light',
  );
  assert.equal(whiteAccentAudit.pass, false);
  assert.equal(whiteAccentAudit.checks.find((c) => c.id === 'accent-on-surface')?.pass, false);

  const subMutedAudit = auditAdminPaletteContrast(
    { ...baseLight, surface: '#ffffff', inkMuted: '#7c7c7c' },
    'light',
  );
  assert.equal(subMutedAudit.pass, false);
  assert.equal(subMutedAudit.checks.find((c) => c.id === 'muted-on-surface')?.pass, false);

  // R1-A9: non-string arrays/objects for enums must be rejected by strict validation.
  const arrayEnumRes = validateAdminStyleConfigStrict({
    ...DEFAULT_ADMIN_STYLE_CONFIG,
    chrome: { ...DEFAULT_ADMIN_STYLE_CONFIG.chrome, radius: ['sharp'] },
    editor: { ...DEFAULT_ADMIN_STYLE_CONFIG.editor, previewMode: ['match-site'] },
  });
  assert.equal(arrayEnumRes.valid, false);
  assert.ok(arrayEnumRes.errors.some((err) => err.includes('chrome.radius')));
  assert.ok(arrayEnumRes.errors.some((err) => err.includes('editor.previewMode')));

  // R1-A10 & R2-A5: intermediate mid-tone, grayscale, and full 12-bit RGB code backgrounds keep >= 4.5 contrast.
  const syntaxTextKeys = [
    'bodyText',
    'mutedText',
    'comment',
    'keyword',
    'string',
    'number',
    'title',
    'attr',
    'variable',
    'addition',
    'deletion',
    'meta',
  ];
  for (const bgHex of ['#999999', '#777777', '#0077dd']) {
    const syntax = getAdaptiveSyntaxTokens(bgHex, '#111111');
    for (const key of syntaxTextKeys) {
      assert.ok(
        getRawContrastRatio(syntax[key], syntax.panelBg) >= 4.5,
        `Adaptive syntax token ${key}=${syntax[key]} failed >= 4.5 on ${bgHex}`,
      );
    }
  }
  for (let gray = 0; gray <= 255; gray += 1) {
    const ch = gray.toString(16).padStart(2, '0');
    const bgHex = `#${ch}${ch}${ch}`;
    const syntax = getAdaptiveSyntaxTokens(bgHex);
    for (const key of syntaxTextKeys) {
      assert.ok(
        getRawContrastRatio(syntax[key], syntax.panelBg) >= 4.5,
        `Grayscale syntax token ${key}=${syntax[key]} failed >= 4.5 on ${bgHex}`,
      );
    }
  }
  for (let r = 0; r < 16; r += 1) {
    for (let g = 0; g < 16; g += 1) {
      for (let b = 0; b < 16; b += 1) {
        const bgHex = `#${r.toString(16)}${r.toString(16)}${g.toString(16)}${g.toString(16)}${b.toString(16)}${b.toString(16)}`;
        const syntax = getAdaptiveSyntaxTokens(bgHex);
        for (const key of syntaxTextKeys) {
          assert.ok(
            getRawContrastRatio(syntax[key], syntax.panelBg) >= 4.5,
            `12-bit RGB syntax token ${key}=${syntax[key]} failed >= 4.5 on ${bgHex}`,
          );
        }
      }
    }
  }

  // Also verify built-in code themes keep bodyText & title legible for language tags,
  // and enforce >= 4.5 across every syntax token and header chrome for newly added themes.
  const fullAuditCodeThemes = new Set(['catppuccin', 'rose-pine', 'tokyo-night', 'solarized-craft']);
  for (const codeTheme of ADMIN_CODE_THEMES) {
    for (const mode of ['light', 'dark']) {
      const t = codeTheme[mode];
      assert.ok(
        getRawContrastRatio(t.title, t.panelBg) >= 4.5,
        `${codeTheme.id}.${mode} title contrast < 4.5`,
      );
      assert.ok(
        getRawContrastRatio(t.bodyText, t.panelBg) >= 4.5,
        `${codeTheme.id}.${mode} bodyText contrast < 4.5`,
      );
      if (fullAuditCodeThemes.has(codeTheme.id)) {
        for (const key of syntaxTextKeys) {
          assert.ok(
            getRawContrastRatio(t[key], t.panelBg) >= 4.5,
            `${codeTheme.id}.${mode}.${key} contrast < 4.5 against panelBg (${t[key]} on ${t.panelBg})`,
          );
        }
        assert.ok(
          getRawContrastRatio(t.mutedText, t.headerBg) >= 4.5,
          `${codeTheme.id}.${mode}.mutedText contrast < 4.5 against headerBg (${t.mutedText} on ${t.headerBg})`,
        );
      }
    }
  }

  // R1-B11: imported/normalized config deviating from its declared preset automatically normalizes presetId to custom.
  const importedWithOverrides = normalizeAdminStyleConfig({
    ...DEFAULT_ADMIN_STYLE_CONFIG,
    customTokens: { light: { accent: '#ff0000' } },
  });
  assert.equal(importedWithOverrides.presetId, 'custom');
  assert.equal(importedWithOverrides.lightPrimaryColor, '#ff0000');
});

test('normalizes chrome.shellLayout, keeps legacy configs valid, and rejects invalid shell values', () => {
  const {
    ADMIN_STYLE_PRESETS,
    DEFAULT_ADMIN_STYLE_CONFIG,
    compileAdminStyleConfig,
    normalizeAdminStyleConfig,
    validateAdminStyleConfigStrict,
  } = esmEngine;

  // Every preset declares a shell layout and preserves it through normalization.
  for (const preset of ADMIN_STYLE_PRESETS) {
    assert.ok(
      preset.config.chrome.shellLayout === 'classic' ||
        preset.config.chrome.shellLayout === 'floating',
      `Preset ${preset.id} is missing a valid chrome.shellLayout`,
    );
    const normalized = normalizeAdminStyleConfig(preset.config);
    assert.equal(normalized.presetId, preset.id);
    assert.equal(normalized.chrome.shellLayout, preset.config.chrome.shellLayout);
  }

  // Legacy exports omit shellLayout: normalization inherits the preset default, strict validation passes.
  const { shellLayout: _droppedShell, ...legacyChrome } = DEFAULT_ADMIN_STYLE_CONFIG.chrome;
  assert.equal(_droppedShell, 'floating');
  const legacyConfig = {
    ...DEFAULT_ADMIN_STYLE_CONFIG,
    chrome: legacyChrome,
  };
  const legacyStrict = validateAdminStyleConfigStrict(legacyConfig);
  assert.equal(
    legacyStrict.valid,
    true,
    `Legacy config without shellLayout should stay valid: ${
      !legacyStrict.valid ? legacyStrict.errors.join('; ') : ''
    }`,
  );
  assert.equal(normalizeAdminStyleConfig(legacyConfig).chrome.shellLayout, 'floating');

  // An explicitly invalid shell layout is rejected strictly and falls back during normalization.
  const invalidShell = {
    ...DEFAULT_ADMIN_STYLE_CONFIG,
    chrome: { ...DEFAULT_ADMIN_STYLE_CONFIG.chrome, shellLayout: 'spaceship' },
  };
  const invalidStrict = validateAdminStyleConfigStrict(invalidShell);
  assert.equal(invalidStrict.valid, false);
  assert.ok(invalidStrict.errors.some((err) => err.includes('chrome.shellLayout')));
  assert.equal(normalizeAdminStyleConfig(invalidShell).chrome.shellLayout, 'floating');

  // Switching shell layout away from the preset is treated as a deviation.
  const floatingToClassic = normalizeAdminStyleConfig({
    ...DEFAULT_ADMIN_STYLE_CONFIG,
    chrome: { ...DEFAULT_ADMIN_STYLE_CONFIG.chrome, shellLayout: 'classic' },
  });
  assert.equal(floatingToClassic.presetId, 'custom');
  assert.equal(floatingToClassic.chrome.shellLayout, 'classic');
});

test('compiles brutal elevation and floating shell into chrome vars and root data attributes', () => {
  const {
    DEFAULT_ADMIN_STYLE_CONFIG,
    compileAdminStyleConfig,
    validateAdminStyleConfigStrict,
  } = esmEngine;

  const brutalConfig = {
    ...DEFAULT_ADMIN_STYLE_CONFIG,
    presetId: 'custom',
    chrome: {
      ...DEFAULT_ADMIN_STYLE_CONFIG.chrome,
      elevation: 'brutal',
      shellLayout: 'classic',
    },
  };
  assert.equal(validateAdminStyleConfigStrict(brutalConfig).valid, true);

  const brutalCompiled = compileAdminStyleConfig(brutalConfig);
  assert.equal(brutalCompiled.rootDataAttributes['data-admin-elevation'], 'brutal');
  assert.equal(brutalCompiled.rootDataAttributes['data-admin-shell'], 'classic');
  assert.equal(brutalCompiled.chromeVars['--admin-card-border-width'], '2px');
  assert.equal(brutalCompiled.chromeVars['--admin-shell-canvas-radius'], '0px');
  assert.match(brutalCompiled.lightVars['--admin-card-shadow'], /^3px 3px 0 /);

  const floatingCompiled = compileAdminStyleConfig(DEFAULT_ADMIN_STYLE_CONFIG);
  assert.equal(floatingCompiled.rootDataAttributes['data-admin-shell'], 'floating');
  assert.equal(floatingCompiled.chromeVars['--admin-card-border-width'], '1px');
  assert.equal(floatingCompiled.chromeVars['--admin-shell-canvas-radius'], '16px');
});

test('exports mermaid-export helpers cleanly across ESM and CJS entrypoints', async () => {
  const esmMermaidExport = await import('../dist/esm/mermaidExport.js');
  const cjsMermaidExport = require('../dist/cjs/mermaidExport.js');

  for (const mod of [esmMermaidExport, cjsMermaidExport]) {
    assert.equal(typeof mod.downloadMermaidSvg, 'function');
    assert.equal(typeof mod.downloadMermaidPng, 'function');
    assert.equal(typeof mod.enhanceMermaidExportControls, 'function');
    assert.equal(typeof mod.createMermaidExportViewerEffect, 'function');
    assert.equal(
      mod.getMermaidExportErrorMessage('png'),
      'PNG 导出失败，请优先导出 SVG',
    );
    assert.equal(mod.getMermaidExportErrorMessage('svg'), 'SVG 导出失败');
  }
});

test('createMermaidExportViewerEffect returns cleanup that disconnects observer and downloadMermaidSvg waits 1000ms before revoking', async () => {
  const { createMermaidExportViewerEffect, downloadMermaidSvg } = await import(
    '../dist/esm/mermaidExport.js'
  );

  const originalMutationObserver = globalThis.MutationObserver;
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;
  const originalSVGSVGElement = globalThis.SVGSVGElement;
  const originalHTMLElement = globalThis.HTMLElement;
  const originalXMLSerializer = globalThis.XMLSerializer;
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;

  const observerInstances = [];
  class FakeMutationObserver {
    constructor() {
      this.disconnected = false;
      this.observed = null;
      observerInstances.push(this);
    }
    observe(target, opts) {
      this.observed = { target, opts };
    }
    disconnect() {
      this.disconnected = true;
    }
  }

  class FakeHTMLElement {}
  class FakeSVGSVGElement {
    constructor() {
      this.viewBox = { baseVal: { width: 100, height: 50 } };
    }
    cloneNode() {
      return {
        viewBox: this.viewBox,
        attributes: {},
        getAttribute(name) {
          return this.attributes[name] || null;
        },
        setAttribute(name, value) {
          this.attributes[name] = value;
        },
      };
    }
    getAttribute() {
      return null;
    }
    getBoundingClientRect() {
      return { width: 100, height: 50 };
    }
  }

  const timeouts = [];
  const revokedUrls = [];
  const createdAnchor = {
    download: '',
    href: '',
    click() {},
    remove() {},
  };

  globalThis.MutationObserver = FakeMutationObserver;
  globalThis.HTMLElement = FakeHTMLElement;
  globalThis.SVGSVGElement = FakeSVGSVGElement;
  globalThis.XMLSerializer = class {
    serializeToString() {
      return '<svg></svg>';
    }
  };
  globalThis.window = {
    getComputedStyle: () => ({ backgroundColor: '#ffffff' }),
    setTimeout: (fn, ms) => {
      timeouts.push({ fn, ms });
      return timeouts.length;
    },
  };
  globalThis.document = {
    body: { appendChild() {} },
    documentElement: {},
    createElement: () => createdAnchor,
  };
  URL.createObjectURL = () => 'blob:mermaid-test';
  URL.revokeObjectURL = (url) => {
    revokedUrls.push(url);
  };

  try {
    const markdownBody = {
      querySelectorAll: () => [],
    };
    const cleanup = createMermaidExportViewerEffect('light')({ markdownBody });
    assert.equal(typeof cleanup, 'function');
    assert.equal(observerInstances.length, 1);
    assert.equal(observerInstances[0].disconnected, false);
    cleanup();
    assert.equal(observerInstances[0].disconnected, true);

    const container = {
      children: [new FakeSVGSVGElement()],
      parentElement: null,
    };
    downloadMermaidSvg(container, 'light');
    assert.equal(timeouts.length, 1);
    assert.equal(timeouts[0].ms, 1000);
    assert.deepEqual(revokedUrls, []);
    timeouts[0].fn();
    assert.deepEqual(revokedUrls, ['blob:mermaid-test']);
  } finally {
    globalThis.MutationObserver = originalMutationObserver;
    globalThis.window = originalWindow;
    globalThis.document = originalDocument;
    globalThis.SVGSVGElement = originalSVGSVGElement;
    globalThis.HTMLElement = originalHTMLElement;
    globalThis.XMLSerializer = originalXMLSerializer;
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
  }
});

test('compileStyleConfig supports skipContrastAudit while producing identical CSS and tokens', () => {
  const full = compileStyleConfig(DEFAULT_STYLE_CONFIG);
  const fast = compileStyleConfig(DEFAULT_STYLE_CONFIG, { skipContrastAudit: true });

  assert.equal(fast.cssText, full.cssText);
  assert.deepEqual(fast.lightTokens, full.lightTokens);
  assert.deepEqual(fast.darkTokens, full.darkTokens);
  assert.deepEqual(fast.rootDataAttributes, full.rootDataAttributes);
  assert.deepEqual(fast.contrastAudit.light.checks, []);
  assert.deepEqual(fast.contrastAudit.dark.checks, []);
  assert.equal(fast.contrastAudit.light.skipped, true);
  assert.equal(fast.contrastAudit.light.pass, false);
  assert.equal(fast.contrastAudit.dark.skipped, true);
  assert.equal(fast.contrastAudit.dark.pass, false);
  assert.equal(Object.isFrozen(fast.contrastAudit), true);
});
