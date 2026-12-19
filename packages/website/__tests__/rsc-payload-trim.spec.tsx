// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

describe('RSC payload trimming and client TOC decoupling', () => {
  let root: Root | undefined;
  const originalMatchMedia = window.matchMedia;

  afterEach(async () => {
    await act(async () => root?.unmount());
    root = undefined;
    window.matchMedia = originalMatchMedia;
    document.body.innerHTML = '';
    vi.restoreAllMocks();
    vi.resetModules();
    vi.doUnmock('next/headers');
    vi.doUnmock('next/navigation');
    vi.doUnmock('next/link');
    vi.doUnmock('next/dynamic');
    vi.doUnmock('../api/getAllData');
    vi.doUnmock('../utils/getPageProps');
    vi.doUnmock('../page-components/post/[id]');
    vi.doUnmock('../components/Comments');
    vi.doUnmock('../components/PostViewerStats');
    vi.doUnmock('../components/RenderedMarkdown');
    vi.doUnmock('../components/UnLockCard');
    vi.doUnmock('../components/SharePosterModal');
    vi.doUnmock('../components/Layout');
    vi.doUnmock('../components/ReadingProgressBar');
    vi.doUnmock('../components/Toc');
    vi.doUnmock('../utils/styleContext');
    vi.doUnmock('next/head');
  });

  it('drops raw Markdown content in renderHomeArticles while OverviewPostCard renders from summaryHtml', async () => {
    const { renderHomeArticles } = await import('../utils/renderMarkdown');
    const [rendered, emptyRendered, hiddenRendered] = renderHomeArticles([
      {
        id: 11,
        title: 'Trimmed Summary Article',
        content: 'Raw body **alpha beta**',
        private: false,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
        category: 'Engineering',
        tags: [],
        top: 0,
      },
      {
        id: 12,
        title: 'Empty Article',
        content: '',
        private: false,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
        category: 'Engineering',
        tags: [],
        top: 0,
      },
      {
        id: 13,
        title: 'Locked Article',
        content: 'Secret',
        private: true,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
        category: 'Engineering',
        tags: [],
        top: 0,
      },
    ]);

    expect(rendered.content).toBe('');
    expect(rendered.summaryHtml).toContain('<strong>alpha beta</strong>');
    expect(emptyRendered.content).toBe('');
    expect(emptyRendered.summaryHtml).toBe('');
    expect(hiddenRendered.content).toBe('');
    expect(hiddenRendered.summaryHtml).toBe('');

    const { default: OverviewPostCard } = await import('../components/OverviewPostCard');

    const populatedHtml = renderToStaticMarkup(
      <OverviewPostCard
        id={11}
        title="Trimmed Summary Article"
        updatedAt={new Date('2026-12-01T00:00:00.000Z')}
        createdAt={new Date('2026-12-01T00:00:00.000Z')}
        catelog="Engineering"
        content={rendered.content}
        summaryHtml={rendered.summaryHtml}
        private={false}
        top={0}
        enableComment="true"
        openArticleLinksInNewWindow={false}
        showEditButton={false}
        showExpirationReminder={false}
      />,
    );
    expect(populatedHtml).toContain('alpha beta');
    expect(populatedHtml).toContain('vb-embedded-markdown');

    const emptyHtml = renderToStaticMarkup(
      <OverviewPostCard
        id={12}
        title="Empty Article"
        updatedAt={new Date('2026-12-01T00:00:00.000Z')}
        createdAt={new Date('2026-12-01T00:00:00.000Z')}
        catelog="Engineering"
        summaryHtml=""
        private={false}
        top={0}
        enableComment="true"
        openArticleLinksInNewWindow={false}
        showEditButton={false}
        showExpirationReminder={false}
      />,
    );
    expect(emptyHtml).not.toContain('vb-embedded-markdown');

    const privateHtml = renderToStaticMarkup(
      <OverviewPostCard
        id={13}
        title="Locked Article"
        updatedAt={new Date('2026-12-01T00:00:00.000Z')}
        createdAt={new Date('2026-12-01T00:00:00.000Z')}
        catelog="Engineering"
        content=""
        summaryHtml=""
        private={true}
        top={0}
        enableComment="false"
        openArticleLinksInNewWindow={false}
        showEditButton={false}
        showExpirationReminder={false}
      />,
    );
    expect(privateHtml).toContain('该文章已加密');
  });

  it('trims public Markdown content on PostRoute while keeping JSON-LD and preserving HTML/private articles', async () => {
    vi.resetModules();
    const capturedProps: any[] = [];
    const getPostPagesProps = vi.fn();

    vi.doMock('next/headers', () => ({
      headers: async () => new Headers({ 'x-nonce': 'nonce-123' }),
    }));
    vi.doMock('next/navigation', () => ({
      notFound: vi.fn(),
    }));
    vi.doMock('../api/getAllData', () => ({
      getPublicMeta: vi.fn(async () => ({
        version: '1.0.0',
        meta: {
          siteInfo: {
            baseUrl: 'https://blog.example.com',
            siteName: 'VanBlog',
            siteDesc: 'Site desc',
            siteLogo: '/logo.png',
            author: 'Author',
          },
        },
      })),
    }));
    vi.doMock('../utils/getPageProps', () => ({
      getPostPagesProps,
    }));
    vi.doMock('../page-components/post/[id]', () => ({
      default: (props: any) => {
        capturedProps.push(props);
        return React.createElement('div', { 'data-post-mock': 'true' }, props.article.title);
      },
    }));

    const { default: PostRoute } = await import('../app/(rich)/post/[id]/page');

    const baseLayoutProps = {
      siteName: 'VanBlog',
      codeMaxLines: 15,
      articleWidthMode: 'standard',
    };

    // 1. Unlocked public Markdown post
    getPostPagesProps.mockResolvedValueOnce({
      layoutProps: baseLayoutProps,
      article: {
        id: 101,
        title: 'Public Markdown',
        pathname: 'public-md',
        content: '# Section A\n\nBody sentence for word count and summary.',
        contentFormat: 'markdown',
        private: false,
        category: 'Tech',
        categories: ['Tech'],
        tags: [],
        top: 0,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-02T00:00:00.000Z',
      },
      pay: [],
      payDark: [],
      author: 'Author',
      showSubMenu: 'false',
    });

    const mdElement = await PostRoute({ params: Promise.resolve({ id: 'public-md' }) });
    const mdHtml = renderToStaticMarkup(mdElement);
    const mdPassed = capturedProps[0];

    expect(mdHtml).toContain('Body sentence for word count and summary.');
    expect(mdPassed.article.content).toBe('');
    expect(mdPassed.initialRenderedHtml).toContain('Body sentence for word count and summary.');
    expect(mdPassed.initialHasToc).toBe(true);
    expect(mdPassed.initialTocItems).toEqual([
      { index: 0, level: 1, listNo: '1', text: 'Section A' },
    ]);
    expect(mdPassed.initialWordStats.total).toBeGreaterThan(0);
    expect(mdPassed.initialShareSummary).toContain('Body sentence');

    // Setext-only Markdown & adjacent <!-- more --> divider keep baseline hasToc=false and separated shareSummary.
    getPostPagesProps.mockResolvedValueOnce({
      layoutProps: baseLayoutProps,
      article: {
        id: 104,
        title: 'Setext And Divider',
        pathname: 'setext-and-divider',
        content: 'alpha<!-- more -->beta\n\nSection Heading\n=======\n\nParagraph.',
        contentFormat: 'markdown',
        private: false,
        category: 'Tech',
        categories: ['Tech'],
        tags: [],
        top: 0,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-02T00:00:00.000Z',
      },
      pay: [],
      payDark: [],
      author: 'Author',
      showSubMenu: 'false',
    });

    renderToStaticMarkup(await PostRoute({ params: Promise.resolve({ id: 'setext-and-divider' }) }));
    const setextPassed = capturedProps[1];
    expect(setextPassed.initialHasToc).toBe(false);
    expect(setextPassed.initialTocItems).toEqual([]);
    expect(setextPassed.initialShareSummary).toContain('alpha beta');
    expect(setextPassed.initialShareSummary).not.toContain('alphabeta');

    // 2. Public HTML work preserves raw HTML content
    getPostPagesProps.mockResolvedValueOnce({
      layoutProps: baseLayoutProps,
      article: {
        id: 102,
        title: 'HTML Work',
        pathname: 'html-work',
        content: '<!doctype html><div>Interactive Canvas</div>',
        contentFormat: 'html',
        private: false,
        category: 'Demos',
        categories: ['Demos'],
        tags: [],
        top: 0,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-02T00:00:00.000Z',
      },
      pay: [],
      payDark: [],
      author: 'Author',
      showSubMenu: 'false',
    });

    renderToStaticMarkup(await PostRoute({ params: Promise.resolve({ id: 'html-work' }) }));
    const htmlPassed = capturedProps[2];
    expect(htmlPassed.article.content).toBe('<!doctype html><div>Interactive Canvas</div>');
    expect(htmlPassed.initialRenderedHtml).toBe('');
    expect(htmlPassed.initialHasToc).toBeUndefined();
    expect(htmlPassed.initialTocItems).toBeUndefined();
    expect(htmlPassed.initialWordStats).toBeUndefined();
    expect(htmlPassed.initialShareSummary).toBeUndefined();

    // 3. Private locked article leaves precomputed Markdown fields undefined
    getPostPagesProps.mockResolvedValueOnce({
      layoutProps: baseLayoutProps,
      article: {
        id: 103,
        title: 'Secret Post',
        pathname: 'secret-post',
        content: '',
        contentFormat: 'markdown',
        private: true,
        category: 'Notes',
        categories: ['Notes'],
        tags: [],
        top: 0,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-02T00:00:00.000Z',
      },
      pay: [],
      payDark: [],
      author: 'Author',
      showSubMenu: 'false',
    });

    renderToStaticMarkup(await PostRoute({ params: Promise.resolve({ id: 'secret-post' }) }));
    const privatePassed = capturedProps[3];
    expect(privatePassed.article.private).toBe(true);
    expect(privatePassed.initialRenderedHtml).toBe('');
    expect(privatePassed.initialHasToc).toBeUndefined();
    expect(privatePassed.initialTocItems).toBeUndefined();
    expect(privatePassed.initialWordStats).toBeUndefined();
    expect(privatePassed.initialShareSummary).toBeUndefined();
  });

  it('renders RichPostCard with trimmed content using precomputed metadata and switches cleanly on unlock', async () => {
    vi.resetModules();

    vi.doMock('next/link', () => ({
      default: ({ children, href, ...rest }: any) => React.createElement('a', { href, ...rest }, children),
    }));
    vi.doMock('next/dynamic', () => ({
      default: () => ({ content }: { content: string }) =>
        React.createElement('div', { 'data-client-markdown': 'true' }, content),
    }));
    vi.doMock('../components/RenderedMarkdown', () => ({
      default: ({ html }: { html: string }) =>
        React.createElement('div', {
          'data-rendered-markdown': 'true',
          dangerouslySetInnerHTML: { __html: html },
        }),
    }));
    vi.doMock('../components/Comments', () => ({
      default: () => React.createElement('div', null, 'comments'),
    }));
    vi.doMock('../components/PostViewerStats', () => ({
      default: () => React.createElement('span', null, '42'),
    }));
    vi.doMock('../components/SharePosterModal', () => ({
      default: ({ summary }: { summary: string }) =>
        React.createElement('div', { 'data-share-summary': summary }),
    }));
    vi.doMock('../components/UnLockCard', () => ({
      default: ({ setLock, setContent }: { setLock: (v: boolean) => void; setContent: (c: string) => void }) =>
        React.createElement(
          'button',
          {
            type: 'button',
            'data-testid': 'mock-unlock',
            onClick: () => {
              setContent('# Unlocked Heading\n\nUnlocked body text.');
              setLock(false);
            },
          },
          'Unlock',
        ),
    }));

    const { default: RichPostCard } = await import('../components/RichPostCard');

    const ssrHtml = renderToStaticMarkup(
      <RichPostCard
        id="trimmed-post"
        articleId={88}
        title="Trimmed Rich Post"
        updatedAt={new Date('2026-12-01T00:00:00.000Z')}
        createdAt={new Date('2026-12-01T00:00:00.000Z')}
        catelog="Tech"
        categories={['Tech']}
        initialContent=""
        contentFormat="markdown"
        initialRenderedHtml="<h1 data-id='Precomputed Title'>Precomputed Title</h1><p>Body</p>"
        initialHasToc={true}
        initialTocItems={[{ index: 0, level: 1, listNo: '1', text: 'Precomputed Title' }]}
        initialWordStats={{ cjk: 500, words: 0, total: 500, minutes: 2 }}
        initialShareSummary="Precomputed share summary"
        type="article"
        tags={[]}
        enableComment="false"
        top={0}
        private={false}
        privateSite={false}
        publicDiscoverable={true}
        openArticleLinksInNewWindow={false}
        copyrightAggreement="CC BY"
        customCopyRight={null}
        showExpirationReminder={false}
        showEditButton={false}
        hideDonate={true}
        hideCopyRight={true}
      />,
    );

    expect(ssrHtml).toContain('data-rendered-markdown="true"');
    expect(ssrHtml).not.toContain('data-client-markdown="true"');
    expect(ssrHtml).toContain('500 字');
    expect(ssrHtml).toContain('约 2 分钟');
    expect(ssrHtml).toContain('Precomputed Title');
    expect(ssrHtml).toContain('toc-mobile');

    // Explicit initialHasToc=false keeps mobile TOC hidden even when initialTocItems is non-empty.
    const hiddenTocHtml = renderToStaticMarkup(
      <RichPostCard
        id="setext-post"
        articleId={88}
        title="Setext Only Post"
        updatedAt={new Date('2026-12-01T00:00:00.000Z')}
        createdAt={new Date('2026-12-01T00:00:00.000Z')}
        catelog="Tech"
        categories={['Tech']}
        initialContent=""
        contentFormat="markdown"
        initialRenderedHtml="<h1>Setext</h1><p>Body</p>"
        initialHasToc={false}
        initialTocItems={[{ index: 0, level: 1, listNo: '1', text: 'Setext' }]}
        initialWordStats={{ cjk: 100, words: 0, total: 100, minutes: 1 }}
        initialShareSummary="Setext summary"
        type="article"
        tags={[]}
        enableComment="false"
        top={0}
        private={false}
        privateSite={false}
        publicDiscoverable={true}
        openArticleLinksInNewWindow={false}
        copyrightAggreement="CC BY"
        customCopyRight={null}
        showExpirationReminder={false}
        showEditButton={false}
        hideDonate={true}
        hideCopyRight={true}
      />,
    );
    expect(hiddenTocHtml).not.toContain('toc-mobile');

    // Verify private article unlock recomputes from freshly unlocked content rather than stale initial props.
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })) as unknown as typeof window.matchMedia;

    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <RichPostCard
          id="private-post"
          articleId={89}
          title="Locked Post"
          updatedAt={new Date('2026-12-01T00:00:00.000Z')}
          createdAt={new Date('2026-12-01T00:00:00.000Z')}
          catelog="Tech"
          categories={['Tech']}
          initialContent=""
          contentFormat="markdown"
          initialRenderedHtml=""
          initialShareSummary="Stale summary should not win after unlock"
          type="article"
          tags={[]}
          enableComment="false"
          top={0}
          private={true}
          privateSite={false}
          publicDiscoverable={true}
          openArticleLinksInNewWindow={false}
          copyrightAggreement="CC BY"
          customCopyRight={null}
          showExpirationReminder={false}
          showEditButton={false}
          hideDonate={true}
          hideCopyRight={true}
        />,
      );
    });

    const unlockBtn = container.querySelector<HTMLButtonElement>('[data-testid="mock-unlock"]')!;
    await act(async () => {
      unlockBtn.click();
    });
    await act(async () => {
      await vi.dynamicImportSettled();
    });

    expect(container.querySelector('[data-client-markdown="true"]')?.textContent).toContain(
      'Unlocked body text.',
    );
    expect(container.textContent).toContain('Unlocked Heading');
    expect(container.textContent).toContain('字');
  });

  it('keeps client TOC dependencies decoupled from the heavy Markdown AST parser', async () => {
    const hasTocSource = readFileSync(new URL('../utils/hasToc.ts', import.meta.url), 'utf8');
    const coreSource = readFileSync(
      new URL('../components/MarkdownTocBar/core.tsx', import.meta.url),
      'utf8',
    );
    const indexSource = readFileSync(
      new URL('../components/MarkdownTocBar/index.tsx', import.meta.url),
      'utf8',
    );

    expect(hasTocSource).toContain('../components/MarkdownTocBar/dom');
    expect(hasTocSource).not.toContain('/tools');
    expect(coreSource).toContain('./dom');
    expect(coreSource).not.toContain('./tools');
    expect(indexSource).not.toMatch(/import\s+.*from\s+['"]\.\/tools['"]/);

    const { default: MarkdownTocBar } = await import('../components/MarkdownTocBar');

    const syncHtml = renderToStaticMarkup(
      <MarkdownTocBar
        items={[{ index: 0, level: 2, listNo: '1', text: 'Precomputed Entry' }]}
        headingOffset={56}
      />,
    );
    expect(syncHtml).toContain('Precomputed Entry');

    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })) as unknown as typeof window.matchMedia;

    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(<MarkdownTocBar content={'## Lazy Fallback Entry\n\nBody'} headingOffset={56} />);
    });
    await act(async () => {
      await vi.dynamicImportSettled();
    });
    expect(container.textContent).toContain('Lazy Fallback Entry');
  });

  it('respects initialHasToc in desktop PostPages sidebar even when initialTocItems is non-empty', async () => {
    vi.resetModules();
    vi.doMock('next/head', () => ({
      default: ({ children }: { children: React.ReactNode }) =>
        React.createElement(React.Fragment, null, children),
    }));
    vi.doMock('next/link', () => ({
      default: ({ children, href, ...rest }: any) => React.createElement('a', { href, ...rest }, children),
    }));
    vi.doMock('next/dynamic', () => ({
      default: () => () => null,
    }));
    vi.doMock('../components/Layout', () => ({
      default: ({ children, sideBar }: { children: React.ReactNode; sideBar: React.ReactNode }) =>
        React.createElement('div', null, sideBar, children),
    }));
    vi.doMock('../components/ReadingProgressBar', () => ({
      default: () => null,
    }));
    vi.doMock('../components/Toc', () => ({
      default: () => React.createElement('aside', { 'data-testid': 'desktop-toc' }, 'toc'),
    }));
    vi.doMock('../components/Comments', () => ({
      default: () => null,
    }));
    vi.doMock('../components/PostViewerStats', () => ({
      default: () => null,
    }));
    vi.doMock('../components/RenderedMarkdown', () => ({
      default: ({ html }: { html: string }) =>
        React.createElement('div', { dangerouslySetInnerHTML: { __html: html } }),
    }));
    vi.doMock('../utils/styleContext', async () => {
      const actual = await vi.importActual<typeof import('../utils/styleContext')>('../utils/styleContext');
      return {
        ...actual,
        useEffectiveStyleConfig: () => ({ layout: { post: 'with-toc' } }),
      };
    });

    const { default: PostPages } = await import('../page-components/post/[id]');

    const desktopHiddenHtml = renderToStaticMarkup(
      <PostPages
        layoutProps={{
          siteName: 'VanBlog',
          showSubMenu: 'false',
          showEditButton: 'false',
          showExpirationReminder: 'false',
          copyrightAggreement: 'CC BY',
          openArticleLinksInNewWindow: 'false',
          enableComment: 'false',
          showDonateButton: 'false',
          showCopyRight: 'false',
          articleWidthMode: 'standard',
        } as any}
        article={{
          id: 105,
          title: 'Desktop Setext Only',
          pathname: 'desktop-setext',
          updatedAt: '2026-12-01T00:00:00.000Z',
          createdAt: '2026-12-01T00:00:00.000Z',
          category: 'Tech',
          categories: ['Tech'],
          content: '',
          contentFormat: 'markdown',
          private: false,
          tags: [],
          top: 0,
        } as any}
        pay={[]}
        payDark={[]}
        author="Author"
        showSubMenu="false"
        initialRenderedHtml="<h1>Setext</h1>"
        initialHasToc={false}
        initialTocItems={[{ index: 0, level: 1, listNo: '1', text: 'Setext' }]}
      />,
    );

    expect(desktopHiddenHtml).toContain('toc-sidebar-placeholder');
    expect(desktopHiddenHtml).not.toContain('data-testid="desktop-toc"');
  });
});
