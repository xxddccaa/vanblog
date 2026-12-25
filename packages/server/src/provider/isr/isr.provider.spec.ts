import axios from 'axios';
import { ISRProvider } from './isr.provider';

describe('ISRProvider', () => {
  const oldEnv = process.env['VANBLOG_WEBSITE_ISR_BASE'];
  const oldDisableWebsite = process.env['VANBLOG_DISABLE_WEBSITE'];
  const oldIsrToken = process.env['VANBLOG_ISR_TOKEN'];
  const oldSharedSecret = process.env['VANBLOG_SHARED_SECRET'];
  const oldLegacySharedSecret = process.env['WALINE_JWT_TOKEN'];
  const originalSetTimeout = global.setTimeout;

  const createCloudflareCacheProvider = () => ({
    purgeByTags: jest.fn().mockResolvedValue(undefined),
    purgeByUrls: jest.fn().mockResolvedValue(undefined),
    purgeByTagsAndUrls: jest.fn().mockResolvedValue(undefined),
  });

  const createArticle = (overrides: Record<string, any> = {}) => ({
    id: 7,
    pathname: 'stable-post',
    title: 'Architecture',
    content: 'same',
    category: 'System Design',
    tags: ['Cloudflare'],
    createdAt: new Date('2024-01-07T00:00:00.000Z'),
    updatedAt: new Date('2026-04-10T00:00:00.000Z'),
    top: 0,
    hidden: false,
    deleted: false,
    ...overrides,
  });

  afterEach(() => {
    delete process.env['VANBLOG_DISABLE_WEBSITE'];
    if (oldIsrToken === undefined) {
      delete process.env['VANBLOG_ISR_TOKEN'];
    } else {
      process.env['VANBLOG_ISR_TOKEN'] = oldIsrToken;
    }
    if (oldSharedSecret === undefined) {
      delete process.env['VANBLOG_SHARED_SECRET'];
    } else {
      process.env['VANBLOG_SHARED_SECRET'] = oldSharedSecret;
    }
    if (oldLegacySharedSecret === undefined) {
      delete process.env['WALINE_JWT_TOKEN'];
    } else {
      process.env['WALINE_JWT_TOKEN'] = oldLegacySharedSecret;
    }
    jest.restoreAllMocks();
  });

  afterAll(() => {
    global.setTimeout = originalSetTimeout;
    if (oldEnv === undefined) {
      delete process.env['VANBLOG_WEBSITE_ISR_BASE'];
    } else {
      process.env['VANBLOG_WEBSITE_ISR_BASE'] = oldEnv;
    }
    if (oldDisableWebsite === undefined) {
      delete process.env['VANBLOG_DISABLE_WEBSITE'];
    } else {
      process.env['VANBLOG_DISABLE_WEBSITE'] = oldDisableWebsite;
    }
  });

  describe('public mask refresh', () => {
    const createRefreshProvider = () => {
      const calls: string[] = [];
      const track = (name: string) =>
        jest.fn().mockImplementation(async () => {
          calls.push(name);
        });
      const publicDataCacheProvider = { clearAllPublicData: track('clear-cache') };
      const searchIndexProvider = { generateSearchIndexFn: track('search-index') };
      const sitemapProvider = { generateSiteMapFn: track('sitemap') };
      const rssProvider = { generateRssFeedFn: track('rss') };
      const cloudflareCacheProvider = {
        ...createCloudflareCacheProvider(),
        purgeEverything: track('purge-everything'),
      };
      jest.spyOn(axios, 'get').mockImplementation(async (url: string) => {
        calls.push(url.includes('type=layout') ? 'revalidate-layout' : 'probe');
        return {} as any;
      });
      const provider = new ISRProvider(
        {} as any,
        rssProvider as any,
        sitemapProvider as any,
        {} as any,
        searchIndexProvider as any,
        publicDataCacheProvider as any,
        cloudflareCacheProvider as any,
      );
      jest.spyOn(provider, 'activeWithRetry').mockResolvedValue(undefined);
      return { provider, calls };
    };

    it('drops caches and rendered pages before rebuilding artifacts', async () => {
      const { provider, calls } = createRefreshProvider();

      await provider.refreshForPublicMaskChange('mask change');

      expect(calls.slice(0, 3)).toEqual(['clear-cache', 'revalidate-layout', 'purge-everything']);
      expect(calls.slice(3).sort()).toEqual(['rss', 'search-index', 'sitemap']);
      expect(provider.activeWithRetry).toHaveBeenCalled();
    });
  });

  it('keeps a forced refresh when a later call replaces the pending debounce', async () => {
    let pending: (() => void) | null = null;
    global.setTimeout = ((fn: () => void) => {
      pending = fn;
      return 1 as any;
    }) as any;
    const provider = new ISRProvider(
      {} as any,
      { generateRssFeed: jest.fn() } as any,
      { generateSiteMap: jest.fn() } as any,
      {} as any,
      { generateSearchIndex: jest.fn() } as any,
      { clearAllPublicData: jest.fn().mockResolvedValue(undefined) } as any,
      createCloudflareCacheProvider() as any,
    );
    const activeWithRetry = jest
      .spyOn(provider, 'activeWithRetry')
      .mockImplementation(async (fn: any) => fn());
    const activeAllFn = jest.spyOn(provider, 'activeAllFn').mockResolvedValue(undefined);

    await provider.activeAll('forced', 1000, { forceActice: true });
    await provider.activeAll('plain', 1000);
    pending!();

    expect(activeWithRetry).toHaveBeenCalledTimes(1);
    expect(activeAllFn).toHaveBeenCalledWith('plain', expect.objectContaining({ forceActice: true }));
    global.setTimeout = originalSetTimeout;
  });

  it('reads the revalidate base URL from the environment', () => {
    process.env['VANBLOG_WEBSITE_ISR_BASE'] = 'http://website:3001/api/revalidate?path=';

    const provider = new ISRProvider(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      createCloudflareCacheProvider() as any,
    );

    expect(provider.base).toBe('http://website:3001/api/revalidate?path=');
  });

  it('sends the shared ISR token header when probing or triggering website revalidation', async () => {
    process.env['VANBLOG_ISR_TOKEN'] = 'isr-secret';
    const getSpy = jest.spyOn(axios, 'get').mockResolvedValue({} as any);
    const provider = new ISRProvider(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      createCloudflareCacheProvider() as any,
    );

    await provider.testConn();
    await provider.activeUrl('/post/edge', false);

    expect(getSpy).toHaveBeenNthCalledWith(1, `${provider.base}/`, {
      headers: {
        'x-vanblog-isr-token': 'isr-secret',
      },
    });
    expect(getSpy).toHaveBeenNthCalledWith(2, `${provider.base}/post/edge`, {
      headers: {
        'x-vanblog-isr-token': 'isr-secret',
      },
    });
  });

  it.each([
    [
      { VANBLOG_SHARED_SECRET: 'shared-secret', WALINE_JWT_TOKEN: 'legacy-secret' },
      'shared-secret',
    ],
    [{ WALINE_JWT_TOKEN: 'legacy-secret' }, 'legacy-secret'],
  ])('falls back to the shared secret when no ISR token is set (%o)', async (env, expected) => {
    delete process.env['VANBLOG_ISR_TOKEN'];
    delete process.env['VANBLOG_SHARED_SECRET'];
    delete process.env['WALINE_JWT_TOKEN'];
    Object.assign(process.env, env);
    const getSpy = jest.spyOn(axios, 'get').mockResolvedValue({} as any);
    const provider = new ISRProvider(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      createCloudflareCacheProvider() as any,
    );

    await provider.testConn();

    expect(getSpy).toHaveBeenCalledWith(`${provider.base}/`, {
      headers: {
        'x-vanblog-isr-token': expected,
      },
    });
  });

  it('revalidates the current article plus affected archive urls for a title-only update', async () => {
    const article = createArticle({ title: 'New title', content: 'new content' });
    const beforeObj = createArticle({ title: 'Old title', content: 'old content' });
    const articleProvider = {
      getById: jest.fn().mockResolvedValue(article),
      getByOption: jest.fn().mockResolvedValue({
        articles: [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }, { id: 5 }, article],
        total: 6,
      }),
    };
    const searchIndexProvider = {
      generateSearchIndex: jest.fn(),
    };
    const rssProvider = {
      generateRssFeed: jest.fn(),
    };
    const sitemapProvider = {
      generateSiteMap: jest.fn(),
      getHomePageSize: jest.fn().mockResolvedValue(5),
    };
    const publicDataCacheProvider = {
      clearArticleRelatedData: jest.fn().mockResolvedValue(undefined),
    };
    const cloudflareCacheProvider = createCloudflareCacheProvider();
    const provider = new ISRProvider(
      articleProvider as any,
      rssProvider as any,
      sitemapProvider as any,
      {} as any,
      searchIndexProvider as any,
      publicDataCacheProvider as any,
      cloudflareCacheProvider as any,
    );
    const activeUrl = jest.spyOn(provider, 'activeUrl').mockResolvedValue(undefined);
    const activeUrls = jest.spyOn(provider, 'activeUrls').mockResolvedValue(undefined);

    await provider.activeArticleById(7, 'update', beforeObj as any);

    expect(activeUrl).toHaveBeenCalledWith('/post/7', true);
    expect(activeUrl).toHaveBeenCalledWith('/post/stable-post', true);
    expect(activeUrl).not.toHaveBeenCalledWith('/', true);
    expect(activeUrl).not.toHaveBeenCalledWith('/page/2', true);
    expect(activeUrls).toHaveBeenCalledWith(
      expect.arrayContaining([
        '/archive',
        '/archive/2024',
        '/archive/2024/01',
        '/category/System Design',
        '/category/System Design/archive/2024',
        '/category/System Design/archive/2024/01',
        '/tag/Cloudflare',
        '/tag/Cloudflare/archive/2024',
        '/tag/Cloudflare/archive/2024/01',
      ]),
      false,
    );
    expect(searchIndexProvider.generateSearchIndex).toHaveBeenCalled();
    expect(rssProvider.generateRssFeed).toHaveBeenCalled();
    expect(sitemapProvider.generateSiteMap).toHaveBeenCalled();
    expect(publicDataCacheProvider.clearArticleRelatedData).toHaveBeenCalled();

    const purgeUrls = cloudflareCacheProvider.purgeByTagsAndUrls.mock.calls[0][1] as string[];
    const purgeTags = cloudflareCacheProvider.purgeByTagsAndUrls.mock.calls[0][0] as string[];
    expect(purgeUrls).toEqual(
      expect.arrayContaining([
        '/post/7',
        '/post/stable-post',
        '/archive',
        '/archive/2024',
        '/archive/2024/01',
        '/category/System Design',
        '/tag/Cloudflare',
      ]),
    );
    expect(purgeUrls).not.toContain('/page/2');
    expect(purgeTags).toEqual(
      expect.arrayContaining([
        'article-shell',
        'article-nav',
        'article-engagement',
        'article-fragments',
        'article-ranking',
        'article-listing',
        'archive-summary',
        'post:7',
        'post:stable-post',
        'archive-year:2024',
        'archive-month:2024-01',
        'category:system-design',
        'category-archive-summary:system-design',
        'category-archive-month:system-design-2024-01',
        'tag:cloudflare',
        'tag-archive-summary:cloudflare',
        'tag-archive-month:cloudflare-2024-01',
      ]),
    );
  });

  it('refreshes both old and new archive routes when article classification changes', async () => {
    const beforeObj = createArticle({ category: 'Backend', tags: ['NestJS'] });
    const article = createArticle({ category: 'System Design', tags: ['Cloudflare'] });
    const articleProvider = {
      getById: jest.fn().mockResolvedValue(article),
      getByOption: jest.fn().mockResolvedValue({
        articles: [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }, { id: 5 }, article],
        total: 6,
      }),
    };
    const cloudflareCacheProvider = createCloudflareCacheProvider();
    const provider = new ISRProvider(
      articleProvider as any,
      { generateRssFeed: jest.fn() } as any,
      { getHomePageSize: jest.fn().mockResolvedValue(5), generateSiteMap: jest.fn() } as any,
      {} as any,
      { generateSearchIndex: jest.fn() } as any,
      { clearArticleRelatedData: jest.fn().mockResolvedValue(undefined) } as any,
      cloudflareCacheProvider as any,
    );
    const activeUrls = jest.spyOn(provider, 'activeUrls').mockResolvedValue(undefined);

    await provider.activeArticleById(7, 'update', beforeObj as any);

    expect(activeUrls).toHaveBeenCalledWith(
      expect.arrayContaining([
        '/archive',
        '/archive/2024',
        '/archive/2024/01',
        '/category/Backend',
        '/category/Backend/archive/2024',
        '/category/Backend/archive/2024/01',
        '/category/System Design',
        '/category/System Design/archive/2024',
        '/category/System Design/archive/2024/01',
        '/tag/NestJS',
        '/tag/NestJS/archive/2024',
        '/tag/NestJS/archive/2024/01',
        '/tag/Cloudflare',
        '/tag/Cloudflare/archive/2024',
        '/tag/Cloudflare/archive/2024/01',
        '/timeline',
        '/tag',
        '/category',
      ]),
      false,
    );

    const purgeUrls = cloudflareCacheProvider.purgeByTagsAndUrls.mock.calls[0][1] as string[];
    const purgeTags = cloudflareCacheProvider.purgeByTagsAndUrls.mock.calls[0][0] as string[];
    expect(purgeUrls).toEqual(
      expect.arrayContaining([
        '/category/Backend',
        '/category/System Design',
        '/tag/NestJS',
        '/tag/Cloudflare',
        '/timeline',
        '/tag',
        '/category',
      ]),
    );
    expect(purgeUrls).not.toContain('/category/Backend/page/2');
    expect(purgeUrls).not.toContain('/tag/NestJS/page/2');
    expect(purgeTags).toEqual(
      expect.arrayContaining([
        'category:backend',
        'category:system-design',
        'tag:nestjs',
        'tag:cloudflare',
        'category-archive-summary:backend',
        'category-archive-summary:system-design',
        'tag-archive-summary:nestjs',
        'tag-archive-summary:cloudflare',
        'category-summary',
        'timeline-summary',
        'tag-hot',
        'tag-list',
      ]),
    );
  });

  it('keeps a metadata-only article update scoped away from archive and listing pages', async () => {
    const beforeObj = createArticle({ updatedAt: new Date('2026-04-10T00:00:00.000Z') });
    const article = createArticle({ updatedAt: new Date('2026-04-11T00:00:00.000Z') });
    const articleProvider = {
      getById: jest.fn().mockResolvedValue(article),
      getByOption: jest.fn(),
    };
    const cloudflareCacheProvider = createCloudflareCacheProvider();
    const provider = new ISRProvider(
      articleProvider as any,
      { generateRssFeed: jest.fn() } as any,
      { getHomePageSize: jest.fn(), generateSiteMap: jest.fn() } as any,
      {} as any,
      { generateSearchIndex: jest.fn() } as any,
      { clearArticleRelatedData: jest.fn().mockResolvedValue(undefined) } as any,
      cloudflareCacheProvider as any,
    );
    const activeUrl = jest.spyOn(provider, 'activeUrl').mockResolvedValue(undefined);
    const activeUrls = jest.spyOn(provider, 'activeUrls').mockResolvedValue(undefined);

    await provider.activeArticleById(7, 'update', beforeObj as any);

    expect(activeUrl).toHaveBeenCalledWith('/post/7', true);
    expect(activeUrl).toHaveBeenCalledWith('/post/stable-post', true);
    expect(activeUrl).not.toHaveBeenCalledWith('/', true);
    expect(activeUrls).toHaveBeenCalledWith(
      expect.arrayContaining(['/archive', '/archive/2024', '/archive/2024/01']),
      false,
    );

    const purgeUrls = cloudflareCacheProvider.purgeByTagsAndUrls.mock.calls[0][1] as string[];
    const purgeTags = cloudflareCacheProvider.purgeByTagsAndUrls.mock.calls[0][0] as string[];
    expect(purgeUrls).toEqual(
      expect.arrayContaining(['/archive', '/archive/2024', '/archive/2024/01']),
    );
    expect(purgeUrls).not.toContain('/timeline');
    expect(purgeUrls).not.toContain('/tag');
    expect(purgeUrls).not.toContain('/category');
    expect(purgeTags).not.toContain('category-summary');
    expect(purgeTags).not.toContain('timeline-summary');
    expect(purgeTags).not.toContain('tag-hot');
    expect(purgeTags).not.toContain('tag-list');
    expect(articleProvider.getByOption).not.toHaveBeenCalled();
  });

  it('keeps create invalidation scoped to new article, entry pages, and archive routes without page pagination urls', async () => {
    const article = createArticle({
      id: 8,
      pathname: 'new-edge-post',
      createdAt: new Date('2024-02-07T00:00:00.000Z'),
    });
    const articleProvider = {
      getById: jest.fn().mockResolvedValue(article),
      getByOption: jest.fn().mockResolvedValue({
        articles: [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }, { id: 5 }, article],
        total: 6,
      }),
    };
    const searchIndexProvider = {
      generateSearchIndex: jest.fn(),
    };
    const rssProvider = {
      generateRssFeed: jest.fn(),
    };
    const sitemapProvider = {
      getHomePageSize: jest.fn().mockResolvedValue(5),
      generateSiteMap: jest.fn(),
    };
    const publicDataCacheProvider = {
      clearArticleRelatedData: jest.fn().mockResolvedValue(undefined),
    };
    const cloudflareCacheProvider = createCloudflareCacheProvider();
    const provider = new ISRProvider(
      articleProvider as any,
      rssProvider as any,
      sitemapProvider as any,
      {} as any,
      searchIndexProvider as any,
      publicDataCacheProvider as any,
      cloudflareCacheProvider as any,
    );
    const activeUrl = jest.spyOn(provider, 'activeUrl').mockResolvedValue(undefined);
    const activeUrls = jest.spyOn(provider, 'activeUrls').mockResolvedValue(undefined);

    await provider.activeArticleById(8, 'create');

    expect(activeUrl).toHaveBeenCalledWith('/post/8', true);
    expect(activeUrl).toHaveBeenCalledWith('/post/new-edge-post', true);
    expect(activeUrl).toHaveBeenCalledWith('/', true);
    expect(activeUrls).toHaveBeenCalledWith(
      expect.arrayContaining([
        '/archive',
        '/archive/2024',
        '/archive/2024/02',
        '/category/System Design',
        '/category/System Design/archive/2024',
        '/category/System Design/archive/2024/02',
        '/tag/Cloudflare',
        '/tag/Cloudflare/archive/2024',
        '/tag/Cloudflare/archive/2024/02',
        '/timeline',
        '/tag',
        '/category',
      ]),
      false,
    );
    expect(searchIndexProvider.generateSearchIndex).toHaveBeenCalledWith(
      '文章 create 触发搜索索引更新',
      1000,
    );
    expect(rssProvider.generateRssFeed).toHaveBeenCalledWith('文章 create 触发 RSS 更新', 1000);
    expect(sitemapProvider.generateSiteMap).toHaveBeenCalledWith(
      '文章 create 触发 SiteMap 更新',
      1000,
    );

    const purgeUrls = cloudflareCacheProvider.purgeByTagsAndUrls.mock.calls[0][1] as string[];
    expect(purgeUrls).toEqual(
      expect.arrayContaining([
        '/post/8',
        '/post/new-edge-post',
        '/',
        '/archive',
        '/archive/2024',
        '/archive/2024/02',
        '/timeline',
        '/tag',
        '/category',
      ]),
    );
    expect(purgeUrls).not.toContain('/page/2');
  });

  it('keeps hidden article invalidation from using the public article query path', async () => {
    const beforeObj = createArticle({ hidden: true, private: true, pathname: null });
    const article = createArticle({ hidden: true, private: true, pathname: null });
    const articleProvider = {
      getById: jest.fn().mockResolvedValue(article),
      getByOption: jest.fn(),
    };
    const provider = new ISRProvider(
      articleProvider as any,
      { generateRssFeed: jest.fn() } as any,
      { getHomePageSize: jest.fn(), generateSiteMap: jest.fn() } as any,
      {} as any,
      { generateSearchIndex: jest.fn() } as any,
      { clearArticleRelatedData: jest.fn().mockResolvedValue(undefined) } as any,
      createCloudflareCacheProvider() as any,
    );
    const activeUrl = jest.spyOn(provider, 'activeUrl').mockResolvedValue(undefined);

    await expect(provider.activeArticleById(7, 'update', beforeObj as any)).resolves.toBeUndefined();

    expect(articleProvider.getById).toHaveBeenCalledWith(7, 'list');
    expect(activeUrl).toHaveBeenCalledWith('/post/7', true);
    expect(activeUrl).not.toHaveBeenCalledWith('/post/stable-post', true);
  });

  it('uses layout-level whole-site revalidation during a full-site ISR run without serially scanning all URLs', async () => {
    const getById = jest.fn().mockResolvedValue(null);
    const provider = new ISRProvider(
      { getById } as any,
      {} as any,
      {} as any,
      { getISRSetting: jest.fn().mockResolvedValue({ mode: 'immediate' }) } as any,
      {} as any,
      {} as any,
      createCloudflareCacheProvider() as any,
    );
    const revalidateWholeSite = jest
      .spyOn(provider, 'revalidateWholeSite')
      .mockResolvedValue(undefined);
    const activeUrls = jest.spyOn(provider, 'activeUrls').mockResolvedValue(undefined);
    const activePath = jest.spyOn(provider, 'activePath').mockResolvedValue(undefined);

    await provider.activeAllFn('manual');

    expect(revalidateWholeSite).toHaveBeenCalledTimes(1);
    expect(getById).not.toHaveBeenCalled();
    expect(activeUrls).not.toHaveBeenCalled();
    expect(activePath).not.toHaveBeenCalled();
  });

  it('forwards activeConfig.postId in activeAllFn and revalidates only the targeted post alongside whole-site layout invalidation', async () => {
    const getById = jest.fn().mockResolvedValue(createArticle({ id: 42, pathname: 'custom-slug' }));
    const provider = new ISRProvider(
      { getById } as any,
      {} as any,
      {} as any,
      { getISRSetting: jest.fn().mockResolvedValue({ mode: 'immediate' }) } as any,
      {} as any,
      {} as any,
      createCloudflareCacheProvider() as any,
    );
    const callOrder: string[] = [];
    const revalidateWholeSite = jest
      .spyOn(provider, 'revalidateWholeSite')
      .mockImplementation(async () => {
        callOrder.push('whole-site');
      });
    const activeUrls = jest.spyOn(provider, 'activeUrls').mockImplementation(async () => {
      callOrder.push('targeted-post');
    });
    const activePath = jest.spyOn(provider, 'activePath').mockResolvedValue(undefined);

    await provider.activeAllFn('targeted-refresh', { postId: 42 });

    expect(revalidateWholeSite).toHaveBeenCalledTimes(1);
    expect(getById).toHaveBeenCalledWith(42, 'list');
    expect(activeUrls).toHaveBeenCalledWith(['/post/custom-slug', '/post/42'], false);
    expect(callOrder).toEqual(['whole-site', 'targeted-post']);
    expect(activePath).not.toHaveBeenCalled();
  });

  it('falls back to /post/:postId when activeConfig.postId is not found in article storage', async () => {
    const getById = jest.fn().mockResolvedValue(null);
    const provider = new ISRProvider(
      { getById } as any,
      {} as any,
      {} as any,
      { getISRSetting: jest.fn().mockResolvedValue({ mode: 'immediate' }) } as any,
      {} as any,
      {} as any,
      createCloudflareCacheProvider() as any,
    );
    const revalidateWholeSite = jest
      .spyOn(provider, 'revalidateWholeSite')
      .mockResolvedValue(undefined);
    const activeUrls = jest.spyOn(provider, 'activeUrls').mockResolvedValue(undefined);
    const activePath = jest.spyOn(provider, 'activePath').mockResolvedValue(undefined);

    await provider.activeAllFn('deleted-post-refresh', { postId: 99 });

    expect(revalidateWholeSite).toHaveBeenCalledTimes(1);
    expect(getById).toHaveBeenCalledWith(99, 'list');
    expect(activeUrls).toHaveBeenCalledWith(['/post/99'], false);
    expect(activePath).not.toHaveBeenCalled();
  });

  it('preserves pending postId across debounced activeAll calls while keeping Cloudflare purge hooks', async () => {
    let pending: (() => void) | null = null;
    global.setTimeout = ((fn: () => void) => {
      pending = fn;
      return 1 as any;
    }) as any;
    try {
      const cloudflareCacheProvider = createCloudflareCacheProvider();
      const provider = new ISRProvider(
        {} as any,
        { generateRssFeed: jest.fn() } as any,
        { generateSiteMap: jest.fn() } as any,
        {} as any,
        { generateSearchIndex: jest.fn() } as any,
        { clearAllPublicData: jest.fn().mockResolvedValue(undefined) } as any,
        cloudflareCacheProvider as any,
      );
      const activeWithRetry = jest
        .spyOn(provider, 'activeWithRetry')
        .mockImplementation(async (fn: any) => fn());
      const activeAllFn = jest.spyOn(provider, 'activeAllFn').mockResolvedValue(undefined);

      await provider.activeAll('post-change', 1000, { postId: 42 });
      await provider.activeAll('follow-up', 1000);
      pending!();

      expect(activeWithRetry).toHaveBeenCalledTimes(1);
      expect(activeAllFn).toHaveBeenCalledWith(
        'follow-up',
        expect.objectContaining({ postId: 42, forceActice: false }),
      );
      expect(cloudflareCacheProvider.purgeByTagsAndUrls).toHaveBeenCalledWith(
        expect.arrayContaining(['html-public', 'html-post']),
        expect.arrayContaining(['/sitemap.xml']),
        'follow-up',
      );
    } finally {
      global.setTimeout = originalSetTimeout;
    }
  });

  it('still clears public caches and refreshes derived artifacts when website is disabled', async () => {
    process.env['VANBLOG_DISABLE_WEBSITE'] = 'true';
    const rssProvider = {
      generateRssFeed: jest.fn(),
    };
    const sitemapProvider = {
      generateSiteMap: jest.fn(),
    };
    const searchIndexProvider = {
      generateSearchIndex: jest.fn(),
    };
    const publicDataCacheProvider = {
      clearAllPublicData: jest.fn().mockResolvedValue(undefined),
    };
    const cloudflareCacheProvider = createCloudflareCacheProvider();
    const provider = new ISRProvider(
      {} as any,
      rssProvider as any,
      sitemapProvider as any,
      {} as any,
      searchIndexProvider as any,
      publicDataCacheProvider as any,
      cloudflareCacheProvider as any,
    );

    await provider.activeAll('disabled-mode');

    expect(publicDataCacheProvider.clearAllPublicData).toHaveBeenCalledTimes(1);
    expect(rssProvider.generateRssFeed).toHaveBeenCalledWith('disabled-mode', undefined);
    expect(sitemapProvider.generateSiteMap).toHaveBeenCalledWith('disabled-mode', undefined);
    expect(searchIndexProvider.generateSearchIndex).toHaveBeenCalledWith(
      'disabled-mode',
      undefined,
    );
    expect(cloudflareCacheProvider.purgeByTagsAndUrls).toHaveBeenCalledWith(
      [
        'html-public',
        'html-post',
        'html-listing',
        'public-api',
        'og-public',
        'artifact:feed',
        'artifact:sitemap',
        'artifact:search-index',
      ],
      ['/feed.xml', '/feed.json', '/atom.xml', '/sitemap.xml', '/static/search-index.json'],
      'disabled-mode',
    );
  });

  it('clears caches, rebuilds artifacts, and purges Cloudflare when full-site ISR runs normally', async () => {
    process.env['VANBLOG_DISABLE_WEBSITE'] = 'false';
    jest.spyOn(global, 'setTimeout').mockImplementation(((handler: TimerHandler) => {
      if (typeof handler === 'function') {
        void handler();
      }
      return 1 as any;
    }) as any);

    const rssProvider = {
      generateRssFeed: jest.fn(),
    };
    const sitemapProvider = {
      generateSiteMap: jest.fn(),
    };
    const searchIndexProvider = {
      generateSearchIndex: jest.fn(),
    };
    const publicDataCacheProvider = {
      clearAllPublicData: jest.fn().mockResolvedValue(undefined),
    };
    const cloudflareCacheProvider = createCloudflareCacheProvider();
    const provider = new ISRProvider(
      {} as any,
      rssProvider as any,
      sitemapProvider as any,
      {} as any,
      searchIndexProvider as any,
      publicDataCacheProvider as any,
      cloudflareCacheProvider as any,
    );
    const activeAllFn = jest.spyOn(provider, 'activeAllFn').mockResolvedValue(undefined);
    const activeWithRetry = jest
      .spyOn(provider, 'activeWithRetry')
      .mockImplementation(async (fn) => {
        if (typeof fn === 'function') {
          await fn();
        }
      });

    await provider.activeAll('full-refresh', 500, { forceActice: true });

    expect(publicDataCacheProvider.clearAllPublicData).toHaveBeenCalledTimes(1);
    expect(rssProvider.generateRssFeed).toHaveBeenCalledWith('full-refresh', 500);
    expect(sitemapProvider.generateSiteMap).toHaveBeenCalledWith('full-refresh', 500);
    expect(searchIndexProvider.generateSearchIndex).toHaveBeenCalledWith('full-refresh', 500);
    expect(activeWithRetry).toHaveBeenCalledTimes(1);
    expect(activeAllFn).toHaveBeenCalledWith('full-refresh', { forceActice: true });
    expect(cloudflareCacheProvider.purgeByTagsAndUrls).toHaveBeenCalledWith(
      [
        'html-public',
        'html-post',
        'html-listing',
        'public-api',
        'og-public',
        'artifact:feed',
        'artifact:sitemap',
        'artifact:search-index',
      ],
      ['/feed.xml', '/feed.json', '/atom.xml', '/sitemap.xml', '/static/search-index.json'],
      'full-refresh',
    );
  });

  it('regenerates sitemap before purging html-series and artifact:sitemap tags during activeSeries', async () => {
    const callOrder: string[] = [];
    const sitemapProvider = {
      generateSiteMap: jest.fn(),
      generateSiteMapFn: jest.fn(async () => {
        callOrder.push('sitemap');
      }),
    };
    const cloudflareCacheProvider = createCloudflareCacheProvider();
    cloudflareCacheProvider.purgeByTagsAndUrls.mockImplementation(async () => {
      callOrder.push('purge');
    });
    const provider = new ISRProvider(
      {} as any,
      { generateRssFeed: jest.fn() } as any,
      sitemapProvider as any,
      {} as any,
      { generateSearchIndex: jest.fn() } as any,
      { clearArticleRelatedData: jest.fn() } as any,
      cloudflareCacheProvider as any,
    );
    const activeUrls = jest.spyOn(provider, 'activeUrls').mockResolvedValue(undefined);

    await provider.activeSeries(['guide-a'], ['post-1'], 'series-update');

    expect(activeUrls).toHaveBeenCalledWith(['/series', '/series/guide-a', '/post/post-1'], false);
    expect(sitemapProvider.generateSiteMapFn).toHaveBeenCalledWith('series-update');
    expect(callOrder).toEqual(['sitemap', 'purge']);
    expect(cloudflareCacheProvider.purgeByTagsAndUrls).toHaveBeenCalledWith(
      expect.arrayContaining([
        'public-api',
        'html-series',
        'og-public',
        'series-list',
        'series-detail',
        'series-items',
        'article-series',
        'artifact:sitemap',
        'series:guide-a',
        'og-series:guide-a',
        'post:post-1',
      ]),
      ['/series', '/sitemap.xml', '/series/guide-a', '/post/post-1', '/og/series/guide-a'],
      'series-update',
    );
  });

  it('regenerates sitemap before purging html-works, works-list, and artifact:sitemap on HTML work updates', async () => {
    const callOrder: string[] = [];
    const sitemapProvider = {
      generateSiteMap: jest.fn(),
      generateSiteMapFn: jest.fn(async () => {
        callOrder.push('sitemap');
      }),
    };
    const cloudflareCacheProvider = createCloudflareCacheProvider();
    cloudflareCacheProvider.purgeByTagsAndUrls.mockImplementation(async () => {
      callOrder.push('purge');
    });
    const htmlWork = {
      id: 88,
      title: 'Canvas Lab',
      pathname: 'canvas-lab',
      content: '<div>canvas</div>',
      contentFormat: 'html',
      categories: ['Interactive'],
      category: 'Interactive',
      tags: ['canvas'],
      top: 0,
      hidden: false,
      deleted: false,
      createdAt: '2026-12-12T00:00:00.000Z',
    };
    const articleProvider = {
      getById: jest.fn().mockResolvedValue(htmlWork),
      getArchiveSummary: jest.fn().mockResolvedValue({ years: [] }),
      getByOption: jest.fn().mockResolvedValue({ articles: [htmlWork], total: 1 }),
    };
    const provider = new ISRProvider(
      articleProvider as any,
      { generateRssFeed: jest.fn() } as any,
      {
        ...sitemapProvider,
        getHomePageSize: jest.fn().mockResolvedValue(5),
      } as any,
      {} as any,
      { generateSearchIndex: jest.fn(), syncSource: jest.fn().mockResolvedValue(undefined) } as any,
      { clearArticleRelatedData: jest.fn().mockResolvedValue(undefined) } as any,
      cloudflareCacheProvider as any,
    );
    const activeUrls = jest.spyOn(provider, 'activeUrls').mockResolvedValue(undefined);
    jest.spyOn(provider, 'activeUrl').mockResolvedValue(undefined);

    await provider.activeArticleById(88, 'create');

    expect(activeUrls).toHaveBeenCalledWith(
      expect.arrayContaining(['/works']),
      false,
    );
    expect(sitemapProvider.generateSiteMapFn).toHaveBeenCalled();
    expect(callOrder).toEqual(['sitemap', 'purge']);
    expect(cloudflareCacheProvider.purgeByTagsAndUrls).toHaveBeenCalledWith(
      expect.arrayContaining([
        'html-works',
        'works-list',
        'artifact:sitemap',
        'og-public',
        'og-post:88',
        'og-post:canvas-lab',
      ]),
      expect.arrayContaining([
        '/works',
        '/post/88',
        '/post/canvas-lab',
        '/og/post/88',
        '/og/post/canvas-lab',
        '/sitemap.xml',
      ]),
      'article-create-88',
    );
    expect(activeUrls).not.toHaveBeenCalledWith(
      expect.arrayContaining(['/og/post/88']),
      expect.anything(),
    );
  });

  describe('timer cleanup and targeted nav invalidation', () => {
    it('calls unref on debounce timers and clears the pending timer in onModuleDestroy', async () => {
      const clearTimeoutSpy = jest.spyOn(global, 'clearTimeout');
      const unref = jest.fn();
      const fakeTimer = { unref } as unknown as NodeJS.Timeout;
      global.setTimeout = jest.fn(() => fakeTimer) as any;

      try {
        const provider = new ISRProvider(
          {} as any,
          { generateRssFeed: jest.fn() } as any,
          { generateSiteMap: jest.fn() } as any,
          {} as any,
          { generateSearchIndex: jest.fn() } as any,
          { clearAllPublicData: jest.fn().mockResolvedValue(undefined) } as any,
          createCloudflareCacheProvider() as any,
        );

        await provider.activeAll('pending-refresh');

        expect(unref).toHaveBeenCalledTimes(1);
        expect(provider.timer).toBe(fakeTimer);

        provider.onModuleDestroy();

        expect(clearTimeoutSpy).toHaveBeenCalledWith(fakeTimer);
        expect(provider.timer).toBeNull();

        provider.onModuleDestroy();
        expect(clearTimeoutSpy).toHaveBeenCalledTimes(1);
      } finally {
        global.setTimeout = originalSetTimeout;
      }
    });

    it('clears nav caches and revalidates only /nav without triggering full-site rebuilds', async () => {
      const rssProvider = { generateRssFeed: jest.fn() };
      const sitemapProvider = { generateSiteMap: jest.fn() };
      const searchIndexProvider = { generateSearchIndex: jest.fn() };
      const publicDataCacheProvider = {
        clearNavData: jest.fn().mockResolvedValue(undefined),
        clearAllPublicData: jest.fn().mockResolvedValue(undefined),
      };
      const cloudflareCacheProvider = createCloudflareCacheProvider();
      const provider = new ISRProvider(
        {} as any,
        rssProvider as any,
        sitemapProvider as any,
        {} as any,
        searchIndexProvider as any,
        publicDataCacheProvider as any,
        cloudflareCacheProvider as any,
      );
      const revalidateWholeSite = jest.spyOn(provider, 'revalidateWholeSite').mockResolvedValue(undefined);
      const activeUrl = jest.spyOn(provider, 'activeUrl').mockResolvedValue(undefined);
      const activeWithRetry = jest
        .spyOn(provider, 'activeWithRetry')
        .mockImplementation(async (fn: any) => fn());

      await provider.activeNav('nav-tool-updated');

      expect(publicDataCacheProvider.clearNavData).toHaveBeenCalledTimes(1);
      expect(publicDataCacheProvider.clearAllPublicData).not.toHaveBeenCalled();
      expect(activeWithRetry).toHaveBeenCalledTimes(1);
      expect(activeUrl).toHaveBeenCalledWith('/nav', false);
      expect(revalidateWholeSite).not.toHaveBeenCalled();
      expect(rssProvider.generateRssFeed).not.toHaveBeenCalled();
      expect(sitemapProvider.generateSiteMap).not.toHaveBeenCalled();
      expect(searchIndexProvider.generateSearchIndex).not.toHaveBeenCalled();
      expect(cloudflareCacheProvider.purgeByTagsAndUrls).toHaveBeenCalledWith(
        ['nav-public'],
        ['/nav'],
        'nav-tool-updated',
      );
    });

    it('skips website retry probing during activeNav when website is disabled', async () => {
      process.env['VANBLOG_DISABLE_WEBSITE'] = 'true';
      const publicDataCacheProvider = {
        clearNavData: jest.fn().mockResolvedValue(undefined),
      };
      const cloudflareCacheProvider = createCloudflareCacheProvider();
      const provider = new ISRProvider(
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        publicDataCacheProvider as any,
        cloudflareCacheProvider as any,
      );
      const activeWithRetry = jest.spyOn(provider, 'activeWithRetry').mockResolvedValue(undefined);

      await provider.activeNav('nav-disabled-mode');

      expect(publicDataCacheProvider.clearNavData).toHaveBeenCalledTimes(1);
      expect(activeWithRetry).not.toHaveBeenCalled();
      expect(cloudflareCacheProvider.purgeByTagsAndUrls).toHaveBeenCalledWith(
        ['nav-public'],
        ['/nav'],
        'nav-disabled-mode',
      );
    });
  });
});
