// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { getRawContrastRatio, getStylePresetById, STYLE_PRESETS } from '@vanblog/style-engine';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildShareThemeFromStyleConfig,
  getStyleThemeDigest,
  resolveSurfaceMotif,
} from '../utils/shareTheme';
import { readLivePosterTheme } from '../components/SharePosterModal/posterTheme';
import { ThemeContext } from '../utils/themeContext';
import { StyleConfigContext } from '../utils/styleContext';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

describe('share poster theme resolution', () => {
  it('resolves valid high-contrast tokens for all style presets in light and dark modes', () => {
    for (const preset of STYLE_PRESETS) {
      for (const mode of ['light', 'dark'] as const) {
        const theme = buildShareThemeFromStyleConfig(preset.config, mode);
        expect(theme.mode).toBe(mode);
        expect(theme.presetId).toBe(preset.id);
        expect(theme.motif).toBe(resolveSurfaceMotif(preset.config.surfaceId));
        expect(theme.palette.bg).toMatch(/^#[0-9a-f]{6}$/);
        expect(theme.palette.surface).toMatch(/^#[0-9a-f]{6}$/);
        expect(theme.palette.accent).toMatch(/^#[0-9a-f]{6}$/);
        expect(getRawContrastRatio(theme.palette.accentInk, theme.palette.accent)).toBeGreaterThanOrEqual(4.5);
        expect(getRawContrastRatio(theme.qr.fg, theme.qr.bg)).toBeGreaterThanOrEqual(7);
      }
    }
  });

  it('produces deterministic theme digests sensitive to preset, surface, and custom tokens', () => {
    const editorial = getStylePresetById('editorial-print')!.config;
    const tokyo = getStylePresetById('tokyo-night')!.config;
    expect(getStyleThemeDigest(editorial)).toBe(getStyleThemeDigest(editorial));
    expect(getStyleThemeDigest(editorial)).not.toBe(getStyleThemeDigest(tokyo));
    expect(
      getStyleThemeDigest({
        ...editorial,
        surfaceId: 'glass-modern',
      }),
    ).not.toBe(getStyleThemeDigest(editorial));
    expect(
      getStyleThemeDigest({
        ...editorial,
        customTokens: { light: { accent: '#123456' } },
      }),
    ).not.toBe(getStyleThemeDigest(editorial));
  });

  it('maps surface ids to distinct visual motifs and zero radius for paper-editorial', () => {
    expect(resolveSurfaceMotif('crisp')).toBe('grid');
    expect(resolveSurfaceMotif('card-soft')).toBe('glow');
    expect(resolveSurfaceMotif('paper-editorial')).toBe('editorial');
    expect(resolveSurfaceMotif('glass-modern')).toBe('dots');

    const editorial = getStylePresetById('editorial-print')!.config;
    const resolved = buildShareThemeFromStyleConfig(editorial, 'auto');
    expect(resolved.motif).toBe('editorial');
    expect(resolved.radius.lg).toBe(0);
  });

  it('reads live CSS vars when matching DOM polarity and falls back to compiled target polarity on override', () => {
    const root = document.documentElement;
    root.classList.remove('light');
    root.classList.add('dark');
    root.setAttribute('data-vb-preset', 'tokyo-night');
    root.setAttribute('data-vb-surface', 'glass-modern');
    root.style.setProperty('--vb-color-bg', '#0b0e14');
    root.style.setProperty('--vb-color-surface', '#151a24');
    root.style.setProperty('--vb-color-accent', '#ff0088');
    root.style.setProperty('--vb-color-accent-ink', '#ff0099');

    try {
      const config = getStylePresetById('tokyo-night')!.config;
      const liveDark = readLivePosterTheme(config, 'dark', 'auto');
      expect(liveDark.mode).toBe('dark');
      expect(liveDark.surfaceId).toBe('glass-modern');
      expect(liveDark.motif).toBe('dots');
      expect(liveDark.palette.accent).toBe('#ff0088');
      expect(getRawContrastRatio(liveDark.palette.accentInk, liveDark.palette.accent)).toBeGreaterThanOrEqual(4.5);

      const forcedLight = readLivePosterTheme(config, 'dark', 'light');
      expect(forcedLight.mode).toBe('light');
      expect(forcedLight.palette.bg).not.toBe('#0b0e14');
      expect(getRawContrastRatio(forcedLight.qr.fg, forcedLight.qr.bg)).toBeGreaterThanOrEqual(7);
    } finally {
      root.classList.remove('dark', 'light');
      root.removeAttribute('data-vb-preset');
      root.removeAttribute('data-vb-surface');
      root.style.removeProperty('--vb-color-bg');
      root.style.removeProperty('--vb-color-surface');
      root.style.removeProperty('--vb-color-accent');
      root.style.removeProperty('--vb-color-accent-ink');
    }
  });
});

describe('SharePosterModal theme switching and minimal UI', () => {
  let root: Root | undefined;
  const originalCreateObjectUrl = URL.createObjectURL;
  const originalRevokeObjectUrl = URL.revokeObjectURL;

  afterEach(async () => {
    await act(async () => root?.unmount());
    root = undefined;
    document.body.innerHTML = '';
    document.documentElement.classList.remove('dark');
    URL.createObjectURL = originalCreateObjectUrl;
    URL.revokeObjectURL = originalRevokeObjectUrl;
    vi.restoreAllMocks();
    vi.resetModules();
    vi.doUnmock('../components/SharePosterModal/posterCanvas');
  });

  it('renders clean theme-tokenized controls and re-renders poster with auto/light/dark overrides', async () => {
    const renderCalls: Array<{ templateId: string; mode: string; presetId: string }> = [];
    vi.doMock('../components/SharePosterModal/posterCanvas', () => ({
      POSTER_TEMPLATES: [
        { id: 'editorial-light', label: '横版刊头', width: 1200, height: 630 },
        { id: 'poster-vertical', label: '竖版海报', width: 900, height: 1350 },
        { id: 'tech-dark', label: '结构封面', width: 1200, height: 720 },
      ],
      renderSharePosterBlob: vi.fn(async (opts: any) => {
        renderCalls.push({
          templateId: opts.templateId,
          mode: opts.theme.mode,
          presetId: opts.theme.presetId,
        });
        return new Blob(['png'], { type: 'image/png' });
      }),
    }));

    URL.createObjectURL = vi.fn(() => 'blob:mock-poster');
    URL.revokeObjectURL = vi.fn();

    document.documentElement.classList.add('dark');
    const activeConfig = getStylePresetById('tokyo-night')!.config;
    const { default: SharePosterModal, buildCanonicalShareUrl } = await import(
      '../components/SharePosterModal'
    );
    expect(buildCanonicalShareUrl('hello', 'https://example.com', 1)).toBe(
      'https://example.com/post/hello',
    );

    const container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        React.createElement(
          ThemeContext.Provider,
          { value: { theme: 'dark', setTheme: () => {} } },
          React.createElement(
            StyleConfigContext.Provider,
            {
              value: {
                siteStyleConfig: activeConfig,
                activeVisitorPresetId: null,
                effectiveStyleConfig: activeConfig,
                selectVisitorPreset: () => 'dark' as const,
                resetVisitorPreset: () => 'dark' as const,
              },
            },
            React.createElement(SharePosterModal, {
              open: true,
              onClose: () => {},
              title: 'Theme Poster Test',
              summary: 'Summary text',
              category: 'Design',
              tags: ['canvas'],
              author: 'Alice',
              dateLabel: '2026-12-23',
              siteName: 'Acme Notes',
              baseUrl: 'https://example.com',
              articlePath: 'theme-poster-test',
              articleId: 7,
            }),
          ),
        ),
      );
    });

    const dialog = document.body.querySelector('[data-testid="share-poster-modal"]');
    expect(dialog).not.toBeNull();
    expect(dialog!.innerHTML).toContain('--vb-color-accent');
    expect(dialog!.innerHTML).not.toContain('bg-indigo-600');
    expect(dialog!.textContent).toContain('横版刊头');
    expect(dialog!.textContent).toContain('竖版海报');
    expect(dialog!.textContent).toContain('结构封面');
    expect(dialog!.textContent).toContain('跟随');
    expect(dialog!.textContent).toContain('浅色');
    expect(dialog!.textContent).toContain('深色');
    expect(dialog!.textContent).not.toContain('当前主题');
    expect(renderCalls[renderCalls.length - 1]).toEqual({
      templateId: 'editorial-light',
      mode: 'dark',
      presetId: 'tokyo-night',
    });

    const lightBtn = document.body.querySelector('[data-testid="share-mode-light"]') as HTMLButtonElement;
    await act(async () => {
      lightBtn.click();
    });
    expect(lightBtn.getAttribute('aria-pressed')).toBe('true');
    expect(renderCalls[renderCalls.length - 1]).toEqual({
      templateId: 'editorial-light',
      mode: 'light',
      presetId: 'tokyo-night',
    });

    const coverBtn = document.body.querySelector('[data-testid="share-template-tech-dark"]') as HTMLButtonElement;
    await act(async () => {
      coverBtn.click();
    });
    expect(coverBtn.getAttribute('aria-pressed')).toBe('true');
    expect(renderCalls[renderCalls.length - 1]).toEqual({
      templateId: 'tech-dark',
      mode: 'light',
      presetId: 'tokyo-night',
    });
  });
});
