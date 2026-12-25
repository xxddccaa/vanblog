import { BadRequestException, HttpStatus } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import {
  PUBLIC_ADMIN_TOKEN_MAX_LENGTH,
  PUBLIC_ARTICLE_ADMIN_RATE_LIMITS,
  PUBLIC_ARTICLE_ID_MAX_LENGTH,
  PUBLIC_SEARCH_QUERY_MAX_LENGTH,
  PUBLIC_SEARCH_RATE_LIMITS,
  PUBLIC_VERIFY_ADMIN_TOKEN_RATE_LIMITS,
  PublicController,
} from './public.controller';
import { RATE_LIMIT_METADATA_KEY, RateLimitGuard } from 'src/provider/rate-limit';
import { defaultAdminThemeSetting } from 'src/types/setting.dto';

describe('PublicController', () => {
  const createController = () => {
    const articleProvider = {
      getTotalNum: jest.fn().mockResolvedValue(12),
      searchByString: jest.fn().mockResolvedValue([]),
      toSearchResult: jest.fn().mockImplementation((items) => items),
      getPublicArticleByIdOrPathname: jest.fn(),
      getByIdOrPathname: jest.fn(),
      getByIdWithPassword: jest.fn(),
      getArticleNavByIdOrPathname: jest.fn(),
      getByIdOrPathnameWithPreNext: jest.fn(),
      getByOption: jest.fn(),
      getAll: jest.fn().mockResolvedValue([
        {
          id: 9,
          title: 'Timeline Article',
          pathname: 'timeline-article',
          createdAt: '2026-04-08T00:00:00.000Z',
          updatedAt: '2026-04-10T00:00:00.000Z',
        },
      ]),
      getTimeLineSummary: jest
        .fn()
        .mockResolvedValue([
          { year: '2026', articleCount: 1, updatedAt: '2026-04-10T00:00:00.000Z' },
        ]),
      getTimeLineSummaryPayload: jest.fn().mockResolvedValue({
        summary: [
          { year: '2026', articleCount: 1, updatedAt: '2026-04-10T00:00:00.000Z' },
        ],
        latestTimestamp: '2026-04-10T00:00:00.000Z',
      }),
      getTimeLineArticlesByYear: jest.fn(),
      getTimeLineInfo: jest.fn().mockResolvedValue({
        '2026': [
          {
            id: 9,
            title: 'Timeline Article',
            pathname: 'timeline-article',
            createdAt: '2026-04-08T00:00:00.000Z',
            updatedAt: '2026-04-10T00:00:00.000Z',
          },
        ],
      }),
    };
    const categoryProvider = {
      getAllCategories: jest.fn().mockResolvedValue(['System Design', 'NestJS']),
      getArticlesByCategory: jest.fn(),
      getCategorySummaries: jest
        .fn()
        .mockResolvedValue([
          { name: 'Architecture', articleCount: 1, updatedAt: '2026-04-11T00:00:00.000Z' },
        ]),
      getCategoriesWithArticle: jest.fn().mockResolvedValue({
        Architecture: [
          {
            id: 8,
            title: 'Category Article',
            pathname: 'category-article',
            createdAt: '2026-04-08T00:00:00.000Z',
            updatedAt: '2026-04-11T00:00:00.000Z',
          },
        ],
      }),
      getCategoriesWithArticlePayload: jest.fn().mockResolvedValue({
        data: {
          Architecture: [
            {
              id: 8,
              title: 'Category Article',
              pathname: 'category-article',
              createdAt: '2026-04-08T00:00:00.000Z',
              updatedAt: '2026-04-11T00:00:00.000Z',
            },
          ],
        },
        latestTimestamp: '2026-04-11T00:00:00.000Z',
      }),
    };
    const tagProvider = {
      getAllTags: jest.fn().mockResolvedValue(['Cloudflare', 'Caching', 'SEO']),
      getArticlesByTag: jest.fn().mockResolvedValue([
        {
          id: 6,
          title: 'Tagged Article',
          pathname: 'tagged-article',
          viewer: 33,
          visited: 21,
          commentCount: 4,
          likeCount: 2,
          createdAt: '2026-04-09T00:00:00.000Z',
          updatedAt: '2026-04-11T00:00:00.000Z',
        },
      ]),
      getAllTagRecords: jest.fn().mockResolvedValue([
        {
          name: 'Cloudflare',
          createdAt: '2026-04-09T00:00:00.000Z',
          updatedAt: '2026-04-10T00:00:00.000Z',
        },
        {
          name: 'Caching',
          createdAt: '2026-04-10T00:00:00.000Z',
          updatedAt: '2026-04-11T00:00:00.000Z',
        },
      ]),
      getHotTags: jest.fn().mockResolvedValue([
        { name: 'Cloudflare', articleCount: 6, updatedAt: '2026-04-10T00:00:00.000Z' },
        { name: 'Caching', articleCount: 4, updatedAt: '2026-04-11T00:00:00.000Z' },
      ]),
      getTagsPaginated: jest.fn().mockResolvedValue({
        tags: [
          { name: 'Cloudflare', articleCount: 6, updatedAt: '2026-04-10T00:00:00.000Z' },
          { name: 'Caching', articleCount: 4, updatedAt: '2026-04-11T00:00:00.000Z' },
        ],
        total: 2,
        page: 1,
        pageSize: 50,
        totalPages: 1,
      }),
      getTagsWithArticle: jest.fn().mockResolvedValue([
        { name: 'Cloudflare', articleCount: 6 },
        { name: 'Caching', articleCount: 4 },
      ]),
      getTagsWithArticlePayload: jest.fn().mockResolvedValue({
        data: {
          Cloudflare: [
            {
              id: 6,
              title: 'Tagged Article',
              pathname: 'tagged-article',
              createdAt: '2026-04-09T00:00:00.000Z',
              updatedAt: '2026-04-11T00:00:00.000Z',
            },
          ],
          Caching: [],
        },
        latestTimestamp: '2026-04-11T00:00:00.000Z',
      }),
    };
    const metaProvider = {
      addViewer: jest.fn().mockResolvedValue({ total: 1 }),
      getViewer: jest.fn().mockResolvedValue({ visited: 0, viewer: 0 }),
      getTotalWords: jest.fn().mockResolvedValue(2048),
      getAll: jest.fn().mockResolvedValue({
        updatedAt: '2026-04-11T00:00:00.000Z',
        about: {
          updatedAt: '2026-04-10T00:00:00.000Z',
          content: 'About content',
        },
        siteInfo: {
          updatedAt: '2026-04-09T00:00:00.000Z',
          siteName: 'VanBlog',
          siteDesc: 'desc',
          siteLogo: '/logo.png',
          favicon: '/favicon.ico',
          adminLogo: '/admin-custom-logo.png',
          adminFavicon: '/admin-custom-favicon.png',
          adminTheme: defaultAdminThemeSetting,
          beianNumber: 'ICP',
          beianUrl: 'https://example.com',
          gaBeianNumber: '',
          gaBeianUrl: '',
          gaBeianLogoUrl: '',
          since: '2024',
          baseUrl: 'https://blog.example.com',
        },
        socials: [{ type: 'github', url: 'https://example.com' }],
        rewards: [{ name: 'wechat', value: '/wechat.png' }],
        links: [{ name: 'Docs', url: 'https://example.com/docs' }],
      }),
      getSiteInfo: jest.fn().mockResolvedValue({
        siteName: 'VanBlog',
        siteDesc: 'desc',
        siteLogo: '/logo.png',
        favicon: '/favicon.ico',
        adminLogo: '/admin-custom-logo.png',
        adminFavicon: '/admin-custom-favicon.png',
        adminTheme: defaultAdminThemeSetting,
        beianNumber: 'ICP',
        beianUrl: 'https://example.com',
        gaBeianNumber: '',
        gaBeianUrl: '',
        gaBeianLogoUrl: '',
        since: '2024',
        baseUrl: 'https://blog.example.com',
      }),
      getSocials: jest.fn().mockResolvedValue([{ type: 'github', url: 'https://example.com' }]),
    };
    const settingProvider = {
      getMenuSetting: jest.fn().mockResolvedValue({
        data: [{ title: 'Home', value: '/' }],
      }),
      getMusicSettingRecord: jest.fn().mockResolvedValue({
        value: {
          autoPlay: false,
          listFolded: true,
        },
        updatedAt: '2026-04-10T00:00:00.000Z',
      }),
      getLayoutSetting: jest.fn().mockResolvedValue({
        updatedAt: '2026-04-08T00:00:00.000Z',
        layout: 'default',
      }),
      getFontSetting: jest.fn().mockResolvedValue({
        mode: 'off',
        scope: 'body',
      }),
      getAdminThemeSetting: jest.fn().mockResolvedValue(defaultAdminThemeSetting),
      encodeLayoutSetting: jest.fn().mockReturnValue({
        layout: 'default',
      }),
    };
    const staticProvider = {
      getAll: jest.fn().mockResolvedValue([
        {
          title: 'Lofi',
          url: '/music/lofi.mp3',
          createdAt: '2026-04-08T00:00:00.000Z',
          updatedAt: '2026-04-10T00:00:00.000Z',
        },
      ]),
    };
    const customPageProvider = {
      getAll: jest.fn().mockResolvedValue([
        {
          path: '/c/edge',
          title: 'Edge Page',
          createdAt: '2026-04-09T00:00:00.000Z',
          updatedAt: '2026-04-11T00:00:00.000Z',
        },
      ]),
      getCustomPageByPath: jest.fn().mockResolvedValue({
        path: '/c/edge',
        title: 'Edge Page',
        html: '<p>Edge</p>',
        createdAt: '2026-04-09T00:00:00.000Z',
        updatedAt: '2026-04-11T00:00:00.000Z',
      }),
    };
    const visitProvider = {
      getByArticleId: jest.fn().mockResolvedValue({ viewer: 0, visited: 0 }),
    };
    const tokenProvider = {
      checkAdminToken: jest.fn().mockResolvedValue(true),
      checkSuperAdminSessionToken: jest.fn().mockResolvedValue(true),
    };
    const iconProvider = {
      getAllIcons: jest.fn().mockResolvedValue([
        {
          name: 'github',
          createdAt: '2026-04-08T00:00:00.000Z',
          updatedAt: '2026-04-10T00:00:00.000Z',
        },
      ]),
      getIconByName: jest.fn().mockResolvedValue({
        name: 'github',
        createdAt: '2026-04-08T00:00:00.000Z',
        updatedAt: '2026-04-10T00:00:00.000Z',
      }),
    };
    const cacheStore = new Map<string, any>();
    const cacheProvider = {
      get: jest.fn().mockImplementation(async (key: string) => cacheStore.get(key) ?? null),
      set: jest.fn().mockImplementation(async (key: string, value: any) => {
        cacheStore.set(key, value);
      }),
      del: jest.fn().mockImplementation(async (key: string) => {
        cacheStore.delete(key);
      }),
      getOrSet: jest.fn().mockImplementation(
        async (key: string, ttlSeconds: number | undefined, loader: () => Promise<any>) => {
          const cached = await cacheProvider.get(key);
          if (cached !== null && cached !== undefined) {
            return cached;
          }
          const value = await loader();
          if (value !== null && value !== undefined) {
            await cacheProvider.set(key, value, ttlSeconds);
          }
          return value;
        },
      ),
      incrementWithTtl: jest.fn().mockImplementation(async (key: string) => {
        const next = Number(cacheStore.get(key) || 0) + 1;
        cacheStore.set(key, next);
        return next;
      }),
    };
    const commentProvider = {
      countForArticle: jest.fn().mockResolvedValue(6),
    };

    const controller = new PublicController(
      articleProvider as any,
      categoryProvider as any,
      tagProvider as any,
      metaProvider as any,
      visitProvider as any,
      settingProvider as any,
      customPageProvider as any,
      tokenProvider as any,
      iconProvider as any,
      staticProvider as any,
      cacheProvider as any,
      commentProvider as any,
    );

    return {
      controller,
      articleProvider,
      categoryProvider,
      tagProvider,
      metaProvider,
      settingProvider,
      staticProvider,
      customPageProvider,
      visitProvider,
      tokenProvider,
      iconProvider,
      cacheProvider,
      commentProvider,
    };
  };

  const createRes = () => ({
    headers: new Map<string, string>(),
    setHeader(key: string, value: string) {
      this.headers.set(key, value);
    },
  });

  it('atomically caps concurrent private article password attempts', async () => {
    const { controller, articleProvider } = createController();
    articleProvider.getByIdWithPassword.mockResolvedValue(null);
    const request = {
      ip: '203.0.113.20',
      socket: {},
    } as any;

    const attempts = await Promise.allSettled(
      Array.from({ length: 6 }, () =>
        controller.getArticleByIdOrPathnameWithPassword(
          'locked-post',
          { password: 'wrong' },
          request,
        ),
      ),
    );

    expect(attempts.filter((attempt) => attempt.status === 'fulfilled')).toHaveLength(5);
    expect(attempts.filter((attempt) => attempt.status === 'rejected')).toHaveLength(1);
    expect(articleProvider.getByIdWithPassword).toHaveBeenCalledTimes(5);
  });

  it('shares one unlock counter across id aliases of the same article', async () => {
    const { controller, articleProvider } = createController();
    articleProvider.getByIdWithPassword.mockResolvedValue(null);
    articleProvider.getByIdOrPathname.mockResolvedValue({ id: 2, pathname: 'locked-post' });
    const request = { ip: '203.0.113.21', socket: {} } as any;

    const aliases = ['2', '02', '002', '0002', 'locked-post', '00002'];
    const attempts = [];
    for (const alias of aliases) {
      attempts.push(
        await controller
          .getArticleByIdOrPathnameWithPassword(alias, { password: 'wrong' }, request)
          .then(
            () => 'ok',
            () => 'limited',
          ),
      );
    }

    expect(attempts.filter((attempt) => attempt === 'ok')).toHaveLength(5);
    expect(attempts[5]).toBe('limited');
  });

  it('skips viewer updates when referer is missing', async () => {
    const { controller, metaProvider } = createController();

    const result = await controller.addViewer(true, false, {
      headers: {},
    } as any);

    expect(result).toEqual({
      statusCode: 200,
      data: null,
    });
    expect(metaProvider.addViewer).not.toHaveBeenCalled();
  });

  it('skips viewer updates when referer is invalid', async () => {
    const { controller, metaProvider } = createController();

    const result = await controller.addViewer(true, false, {
      headers: {
        referer: 'not-a-valid-url',
      },
    } as any);

    expect(result).toEqual({
      statusCode: 200,
      data: null,
    });
    expect(metaProvider.addViewer).not.toHaveBeenCalled();
  });

  it('normalizes viewer boolean query strings and accepts only same-host referers', async () => {
    const { controller, metaProvider } = createController();
    metaProvider.addViewer.mockResolvedValue({ viewer: 1, visited: 0 });
    const request = {
      headers: { referer: 'https://blog.example/post/hello' },
      get: jest.fn().mockReturnValue('blog.example'),
    };

    await controller.addViewer('true', 'false', request as any);

    expect(metaProvider.addViewer).toHaveBeenCalledWith(true, '/post/hello', false);
  });

  it('skips cross-site referers used to forge viewer statistics', async () => {
    const { controller, metaProvider } = createController();
    const request = {
      headers: { referer: 'https://attacker.example/post/hello' },
      get: jest.fn().mockReturnValue('blog.example'),
    };

    await expect(controller.addViewer('true', 'true', request as any)).resolves.toEqual({
      statusCode: 200,
      data: null,
    });
    expect(metaProvider.addViewer).not.toHaveBeenCalled();
  });

  it('rejects collaborator-like tokens for admin article preview access', async () => {
    const { controller, articleProvider, tokenProvider } = createController();
    tokenProvider.checkSuperAdminSessionToken.mockResolvedValue(false);

    const result = await controller.getArticleByIdOrPathnameWithAdminToken('draft-post', {
      token: 'collaborator-token',
    });

    expect(result).toEqual({
      statusCode: 401,
      data: null,
      message: 'Invalid token',
    });
    expect(articleProvider.getByIdOrPathname).not.toHaveBeenCalled();
  });

  it('reports admin token validity only for admin-capable tokens', async () => {
    const { controller, tokenProvider } = createController();
    tokenProvider.checkSuperAdminSessionToken.mockResolvedValue(false);

    const result = await controller.verifyAdminToken({ token: 'collaborator-token' });

    expect(result).toEqual({
      statusCode: 401,
      data: { valid: false },
      message: 'Invalid token',
    });
  });

  it('caps public article search payloads so broad queries cannot return unbounded result sets', async () => {
    const { controller, articleProvider } = createController();
    const searchHits = Array.from({ length: 120 }, (_, index) => ({
      id: index + 1,
      title: `Article ${index + 1}`,
      category: 'Tech',
      tags: [],
      createdAt: '2026-04-01T00:00:00.000Z',
      updatedAt: '2026-04-02T00:00:00.000Z',
    }));
    articleProvider.searchByString.mockResolvedValue(searchHits);

    const result = await controller.searchArticle('tech');

    expect(result.statusCode).toBe(200);
    expect(result.data.total).toBe(120);
    expect(result.data.data).toHaveLength(100);
    expect(articleProvider.searchByString).toHaveBeenCalledWith('tech', false, {});
    expect(articleProvider.toSearchResult).toHaveBeenCalledWith(searchHits.slice(0, 100));
  });

  it('does not treat API tokens as valid admin preview sessions', async () => {
    const { controller, tokenProvider, articleProvider } = createController();
    tokenProvider.checkSuperAdminSessionToken.mockResolvedValue(false);

    const result = await controller.getArticleByIdOrPathnameWithAdminToken('draft-post', {
      token: 'long-lived-api-token',
    });

    expect(result).toEqual({
      statusCode: 401,
      data: null,
      message: 'Invalid token',
    });
    expect(articleProvider.getByIdOrPathname).not.toHaveBeenCalled();
  });

  it('records the decoded referer pathname when referer is valid', async () => {
    const { controller, metaProvider } = createController();

    const result = await controller.addViewer(true, false, {
      headers: {
        referer: 'https://blog.example.com/post/test%20article',
      },
      get: jest.fn().mockReturnValue('blog.example.com'),
    } as any);

    expect(metaProvider.addViewer).toHaveBeenCalledWith(true, '/post/test article', false);
    expect(result).toEqual({
      statusCode: 200,
      data: { total: 1 },
    });
  });

  it('caches public icon responses to reduce repeated provider queries', async () => {
    const { controller, iconProvider, cacheProvider } = createController();
    const res = createRes();

    const first = await controller.getAllIcons(res as any);
    const second = await controller.getAllIcons(res as any);

    expect(first).toEqual({
      statusCode: 200,
      data: [
        {
          name: 'github',
          createdAt: '2026-04-08T00:00:00.000Z',
          updatedAt: '2026-04-10T00:00:00.000Z',
        },
      ],
    });
    expect(second).toEqual(first);
    expect(iconProvider.getAllIcons).toHaveBeenCalledTimes(1);
    expect(cacheProvider.set).toHaveBeenCalledWith(
      'public:icon:all',
      [
        {
          name: 'github',
          createdAt: '2026-04-08T00:00:00.000Z',
          updatedAt: '2026-04-10T00:00:00.000Z',
        },
      ],
      300,
    );
    expect(res.headers.get('Last-Modified')).toBe('Fri, 10 Apr 2026 00:00:00 GMT');
  });

  it('caches public site stats to keep sidebar fragments edge-friendly', async () => {
    const {
      controller,
      articleProvider,
      categoryProvider,
      tagProvider,
      metaProvider,
      cacheProvider,
    } = createController();

    (metaProvider as any).getAll = jest.fn().mockResolvedValue({
      updatedAt: '2026-04-11T00:00:00.000Z',
      about: { updatedAt: '2026-04-10T00:00:00.000Z' },
    });
    const res = {
      headers: new Map<string, string>(),
      setHeader(key: string, value: string) {
        this.headers.set(key, value);
      },
    };

    const first = await controller.getSiteStats(res as any);
    const second = await controller.getSiteStats(res as any);

    expect(first).toEqual({
      statusCode: 200,
      data: {
        postNum: 12,
        categoryNum: 2,
        tagNum: 3,
        totalWordCount: 2048,
      },
    });
    expect(second).toEqual(first);
    expect(articleProvider.getTotalNum).toHaveBeenCalledTimes(1);
    expect(categoryProvider.getAllCategories).toHaveBeenCalledTimes(1);
    expect(tagProvider.getAllTags).toHaveBeenCalledTimes(1);
    expect(metaProvider.getTotalWords).toHaveBeenCalledTimes(1);
    expect(metaProvider.getAll).toHaveBeenCalledTimes(1);
    expect(cacheProvider.set).toHaveBeenCalledWith(
      'public:site-stats',
      {
        __lastModified: '2026-04-11T00:00:00.000Z',
        data: {
          postNum: 12,
          categoryNum: 2,
          tagNum: 3,
          totalWordCount: 2048,
        },
      },
      300,
    );
    expect(res.headers.get('Last-Modified')).toBe('Sat, 11 Apr 2026 00:00:00 GMT');
  });

  it('unwraps cached site stats envelopes without leaking cache metadata fields', async () => {
    const {
      controller,
      articleProvider,
      categoryProvider,
      tagProvider,
      metaProvider,
      cacheProvider,
    } = createController();
    const res = createRes();

    await cacheProvider.set(
      'public:site-stats',
      {
        __lastModified: '2026-04-10T00:00:00.000Z',
        data: {
          postNum: 12,
          categoryNum: 2,
          tagNum: 3,
          totalWordCount: 2048,
        },
      },
      300,
    );

    const result = await controller.getSiteStats(res as any);

    expect(result).toEqual({
      statusCode: 200,
      data: {
        postNum: 12,
        categoryNum: 2,
        tagNum: 3,
        totalWordCount: 2048,
      },
    });
    expect((result.data as any).__lastModified).toBeUndefined();
    expect(articleProvider.getTotalNum).not.toHaveBeenCalled();
    expect(categoryProvider.getAllCategories).not.toHaveBeenCalled();
    expect(tagProvider.getAllTags).not.toHaveBeenCalled();
    expect(metaProvider.getTotalWords).not.toHaveBeenCalled();
    expect(res.headers.get('Last-Modified')).toBe('Fri, 10 Apr 2026 00:00:00 GMT');
  });

  it('sets Last-Modified for custom page listings so stable pages can revalidate cleanly', async () => {
    const { controller, customPageProvider } = createController();
    const res = createRes();

    const result = await controller.getAll(res as any);

    expect(result).toEqual({
      statusCode: 200,
      data: [
        {
          path: '/c/edge',
          title: 'Edge Page',
          createdAt: '2026-04-09T00:00:00.000Z',
          updatedAt: '2026-04-11T00:00:00.000Z',
        },
      ],
    });
    expect(customPageProvider.getAll).toHaveBeenCalledTimes(1);
    expect(res.headers.get('Last-Modified')).toBe('Sat, 11 Apr 2026 00:00:00 GMT');
  });

  it('sets Last-Modified for individual custom pages and keeps encoded html payloads', async () => {
    const { controller, customPageProvider } = createController();
    const res = createRes();

    const result = await controller.getOneByPath('/c/edge', res as any);

    expect(result).toEqual({
      statusCode: 200,
      data: {
        path: '/c/edge',
        title: 'Edge Page',
        html: 'PHA+RWRnZTwvcD4=',
        createdAt: '2026-04-09T00:00:00.000Z',
        updatedAt: '2026-04-11T00:00:00.000Z',
      },
    });
    expect(customPageProvider.getCustomPageByPath).toHaveBeenCalledWith('/c/edge');
    expect(res.headers.get('Last-Modified')).toBe('Sat, 11 Apr 2026 00:00:00 GMT');
  });

  it('normalizes custom page cache keys so equivalent path variants do not create duplicate entries', async () => {
    const { controller, cacheProvider } = createController();
    const res = createRes();

    await controller.getOneByPath('edge', res as any);

    expect(cacheProvider.set).toHaveBeenCalledWith(
      'public:customPage:/edge',
      expect.objectContaining({
        path: '/c/edge',
      }),
      300,
    );
  });

  it('sets Last-Modified for public meta payloads even when served from cache', async () => {
    const { controller, cacheProvider } = createController();
    const res = createRes();

    const first = await controller.getBuildMeta(res as any);
    const second = await controller.getBuildMeta(res as any);

    expect(first.statusCode).toBe(200);
    expect(first.data.meta.updatedAt).toBe('2026-04-11T00:00:00.000Z');
    expect(second).toEqual(first);
    expect(cacheProvider.set).toHaveBeenCalledWith(
      'public:meta',
      expect.objectContaining({
        meta: expect.objectContaining({
          updatedAt: '2026-04-11T00:00:00.000Z',
        }),
      }),
      30,
    );
    expect(res.headers.get('Last-Modified')).toBe('Sat, 11 Apr 2026 00:00:00 GMT');
  });

  it('sets Last-Modified for public site-info without exposing cache metadata fields', async () => {
    const { controller, metaProvider } = createController();
    const res = createRes();

    const result = await controller.getBasicSiteInfo(res as any);

    expect(result).toEqual({
      statusCode: 200,
      data: {
        siteName: 'VanBlog',
        siteDesc: 'desc',
        siteLogo: '/logo.png',
        favicon: '/favicon.ico',
        adminLogo: '/admin-custom-logo.png',
        adminFavicon: '/admin-custom-favicon.png',
        adminTheme: defaultAdminThemeSetting,
        beianNumber: 'ICP',
        beianUrl: 'https://example.com',
        gaBeianNumber: '',
        gaBeianUrl: '',
        gaBeianLogoUrl: '',
        since: '2024',
        baseUrl: 'https://blog.example.com',
      },
    });
    expect(metaProvider.getAll).toHaveBeenCalledTimes(1);
    expect(res.headers.get('Last-Modified')).toBe('Sat, 11 Apr 2026 00:00:00 GMT');
    expect((result.data as any).__lastModified).toBeUndefined();
  });

  it('caches public site-info envelopes so repeated sidebar reads do not re-query meta', async () => {
    const { controller, metaProvider, cacheProvider } = createController();
    const res = createRes();

    const first = await controller.getBasicSiteInfo(res as any);
    const second = await controller.getBasicSiteInfo(res as any);

    expect(first).toEqual({
      statusCode: 200,
      data: {
        siteName: 'VanBlog',
        siteDesc: 'desc',
        siteLogo: '/logo.png',
        favicon: '/favicon.ico',
        adminLogo: '/admin-custom-logo.png',
        adminFavicon: '/admin-custom-favicon.png',
        adminTheme: defaultAdminThemeSetting,
        beianNumber: 'ICP',
        beianUrl: 'https://example.com',
        gaBeianNumber: '',
        gaBeianUrl: '',
        gaBeianLogoUrl: '',
        since: '2024',
        baseUrl: 'https://blog.example.com',
      },
    });
    expect(second).toEqual(first);
    expect(metaProvider.getAll).toHaveBeenCalledTimes(1);
    expect(cacheProvider.set).toHaveBeenCalledWith(
      'public:site-info',
      {
        __lastModified: '2026-04-11T00:00:00.000Z',
        data: {
          siteName: 'VanBlog',
          siteDesc: 'desc',
          siteLogo: '/logo.png',
          favicon: '/favicon.ico',
          adminLogo: '/admin-custom-logo.png',
          adminFavicon: '/admin-custom-favicon.png',
          adminTheme: defaultAdminThemeSetting,
          beianNumber: 'ICP',
          beianUrl: 'https://example.com',
          gaBeianNumber: '',
          gaBeianUrl: '',
          gaBeianLogoUrl: '',
          since: '2024',
          baseUrl: 'https://blog.example.com',
        },
      },
      300,
    );
    expect(res.headers.get('Last-Modified')).toBe('Sat, 11 Apr 2026 00:00:00 GMT');
    expect((second.data as any).__lastModified).toBeUndefined();
  });

  it('sets Last-Modified for global viewer fragments so they can revalidate instead of hard-miss', async () => {
    const { controller, metaProvider } = createController();
    const res = createRes();

    const result = await controller.getViewer(res as any);

    expect(result).toEqual({
      statusCode: 200,
      data: { visited: 0, viewer: 0 },
    });
    expect(metaProvider.getViewer).toHaveBeenCalledTimes(1);
    expect(metaProvider.getAll).toHaveBeenCalledTimes(1);
    expect(res.headers.get('Last-Modified')).toBe('Sat, 11 Apr 2026 00:00:00 GMT');
  });

  it('sets Last-Modified for article viewer fragments from the latest visit timestamp', async () => {
    const { controller, visitProvider } = createController();
    const res = createRes();
    visitProvider.getByArticleId.mockResolvedValue({
      viewer: 21,
      visited: 13,
      lastVisitedTime: '2026-04-10T00:00:00.000Z',
      createdAt: '2026-04-08T00:00:00.000Z',
    });

    const result = await controller.getViewerByArticleIdOrPathname('edge-cache', res as any);

    expect(result).toEqual({
      statusCode: 200,
      data: {
        viewer: 21,
        visited: 13,
        lastVisitedTime: '2026-04-10T00:00:00.000Z',
        createdAt: '2026-04-08T00:00:00.000Z',
      },
    });
    expect(res.headers.get('Last-Modified')).toBe('Fri, 10 Apr 2026 00:00:00 GMT');
  });

  it('sets Last-Modified for tag article expansion payloads and strips dynamic counters', async () => {
    const { controller, tagProvider } = createController();
    const articleProvider = (controller as any).articleProvider;
    articleProvider.toPublic = jest.fn((articles: any[]) => articles);
    const res = createRes();

    const result = await controller.getArticlesByTagName('Cloudflare', res as any);

    expect(result).toEqual({
      statusCode: 200,
      data: [
        {
          id: 6,
          title: 'Tagged Article',
          pathname: 'tagged-article',
          createdAt: '2026-04-09T00:00:00.000Z',
          updatedAt: '2026-04-11T00:00:00.000Z',
        },
      ],
    });
    expect(tagProvider.getArticlesByTag).toHaveBeenCalledWith('Cloudflare', false);
    expect(res.headers.get('Last-Modified')).toBe('Sat, 11 Apr 2026 00:00:00 GMT');
  });

  it('sets Last-Modified for timeline summary maps so year buckets can revalidate cleanly', async () => {
    const { controller, articleProvider } = createController();
    const res = createRes();

    const result = await controller.getTimeLineInfo(res as any);

    expect(result).toEqual({
      statusCode: 200,
      data: {
        '2026': [
          {
            id: 9,
            title: 'Timeline Article',
            pathname: 'timeline-article',
            createdAt: '2026-04-08T00:00:00.000Z',
            updatedAt: '2026-04-10T00:00:00.000Z',
          },
        ],
      },
    });
    expect(articleProvider.getTimeLineInfo).toHaveBeenCalledTimes(1);
    expect(res.headers.get('Last-Modified')).toBe('Fri, 10 Apr 2026 00:00:00 GMT');
  });

  it('sets Last-Modified for timeline summary fragments from the newest visible article timestamp', async () => {
    const { controller, articleProvider } = createController();
    const res = createRes();

    const result = await controller.getTimeLineSummary(res as any);

    expect(result).toEqual({
      statusCode: 200,
      data: [{ year: '2026', articleCount: 1, updatedAt: '2026-04-10T00:00:00.000Z' }],
    });
    expect(articleProvider.getTimeLineSummaryPayload).toHaveBeenCalledTimes(1);
    expect(articleProvider.getTimeLineSummary).not.toHaveBeenCalled();
    expect(articleProvider.getAll).not.toHaveBeenCalled();
    expect(res.headers.get('Last-Modified')).toBe('Fri, 10 Apr 2026 00:00:00 GMT');
  });

  it('reuses the cached timeline summary envelope and validator', async () => {
    const { controller, articleProvider } = createController();
    const firstRes = createRes();
    const secondRes = createRes();

    const first = await controller.getTimeLineSummary(firstRes as any);
    const second = await controller.getTimeLineSummary(secondRes as any);

    expect(first).toEqual({
      statusCode: 200,
      data: [{ year: '2026', articleCount: 1, updatedAt: '2026-04-10T00:00:00.000Z' }],
    });
    expect(second).toEqual(first);
    expect(articleProvider.getTimeLineSummaryPayload).toHaveBeenCalledTimes(1);
    expect(articleProvider.getAll).not.toHaveBeenCalled();
    expect(firstRes.headers.get('Last-Modified')).toBe('Fri, 10 Apr 2026 00:00:00 GMT');
    expect(secondRes.headers.get('Last-Modified')).toBe('Fri, 10 Apr 2026 00:00:00 GMT');
  });

  it('returns an empty timeline summary without a synthetic validator', async () => {
    const { controller, articleProvider } = createController();
    articleProvider.getTimeLineSummaryPayload.mockResolvedValue({
      summary: [],
      latestTimestamp: null,
    });
    const res = createRes();

    await expect(controller.getTimeLineSummary(res as any)).resolves.toEqual({
      statusCode: 200,
      data: [],
    });
    expect(res.headers.has('Last-Modified')).toBe(false);
    expect(articleProvider.getAll).not.toHaveBeenCalled();
  });

  it('reloads the timeline summary after its cache key is invalidated', async () => {
    const { controller, articleProvider, cacheProvider } = createController();
    const firstRes = createRes();
    const secondRes = createRes();

    await controller.getTimeLineSummary(firstRes as any);
    await cacheProvider.del('public:timeline:summary');
    articleProvider.getTimeLineSummaryPayload.mockResolvedValue({
      summary: [{ year: '2027', articleCount: 2 }],
      latestTimestamp: '2026-04-12T00:00:00.000Z',
    });
    const second = await controller.getTimeLineSummary(secondRes as any);

    expect(second).toEqual({
      statusCode: 200,
      data: [{ year: '2027', articleCount: 2 }],
    });
    expect(articleProvider.getTimeLineSummaryPayload).toHaveBeenCalledTimes(2);
    expect(secondRes.headers.get('Last-Modified')).toBe('Sun, 12 Apr 2026 00:00:00 GMT');
  });

  it('sets Last-Modified for category index payloads from the newest article they expose', async () => {
    const { controller, categoryProvider } = createController();
    const res = createRes();

    const result = await controller.getArticlesByCategory(res as any);

    expect(result).toEqual({
      statusCode: 200,
      data: {
        Architecture: [
          {
            id: 8,
            title: 'Category Article',
            pathname: 'category-article',
            createdAt: '2026-04-08T00:00:00.000Z',
            updatedAt: '2026-04-11T00:00:00.000Z',
          },
        ],
      },
    });
    expect(categoryProvider.getCategoriesWithArticlePayload).toHaveBeenCalledWith(false);
    expect(res.headers.get('Last-Modified')).toBe('Sat, 11 Apr 2026 00:00:00 GMT');
  });

  it('reuses the cached complete category payload and validator', async () => {
    const { controller, categoryProvider } = createController();
    const res = createRes();

    const first = await controller.getArticlesByCategory(res as any);
    const second = await controller.getArticlesByCategory(res as any);

    expect(second).toEqual(first);
    expect(categoryProvider.getCategoriesWithArticlePayload).toHaveBeenCalledTimes(1);
    expect(res.headers.get('Last-Modified')).toBe('Sat, 11 Apr 2026 00:00:00 GMT');
  });

  it('sets Last-Modified for category summary fragments from the newest category timestamp', async () => {
    const { controller, categoryProvider } = createController();
    const res = createRes();
    categoryProvider.getAllCategories.mockResolvedValue([
      {
        name: 'Architecture',
        createdAt: '2026-04-09T00:00:00.000Z',
        updatedAt: '2026-04-11T00:00:00.000Z',
      },
      {
        name: 'Caching',
        createdAt: '2026-04-08T00:00:00.000Z',
        updatedAt: '2026-04-10T00:00:00.000Z',
      },
    ]);

    const result = await controller.getCategorySummary(res as any);

    expect(result).toEqual({
      statusCode: 200,
      data: [{ name: 'Architecture', articleCount: 1, updatedAt: '2026-04-11T00:00:00.000Z' }],
    });
    expect(categoryProvider.getCategorySummaries).toHaveBeenCalledWith(false);
    expect(categoryProvider.getAllCategories).toHaveBeenCalledWith(true);
    expect(res.headers.get('Last-Modified')).toBe('Sat, 11 Apr 2026 00:00:00 GMT');
  });

  it('reuses cached category summary payloads while preserving Last-Modified for revalidation', async () => {
    const { controller, categoryProvider } = createController();
    const res = createRes();
    categoryProvider.getAllCategories.mockResolvedValue([
      {
        name: 'Architecture',
        createdAt: '2026-04-09T00:00:00.000Z',
        updatedAt: '2026-04-11T00:00:00.000Z',
      },
      {
        name: 'Caching',
        createdAt: '2026-04-08T00:00:00.000Z',
        updatedAt: '2026-04-10T00:00:00.000Z',
      },
    ]);

    const first = await controller.getCategorySummary(res as any);
    const second = await controller.getCategorySummary(res as any);

    expect(first).toEqual({
      statusCode: 200,
      data: [{ name: 'Architecture', articleCount: 1, updatedAt: '2026-04-11T00:00:00.000Z' }],
    });
    expect(second).toEqual(first);
    expect(categoryProvider.getCategorySummaries).toHaveBeenCalledTimes(1);
    expect(categoryProvider.getAllCategories).toHaveBeenCalledTimes(2);
    expect(res.headers.get('Last-Modified')).toBe('Sat, 11 Apr 2026 00:00:00 GMT');
  });

  it('sets Last-Modified for public music setting fragments', async () => {
    const { controller, settingProvider } = createController();
    const res = createRes();

    const result = await controller.getMusicSetting(res as any);

    expect(result).toEqual({
      statusCode: 200,
      data: {
        autoPlay: false,
        listFolded: true,
      },
    });
    expect(settingProvider.getMusicSettingRecord).toHaveBeenCalledTimes(1);
    expect(res.headers.get('Last-Modified')).toBe('Fri, 10 Apr 2026 00:00:00 GMT');
  });

  it('sets Last-Modified for public music lists so static media fragments revalidate cleanly', async () => {
    const { controller, staticProvider } = createController();
    const res = createRes();

    const result = await controller.getMusicList(res as any);

    expect(result).toEqual({
      statusCode: 200,
      data: [
        {
          title: 'Lofi',
          url: '/music/lofi.mp3',
          createdAt: '2026-04-08T00:00:00.000Z',
          updatedAt: '2026-04-10T00:00:00.000Z',
        },
      ],
    });
    expect(staticProvider.getAll).toHaveBeenCalledWith('music', 'public');
    expect(res.headers.get('Last-Modified')).toBe('Fri, 10 Apr 2026 00:00:00 GMT');
  });

  it('sets Last-Modified for individual public icons', async () => {
    const { controller, iconProvider } = createController();
    const res = createRes();

    const result = await controller.getIconByName('github', res as any);

    expect(result).toEqual({
      statusCode: 200,
      data: {
        name: 'github',
        createdAt: '2026-04-08T00:00:00.000Z',
        updatedAt: '2026-04-10T00:00:00.000Z',
      },
    });
    expect(iconProvider.getIconByName).toHaveBeenCalledWith('github');
    expect(res.headers.get('Last-Modified')).toBe('Fri, 10 Apr 2026 00:00:00 GMT');
  });

  it('sets Last-Modified for hot tag fragments so tag overviews stay edge-revalidatable', async () => {
    const { controller, tagProvider } = createController();
    const res = {
      headers: new Map<string, string>(),
      setHeader(key: string, value: string) {
        this.headers.set(key, value);
      },
    };

    const result = await controller.getHotTags('20', res as any);

    expect(result).toEqual({
      statusCode: 200,
      data: [
        { name: 'Cloudflare', articleCount: 6, updatedAt: '2026-04-10T00:00:00.000Z' },
        { name: 'Caching', articleCount: 4, updatedAt: '2026-04-11T00:00:00.000Z' },
      ],
    });
    expect(tagProvider.getHotTags).toHaveBeenCalledWith(20);
    expect(res.headers.get('Last-Modified')).toBe('Sat, 11 Apr 2026 00:00:00 GMT');
  });

  it('sets Last-Modified for paginated tag fragments and keeps them cacheable', async () => {
    const { controller, tagProvider } = createController();
    const res = {
      headers: new Map<string, string>(),
      setHeader(key: string, value: string) {
        this.headers.set(key, value);
      },
    };

    const result = await controller.getTagsPaginated(
      '1',
      '50',
      'articleCount',
      'desc',
      '',
      res as any,
    );

    expect(result).toEqual({
      statusCode: 200,
      data: {
        tags: [
          { name: 'Cloudflare', articleCount: 6, updatedAt: '2026-04-10T00:00:00.000Z' },
          { name: 'Caching', articleCount: 4, updatedAt: '2026-04-11T00:00:00.000Z' },
        ],
        total: 2,
        page: 1,
        pageSize: 50,
        totalPages: 1,
      },
    });
    expect(tagProvider.getTagsPaginated).toHaveBeenCalledWith(1, 50, 'articleCount', 'desc', '');
    expect(res.headers.get('Last-Modified')).toBe('Sat, 11 Apr 2026 00:00:00 GMT');
  });

  it('clamps oversized public tag limits and pagination sizes before querying providers', async () => {
    const { controller, tagProvider } = createController();
    const res = createRes();

    await controller.getHotTags('999', res as any);
    await controller.getTagsPaginated('0', '999', 'articleCount', 'desc', '', res as any);

    expect(tagProvider.getHotTags).toHaveBeenCalledWith(50);
    expect(tagProvider.getTagsPaginated).toHaveBeenCalledWith(1, 100, 'articleCount', 'desc', '');
  });

  it('sets Last-Modified for the complete tag listing payload', async () => {
    const { controller, tagProvider } = createController();
    const res = {
      headers: new Map<string, string>(),
      setHeader(key: string, value: string) {
        this.headers.set(key, value);
      },
    };

    const result = await controller.getArticlesByTag(res as any);

    expect(result).toEqual({
      statusCode: 200,
      data: {
        Cloudflare: [
          {
            id: 6,
            title: 'Tagged Article',
            pathname: 'tagged-article',
            createdAt: '2026-04-09T00:00:00.000Z',
            updatedAt: '2026-04-11T00:00:00.000Z',
          },
        ],
        Caching: [],
      },
    });
    expect(tagProvider.getTagsWithArticlePayload).toHaveBeenCalledWith(false);
    expect(res.headers.get('Last-Modified')).toBe('Sat, 11 Apr 2026 00:00:00 GMT');
  });

  it('reuses the cached complete tag payload and validator', async () => {
    const { controller, tagProvider } = createController();
    const res = createRes();

    const first = await controller.getArticlesByTag(res as any);
    const second = await controller.getArticlesByTag(res as any);

    expect(second).toEqual(first);
    expect(tagProvider.getTagsWithArticlePayload).toHaveBeenCalledTimes(1);
    expect(res.headers.get('Last-Modified')).toBe('Sat, 11 Apr 2026 00:00:00 GMT');
  });

  it('returns article shells without viewer counters to keep HTML stable', async () => {
    const { controller, articleProvider } = createController();
    const res = {
      headers: new Map<string, string>(),
      setHeader(key: string, value: string) {
        this.headers.set(key, value);
      },
    };
    articleProvider.getPublicArticleByIdOrPathname.mockResolvedValue({
      id: 7,
      title: 'Edge Cache',
      pathname: 'edge-cache',
      viewer: 99,
      visited: 66,
      commentCount: 12,
      likeCount: 5,
      updatedAt: '2026-04-11T00:00:00.000Z',
      lastVisitedTime: '2026-01-01T00:00:00.000Z',
    });

    const result = await controller.getArticleByIdOrPathname('edge-cache', res as any);

    expect(result).toEqual({
      statusCode: 200,
      data: {
        article: {
          id: 7,
          title: 'Edge Cache',
          pathname: 'edge-cache',
          updatedAt: '2026-04-11T00:00:00.000Z',
        },
      },
    });
    expect(articleProvider.getPublicArticleByIdOrPathname).toHaveBeenCalledWith(
      'edge-cache',
      'public',
    );
    expect(articleProvider.getByIdOrPathnameWithPreNext).not.toHaveBeenCalled();
    expect(res.headers.get('Last-Modified')).toBe('Sat, 11 Apr 2026 00:00:00 GMT');
  });

  it('keeps pre/next lookups isolated behind the nav fragment endpoint', async () => {
    const { controller, articleProvider } = createController();
    const res = createRes();
    articleProvider.getArticleNavByIdOrPathname.mockResolvedValue({
      pre: {
        id: 6,
        title: 'Older Post',
        pathname: 'older-post',
        updatedAt: '2026-04-10T00:00:00.000Z',
      },
      next: {
        id: 8,
        title: 'Newer Post',
        pathname: 'newer-post',
        updatedAt: '2026-04-11T00:00:00.000Z',
      },
    });

    const result = await controller.getArticleNavByIdOrPathname('edge-cache', res as any);

    expect(result).toEqual({
      statusCode: 200,
      data: {
        pre: {
          id: 6,
          title: 'Older Post',
          pathname: 'older-post',
          updatedAt: '2026-04-10T00:00:00.000Z',
        },
        next: {
          id: 8,
          title: 'Newer Post',
          pathname: 'newer-post',
          updatedAt: '2026-04-11T00:00:00.000Z',
        },
      },
    });
    expect(articleProvider.getArticleNavByIdOrPathname).toHaveBeenCalledWith(
      'edge-cache',
      'public',
    );
    expect(articleProvider.getPublicArticleByIdOrPathname).not.toHaveBeenCalled();
    expect(articleProvider.getByIdOrPathnameWithPreNext).not.toHaveBeenCalled();
    expect(res.headers.get('Last-Modified')).toBe('Sat, 11 Apr 2026 00:00:00 GMT');
  });

  it('caches engagement payloads behind a dedicated public fragment endpoint', async () => {
    const { controller, cacheProvider, commentProvider } = createController();
    const articleProvider = (controller as any).articleProvider;
    const visitProvider = (controller as any).visitProvider;
    const res = createRes();
    articleProvider.getPublicArticleByIdOrPathname = jest.fn().mockResolvedValue({
      id: 7,
      pathname: 'edge-cache',
      updatedAt: '2026-04-10T00:00:00.000Z',
    });
    visitProvider.getByArticleId = jest.fn().mockResolvedValue({
      viewer: 12,
      visited: 8,
      lastVisitedTime: '2026-04-11T00:00:00.000Z',
    });

    const first = await controller.getArticleEngagement('edge-cache', res as any);
    const second = await controller.getArticleEngagement('edge-cache', res as any);

    expect(first).toEqual({
      statusCode: 200,
      data: {
        viewer: 12,
        visited: 8,
        commentCount: 6,
      },
    });
    expect(second).toEqual(first);
    expect(commentProvider.countForArticle).toHaveBeenCalledWith(7);
    expect(cacheProvider.set).toHaveBeenCalledWith(
      'public:article:engagement:edge-cache',
      {
        __lastModified: '2026-04-11T00:00:00.000Z',
        data: {
          viewer: 12,
          visited: 8,
          commentCount: 6,
        },
      },
      60,
    );
    expect(articleProvider.getPublicArticleByIdOrPathname).toHaveBeenCalledTimes(1);
    expect(visitProvider.getByArticleId).toHaveBeenCalledTimes(1);
    expect(commentProvider.countForArticle).toHaveBeenCalledTimes(1);
    expect(res.headers.get('Last-Modified')).toBe('Sat, 11 Apr 2026 00:00:00 GMT');
  });

  it('unwraps cached engagement envelopes without leaking cache metadata to clients', async () => {
    const { controller, cacheProvider, commentProvider } = createController();
    const articleProvider = (controller as any).articleProvider;
    const visitProvider = (controller as any).visitProvider;
    const res = createRes();

    await cacheProvider.set(
      'public:article:engagement:edge-cache',
      {
        __lastModified: '2026-04-11T00:00:00.000Z',
        data: {
          viewer: 12,
          visited: 8,
          commentCount: 6,
        },
      },
      60,
    );

    const result = await controller.getArticleEngagement('edge-cache', res as any);

    expect(result).toEqual({
      statusCode: 200,
      data: {
        viewer: 12,
        visited: 8,
        commentCount: 6,
      },
    });
    expect((result.data as any).__lastModified).toBeUndefined();
    expect(articleProvider.getPublicArticleByIdOrPathname).not.toHaveBeenCalled();
    expect(visitProvider.getByArticleId).not.toHaveBeenCalled();
    expect(commentProvider.countForArticle).not.toHaveBeenCalled();
    expect(res.headers.get('Last-Modified')).toBe('Sat, 11 Apr 2026 00:00:00 GMT');
  });

  it('derives fragment validators from the newest timestamp even when sources mix Date objects and strings', async () => {
    const { controller, commentProvider, cacheProvider } = createController();
    const articleProvider = (controller as any).articleProvider;
    const res = createRes();
    articleProvider.getPublicArticleByIdOrPathname = jest.fn().mockResolvedValue({
      id: 7,
      pathname: 'edge-cache',
      updatedAt: new Date('2026-04-09T00:00:00.000Z'),
      createdAt: '2026-04-08T00:00:00.000Z',
    });
    articleProvider.getRelatedPublicArticles = jest.fn().mockResolvedValue([
      {
        id: 2,
        title: 'related',
        updatedAt: new Date('2026-04-10T00:00:00.000Z'),
      },
    ]);
    articleProvider.getLatestPublicArticles = jest.fn().mockResolvedValue([
      {
        id: 3,
        title: 'latest',
        updatedAt: '2026-04-12T00:00:00.000Z',
      },
    ]);
    articleProvider.getHotPublicArticles = jest.fn().mockResolvedValue([
      {
        id: 4,
        title: 'hot',
        updatedAt: new Date('2026-04-11T00:00:00.000Z'),
      },
    ]);

    const result = await controller.getArticleFragments('edge-cache', '4', res as any);

    expect(result).toEqual({
      statusCode: 200,
      data: {
        commentCount: 6,
        related: [{ id: 2, title: 'related', updatedAt: new Date('2026-04-10T00:00:00.000Z') }],
        latest: [{ id: 3, title: 'latest', updatedAt: '2026-04-12T00:00:00.000Z' }],
        hot: [{ id: 4, title: 'hot', updatedAt: new Date('2026-04-11T00:00:00.000Z') }],
      },
    });
    expect(cacheProvider.set).toHaveBeenCalledWith(
      'public:article:fragments:edge-cache:4',
      {
        __lastModified: '2026-04-12T00:00:00.000Z',
        data: {
          commentCount: 6,
          related: [{ id: 2, title: 'related', updatedAt: new Date('2026-04-10T00:00:00.000Z') }],
          latest: [{ id: 3, title: 'latest', updatedAt: '2026-04-12T00:00:00.000Z' }],
          hot: [{ id: 4, title: 'hot', updatedAt: new Date('2026-04-11T00:00:00.000Z') }],
        },
      },
      120,
    );
    expect(commentProvider.countForArticle).toHaveBeenCalledWith(7);
    expect(articleProvider.getPublicArticleByIdOrPathname).toHaveBeenCalledTimes(1);
    expect(articleProvider.getRelatedPublicArticles).toHaveBeenCalledTimes(1);
    expect(articleProvider.getLatestPublicArticles).toHaveBeenCalledTimes(1);
    expect(articleProvider.getHotPublicArticles).toHaveBeenCalledTimes(1);
    expect(commentProvider.countForArticle).toHaveBeenCalledTimes(1);
    expect(res.headers.get('Last-Modified')).toBe('Sun, 12 Apr 2026 00:00:00 GMT');
  });

  it('unwraps cached fragment envelopes without leaking cache metadata to clients', async () => {
    const { controller, cacheProvider, commentProvider } = createController();
    const articleProvider = (controller as any).articleProvider;
    const res = createRes();
    articleProvider.getPublicArticleByIdOrPathname = jest.fn();
    articleProvider.getRelatedPublicArticles = jest.fn();
    articleProvider.getLatestPublicArticles = jest.fn();
    articleProvider.getHotPublicArticles = jest.fn();

    await cacheProvider.set(
      'public:article:fragments:edge-cache:4',
      {
        __lastModified: '2026-04-12T00:00:00.000Z',
        data: {
          commentCount: 6,
          related: [{ id: 2, title: 'related', updatedAt: '2026-04-10T00:00:00.000Z' }],
          latest: [{ id: 3, title: 'latest', updatedAt: '2026-04-12T00:00:00.000Z' }],
          hot: [{ id: 4, title: 'hot', updatedAt: '2026-04-11T00:00:00.000Z' }],
        },
      },
      120,
    );

    const result = await controller.getArticleFragments('edge-cache', '4', res as any);

    expect(result).toEqual({
      statusCode: 200,
      data: {
        commentCount: 6,
        related: [{ id: 2, title: 'related', updatedAt: '2026-04-10T00:00:00.000Z' }],
        latest: [{ id: 3, title: 'latest', updatedAt: '2026-04-12T00:00:00.000Z' }],
        hot: [{ id: 4, title: 'hot', updatedAt: '2026-04-11T00:00:00.000Z' }],
      },
    });
    expect((result.data as any).__lastModified).toBeUndefined();
    expect(articleProvider.getPublicArticleByIdOrPathname).not.toHaveBeenCalled();
    expect(articleProvider.getRelatedPublicArticles).not.toHaveBeenCalled();
    expect(articleProvider.getLatestPublicArticles).not.toHaveBeenCalled();
    expect(articleProvider.getHotPublicArticles).not.toHaveBeenCalled();
    expect(commentProvider.countForArticle).not.toHaveBeenCalled();
    expect(res.headers.get('Last-Modified')).toBe('Sun, 12 Apr 2026 00:00:00 GMT');
  });

  it('returns article lists as stable shells without viewer counters', async () => {
    const { controller, articleProvider } = createController();
    const res = createRes();
    articleProvider.getByOption.mockResolvedValue({
      total: 1,
      articles: [
        {
          id: 7,
          title: 'Edge Cache',
          pathname: 'edge-cache',
          viewer: 99,
          visited: 66,
          commentCount: 12,
          likeCount: 5,
          createdAt: '2026-04-09T00:00:00.000Z',
          lastVisitedTime: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-04-11T00:00:00.000Z',
        },
      ],
    });

    const result = await controller.getByOption(
      1 as any,
      5 as any,
      false as any,
      false as any,
      false as any,
      false as any,
      undefined as any,
      undefined as any,
      undefined as any,
      undefined as any,
      res as any,
    );

    expect(result).toEqual({
      statusCode: 200,
      data: {
        total: 1,
        articles: [
          {
            id: 7,
            title: 'Edge Cache',
            pathname: 'edge-cache',
            createdAt: '2026-04-09T00:00:00.000Z',
            updatedAt: '2026-04-11T00:00:00.000Z',
          },
        ],
      },
    });
    expect(res.headers.get('Last-Modified')).toBe('Sat, 11 Apr 2026 00:00:00 GMT');
  });

  it('preserves the full category name while parsing a list of tags', async () => {
    const { controller, articleProvider } = createController();
    articleProvider.getByOption.mockResolvedValue({ total: 0, articles: [] });
    await controller.getByOption(1, 20, true, false, false, false, 'AI, ML', 'JS, TS');
    expect(articleProvider.getByOption.mock.calls[0][0]).toMatchObject({
      category: 'AI, ML',
      tags: 'JS,TS',
    });
  });

  it('caps oversized public article page sizes before querying the article provider', async () => {
    const { controller, articleProvider } = createController();
    const res = createRes();
    articleProvider.getByOption.mockResolvedValue({
      total: 0,
      articles: [],
    });

    await controller.getByOption(
      '0' as any,
      '999' as any,
      false as any,
      false as any,
      false as any,
      false as any,
      undefined as any,
      undefined as any,
      undefined as any,
      undefined as any,
      res as any,
    );

    expect(articleProvider.getByOption).toHaveBeenCalledWith(
      expect.objectContaining({
        page: 1,
        pageSize: 100,
      }),
      true,
      {},
    );
  });

  it('parses string query flags strictly and never enables substring matching for public lists', async () => {
    const { controller, articleProvider } = createController();
    const res = createRes();
    articleProvider.getByOption.mockResolvedValue({
      total: 0,
      articles: [],
    });

    await controller.getByOption(
      '1' as any,
      '5' as any,
      'false' as any,
      'false' as any,
      'true' as any,
      'false' as any,
      'Arch' as any,
      'Go' as any,
      undefined as any,
      undefined as any,
      res as any,
    );

    expect(articleProvider.getByOption).toHaveBeenCalledWith(
      expect.objectContaining({
        category: 'Arch',
        tags: 'Go',
        toListView: false,
        withPreviewContent: false,
        withWordCount: false,
        regMatch: false,
      }),
      true,
      {},
    );
  });

  it('returns category expansion payloads as stable shells without viewer counters', async () => {
    const { controller, articleProvider } = createController();
    const res = {
      headers: new Map<string, string>(),
      setHeader(key: string, value: string) {
        this.headers.set(key, value);
      },
    };
    articleProvider.getByOption.mockResolvedValue({
      total: 1,
      articles: [
        {
          id: 8,
          title: 'Category Article',
          pathname: 'category-article',
          viewer: 22,
          visited: 11,
          commentCount: 3,
          likeCount: 2,
          lastVisitedTime: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-04-11T00:00:00.000Z',
        },
      ],
    });

    const result = await controller.getArticlesByCategoryName('Architecture', res as any);

    expect(articleProvider.getByOption).toHaveBeenCalledWith(
      expect.objectContaining({
        category: 'Architecture',
        pageSize: -1,
        regMatch: false,
        toListView: true,
      }),
      true,
    );
    expect(result).toEqual({
      statusCode: 200,
      data: [
        {
          id: 8,
          title: 'Category Article',
          pathname: 'category-article',
          updatedAt: '2026-04-11T00:00:00.000Z',
        },
      ],
    });
    expect(res.headers.get('Last-Modified')).toBe('Sat, 11 Apr 2026 00:00:00 GMT');
  });

  it('never exposes article bodies or passwords from public category expansion', async () => {
    const { controller, articleProvider } = createController();
    const res = createRes();
    articleProvider.getByOption.mockResolvedValue({
      total: 1,
      articles: [
        {
          id: 11,
          title: 'Locked Article',
          content: 'secret body',
          password: 'pw-1',
          private: true,
          updatedAt: '2026-04-11T00:00:00.000Z',
        },
      ],
    });

    const result = await controller.getArticlesByCategoryName('Locked', res as any);

    expect(result.data[0]).not.toHaveProperty('content');
    expect(result.data[0]).not.toHaveProperty('password');
    expect(JSON.stringify(result)).not.toContain('secret body');
  });

  it('returns timeline expansion payloads as stable shells without viewer counters', async () => {
    const { controller, articleProvider } = createController();
    const res = {
      headers: new Map<string, string>(),
      setHeader(key: string, value: string) {
        this.headers.set(key, value);
      },
    };
    articleProvider.getTimeLineArticlesByYear.mockResolvedValue([
      {
        id: 9,
        title: 'Timeline Article',
        pathname: 'timeline-article',
        viewer: 18,
        visited: 9,
        commentCount: 4,
        likeCount: 1,
        lastVisitedTime: '2026-01-02T00:00:00.000Z',
        updatedAt: '2026-04-10T00:00:00.000Z',
      },
    ]);

    const result = await controller.getTimeLineArticlesByYear('2026', res as any);

    expect(result).toEqual({
      statusCode: 200,
      data: [
        {
          id: 9,
          title: 'Timeline Article',
          pathname: 'timeline-article',
          updatedAt: '2026-04-10T00:00:00.000Z',
        },
      ],
    });
    expect(res.headers.get('Last-Modified')).toBe('Fri, 10 Apr 2026 00:00:00 GMT');
  });

  it('caches post fragment payloads to keep dynamic blocks out of HTML', async () => {
    const { controller, commentProvider, cacheProvider } = createController();
    const articleProvider = (controller as any).articleProvider;
    const res = createRes();
    articleProvider.getPublicArticleByIdOrPathname = jest.fn().mockResolvedValue({
      id: 7,
      pathname: 'edge-cache',
      tags: ['Cloudflare'],
      category: 'Architecture',
      updatedAt: '2026-04-09T00:00:00.000Z',
    });
    articleProvider.getRelatedPublicArticles = jest.fn().mockResolvedValue([
      {
        id: 2,
        title: 'related',
        viewer: 10,
        visited: 8,
        commentCount: 5,
        likeCount: 1,
        lastVisitedTime: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-04-10T00:00:00.000Z',
      },
    ]);
    articleProvider.getLatestPublicArticles = jest.fn().mockResolvedValue([
      {
        id: 3,
        title: 'latest',
        viewer: 7,
        visited: 6,
        commentCount: 4,
        likeCount: 2,
        lastVisitedTime: '2026-01-02T00:00:00.000Z',
        updatedAt: '2026-04-12T00:00:00.000Z',
      },
    ]);
    articleProvider.getHotPublicArticles = jest.fn().mockResolvedValue([
      {
        id: 4,
        title: 'hot',
        viewer: 5,
        visited: 4,
        commentCount: 3,
        likeCount: 1,
        lastVisitedTime: '2026-01-03T00:00:00.000Z',
        updatedAt: '2026-04-11T00:00:00.000Z',
      },
    ]);

    const first = await controller.getArticleFragments('edge-cache', '4', res as any);
    const second = await controller.getArticleFragments('edge-cache', '4', res as any);

    expect(first).toEqual({
      statusCode: 200,
      data: {
        commentCount: 6,
        related: [{ id: 2, title: 'related', updatedAt: '2026-04-10T00:00:00.000Z' }],
        latest: [{ id: 3, title: 'latest', updatedAt: '2026-04-12T00:00:00.000Z' }],
        hot: [{ id: 4, title: 'hot', updatedAt: '2026-04-11T00:00:00.000Z' }],
      },
    });
    expect(second).toEqual(first);
    expect(commentProvider.countForArticle).toHaveBeenCalledWith(7);
    expect(cacheProvider.set).toHaveBeenCalledWith(
      'public:article:fragments:edge-cache:4',
      {
        __lastModified: '2026-04-12T00:00:00.000Z',
        data: {
          commentCount: 6,
          related: [{ id: 2, title: 'related', updatedAt: '2026-04-10T00:00:00.000Z' }],
          latest: [{ id: 3, title: 'latest', updatedAt: '2026-04-12T00:00:00.000Z' }],
          hot: [{ id: 4, title: 'hot', updatedAt: '2026-04-11T00:00:00.000Z' }],
        },
      },
      120,
    );
    expect(res.headers.get('Last-Modified')).toBe('Sun, 12 Apr 2026 00:00:00 GMT');
  });

  it('normalizes oversized fragment limits so cache keys stay bounded', async () => {
    const { controller, commentProvider, cacheProvider } = createController();
    const articleProvider = (controller as any).articleProvider;
    const res = createRes();
    articleProvider.getPublicArticleByIdOrPathname = jest.fn().mockResolvedValue({
      id: 7,
      pathname: 'edge-cache',
      updatedAt: '2026-04-09T00:00:00.000Z',
    });
    articleProvider.getRelatedPublicArticles = jest.fn().mockResolvedValue([]);
    articleProvider.getLatestPublicArticles = jest.fn().mockResolvedValue([]);
    articleProvider.getHotPublicArticles = jest.fn().mockResolvedValue([]);

    const result = await controller.getArticleFragments('edge-cache', '99', res as any);

    expect(result).toEqual({
      statusCode: 200,
      data: {
        commentCount: 6,
        related: [],
        latest: [],
        hot: [],
      },
    });
    expect(articleProvider.getRelatedPublicArticles).toHaveBeenCalledWith('edge-cache', 8);
    expect(articleProvider.getLatestPublicArticles).toHaveBeenCalledWith(8, 7);
    expect(articleProvider.getHotPublicArticles).toHaveBeenCalledWith(8, 7);
    expect(cacheProvider.set).toHaveBeenCalledWith(
      'public:article:fragments:edge-cache:8',
      {
        __lastModified: '2026-04-09T00:00:00.000Z',
        data: {
          commentCount: 6,
          related: [],
          latest: [],
          hot: [],
        },
      },
      120,
    );
    expect(commentProvider.countForArticle).toHaveBeenCalledWith(7);
    expect(res.headers.get('Last-Modified')).toBe('Thu, 09 Apr 2026 00:00:00 GMT');
  });

  it('delegates public search to SearchIndexProvider with mode and clamped limit when injected', async () => {
    const searchIndexProvider = {
      searchPublic: jest.fn().mockResolvedValue({
        total: 1,
        data: [
          {
            id: 7,
            type: 'article',
            pathname: 'hybrid-search',
            title: 'Hybrid Search',
            snippet: 'pgvector hybrid retrieval',
            snippetSegments: [{ text: 'pgvector', highlight: true }],
            matchType: 'hybrid',
            score: 0.04,
            createdAt: '2026-12-01T00:00:00.000Z',
            updatedAt: '2026-12-02T00:00:00.000Z',
          },
        ],
        mode: 'hybrid',
        semanticEnabled: true,
        pgvectorAvailable: true,
      }),
    };

    const controller = new PublicController(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      undefined,
      undefined,
      undefined,
      searchIndexProvider as any,
    );

    const result = await controller.searchArticle('pgvector', 'hybrid', '999');

    expect(searchIndexProvider.searchPublic).toHaveBeenCalledWith({
      value: 'pgvector',
      mode: 'hybrid',
      limit: 100,
    });
    expect(result).toEqual({
      statusCode: 200,
      data: expect.objectContaining({
        total: 1,
        mode: 'hybrid',
        semanticEnabled: true,
        pgvectorAvailable: true,
      }),
    });
  });

  it('serves /api/public/works with public mask resolution and safe fallback paths', async () => {
    const { compilePublicMask, defaultPublicMaskSetting } = await import('src/utils/publicMask');
    const masker = compilePublicMask({
      ...defaultPublicMaskSetting,
      enabled: true,
      rules: [{ id: 'kw', enabled: true, type: 'keyword', pattern: 'internal' }],
    });
    const articleProvider = {
      getPublicWorks: jest.fn().mockResolvedValue({
        items: [
          {
            id: 91,
            title: 'Public Visualizer',
            pathname: 'internal-visualizer',
            contentFormat: 'html',
            coverImage: '/static/img/internal-cover.png',
            summary: 'Smooth interactive toy',
            category: 'Works',
            categories: ['Works'],
            tags: ['canvas'],
            top: 1,
            createdAt: '2026-12-10T00:00:00.000Z',
            updatedAt: '2026-12-10T00:00:00.000Z',
          },
        ],
        total: 1,
        page: 1,
        pageSize: 18,
      }),
    };
    const publicMaskProvider = {
      getMasker: jest.fn().mockResolvedValue(masker),
      resolvePublicTaxonomyName: jest.fn().mockResolvedValue(null),
      toPublicArticlePath: jest.fn((item: any) =>
        item.pathname && !masker.hasHit(item.pathname) ? item.pathname : String(item.id),
      ),
    };
    const controller = new PublicController(
      articleProvider as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      publicMaskProvider as any,
    );

    const res = await controller.getPublicWorks(1, 18, 'internal-tag', undefined);
    expect(articleProvider.getPublicWorks).toHaveBeenCalledWith(
      expect.objectContaining({
        page: 1,
        pageSize: 18,
        tag: expect.stringMatching(/^vanblog-masked-/),
      }),
    );
    expect(res.data.items[0].coverImage).toBeNull();
    expect(res.data.items[0].path).toBe('91');

    publicMaskProvider.getMasker.mockRejectedValueOnce(new Error('mask unavailable'));
    articleProvider.getPublicWorks.mockClear();
    const failClosedRes = await controller.getPublicWorks(1, 18, undefined, undefined);
    expect(articleProvider.getPublicWorks).not.toHaveBeenCalled();
    expect(failClosedRes.data.items).toEqual([]);
    expect(failClosedRes.data.total).toBe(0);
  });

  describe('rate limiting and strict input validation', () => {
    const createRateLimitGuard = () => {
      const counters = new Map<string, number>();
      const cacheProvider = {
        incrementWithTtl: jest.fn(async (key: string) => {
          const next = (counters.get(key) || 0) + 1;
          counters.set(key, next);
          return next;
        }),
      };
      return {
        guard: new RateLimitGuard(new Reflector(), cacheProvider as any),
        cacheProvider,
      };
    };

    const createGuardContext = (
      handler: (...args: any[]) => any,
      req: Record<string, any>,
    ) => {
      const headers = new Map<string, string>();
      const res = {
        headers,
        setHeader: jest.fn((name: string, value: string) => {
          headers.set(name.toLowerCase(), value);
        }),
      };
      const context = {
        getHandler: () => handler,
        getClass: () => PublicController,
        switchToHttp: () => ({
          getRequest: () => req,
          getResponse: () => res,
        }),
      };
      return { context: context as any, res };
    };

    it('attaches RateLimitGuard and tiered rate-limit metadata to sensitive public endpoints', () => {
      for (const methodName of [
        'verifyAdminToken',
        'getArticleByIdOrPathnameWithAdminToken',
        'searchArticle',
      ] as const) {
        const handler = PublicController.prototype[methodName];
        const guards = Reflect.getMetadata(GUARDS_METADATA, handler);
        expect(guards).toContain(RateLimitGuard);
      }

      expect(
        Reflect.getMetadata(RATE_LIMIT_METADATA_KEY, PublicController.prototype.verifyAdminToken),
      ).toEqual(PUBLIC_VERIFY_ADMIN_TOKEN_RATE_LIMITS);
      expect(
        Reflect.getMetadata(
          RATE_LIMIT_METADATA_KEY,
          PublicController.prototype.getArticleByIdOrPathnameWithAdminToken,
        ),
      ).toEqual(PUBLIC_ARTICLE_ADMIN_RATE_LIMITS);
      expect(
        Reflect.getMetadata(RATE_LIMIT_METADATA_KEY, PublicController.prototype.searchArticle),
      ).toEqual(PUBLIC_SEARCH_RATE_LIMITS);
    });

    it('throttles verify-admin-token and article/:id/admin with 429 and Cache-Control: no-store', async () => {
      const { guard } = createRateLimitGuard();
      const verifyBurstLimit = PUBLIC_VERIFY_ADMIN_TOKEN_RATE_LIMITS[0].limit;
      const req = { socket: { remoteAddress: '203.0.113.50' } };

      for (let i = 0; i < verifyBurstLimit; i++) {
        const { context } = createGuardContext(PublicController.prototype.verifyAdminToken, req);
        await expect(guard.canActivate(context)).resolves.toBe(true);
      }

      const verifyBlocked = createGuardContext(PublicController.prototype.verifyAdminToken, req);
      await expect(guard.canActivate(verifyBlocked.context)).rejects.toMatchObject({
        status: HttpStatus.TOO_MANY_REQUESTS,
      });
      expect(verifyBlocked.res.headers.get('cache-control')).toBe('no-store');

      const articleAdminBurstLimit = PUBLIC_ARTICLE_ADMIN_RATE_LIMITS[0].limit;
      for (let i = 0; i < articleAdminBurstLimit; i++) {
        const { context } = createGuardContext(
          PublicController.prototype.getArticleByIdOrPathnameWithAdminToken,
          req,
        );
        await expect(guard.canActivate(context)).resolves.toBe(true);
      }

      const articleBlocked = createGuardContext(
        PublicController.prototype.getArticleByIdOrPathnameWithAdminToken,
        req,
      );
      await expect(guard.canActivate(articleBlocked.context)).rejects.toMatchObject({
        status: HttpStatus.TOO_MANY_REQUESTS,
      });
      expect(articleBlocked.res.headers.get('cache-control')).toBe('no-store');
    });

    it('applies the stricter semantic search tier to hybrid, auto, and omitted modes while keeping keyword search available', async () => {
      const { guard } = createRateLimitGuard();
      const semanticBurstLimit = PUBLIC_SEARCH_RATE_LIMITS.find(
        (rule) => rule.scope === 'public-search-semantic:burst',
      )!.limit;
      const hybridReq = { socket: { remoteAddress: '203.0.113.51' }, query: { mode: 'hybrid' } };
      const autoReq = { socket: { remoteAddress: '203.0.113.52' }, query: { mode: 'auto' } };
      const omittedReq = { socket: { remoteAddress: '203.0.113.53' }, query: {} };
      const keywordReq = { socket: { remoteAddress: '203.0.113.51' }, query: { mode: 'keyword' } };

      for (const req of [hybridReq, autoReq, omittedReq]) {
        for (let i = 0; i < semanticBurstLimit; i++) {
          const { context } = createGuardContext(PublicController.prototype.searchArticle, req);
          await expect(guard.canActivate(context)).resolves.toBe(true);
        }
        const blocked = createGuardContext(PublicController.prototype.searchArticle, req);
        await expect(guard.canActivate(blocked.context)).rejects.toMatchObject({
          status: HttpStatus.TOO_MANY_REQUESTS,
        });
        expect(blocked.res.headers.get('cache-control')).toBe('no-store');
      }

      const keywordAllowed = createGuardContext(
        PublicController.prototype.searchArticle,
        keywordReq,
      );
      await expect(guard.canActivate(keywordAllowed.context)).resolves.toBe(true);
    });

    it('rejects invalid payloads on verify-admin-token and article/:id/admin with 400 while preserving extra fields', async () => {
      const { controller, tokenProvider, articleProvider } = createController();
      articleProvider.getByIdOrPathname.mockResolvedValue({
        id: 12,
        title: 'Secret Draft',
        password: 'hidden',
      });

      const invalidTokenBodies: unknown[] = [
        null,
        undefined,
        ['token'],
        {},
        { token: '' },
        { token: '   ' },
        { token: 12345 },
        { token: 'a'.repeat(PUBLIC_ADMIN_TOKEN_MAX_LENGTH + 1) },
        { token: 'abc\0def' },
      ];

      for (const badBody of invalidTokenBodies) {
        await expect(controller.verifyAdminToken(badBody as any)).rejects.toBeInstanceOf(
          BadRequestException,
        );
        await expect(
          controller.getArticleByIdOrPathnameWithAdminToken('12', badBody as any),
        ).rejects.toBeInstanceOf(BadRequestException);
      }

      for (const badId of ['', '   ', 'a'.repeat(PUBLIC_ARTICLE_ID_MAX_LENGTH + 1), 'bad\0id']) {
        await expect(
          controller.getArticleByIdOrPathnameWithAdminToken(badId, { token: 'valid-token' }),
        ).rejects.toBeInstanceOf(BadRequestException);
      }

      expect(tokenProvider.checkSuperAdminSessionToken).not.toHaveBeenCalled();

      // Undeclared extra fields from callers remain compatible.
      const verifyOk = await controller.verifyAdminToken({
        token: 'valid-token',
        clientVersion: '1.0',
      } as any);
      expect(verifyOk).toEqual({
        statusCode: 200,
        data: { valid: true },
        message: 'Token is valid',
      });

      const articleOk = await controller.getArticleByIdOrPathnameWithAdminToken('12', {
        token: 'valid-token',
        extraField: true,
      } as any);
      expect(articleOk.statusCode).toBe(200);
      expect(articleOk.data?.password).toBeUndefined();
    });

    it('rejects invalid search query types/lengths with 400 and forwards client rate-limit bucket', async () => {
      const searchIndexProvider = {
        searchPublic: jest.fn().mockResolvedValue({
          total: 0,
          data: [],
          mode: 'keyword',
          semanticEnabled: false,
          pgvectorAvailable: false,
        }),
      };
      const controller = new PublicController(
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        undefined,
        undefined,
        undefined,
        searchIndexProvider as any,
      );

      await expect(controller.searchArticle(['a', 'b'] as any)).rejects.toBeInstanceOf(
        BadRequestException,
      );
      await expect(
        controller.searchArticle('x'.repeat(PUBLIC_SEARCH_QUERY_MAX_LENGTH + 1)),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(controller.searchArticle('hello\0world')).rejects.toBeInstanceOf(
        BadRequestException,
      );
      await expect(
        controller.searchArticle('hello', 'invalid-mode' as any),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(controller.searchArticle('hello', 'keyword', 'abc')).rejects.toBeInstanceOf(
        BadRequestException,
      );
      await expect(controller.searchArticle('hello', 'keyword', '0')).rejects.toBeInstanceOf(
        BadRequestException,
      );
      await expect(controller.searchArticle('hello', 'keyword', '-5')).rejects.toBeInstanceOf(
        BadRequestException,
      );

      await controller.searchArticle('pgvector', 'hybrid', '10', {
        socket: { remoteAddress: '203.0.113.99' },
      } as any);
      expect(searchIndexProvider.searchPublic).toHaveBeenCalledWith({
        value: 'pgvector',
        mode: 'hybrid',
        limit: 10,
        rateLimitKey: '203.0.113.99',
      });
    });
  });
});
