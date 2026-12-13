import { readFileSync } from 'node:fs';
import { theme as antdTheme } from 'antd';
import { afterEach, describe, expect, it } from 'vitest';
import { ADMIN_STYLE_PRESETS, DEFAULT_ADMIN_STYLE_CONFIG } from '@vanblog/style-engine';
import {
  ADMIN_THEME_STORAGE_KEY,
  applyAdminTheme,
  buildAntdThemeConfig,
  DEFAULT_ADMIN_THEME_CONFIG,
  normalizeAdminThemeConfig,
  readStoredAdminThemeConfig,
} from './adminTheme';

afterEach(() => {
  window.localStorage.clear();
  document.documentElement.style.cssText = '';
  Array.from(document.documentElement.attributes).forEach((attr) => {
    if (attr.name.startsWith('data-admin-')) {
      document.documentElement.removeAttribute(attr.name);
    }
  });
});

describe('adminTheme AntD v5 engine integration', () => {
  it('defaults to macOS Studio and upgrades legacy 4-color payloads in storage', () => {
    expect(DEFAULT_ADMIN_THEME_CONFIG).toEqual(DEFAULT_ADMIN_STYLE_CONFIG);

    window.localStorage.setItem(
      ADMIN_THEME_STORAGE_KEY,
      JSON.stringify({
        lightPrimaryColor: '#1772b4',
        darkPrimaryColor: '#60a5fa',
        lightBackgroundColor: '#f4f8fb',
        darkBackgroundColor: '#111827',
      }),
    );

    const upgraded = readStoredAdminThemeConfig();
    expect(upgraded.presetId).toBe('macos-studio');
    expect(upgraded.editor.previewMode).toBe('follow-admin');

    const customLegacy = normalizeAdminThemeConfig({
      lightPrimaryColor: '#0f766e',
      darkPrimaryColor: '#34d399',
      lightBackgroundColor: '#f8fafc',
      darkBackgroundColor: '#0c1118',
    });
    expect(customLegacy.presetId).toBe('custom');
    expect(customLegacy.customTokens?.light?.accent).toBe('#0f766e');
    expect(customLegacy.customTokens?.dark?.canvas).toBe('#0c1118');
  });

  it('builds Ant Design v5 ConfigProvider tokens matching preset density, radius, and contrast', () => {
    const linearPreset = ADMIN_STYLE_PRESETS.find((item) => item.id === 'linear-graphite')!;
    const lightAntd = buildAntdThemeConfig('light', linearPreset.config);

    expect(lightAntd.algorithm).toEqual([
      antdTheme.defaultAlgorithm,
      antdTheme.compactAlgorithm,
    ]);
    expect(lightAntd.token?.colorPrimary).toBe('#4f46e5');
    expect(lightAntd.token?.borderRadius).toBe(6);
    expect(lightAntd.token?.controlHeight).toBe(28);

    const monoPreset = ADMIN_STYLE_PRESETS.find((item) => item.id === 'high-contrast-mono')!;
    const darkMono = buildAntdThemeConfig('dark', monoPreset.config);

    expect(darkMono.algorithm).toEqual([antdTheme.darkAlgorithm]);
    expect(darkMono.token?.colorPrimary).toBe('#e5e7eb');
    expect(darkMono.components?.Button?.primaryColor).toBe('#0b0c0e');
  });

  it('applies CSS custom properties, chrome data attributes, and meta theme-color on applyAdminTheme', () => {
    const warmPreset = ADMIN_STYLE_PRESETS.find((item) => item.id === 'warm-paper')!;
    applyAdminTheme('dark', warmPreset.config, { persist: false });

    const root = document.documentElement;
    expect(root.getAttribute('data-admin-preset')).toBe('warm-paper');
    expect(root.getAttribute('data-admin-radius')).toBe('soft');
    expect(root.getAttribute('data-admin-density')).toBe('relaxed');
    expect(root.getAttribute('data-admin-preview-mode')).toBe('writing-paper');
    expect(root.getAttribute('data-admin-code-theme')).toBe('warm-ink');
    expect(root.getAttribute('data-admin-shell')).toBe('floating');
    expect(root.style.getPropertyValue('--admin-primary')).toBe('#e09f5a');
    expect(root.style.getPropertyValue('--admin-canvas-bg')).toBe('#151310');
    expect(root.style.getPropertyValue('--admin-radius-lg')).toBe('16px');
    expect(root.style.getPropertyValue('--admin-card-border-width')).toBe('1px');
    expect(root.style.getPropertyValue('--admin-shell-canvas-radius')).toBe('16px');
    expect(window.localStorage.getItem(ADMIN_THEME_STORAGE_KEY)).toBeNull();

    const meta = document.head.querySelector('meta[name="theme-color"]');
    expect(meta?.getAttribute('content')).toBe('#e09f5a');
  });

  it('writes brutal border width and classic shell radius for the neo-brutal preset', () => {
    const neoBrutal = ADMIN_STYLE_PRESETS.find((item) => item.id === 'neo-brutal')!;
    applyAdminTheme('light', neoBrutal.config, { persist: false });

    const root = document.documentElement;
    expect(root.getAttribute('data-admin-preset')).toBe('neo-brutal');
    expect(root.getAttribute('data-admin-shell')).toBe('classic');
    expect(root.getAttribute('data-admin-elevation')).toBe('brutal');
    expect(root.style.getPropertyValue('--admin-card-border-width')).toBe('2px');
    expect(root.style.getPropertyValue('--admin-shell-canvas-radius')).toBe('0px');
  });

  it('keeps floating surfaces and the aurora wash above legacy dark background overrides', () => {
    const source = readFileSync(new URL('../global.less', import.meta.url), 'utf8');
    const darkOverrideIndex = source.indexOf("html[data-theme='dark'] {");
    const floatingIndex = source.indexOf("html[data-admin-shell='floating']");
    const auroraIndex = source.indexOf("html[data-admin-preset='aurora-glass']");

    expect(darkOverrideIndex).toBeGreaterThan(-1);
    expect(floatingIndex).toBeGreaterThan(darkOverrideIndex);
    expect(auroraIndex).toBeGreaterThan(darkOverrideIndex);

    const floatingBlock = source.slice(
      floatingIndex,
      source.indexOf("html[data-admin-elevation='brutal']", floatingIndex),
    );
    expect(floatingBlock).toContain('background: var(--admin-surface-bg) !important;');
    expect(source).toContain('var(--admin-canvas-bg) !important;');
  });
});
