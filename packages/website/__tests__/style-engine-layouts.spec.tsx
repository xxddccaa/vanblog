// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_STYLE_CONFIG, STYLE_PRESETS } from '@vanblog/style-engine';
import { StyleConfigProvider } from '../utils/styleContext';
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

vi.mock('../components/TocMobile', () => ({
  default: () => React.createElement('div', { 'data-testid': 'mobile-toc' }),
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
    expect(minimalHtml).not.toContain('阅读全文');
    expect(minimalHtml).toContain('href="/post/lead-article"');
    expect(minimalHtml).toContain('置顶');
    expect(minimalHtml).not.toContain('rotate-45');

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
    expect(magazineHtml).toContain('vb-stretched-card');
    expect(magazineHtml).toContain('vb-stretched-link');
    expect(magazineHtml).toContain('relative z-10');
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
    expect(focusHtml).toContain('data-testid="mobile-toc"');

    const headinglessArticle = {
      ...article,
      content: 'Plain body paragraph without Markdown headings.',
    };
    const headinglessWithTocHtml = renderToStaticMarkup(
      React.createElement(PostPages, {
        layoutProps: {
          ...baseLayoutProps,
          styleConfig: {
            ...DEFAULT_STYLE_CONFIG,
            layout: { ...DEFAULT_STYLE_CONFIG.layout, post: 'with-toc' },
          },
        },
        article: headinglessArticle,
        pay: [],
        payDark: [],
        author: 'xxddccaa',
        showSubMenu: 'false',
        initialRenderedHtml: '<p>Plain body paragraph without Markdown headings.</p>',
      }),
    );
    expect(headinglessWithTocHtml).toContain('data-has-sidebar="true"');
    expect(headinglessWithTocHtml).toContain('data-testid="toc-sidebar-placeholder"');
    expect(headinglessWithTocHtml).not.toContain('data-testid="toc-sidebar"');

    const headinglessFocusHtml = renderToStaticMarkup(
      React.createElement(PostPages, {
        layoutProps: {
          ...baseLayoutProps,
          styleConfig: {
            ...DEFAULT_STYLE_CONFIG,
            layout: { ...DEFAULT_STYLE_CONFIG.layout, post: 'focus' },
          },
        },
        article: headinglessArticle,
        pay: [],
        payDark: [],
        author: 'xxddccaa',
        showSubMenu: 'false',
        initialRenderedHtml: '<p>Plain body paragraph without Markdown headings.</p>',
      }),
    );
    expect(headinglessFocusHtml).toContain('data-has-sidebar="false"');
    expect(headinglessFocusHtml).not.toContain('data-testid="toc-sidebar-placeholder"');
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

  it('propagates visitor preset switches live across NavBar, Home, and PostPages without reload', async () => {
    const { default: Home } = await import('../page-modules/index');
    const { default: PostPages } = await import('../page-components/post/[id]');
    const { default: NavBar } = await import('../components/NavBar');
    const { VISITOR_PRESET_STORAGE_KEY } = await import('../utils/styleContext');

    const siteStyleConfig = {
      ...DEFAULT_STYLE_CONFIG,
      visitorSwitch: 'presets' as const,
    };

    const article = {
      id: 42,
      title: 'Live Layout Sync Post',
      pathname: 'live-layout-sync-post',
      updatedAt: '2026-10-03T00:00:00.000Z',
      createdAt: '2026-10-03T00:00:00.000Z',
      category: 'Architecture',
      categories: ['Architecture'],
      content: '## Section One\n\nBody paragraph',
      private: false,
      tags: ['style'],
      author: 'xxddccaa',
      top: 0,
    } as any;

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const setThemeSpy = vi.fn();

    await act(async () => {
      root.render(
        React.createElement(
          StyleConfigProvider,
          { siteStyleConfig },
          React.createElement(
            ThemeContext.Provider,
            { value: { theme: 'light', setTheme: setThemeSpy } },
            React.createElement(NavBar, {
              logo: '/logo.svg',
              logoDark: '',
              categories: ['Engineering'],
              setOpen: vi.fn(),
              isOpen: false,
              siteName: 'VanBlog',
              menus: [],
              showSubMenu: 'false',
              showAdminButton: 'false',
              showFriends: 'false',
              showRSS: 'false',
              headerLeftContent: 'siteName',
              defaultTheme: 'light',
              subMenuOffset: 0,
              openArticleLinksInNewWindow: false,
              styleConfig: siteStyleConfig,
            }),
            React.createElement(Home, {
              layoutProps: { ...baseLayoutProps, styleConfig: siteStyleConfig },
              authorCardProps: baseAuthorCardProps,
              currPage: 1,
              totalPosts: 2,
              articles: sampleArticles,
            }),
            React.createElement(PostPages, {
              layoutProps: { ...baseLayoutProps, styleConfig: siteStyleConfig },
              article,
              pay: [],
              payDark: [],
              author: 'xxddccaa',
              showSubMenu: 'false',
              initialRenderedHtml: '<h2>Section One</h2><p>Body paragraph</p>',
            }),
          ),
        ),
      );
    });

    const getNavEl = () => container.querySelector('#nav') as HTMLElement;
    const getHomeFeed = () => container.querySelector('[data-vb-home-feed]') as HTMLElement;
    const getPostLayoutShell = () => {
      const layouts = container.querySelectorAll('[data-testid="mock-layout"]');
      return layouts[1] as HTMLElement;
    };

    expect(getNavEl().dataset.vbNavbarStyle).toBe('sticky-blur');
    expect(getHomeFeed().dataset.vbHomeFeed).toBe('classic-sidebar');
    expect(getPostLayoutShell().dataset.hasSidebar).toBe('true');

    const switchOption = async (label: string) => {
      const trigger = container.querySelector('button[aria-label="切换网站风格"]') as HTMLButtonElement;
      expect(trigger).toBeTruthy();
      await act(async () => {
        trigger.click();
      });
      const options = Array.from(container.querySelectorAll('[role="option"]')) as HTMLButtonElement[];
      const target = options.find((el) => el.textContent?.includes(label));
      expect(target, `Expected preset option containing "${label}"`).toBeTruthy();
      await act(async () => {
        target!.click();
      });
    };

    await switchOption('森林信号');
    expect(getHomeFeed().dataset.vbHomeFeed).toBe('magazine-grid');
    expect(container.querySelector('[data-testid="mock-layout"]')?.getAttribute('data-has-sidebar')).toBe(
      'false',
    );
    expect(container.querySelector('button[aria-label="切换网站风格"]')).toBeTruthy();

    await switchOption('墨绿酸绿工坊');
    expect(getNavEl().dataset.vbNavbarStyle).toBe('minimal');
    expect(getHomeFeed().dataset.vbHomeFeed).toBe('minimal-list');
    expect(getPostLayoutShell().dataset.hasSidebar).toBe('false');
    expect(container.querySelector('[data-testid="toc-sidebar"]')).toBeNull();
    expect(window.localStorage.getItem(VISITOR_PRESET_STORAGE_KEY)).toBe('pine-studio');

    const trigger = container.querySelector('button[aria-label="切换网站风格"]') as HTMLButtonElement;
    await act(async () => {
      trigger.click();
    });
    const resetBtn = Array.from(container.querySelectorAll('button')).find((el) =>
      el.textContent?.includes('恢复站点默认'),
    );
    expect(resetBtn).toBeTruthy();
    await act(async () => {
      resetBtn!.click();
    });

    expect(window.localStorage.getItem(VISITOR_PRESET_STORAGE_KEY)).toBeNull();
    expect(getNavEl().dataset.vbNavbarStyle).toBe('sticky-blur');
    expect(getHomeFeed().dataset.vbHomeFeed).toBe('classic-sidebar');
    expect(getPostLayoutShell().dataset.hasSidebar).toBe('true');

    await act(async () => {
      root.unmount();
    });
  });
});
