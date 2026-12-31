// @vitest-environment jsdom
import React, { act } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { compileStyleConfig, DEFAULT_STYLE_CONFIG, STYLE_PRESETS } from '@vanblog/style-engine';
import {
  buildSinglePresetBootBundle,
  VISITOR_PRESET_BUNDLE_STORAGE_KEY,
} from '../utils/presetBootBundles';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('next/headers', () => ({
  headers: async () => new Headers([['x-nonce', 'test-nonce']]),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
}));

vi.mock('../api/getAllData', () => ({
  defaultMenu: [],
  getPublicMeta: async () => ({
    version: '2.1.2',
    totalArticles: 1,
    tags: [],
    menus: [],
    meta: {
      categories: [],
      siteInfo: {
        siteName: 'VanBlog',
        siteDesc: 'Hydration test',
        styleConfig: {
          ...DEFAULT_STYLE_CONFIG,
          visitorSwitch: 'presets',
        },
      },
    },
  }),
}));

vi.mock('../api/pageview', () => ({
  getPageview: vi.fn().mockResolvedValue({ viewer: 1, visited: 1 }),
  recordPageview: vi.fn().mockResolvedValue({ viewer: 1, visited: 1 }),
}));

describe('RootLayout visitor preset hydration consistency', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    document.cookie = 'theme=; path=/; max-age=0';
    document.head.innerHTML = '';
    document.body.innerHTML = '';
    document.body.className = '';
    document.documentElement.className = '';
    document.documentElement.removeAttribute('style');
    for (const attr of Array.from(document.documentElement.attributes)) {
      if (attr.name !== 'lang') {
        document.documentElement.removeAttribute(attr.name);
      }
    }
  });

  it('hydrates cleanly without warnings after boot script rewrites #vanblog-style-tokens for saved visitor preset', async () => {
    const { default: RootLayout } = await import('../app/layout');
    const editorialPreset = STYLE_PRESETS.find((item) => item.id === 'editorial-print')!;
    const compiledEditorial = compileStyleConfig(editorialPreset.config);

    const rootElement = await RootLayout({
      children: React.createElement('main', { id: 'main-content' }, 'hello'),
    });
    const ssrHtml = renderToString(rootElement);
    const parsed = new DOMParser().parseFromString(`<!DOCTYPE html>${ssrHtml}`, 'text/html');

    for (const attr of Array.from(parsed.documentElement.attributes)) {
      document.documentElement.setAttribute(attr.name, attr.value);
    }
    document.head.innerHTML = parsed.head.innerHTML;
    document.body.className = parsed.body.className;
    for (const attr of Array.from(parsed.body.attributes)) {
      document.body.setAttribute(attr.name, attr.value);
    }
    document.body.innerHTML = parsed.body.innerHTML;

    window.localStorage.setItem('vb_visitor_preset', 'editorial-print');
    window.localStorage.setItem(
      VISITOR_PRESET_BUNDLE_STORAGE_KEY,
      JSON.stringify(buildSinglePresetBootBundle('editorial-print')),
    );
    const bootScript = document.head.querySelector('script')?.textContent || '';
    expect(bootScript).toContain('PRESET_BUNDLES');
    expect(bootScript.length).toBeLessThan(3500);

    new Function(bootScript)();

    expect(document.getElementById('vanblog-style-tokens')?.textContent).toContain(
      `--vb-color-bg: ${compiledEditorial.lightTokens.bg};`,
    );
    expect(document.documentElement.dataset.vbPreset).toBe('editorial-print');

    const recoverableErrors: unknown[] = [];
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    let root: ReturnType<typeof hydrateRoot>;
    await act(async () => {
      root = hydrateRoot(document, rootElement, {
        onRecoverableError: (error) => {
          recoverableErrors.push(error);
        },
      });
    });

    expect(consoleErrorSpy).not.toHaveBeenCalled();
    expect(recoverableErrors).toEqual([]);
    expect(document.getElementById('vanblog-style-tokens')?.textContent).toContain(
      `--vb-color-bg: ${compiledEditorial.lightTokens.bg};`,
    );

    await act(async () => {
      root!.unmount();
    });
  });
});
