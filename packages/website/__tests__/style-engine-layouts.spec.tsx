// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_STYLE_CONFIG, STYLE_PRESETS } from '@vanblog/style-engine';
import { ThemeContext } from '../utils/themeContext';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('next/head', () => ({
  default: ({ children }: { children: React.ReactNode }) =>
    React.createElement(React.Fragment, null, children),
}));

vi.mock('next/link', () => ({
  default: ({ children, href, ...rest }: any) =>
    React.createElement('a', { href, ...rest }, children),
}));

vi.mock('next/dynamic', () => ({
  default: () => () => null,
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
}));

vi.mock('../components/Layout', () => ({
  default: ({
    children,
    sideBar,
  }: {
    children: React.ReactNode;
    sideBar: React.ReactNode;
  }) =>
    React.createElement(
      'div',
      { 'data-testid': 'mock-layout', 'data-has-sidebar': sideBar ? 'true' : 'false' },
      React.createElement('main', null, children),
      sideBar ? React.createElement('aside', null, sideBar) : null,
    ),
}));

vi.mock('../components/AuthorCard', () => ({
  default: () => React.createElement('div', { 'data-testid': 'author-card' }, 'author-card'),
}));

vi.mock('../components/Toc', () => ({
  default: () => React.createElement('div', { 'data-testid': 'toc-sidebar' }, 'toc'),
}));

vi.mock('../components/ReadingProgressBar', () => ({
  default: () => null,
}));

vi.mock('../components/RichPostCard', () => ({
  default: ({ title }: { title: string }) =>
    React.createElement('article', { 'data-testid': 'rich-post' }, title),
}));

const sampleArticles = [
  {
    id: 1,
    title: 'Lead Featured Article',
    pathname: 'lead-article',
    updatedAt: '2026-10-01T00:00:00.000Z',
    createdAt: '2026-10-01T00:00:00.000Z',
    category: 'Engineering',
    categories: ['Engineering'],
    content: 'Lead content',
    private: false,
    top: 1,
  },
  {
    id: 2,
    title: 'Second Grid Article',
    pathname: 'second-article',
    updatedAt: '2026-10-02T00:00:00.000Z',
    createdAt: '2026-10-02T00:00:00.000Z',
    category: 'Notes',
    categories: ['Notes'],
    content: 'Second content',
    private: false,
    top: 0,
  },
] as any[];

const baseLayoutProps = {
  siteName: 'VanBlog',
  siteDesc: 'Style engine tests',
  description: 'Style engine tests',
  openArticleLinksInNewWindow: 'false' as const,
  showEditButton: 'false' as const,
  showExpirationReminder: 'false' as const,
  enableComment: 'true' as const,
  copyrightAggreement: 'CC BY-NC-SA 4.0',
  codeMaxLines: 12,
  articleWidthMode: 'standard' as const,
  defaultTheme: 'light' as const,
  styleConfig: DEFAULT_STYLE_CONFIG,
} as any;

const baseAuthorCardProps = {
  author: 'xxddccaa',
  desc: 'Engineer',
  logo: '/logo.svg',
  logoDark: '',
  socials: [],
  showSubMenu: 'false' as const,
  showRSS: 'false' as const,
};

describe('style-engine website layout variants and visitor switcher', () => {
  afterEach(() => {
    window.localStorage.clear();
    document.head.innerHTML = '';
    document.body.innerHTML = '';
    document.documentElement.className = '';
    document.documentElement.removeAttribute('style');
    for (const attr of Array.from(document.documentElement.attributes)) {
      if (attr.name.startsWith('data-')) {
        document.documentElement.removeAttribute(attr.name);
      }
    }
  });

  it('renders classic-sidebar, minimal-list, and magazine-grid home layouts accurately', async () => {
    const { default: Home } = await import('../page-modules/index');

    const classicHtml = renderToStaticMarkup(
      React.createElement(Home, {
        layoutProps: {
          ...baseLayoutProps,
          styleConfig: {
            ...DEFAULT_STYLE_CONFIG,
            layout: { ...DEFAULT_STYLE_CONFIG.layout, home: 'classic-sidebar' },
          },
        },
        authorCardProps: baseAuthorCardProps,
        currPage: 1,
        totalPosts: 2,
        articles: sampleArticles,
      }),
    );
    expect(classicHtml).toContain('data-has-sidebar="true"');
    expect(classicHtml).toContain('data-vb-home-feed="classic-sidebar"');
    expect(classicHtml).toContain('data-testid="author-card"');

    const minimalHtml = renderToStaticMarkup(
      React.createElement(Home, {
        layoutProps: {
          ...baseLayoutProps,
          styleConfig: {
            ...DEFAULT_STYLE_CONFIG,
            layout: { ...DEFAULT_STYLE_CONFIG.layout, home: 'minimal-list' },
          },
        },
        authorCardProps: baseAuthorCardProps,
        currPage: 1,
        totalPosts: 2,
        articles: sampleArticles,
      }),
    );
    expect(minimalHtml).toContain('data-has-sidebar="false"');
    expect(minimalHtml).toContain('data-vb-home-feed="minimal-list"');
    expect(minimalHtml).not.toContain('data-testid="author-card"');
    expect(minimalHtml).toContain('阅读全文 →');

    const magazineHtml = renderToStaticMarkup(
      React.createElement(Home, {
        layoutProps: {
          ...baseLayoutProps,
          styleConfig: {
            ...DEFAULT_STYLE_CONFIG,
            layout: { ...DEFAULT_STYLE_CONFIG.layout, home: 'magazine-grid' },
          },
        },
        authorCardProps: baseAuthorCardProps,
        currPage: 1,
        totalPosts: 2,
        articles: sampleArticles,
      }),
    );
    expect(magazineHtml).toContain('data-has-sidebar="false"');
    expect(magazineHtml).toContain('data-vb-home-feed="magazine-grid"');
    expect(magazineHtml).toContain('md:grid-cols-2');
    expect(magazineHtml).toContain('md:col-span-2');
    expect(magazineHtml).toContain('置顶聚焦');
  });

  it('renders Toc sidebar in with-toc mode and hides it in focus post mode', async () => {
    const { default: PostPages } = await import('../page-components/post/[id]');

    const article = {
      id: 10,
      title: 'Structured Headings Post',
      pathname: 'structured-post',
      updatedAt: '2026-10-01T00:00:00.000Z',
      createdAt: '2026-10-01T00:00:00.000Z',
      category: 'Architecture',
      categories: ['Architecture'],
      content: '## Heading One\n\nBody paragraph\n\n### Subheading',
      private: false,
      tags: ['design'],
      author: 'xxddccaa',
      top: 0,
    } as any;

    const withTocHtml = renderToStaticMarkup(
      React.createElement(PostPages, {
        layoutProps: {
          ...baseLayoutProps,
          styleConfig: {
            ...DEFAULT_STYLE_CONFIG,
            layout: { ...DEFAULT_STYLE_CONFIG.layout, post: 'with-toc' },
          },
        },
        article,
        pay: [],
        payDark: [],
        author: 'xxddccaa',
        showSubMenu: 'false',
        initialRenderedHtml: '<h2>Heading One</h2><p>Body paragraph</p>',
      }),
    );
    expect(withTocHtml).toContain('data-has-sidebar="true"');
    expect(withTocHtml).toContain('data-testid="toc-sidebar"');

    const focusHtml = renderToStaticMarkup(
      React.createElement(PostPages, {
        layoutProps: {
          ...baseLayoutProps,
          styleConfig: {
            ...DEFAULT_STYLE_CONFIG,
            layout: { ...DEFAULT_STYLE_CONFIG.layout, post: 'focus' },
          },
        },
        article,
        pay: [],
        payDark: [],
        author: 'xxddccaa',
        showSubMenu: 'false',
        initialRenderedHtml: '<h2>Heading One</h2><p>Body paragraph</p>',
      }),
    );
    expect(focusHtml).toContain('data-has-sidebar="false"');
    expect(focusHtml).not.toContain('data-testid="toc-sidebar"');
  });

  it('respects locked mode in ThemeButton and allows live preset switching in presets mode', async () => {
    const { default: ThemeButton } = await import('../components/ThemeButton');
    const { default: StylePresetSwitcher, VISITOR_PRESET_STORAGE_KEY } = await import(
      '../components/StylePresetSwitcher'
    );

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const setThemeSpy = vi.fn();

    await act(async () => {
      root.render(
        React.createElement(
          ThemeContext.Provider,
          { value: { theme: 'light', setTheme: setThemeSpy } },
          React.createElement(ThemeButton, {
            defaultTheme: 'light',
            visitorSwitch: 'locked',
          }),
          React.createElement(StylePresetSwitcher, {
            defaultTheme: 'light',
            siteStyleConfig: {
              ...DEFAULT_STYLE_CONFIG,
              visitorSwitch: 'locked',
            },
          }),
        ),
      );
    });

    expect(container.querySelector('button')).toBeNull();

    await act(async () => {
      root.render(
        React.createElement(
          ThemeContext.Provider,
          { value: { theme: 'light', setTheme: setThemeSpy } },
          React.createElement(ThemeButton, {
            defaultTheme: 'light',
            visitorSwitch: 'presets',
          }),
          React.createElement(StylePresetSwitcher, {
            defaultTheme: 'light',
            siteStyleConfig: {
              ...DEFAULT_STYLE_CONFIG,
              visitorSwitch: 'presets',
            },
          }),
        ),
      );
    });

    const presetBtn = container.querySelector(
      'button[aria-label="切换网站风格"]',
    ) as HTMLButtonElement;
    expect(presetBtn).toBeTruthy();

    await act(async () => {
      presetBtn.click();
    });

    const targetPreset = STYLE_PRESETS.find((preset) => preset.id === 'geek-terminal')!;
    const options = Array.from(container.querySelectorAll('[role="option"]')) as HTMLButtonElement[];
    const geekOption = options.find((el) => el.textContent?.includes(targetPreset.label));
    expect(geekOption).toBeTruthy();

    await act(async () => {
      geekOption!.click();
    });

    expect(window.localStorage.getItem(VISITOR_PRESET_STORAGE_KEY)).toBe('geek-terminal');
    expect(document.documentElement.dataset.vbPreset).toBe('geek-terminal');
    expect(document.documentElement.dataset.vbNavbarStyle).toBe('solid');
    expect(document.getElementById('vanblog-style-tokens')?.textContent).toContain('#060807');
    expect(setThemeSpy).toHaveBeenCalledWith('dark');

    await act(async () => {
      root.unmount();
    });
  });
});
