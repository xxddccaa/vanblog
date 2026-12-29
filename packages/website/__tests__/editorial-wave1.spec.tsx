// @vitest-environment jsdom
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRoot, hydrateRoot } from 'react-dom/client';
import postcss from 'postcss';
import fs from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ThemeContext } from '../utils/themeContext';

vi.mock('next/head', () => ({
  default: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock('next/link', () => ({
  default: ({ children, href, ...rest }: any) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock('../components/Link', () => ({
  default: ({ children, href, ...rest }: any) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock('../components/Layout', () => ({
  default: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));

vi.mock('../components/AuthorCard', () => ({
  default: () => <aside />,
}));

vi.mock('../components/Comments', () => ({
  default: () => <div data-testid="comments" />,
}));

vi.mock('../components/PostViewerStats', () => ({
  default: () => null,
}));

vi.mock('../components/TocMobile', () => ({
  default: () => null,
}));

vi.mock('../components/AlertCard', () => ({
  default: () => null,
}));

vi.mock('../components/Reward', () => ({
  default: () => null,
}));

vi.mock('../components/CopyRight', () => ({
  default: () => null,
}));

vi.mock('../components/UnLockCard', () => ({
  default: () => null,
}));

vi.mock('../components/PostCard/bottom', () => ({
  PostBottom: () => null,
}));

vi.mock('../components/PostCard/fragments', () => ({
  default: () => null,
}));

vi.mock('../components/Markdown', () => ({
  default: ({ content }: { content: string }) => (
    <div className="markdown-body" data-testid="client-markdown">
      {content}
    </div>
  ),
}));

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const layoutProps = {
  siteName: 'VanBlog',
  description: 'Notes',
  menus: [],
  articleWidthMode: 'standard',
  openArticleLinksInNewWindow: 'false',
  enableComment: 'false',
} as any;

function readCss(relativePath: string): string {
  return fs.readFileSync(new URL(relativePath, import.meta.url), 'utf8');
}

function collectDeclarations(root: postcss.Root, selector: string) {
  const declarations: Record<string, string> = {};
  root.walkRules((rule) => {
    if (!rule.selectors.includes(selector)) return;
    rule.walkDecls((decl) => {
      declarations[decl.prop] = decl.value;
    });
  });
  return declarations;
}

function collectMobileDeclarations(root: postcss.Root, selector: string) {
  const declarations: Record<string, string> = {};
  root.walkAtRules('media', (atRule) => {
    if (!atRule.params.includes('max-width: 640px')) return;
    atRule.walkRules((rule) => {
      if (!rule.selectors.includes(selector)) return;
      rule.walkDecls((decl) => {
        declarations[decl.prop] = decl.value;
      });
    });
  });
  return declarations;
}

function expectHiddenSectionHeading(html: string, section: string, title: string) {
  expect(html).toContain(`data-section="${section}"`);
  expect(html).toContain('data-visually-hidden="true"');
  expect(html).toMatch(
    new RegExp(`<header[^>]*data-section="${section}"[^>]*><h1[^>]*>${title}</h1></header>`),
  );
}

describe('Wave 1 editorial frontend polish', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('keeps SectionHeading H1 visually hidden without count meta across all seven inner pages and about', async () => {
    const [{ default: CategoryPage }, { default: TagPage }, { default: TimelinePage }, { default: MomentPage }, { default: NavPage }, { default: LinkPage }, { default: WorksPage }, { Title }] =
      await Promise.all([
        import('../components/CategoryPage'),
        import('../page-components/tag'),
        import('../components/TimelinePage'),
        import('../page-components/moment'),
        import('../page-components/nav'),
        import('../page-components/link'),
        import('../page-components/works'),
        import('../components/PostCard/title'),
      ]);

    expectHiddenSectionHeading(
      renderToStaticMarkup(
        <CategoryPage summaries={[{ name: 'Tech', articleCount: 2 }]} openArticleLinksInNewWindow={false} />,
      ),
      'category',
      '分类',
    );

    expectHiddenSectionHeading(
      renderToStaticMarkup(
        <TagPage
          layoutProps={layoutProps}
          authorCardProps={{} as any}
          initialPage={{ tags: [{ name: 'ts', articleCount: 3 }], total: 1, page: 1, totalPages: 1 }}
        />,
      ),
      'tag',
      '标签',
    );

    expectHiddenSectionHeading(
      renderToStaticMarkup(
        <TimelinePage summaries={[{ year: '2026', articleCount: 4 }]} openArticleLinksInNewWindow={false} />,
      ),
      'timeline',
      '时间线',
    );

    expectHiddenSectionHeading(
      renderToStaticMarkup(
        <MomentPage
          {...layoutProps}
          authorCardProps={{}}
          initialMoments={[
            {
              id: 1,
              content: 'Hello',
              createdAt: '2026-12-01T00:00:00.000Z',
              updatedAt: '2026-12-01T00:00:00.000Z',
              initialRenderedHtml: '<p>Hello</p>',
            },
          ]}
          initialTotal={1}
        />,
      ),
      'moment',
      '动态',
    );

    expectHiddenSectionHeading(
      renderToStaticMarkup(
        <NavPage
          layoutProps={layoutProps}
          authorCardProps={{} as any}
          initialNavData={{ categories: [], tools: [] }}
        />,
      ),
      'nav',
      '导航',
    );

    expectHiddenSectionHeading(
      renderToStaticMarkup(
        <LinkPage
          layoutProps={layoutProps}
          authorCardProps={{} as any}
          links={[]}
          siteUrl="https://example.com"
          initialRenderedHtml=""
        />,
      ),
      'link',
      '友链',
    );

    const worksHtml = renderToStaticMarkup(
      <WorksPage
        layoutProps={layoutProps}
        authorCardProps={{} as any}
        items={[]}
        total={0}
        page={1}
        pageSize={18}
      />,
    );
    expectHiddenSectionHeading(worksHtml, 'works', '作品');
    expect(worksHtml).not.toContain('共 0 篇');

    const aboutHtml = renderToStaticMarkup(
      <Title
        type="about"
        id={1}
        title="关于我们"
        openArticleLinksInNewWindow={false}
        showEditButton={false}
      />,
    );
    expectHiddenSectionHeading(aboutHtml, 'about', '关于我们');
    expect(aboutHtml).not.toContain('2026-12-01');
  });

  it('omits author and updated-at metadata on RichPostCard about pages while preserving article SubTitle metadata', async () => {
    const { default: RichPostCard } = await import('../components/RichPostCard');
    const sharedProps = {
      id: 'about',
      // Use local noon so formatting stays on the same calendar day across all host timezones.
      updatedAt: new Date(2026, 11, 12, 12, 0, 0),
      createdAt: new Date(2026, 11, 1, 12, 0, 0),
      catelog: 'Tech',
      categories: ['Tech'],
      initialContent: 'Hello',
      initialRenderedHtml: '<p>Hello</p>',
      author: 'VanBlog',
      enableComment: 'false' as const,
      top: 0,
      private: false,
      openArticleLinksInNewWindow: false,
      copyrightAggreement: '',
      customCopyRight: null,
      showExpirationReminder: false,
      showEditButton: false,
    };

    const aboutHtml = renderToStaticMarkup(
      <RichPostCard {...sharedProps} type="about" title="关于我" />,
    );
    expectHiddenSectionHeading(aboutHtml, 'about', '关于我');
    expect(aboutHtml).not.toContain('更新于');
    expect(aboutHtml).not.toContain('2026-12-12');
    expect(aboutHtml).not.toContain('VanBlog ·');

    const articleHtml = renderToStaticMarkup(
      <RichPostCard {...sharedProps} id={42} type="article" title="普通文章" />,
    );
    expect(articleHtml).toContain('普通文章');
    expect(articleHtml).toContain('2026-12-01');
    expect(articleHtml).toContain('Tech');
  });

  it('hides the edit button on about pages even when logged in with showEditButton enabled', async () => {
    const { Title } = await import('../components/PostCard/title');
    localStorage.setItem('token', 'admin-test-token');
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(
          <Title
            type="about"
            id="about"
            title="关于我"
            openArticleLinksInNewWindow={false}
            showEditButton={true}
          />,
        );
      });
      await act(async () => {});
      expect(container.querySelector('a[href="/admin/editor?type=about"]')).toBeNull();
      expect(container.textContent).not.toContain('编辑');

      await act(async () => {
        root.render(
          <Title
            type="article"
            id={42}
            title="普通文章"
            openArticleLinksInNewWindow={false}
            showEditButton={true}
          />,
        );
      });
      await act(async () => {});
      expect(container.innerHTML).toContain('/admin/editor?type=article&amp;id=42');
      expect(container.textContent).toContain('编辑');
    } finally {
      await act(async () => root.unmount());
      localStorage.removeItem('token');
    }
  });

  it('marks only zero-count category rows with data-empty and softens them via CSS', async () => {
    const { default: CategoryPage } = await import('../components/CategoryPage');
    const html = renderToStaticMarkup(
      <CategoryPage
        summaries={[
          { name: 'EmptyCat', articleCount: 0 },
          { name: 'ActiveCat', articleCount: 5 },
        ]}
        openArticleLinksInNewWindow={false}
      />,
    );

    expect(html.match(/data-empty="true"/g)).toHaveLength(1);
    const emptyRow = html.match(/<div[^>]*data-empty="true"[^>]*>[\s\S]*?<\/div>/)?.[0];
    expect(emptyRow).toContain('EmptyCat');
    expect(html).toContain('ActiveCat');

    const directoryRoot = postcss.parse(readCss('../styles/directory.module.css'));
    expect(collectDeclarations(directoryRoot, ".row[data-empty='true']").opacity).toBe('0.55');
  });

  it('unwraps timeline and directory rows inside the 640px breakpoint without touching series styles', () => {
    const timelineMobile = postcss.parse(readCss('../components/TimelinePage/timeline.module.css'));
    for (const prop of ['flex-wrap', 'white-space', 'overflow', 'mask-image', '-webkit-mask-image']) {
      expect(collectMobileDeclarations(timelineMobile, '.articleRow')[prop]).toBeDefined();
    }
    expect(collectMobileDeclarations(timelineMobile, '.articleRow')['white-space']).toBe('normal');
    expect(collectMobileDeclarations(timelineMobile, '.articleRow')['mask-image']).toBe('none');
    expect(collectMobileDeclarations(timelineMobile, '.articleRow')['overflow']).toBe('visible');
    expect(collectMobileDeclarations(timelineMobile, '.articleRow')['flex-wrap']).toBe('wrap');
    expect(collectMobileDeclarations(timelineMobile, '.articleTitle')['white-space']).toBe('normal');
    expect(collectMobileDeclarations(timelineMobile, '.details')['flex-wrap']).toBe('wrap');
    expect(collectMobileDeclarations(timelineMobile, '.details')['white-space']).toBe('normal');
    expect(collectMobileDeclarations(timelineMobile, '.details')['min-width']).toBe('0');
    for (const selector of ['.details .category', '.details .tag']) {
      const chip = collectMobileDeclarations(timelineMobile, selector);
      expect(chip['white-space']).toBe('normal');
      expect(chip['overflow-wrap']).toBe('anywhere');
      expect(chip['flex-shrink']).toBe('1');
      expect(chip['min-width']).toBe('0');
    }

    const directoryRoot = postcss.parse(readCss('../styles/directory.module.css'));
    expect(collectMobileDeclarations(directoryRoot, '.postMain')['white-space']).toBe('normal');
    expect(collectMobileDeclarations(directoryRoot, '.postMain')['mask-image']).toBe('none');
    expect(collectMobileDeclarations(directoryRoot, '.postMain')['-webkit-mask-image']).toBe('none');
    expect(collectMobileDeclarations(directoryRoot, '.postMain')['overflow']).toBe('visible');
    expect(collectMobileDeclarations(directoryRoot, '.postMain')['flex-wrap']).toBe('wrap');
    expect(collectMobileDeclarations(directoryRoot, '.articleTitle')['white-space']).toBe('normal');
    expect(collectMobileDeclarations(directoryRoot, '.postMeta')['flex-wrap']).toBe('wrap');
    expect(collectMobileDeclarations(directoryRoot, '.postMeta')['white-space']).toBe('normal');
    expect(collectMobileDeclarations(directoryRoot, '.postMeta')['min-width']).toBe('0');
    const scopedPostTag = collectMobileDeclarations(directoryRoot, '.postMeta .postTag');
    expect(scopedPostTag['white-space']).toBe('normal');
    expect(scopedPostTag['overflow-wrap']).toBe('anywhere');
    expect(scopedPostTag['flex-shrink']).toBe('1');
    expect(scopedPostTag['min-width']).toBe('0');
    expect(collectMobileDeclarations(directoryRoot, '.postTag')).toEqual({});
    expect(collectDeclarations(directoryRoot, '.postTag')['white-space']).toBe('nowrap');
    expect(collectDeclarations(directoryRoot, '.tag')['white-space']).not.toBe('normal');

    // Series styles remain intact and do not leak mobile overrides.
    expect(collectDeclarations(directoryRoot, '.seriesSearch').display).toBe('flex');
    expect(collectDeclarations(directoryRoot, '.seriesSort').display).toBe('inline-flex');
    expect(collectDeclarations(directoryRoot, '.seriesFallbackCover')['aspect-ratio']).toBe('3 / 4');
    expect(collectMobileDeclarations(directoryRoot, '.seriesSearch')['flex-wrap']).toBeUndefined();
    expect(collectMobileDeclarations(directoryRoot, '.seriesSort')['white-space']).toBeUndefined();
  });

  it('caps overview summary height in SSR with editorial card classes without truncating private notices or detail pages', async () => {
    const [{ default: OverviewPostCard }, { default: PostCard }] = await Promise.all([
      import('../components/OverviewPostCard'),
      import('../components/PostCard'),
    ]);
    const summaryHtml = `<ul>${Array.from({ length: 20 }, (_, i) => `<li>Item ${i + 1}</li>`).join('')}</ul>`;

    for (const variant of ['compact', 'default', 'featured'] as const) {
      const html = renderToStaticMarkup(
        <OverviewPostCard
          id={7}
          title="Long List Post"
          updatedAt={new Date('2026-12-01T00:00:00.000Z')}
          createdAt={new Date('2026-12-01T00:00:00.000Z')}
          catelog="General"
          summaryHtml={summaryHtml}
          private={false}
          top={0}
          enableComment="false"
          openArticleLinksInNewWindow={false}
          showEditButton={false}
          showExpirationReminder={false}
          variant={variant}
        />,
      );
      const summaryContainer =
        html.match(/<div[^>]*data-vb-summary-clamp="true"[^>]*>/)?.[0] || '';
      expect(summaryContainer).toContain('max-h-[10.5rem]');
      expect(summaryContainer).toContain('overflow-hidden');
      expect(html).not.toContain('after:bg-gradient-to-b');
      expect(html).toContain('vb-overview-card');
      expect(html).toContain('rounded-vb-md');
      expect(html).not.toContain('card-shadow');
    }

    const privateHtml = renderToStaticMarkup(
      <OverviewPostCard
        id={8}
        title="Private Post"
        updatedAt={new Date('2026-12-01T00:00:00.000Z')}
        createdAt={new Date('2026-12-01T00:00:00.000Z')}
        catelog="General"
        summaryHtml={summaryHtml}
        private={true}
        top={0}
        enableComment="false"
        openArticleLinksInNewWindow={false}
        showEditButton={false}
        showExpirationReminder={false}
      />,
    );
    expect(privateHtml).toContain('该文章已加密');
    expect(privateHtml).not.toContain('data-vb-summary-clamp');
    expect(privateHtml).not.toContain('max-h-[10.5rem]');
    expect(privateHtml).not.toContain('after:bg-gradient-to-b');

    const detailHtml = renderToStaticMarkup(
      <PostCard
        id={7}
        title="Detail Post"
        updatedAt={new Date('2026-12-01T00:00:00.000Z')}
        createdAt={new Date('2026-12-01T00:00:00.000Z')}
        catelog="General"
        content="Full untruncated detail body"
        type="article"
        enableComment="false"
        top={0}
        private={false}
        openArticleLinksInNewWindow={false}
        copyrightAggreement=""
        customCopyRight={null}
        showExpirationReminder={false}
        showEditButton={false}
      />,
    );
    expect(detailHtml).toContain('Full untruncated detail body');
    expect(detailHtml).not.toContain('max-h-[10.5rem]');
    expect(detailHtml).not.toContain('data-vb-summary-clamp');
  });

  it('hydrates SSR markdown cleanly and falls back broken images without exposing raw alt filenames', async () => {
    const [{ default: RenderedMarkdown }, { renderMarkdownToHtml }] = await Promise.all([
      import('../components/RenderedMarkdown'),
      import('../utils/renderMarkdown'),
    ]);

    const html = renderMarkdownToHtml('![quarterly-report-raw-filename.png](https://invalid.local/missing-image.png)');
    expect(html).toContain('img-zoom');
    expect(html.toLowerCase()).not.toContain('onerror=');

    const view = (
      <ThemeContext.Provider value={{ theme: 'light', setTheme: () => {} }}>
        <RenderedMarkdown html={html} />
      </ThemeContext.Provider>
    );

    const container = document.createElement('div');
    document.body.appendChild(container);
    container.innerHTML = renderToStaticMarkup(view);

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    let root: ReturnType<typeof hydrateRoot>;
    try {
      await act(async () => {
        root = hydrateRoot(container, view);
      });
      await act(async () => {
        await vi.dynamicImportSettled();
      });

      expect(errorSpy).not.toHaveBeenCalled();

      const img = container.querySelector('img')!;
      expect(img).not.toBeNull();
      await act(async () => {
        img.dispatchEvent(new Event('error'));
      });

      expect(img.style.display).toBe('none');
      const fallback = container.querySelector('[data-vb-image-fallback="true"]');
      expect(fallback).not.toBeNull();
      expect(container.textContent).toContain('图片加载失败');
      expect(container.textContent).not.toContain('quarterly-report-raw-filename.png');
      expect(errorSpy).not.toHaveBeenCalled();
    } finally {
      await act(async () => {
        root?.unmount();
      });
      errorSpy.mockRestore();
    }
  });
});
