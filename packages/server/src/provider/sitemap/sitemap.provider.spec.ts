import { SiteMapProvider } from './sitemap.provider';
import { compilePublicMask, defaultPublicMaskSetting } from 'src/utils/publicMask';

describe('SiteMapProvider', () => {
  it('emits archive summary urls instead of deep offset pagination urls', async () => {
    const provider = new SiteMapProvider(
      {
        getArchiveSummary: jest.fn().mockResolvedValue({
          years: [
            {
              year: '2026',
              months: [
                { month: '04', articleCount: 2 },
                { month: '03', articleCount: 1 },
              ],
            },
          ],
        }),
        getAll: jest.fn().mockResolvedValue([]),
        getByOption: jest.fn(),
        getTotalNum: jest.fn(),
      } as any,
      { getAllCategories: jest.fn().mockResolvedValue([]) } as any,
      { getAllTags: jest.fn().mockResolvedValue([]) } as any,
      { getAll: jest.fn().mockResolvedValue([]) } as any,
      { getSiteInfo: jest.fn().mockResolvedValue({ homePageSize: 4 }) } as any,
    );

    await expect(provider.getArchiveSummaryUrls()).resolves.toEqual([
      '/archive',
      '/archive/2026',
      '/archive/2026/04',
      '/archive/2026/03',
    ]);
  });

  it('emits category archive urls for summary, year, and month entry pages', async () => {
    const articleProvider = {
      getArchiveSummary: jest.fn().mockResolvedValue({
        years: [
          {
            year: '2026',
            months: [{ month: '04', articleCount: 2 }],
          },
        ],
      }),
      getAll: jest.fn().mockResolvedValue([]),
      getByOption: jest.fn(),
      getTotalNum: jest.fn(),
    };
    const provider = new SiteMapProvider(
      articleProvider as any,
      { getAllCategories: jest.fn().mockResolvedValue(['System Design']) } as any,
      { getAllTags: jest.fn().mockResolvedValue([]) } as any,
      { getAll: jest.fn().mockResolvedValue([]) } as any,
      { getSiteInfo: jest.fn().mockResolvedValue({ homePageSize: 4 }) } as any,
    );

    await expect(provider.getCategoryArchiveUrls()).resolves.toEqual([
      '/category/System Design',
      '/category/System Design/archive/2026',
      '/category/System Design/archive/2026/04',
    ]);
    expect(articleProvider.getArchiveSummary).toHaveBeenCalledWith({
      category: 'System Design',
    });
  });

  it('builds site urls with archive-based public entries and no paginated listing urls', async () => {
    const provider = new SiteMapProvider(
      {
        getAll: jest.fn().mockResolvedValue([{ id: 1, pathname: 'stable-post' }]),
        getArchiveSummary: jest.fn().mockResolvedValue({
          years: [
            {
              year: '2026',
              months: [{ month: '04', articleCount: 1 }],
            },
          ],
        }),
      } as any,
      { getAllCategories: jest.fn().mockResolvedValue(['System Design']) } as any,
      { getAllTags: jest.fn().mockResolvedValue(['Cloudflare']) } as any,
      { getAll: jest.fn().mockResolvedValue([{ path: '/edge-cache' }]) } as any,
      { getSiteInfo: jest.fn().mockResolvedValue({ homePageSize: 5 }) } as any,
    );

    const urls = await provider.getSiteUrls();

    expect(urls).toEqual(
      expect.arrayContaining([
        '/',
        '/category',
        '/tag',
        '/timeline',
        '/about',
        '/link',
        '/series',
        '/post/stable-post',
        '/archive',
        '/archive/2026',
        '/archive/2026/04',
        '/category/System Design',
        '/category/System Design/archive/2026',
        '/category/System Design/archive/2026/04',
        '/tag/Cloudflare',
        '/tag/Cloudflare/archive/2026',
        '/tag/Cloudflare/archive/2026/04',
        '/c/edge-cache',
      ]),
    );
    expect(urls).not.toEqual(expect.arrayContaining(['/page/2']));
    expect(urls).not.toEqual(expect.arrayContaining(['/category/System Design/page/2']));
    expect(urls).not.toEqual(expect.arrayContaining(['/tag/Cloudflare/page/2']));
  });
  it('rewrites site urls so the public sitemap never carries masked terms', async () => {
    const masker = compilePublicMask({
      ...defaultPublicMaskSetting,
      enabled: true,
      replacements: {
        custom: 'X-CUSTOM-X',
        secret: 'X-SECRET-X',
        email: 'X-EMAIL-X',
        ip: 'X-IP-X',
      },
      rules: [{ id: 'kw', enabled: true, type: 'keyword', pattern: 'acmecore' }],
    });
    const provider = new SiteMapProvider(
      {
        getAll: jest.fn().mockResolvedValue([
          { id: 3, pathname: 'acmecore-setup' },
          { id: 4, pathname: 'hello' },
        ]),
      } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

    const urls = await provider.toPublicSiteUrls(
      [
        '/post/acmecore-setup',
        '/post/hello',
        '/tag/acmecore-ops',
        '/tag/acmecore-ops/archive/2026',
        '/category/acmecore',
        '/category/ACMECORE',
        '/tag/golang',
        '/c/acmecore-runbook',
      ],
      masker,
    );

    expect(urls).toEqual([
      '/post/3',
      '/post/hello',
      '/tag/X-CUSTOM-X-ops',
      '/tag/X-CUSTOM-X-ops/archive/2026',
      '/tag/golang',
    ]);
  });

  it('includes public series urls in getSiteUrls and drops masked series slugs in toPublicSiteUrls', async () => {
    const masker = compilePublicMask({
      ...defaultPublicMaskSetting,
      enabled: true,
      rules: [{ id: 'kw', enabled: true, type: 'keyword', pattern: 'internal-series' }],
    });
    const provider = new SiteMapProvider(
      {
        getAll: jest.fn().mockResolvedValue([]),
        getArchiveSummary: jest.fn().mockResolvedValue({ years: [] }),
      } as any,
      { getAllCategories: jest.fn().mockResolvedValue([]) } as any,
      { getAllTags: jest.fn().mockResolvedValue([]) } as any,
      { getAll: jest.fn().mockResolvedValue([]) } as any,
      { getSiteInfo: jest.fn().mockResolvedValue({ homePageSize: 5 }) } as any,
      undefined,
      {
        listPublicSeries: jest.fn().mockResolvedValue([
          { slug: 'public-guide' },
          { slug: 'internal-series-roadmap' },
        ]),
      } as any,
    );

    const urls = await provider.getSiteUrls();
    expect(urls).toContain('/works');
    expect(urls).toContain('/series');
    expect(urls).toContain('/series/public-guide');
    expect(urls).toContain('/series/internal-series-roadmap');

    const publicUrls = await provider.toPublicSiteUrls(urls, masker);
    expect(publicUrls).toContain('/works');
    expect(publicUrls).toContain('/series');
    expect(publicUrls).toContain('/series/public-guide');
    expect(publicUrls).not.toContain('/series/internal-series-roadmap');
  });

  it('calls unref on its debounce timer and clears pending work on destroy', async () => {
    const originalSetTimeout = global.setTimeout;
    const clearTimeoutSpy = jest.spyOn(global, 'clearTimeout');
    const unrefFirst = jest.fn();
    const unrefSecond = jest.fn();
    const firstTimer = { unref: unrefFirst } as unknown as NodeJS.Timeout;
    const secondTimer = { unref: unrefSecond } as unknown as NodeJS.Timeout;
    let callCount = 0;
    global.setTimeout = jest.fn(() => {
      callCount += 1;
      return callCount === 1 ? firstTimer : secondTimer;
    }) as any;

    try {
      const provider = new SiteMapProvider(
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
      );
      const generateSpy = jest.spyOn(provider, 'generateSiteMapFn').mockResolvedValue(undefined);

      await provider.generateSiteMap('first', 1000);
      await provider.generateSiteMap('second', 1000);

      expect(unrefFirst).toHaveBeenCalledTimes(1);
      expect(unrefSecond).toHaveBeenCalledTimes(1);
      expect(clearTimeoutSpy).toHaveBeenCalledWith(firstTimer);
      expect(provider.timer).toBe(secondTimer);

      provider.onModuleDestroy();

      expect(clearTimeoutSpy).toHaveBeenCalledWith(secondTimer);
      expect(provider.timer).toBeNull();
      expect(generateSpy).not.toHaveBeenCalled();

      provider.onModuleDestroy();
      expect(clearTimeoutSpy).toHaveBeenCalledTimes(2);
    } finally {
      global.setTimeout = originalSetTimeout;
      clearTimeoutSpy.mockRestore();
    }
  });
});
