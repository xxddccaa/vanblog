import { readFileSync } from 'node:fs';
import { theme as antdTheme } from 'antd';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ADMIN_STYLE_PRESETS,
  compileAdminStyleConfig,
  DEFAULT_ADMIN_STYLE_CONFIG,
} from '@vanblog/style-engine';
// @ts-expect-error Vite ?inline asset import compiled for real stylesheet cascade verification.
import globalLessCss from '../global.less?inline';
import {
  ADMIN_THEME_STORAGE_KEY,
  applyAdminTheme,
  buildAntdThemeConfig,
  DEFAULT_ADMIN_THEME_CONFIG,
  getAdminLayoutToken,
  normalizeAdminThemeConfig,
  readStoredAdminThemeConfig,
} from './adminTheme';

function normalizeHexOrRgb(raw: string): string {
  const value = raw.trim().toLowerCase();
  const rgbMatch = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*1\s*)?\)$/.exec(value);
  if (rgbMatch) {
    const toHex = (n: string) => Number(n).toString(16).padStart(2, '0');
    return `#${toHex(rgbMatch[1])}${toHex(rgbMatch[2])}${toHex(rgbMatch[3])}`;
  }
  return value;
}

function resolveCssValue(el: HTMLElement, valueOrVarName: string): string {
  const styles = window.getComputedStyle(el);
  let current = valueOrVarName.startsWith('--')
    ? styles.getPropertyValue(valueOrVarName).trim()
    : valueOrVarName.trim();
  const seen = new Set<string>();

  while (current.startsWith('var(')) {
    const inner = current.slice(4, -1);
    const commaIdx = inner.indexOf(',');
    const propName = (commaIdx === -1 ? inner : inner.slice(0, commaIdx)).trim();
    const fallback = commaIdx === -1 ? '' : inner.slice(commaIdx + 1).trim();
    if (seen.has(propName)) {
      break;
    }
    seen.add(propName);
    const next = styles.getPropertyValue(propName).trim();
    current = next || fallback;
  }

  return normalizeHexOrRgb(current);
}

afterEach(() => {
  window.localStorage.clear();
  document.documentElement.style.cssText = '';
  document.documentElement.removeAttribute('data-theme');
  document.body.innerHTML = '';
  document.head.innerHTML = '';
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

  it('renders crisp #ffffff unselected sider items, icons, footer, and popup menus in dark mode while keeping selected accent', () => {
    expect(globalLessCss.length).toBeGreaterThan(0);
    const styleEl = document.createElement('style');
    styleEl.textContent = globalLessCss;
    document.head.appendChild(styleEl);

    document.body.innerHTML = `
      <aside class="ant-layout-sider ant-pro-sider">
        <button class="ant-pro-sider-collapsed-button" data-testid="collapse-btn" type="button">
          <span class="anticon" data-testid="collapse-icon">collapse</span>
        </button>
        <ul class="ant-menu ant-menu-light ant-pro-sider-menu">
          <li class="ant-menu-item" data-testid="unselected-li">
            <span class="anticon" data-testid="unselected-icon">icon</span>
            <span class="ant-menu-title-content" data-testid="unselected-title">
              <a href="#articles" data-testid="unselected-link">
                <span class="ant-pro-base-menu-inline-item-title">
                  <span class="ant-pro-base-menu-inline-item-text" data-testid="unselected-text">Articles</span>
                </span>
              </a>
            </span>
          </li>
          <li class="ant-menu-submenu">
            <div class="ant-menu-submenu-title" data-testid="submenu-title">
              <span class="anticon" data-testid="submenu-icon">icon</span>
              <span class="ant-menu-title-content">
                <span class="ant-pro-base-menu-vertical-item-title">
                  <span class="ant-pro-base-menu-vertical-item-text" data-testid="submenu-text">System</span>
                </span>
              </span>
              <span class="ant-menu-submenu-arrow" data-testid="submenu-arrow">arrow</span>
            </div>
          </li>
          <li class="ant-menu-item ant-menu-item-selected" data-testid="selected-li">
            <span class="anticon" data-testid="selected-icon">icon</span>
            <span class="ant-menu-title-content" data-testid="selected-title">
              <a href="#dashboard" data-testid="selected-link">
                <span class="ant-pro-base-menu-inline-item-title" data-testid="selected-inline-title">
                  <span class="ant-pro-base-menu-inline-item-text" data-testid="selected-text">Dashboard</span>
                </span>
              </a>
            </span>
          </li>
        </ul>
        <div data-testid="admin-sider-footer-actions">
          <span data-testid="footer-label">Switch theme</span>
        </div>
      </aside>
      <div class="ant-menu-submenu-popup">
        <ul class="ant-menu">
          <li class="ant-menu-item" data-testid="popup-item">Sub item</li>
        </ul>
      </div>
    `;

    const macosPreset = ADMIN_STYLE_PRESETS.find((item) => item.id === 'macos-studio')!;
    const compiled = compileAdminStyleConfig(macosPreset.config);

    document.documentElement.setAttribute('data-theme', 'dark');
    applyAdminTheme('dark', macosPreset.config, { persist: false });

    const byTestId = (id: string) => document.querySelector(`[data-testid="${id}"]`) as HTMLElement;

    for (const id of [
      'collapse-btn',
      'unselected-li',
      'unselected-icon',
      'unselected-title',
      'unselected-link',
      'unselected-text',
      'submenu-title',
      'submenu-icon',
      'submenu-text',
      'submenu-arrow',
      'footer-label',
      'popup-item',
    ]) {
      const el = byTestId(id);
      expect(resolveCssValue(el, window.getComputedStyle(el).color), `Element ${id} in dark mode`).toBe(
        '#ffffff',
      );
    }

    for (const id of [
      'selected-icon',
      'selected-title',
      'selected-link',
      'selected-inline-title',
      'selected-text',
    ]) {
      const el = byTestId(id);
      expect(resolveCssValue(el, window.getComputedStyle(el).color), `Selected ${id} keeps accent`).toBe(
        compiled.darkTokens.accent,
      );
    }

    const darkMenuTokens = buildAntdThemeConfig('dark', macosPreset.config).components?.Menu;
    expect(darkMenuTokens?.itemColor).toBe('#ffffff');
    expect(darkMenuTokens?.darkItemColor).toBe('#ffffff');

    const darkLayoutSider = getAdminLayoutToken('dark', macosPreset.config).layout.sider;
    expect(darkLayoutSider.colorTextMenu).toBe('#ffffff');
    expect(darkLayoutSider.colorTextMenuSecondary).toBe('#ffffff');
    expect(darkLayoutSider.colorTextCollapsedButton).toBe('#ffffff');

    // Light mode preserves subtle inkSecondary hierarchy for unselected sider items.
    document.documentElement.setAttribute('data-theme', 'light');
    applyAdminTheme('light', macosPreset.config, { persist: false });
    const lightTextEl = byTestId('unselected-text');
    expect(resolveCssValue(lightTextEl, window.getComputedStyle(lightTextEl).color)).toBe(
      compiled.lightTokens.inkSecondary,
    );
  });
});
