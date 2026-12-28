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

  it('emits encoded category archive urls in memory without calling getArchiveSummary per category', async () => {
    const articleProvider = {
      getArchiveSummary: jest.fn(),
      getAll: jest.fn().mockResolvedValue([
        {
          id: 1,
          pathname: 'design-post',
          category: 'System Design',
          tags: [],
          createdAt: '2026-04-10T00:00:00.000Z',
          updatedAt: '2026-04-12T00:00:00.000Z',
        },
      ]),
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
      '/category/System%20Design',
      '/category/System%20Design/archive/2026',
      '/category/System%20Design/archive/2026/04',
    ]);
    expect(articleProvider.getAll).toHaveBeenCalledTimes(1);
    expect(articleProvider.getArchiveSummary).not.toHaveBeenCalled();
  });

  it('builds site urls from a single article query including /moment, /nav, encoded special chars, and lastmod', async () => {
    const articleProvider = {
      getAll: jest.fn().mockResolvedValue([
        {
          id: 1,
          pathname: 'stable-post',
          category: 'System Design',
          tags: ['Cloudflare', 'C++? 100% 中文'],
          createdAt: '2026-04-10T00:00:00.000Z',
          updatedAt: '2026-04-20T08:00:00.000Z',
        },
      ]),
      getArchiveSummary: jest.fn(),
    };
    const provider = new SiteMapProvider(
      articleProvider as any,
      { getAllCategories: jest.fn().mockResolvedValue(['System Design']) } as any,
      { getAllTags: jest.fn().mockResolvedValue(['Cloudflare', 'C++? 100% 中文']) } as any,
      { getAll: jest.fn().mockResolvedValue([{ path: '/edge cache?v=1' }]) } as any,
      { getSiteInfo: jest.fn().mockResolvedValue({ homePageSize: 5 }) } as any,
    );

    const entries = await provider.getSiteEntries();
    const urls = entries.map((entry) => entry.url);
    const encodedTag = encodeURIComponent('C++? 100% 中文');

    expect(articleProvider.getAll).toHaveBeenCalledTimes(1);
    expect(articleProvider.getArchiveSummary).not.toHaveBeenCalled();
    expect(urls).toEqual(
      expect.arrayContaining([
        '/',
        '/works',
        '/moment',
        '/nav',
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
        '/category/System%20Design',
        '/category/System%20Design/archive/2026',
        '/category/System%20Design/archive/2026/04',
        '/tag/Cloudflare',
        '/tag/Cloudflare/archive/2026',
        '/tag/Cloudflare/archive/2026/04',
        `/tag/${encodedTag}`,
        `/tag/${encodedTag}/archive/2026`,
        `/tag/${encodedTag}/archive/2026/04`,
        '/c/edge%20cache%3Fv%3D1',
      ]),
    );
    expect(entries.find((entry) => entry.url === '/post/stable-post')?.lastmod).toBe(
      '2026-04-20T08:00:00.000Z',
    );
    expect(entries.find((entry) => entry.url === '/category/System%20Design')?.lastmod).toBe(
      '2026-04-20T08:00:00.000Z',
    );
    expect(entries.find((entry) => entry.url === `/tag/${encodedTag}/archive/2026/04`)?.lastmod).toBe(
      '2026-04-20T08:00:00.000Z',
    );
    expect(urls).not.toEqual(expect.arrayContaining(['/page/2']));
    expect(urls).not.toEqual(expect.arrayContaining(['/category/System%20Design/page/2']));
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

  it('writes a valid empty urlset without throwing when publicEntries is empty', async () => {
    const fs = require('fs');
    const os = require('os');
    const path = require('path');
    const { config } = require('src/config');
    const prevStatic = config.staticPath;
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vanblog-sitemap-empty-'));
    config.staticPath = tempDir;
    try {
      const provider = new SiteMapProvider(
        { getAll: jest.fn().mockResolvedValue([]) } as any,
        { getAllCategories: jest.fn().mockResolvedValue([]) } as any,
        { getAllTags: jest.fn().mockResolvedValue([]) } as any,
        { getAll: jest.fn().mockResolvedValue([]) } as any,
        { getSiteInfo: jest.fn().mockResolvedValue({ baseUrl: 'https://blog.example.com' }) } as any,
      );
      jest.spyOn(provider, 'getSiteEntries').mockResolvedValue([]);

      await expect(provider.generateSiteMapFn('empty-test')).resolves.toBeUndefined();
      const xml = fs.readFileSync(path.join(tempDir, 'sitemap', 'sitemap.xml'), 'utf8');
      expect(xml).toContain('<urlset');
    } finally {
      config.staticPath = prevStatic;
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
