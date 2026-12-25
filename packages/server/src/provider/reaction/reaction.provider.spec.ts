import {
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { AccessGuard } from 'src/provider/access/access.guard';
import { isRouteAllowedForApiTokenScopes } from 'src/types/access/tokenScopes';
import { PublicReactionController } from 'src/controller/public/reaction/reaction.controller';
import {
  REACTION_COOKIE_NAME,
  REACTION_COOKIE_PATH,
  ReactionProvider,
  isReactionCookieSecure,
  parseSetReactionPayload,
} from './reaction.provider';

const createMockResponse = () => {
  const headers = new Map<string, string>();
  const cookies: Array<{ name: string; value: string; options: any }> = [];
  return {
    headers,
    cookies,
    setHeader(key: string, value: string) {
      headers.set(key.toLowerCase(), value);
    },
    getHeader(key: string) {
      return headers.get(key.toLowerCase());
    },
    cookie(name: string, value: string, options: any) {
      cookies.push({ name, value, options });
    },
  };
};

describe('ReactionProvider & PublicReactionController', () => {
  const originalSecret = process.env.VANBLOG_SHARED_SECRET;
  const originalCookieSecure = process.env.VANBLOG_COOKIE_SECURE;

  beforeEach(() => {
    process.env.VANBLOG_SHARED_SECRET = 'test-reaction-shared-secret';
    delete process.env.VANBLOG_COOKIE_SECURE;
  });

  afterEach(() => {
    if (originalSecret === undefined) delete process.env.VANBLOG_SHARED_SECRET;
    else process.env.VANBLOG_SHARED_SECRET = originalSecret;
    if (originalCookieSecure === undefined) delete process.env.VANBLOG_COOKIE_SECURE;
    else process.env.VANBLOG_COOKIE_SECURE = originalCookieSecure;
    jest.restoreAllMocks();
  });

  const buildProvider = (overrides: Record<string, any> = {}) => {
    const publicArticle = {
      id: 12,
      title: 'Public Post',
      pathname: 'public-post',
      deleted: false,
      hidden: false,
      private: false,
      password: '',
      categories: ['Open'],
    };

    const structuredDataService = {
      getArticleReactionSummary: jest.fn().mockResolvedValue({
        counts: { like: 2, fire: 0, idea: 1, celebrate: 0 },
        mine: ['like'],
      }),
      setArticleReaction: jest.fn().mockResolvedValue({
        counts: { like: 3, fire: 0, idea: 1, celebrate: 0 },
        mine: ['like'],
      }),
      getWelcomeInsights: jest.fn().mockResolvedValue({
        days: 7,
        publishedSeries: 1,
        totalPublishedSeries: 2,
        publishedWorks: 3,
        activeReactions: 4,
        periodReactions: 2,
        topReactedArticles: [],
        topViewedArticles: [],
      }),
      ...(overrides.structuredDataService || {}),
    };

    const articleProvider = {
      getByIdOrPathname: jest.fn().mockResolvedValue(publicArticle),
      ...(overrides.articleProvider || {}),
    };

    const categoryProvider = {
      getAllCategories: jest.fn().mockResolvedValue([
        { name: 'Open', private: false },
        { name: 'SecretCat', private: true },
      ]),
      ...(overrides.categoryProvider || {}),
    };

    const cacheProvider = {
      incrementWithTtl: jest.fn().mockResolvedValue(1),
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn().mockResolvedValue(undefined),
      delPattern: jest.fn().mockResolvedValue(undefined),
      ...(overrides.cacheProvider || {}),
    };

    const privateSiteProvider = {
      isPrivateSite: jest.fn().mockResolvedValue(false),
      isInternalRequest: jest.fn().mockReturnValue(false),
      extractToken: jest.fn().mockReturnValue(''),
      isAuthorizedToken: jest.fn().mockResolvedValue(false),
      ...(overrides.privateSiteProvider || {}),
    };

    const metaProvider = {
      getSiteInfo: jest.fn().mockResolvedValue({ baseUrl: 'http://127.0.0.1:18080' }),
      ...(overrides.metaProvider || {}),
    };

    const provider = new ReactionProvider(
      structuredDataService as any,
      articleProvider as any,
      categoryProvider as any,
      cacheProvider as any,
      privateSiteProvider as any,
      metaProvider as any,
    );

    return {
      provider,
      structuredDataService,
      articleProvider,
      categoryProvider,
      cacheProvider,
      privateSiteProvider,
      metaProvider,
    };
  };

  it('mints a signed HttpOnly cookie on first GET and reuses the same deterministic 32-byte voterHash on POST', async () => {
    const { provider, structuredDataService } = buildProvider();
    const res1 = createMockResponse();

    await provider.getPublicReactions('public-post', { headers: {} } as any, res1 as any);

    expect(res1.cookies).toHaveLength(1);
    const issued = res1.cookies[0];
    expect(issued.name).toBe(REACTION_COOKIE_NAME);
    expect(issued.options.httpOnly).toBe(true);
    expect(issued.options.sameSite).toBe('lax');
    expect(issued.options.path).toBe(REACTION_COOKIE_PATH);
    expect(issued.options.secure).toBe(false);

    const hashFromGet = structuredDataService.getArticleReactionSummary.mock.calls[0][1] as Buffer;
    expect(Buffer.isBuffer(hashFromGet)).toBe(true);
    expect(hashFromGet).toHaveLength(32);

    const res2 = createMockResponse();
    await provider.setPublicReaction(
      '12',
      { reaction: 'like', active: true },
      {
        headers: {
          host: 'blog.example.com',
          origin: 'https://blog.example.com',
          'content-type': 'application/json',
          cookie: `${REACTION_COOKIE_NAME}=${issued.value}`,
        },
      } as any,
      res2 as any,
    );

    expect(res2.cookies).toHaveLength(0);
    const hashFromPost = structuredDataService.setArticleReaction.mock.calls[0][2] as Buffer;
    expect(hashFromPost.equals(hashFromGet)).toBe(true);
  });

  it('rejects tampered reaction cookies and re-issues a clean identity', async () => {
    const { provider } = buildProvider();
    const res1 = createMockResponse();
    await provider.getPublicReactions('12', { headers: {} } as any, res1 as any);
    const validValue = res1.cookies[0].value;
    const tampered = `${validValue.slice(0, -1)}${validValue.endsWith('A') ? 'B' : 'A'}`;

    const res2 = createMockResponse();
    await provider.getPublicReactions(
      '12',
      { headers: { cookie: `${REACTION_COOKIE_NAME}=${tampered}` } } as any,
      res2 as any,
    );

    expect(res2.cookies).toHaveLength(1);
    expect(res2.cookies[0].value).not.toBe(validValue);
  });

  it('determines cookie Secure flag from HTTPS context, trusted site baseUrl, and overrides', () => {
    expect(
      isReactionCookieSecure({ headers: {}, secure: false, protocol: 'http' } as any, 'http://127.0.0.1:18080'),
    ).toBe(false);
    expect(
      isReactionCookieSecure({ headers: {}, secure: false, protocol: 'http' } as any, 'https://example.com'),
    ).toBe(true);
    expect(
      isReactionCookieSecure(
        { headers: { origin: 'https://example.com' }, secure: false, protocol: 'http' } as any,
        'http://internal:3000',
      ),
    ).toBe(true);
    process.env.VANBLOG_COOKIE_SECURE = 'true';
    expect(
      isReactionCookieSecure({ headers: {}, secure: false, protocol: 'http' } as any, 'http://localhost'),
    ).toBe(true);
  });

  it('enforces PublicArticlePolicy and fails closed on hidden, private, password, private-category, and lookup errors', async () => {
    const cases = [
      { hidden: true },
      { private: true },
      { deleted: true },
      { password: 'secret' },
      { hasPassword: true },
      { privateCategory: true },
      { categories: ['SecretCat'] },
    ];
    for (const override of cases) {
      const getByIdOrPathname = jest.fn().mockResolvedValue({
        id: 99,
        deleted: false,
        hidden: false,
        private: false,
        password: '',
        categories: ['Open'],
        ...override,
      });
      const { provider } = buildProvider({
        articleProvider: {
          getByIdOrPathname,
        },
      });
      await expect(
        provider.getPublicReactions('99', { headers: {} } as any),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(getByIdOrPathname).toHaveBeenCalledWith('99', 'list');
    }

    const { provider: catFailProvider } = buildProvider({
      categoryProvider: {
        getAllCategories: jest.fn().mockRejectedValue(new Error('pg down')),
      },
    });
    await expect(
      catFailProvider.getPublicReactions('12', { headers: {} } as any),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);

    const { provider: privateSiteProvider } = buildProvider({
      privateSiteProvider: {
        isPrivateSite: jest.fn().mockResolvedValue(true),
        isInternalRequest: jest.fn().mockReturnValue(false),
        extractToken: jest.fn().mockReturnValue(''),
        isAuthorizedToken: jest.fn().mockResolvedValue(false),
      },
    });
    await expect(
      privateSiteProvider.getPublicReactions('12', { headers: {} } as any),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('validates reaction DTO strictly and rejects invalid shapes or extra properties', () => {
    expect(parseSetReactionPayload({ reaction: 'idea', active: false })).toEqual({
      reaction: 'idea',
      active: false,
    });
    expect(() => parseSetReactionPayload(null)).toThrow(BadRequestException);
    expect(() => parseSetReactionPayload([])).toThrow(BadRequestException);
    expect(() => parseSetReactionPayload({ reaction: 'thumbsup', active: true })).toThrow(
      BadRequestException,
    );
    expect(() => parseSetReactionPayload({ reaction: 'like', active: 'yes' })).toThrow(
      BadRequestException,
    );
    expect(() =>
      parseSetReactionPayload({ reaction: 'like', active: true, voterHash: 'spoofed' }),
    ).toThrow(BadRequestException);
  });

  it('falls back to bounded in-process rate limiter when Redis fails and emits Retry-After on 429', async () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const { provider } = buildProvider({
      cacheProvider: {
        incrementWithTtl: jest.fn().mockRejectedValue(new Error('redis down')),
        get: jest.fn().mockResolvedValue(null),
        set: jest.fn().mockResolvedValue(undefined),
        delPattern: jest.fn().mockResolvedValue(undefined),
      },
    });
    const controller = new PublicReactionController(provider);

    const initRes = createMockResponse();
    await controller.getArticleReactions('12', { headers: {} } as any, initRes as any);
    const cookieValue = initRes.cookies[0].value;

    const makeReq = () => ({
      headers: {
        host: '127.0.0.1:18080',
        origin: 'http://127.0.0.1:18080',
        'content-type': 'application/json',
        cookie: `${REACTION_COOKIE_NAME}=${cookieValue}`,
        'x-real-ip': '203.0.113.7',
      },
    });

    for (let i = 0; i < 10; i += 1) {
      await controller.setArticleReaction(
        '12',
        { reaction: 'like', active: true },
        makeReq() as any,
        createMockResponse() as any,
      );
    }

    const overflowRes = createMockResponse();
    await expect(
      controller.setArticleReaction(
        '12',
        { reaction: 'like', active: true },
        makeReq() as any,
        overflowRes as any,
      ),
    ).rejects.toMatchObject({ status: 429 });
    expect(overflowRes.getHeader('cache-control')).toBe('private, no-store');
    expect(overflowRes.getHeader('cdn-cache-control')).toBe('no-store');
    expect(overflowRes.getHeader('vary')).toBe('Cookie');
    expect(overflowRes.getHeader('retry-after')).toBe('60');
    warnSpy.mockRestore();
  });

  it('rejects cross-site and non-JSON reaction POSTs and keeps welcome insights super-admin only', async () => {
    const { provider } = buildProvider();
    const controller = new PublicReactionController(provider);

    await expect(
      controller.setArticleReaction(
        '12',
        { reaction: 'like', active: true },
        {
          headers: {
            host: 'example.com',
            origin: 'https://evil.example',
            'content-type': 'application/json',
          },
        } as any,
        createMockResponse() as any,
      ),
    ).rejects.toMatchObject({ status: 403 });

    await expect(
      controller.setArticleReaction(
        '12',
        { reaction: 'like', active: true },
        {
          secure: true,
          protocol: 'https',
          headers: {
            host: 'example.com',
            origin: 'http://example.com',
            'content-type': 'application/json',
          },
        } as any,
        createMockResponse() as any,
      ),
    ).rejects.toMatchObject({ status: 403 });

    const { provider: httpsConfiguredProvider, metaProvider: httpsMetaProvider } = buildProvider({
      metaProvider: {
        getSiteInfo: jest.fn().mockResolvedValue({ baseUrl: 'https://example.com' }),
      },
    });
    const httpsController = new PublicReactionController(httpsConfiguredProvider);
    await expect(
      httpsController.setArticleReaction(
        '12',
        { reaction: 'like', active: true },
        {
          headers: {
            host: 'example.com',
            origin: 'http://example.com',
            'content-type': 'application/json',
          },
        } as any,
        createMockResponse() as any,
      ),
    ).rejects.toMatchObject({ status: 403 });

    // Missing Origin/Referer with Sec-Fetch-Site: same-origin must still enforce HTTPS when baseUrl is HTTPS.
    await expect(
      httpsController.setArticleReaction(
        '12',
        { reaction: 'like', active: true },
        {
          secure: false,
          protocol: 'http',
          headers: {
            host: 'example.com',
            'sec-fetch-site': 'same-origin',
            'content-type': 'application/json',
          },
        } as any,
        createMockResponse() as any,
      ),
    ).rejects.toMatchObject({ status: 403 });

    await expect(
      httpsController.setArticleReaction(
        '12',
        { reaction: 'like', active: true },
        {
          secure: true,
          protocol: 'https',
          headers: {
            host: 'example.com',
            'sec-fetch-site': 'same-origin',
            'content-type': 'application/json',
          },
        } as any,
        createMockResponse() as any,
      ),
    ).resolves.toMatchObject({ statusCode: 200 });

    // Repeat write within TTL reuses cached baseUrl instead of querying getSiteInfo again.
    await httpsController.setArticleReaction(
      '12',
      { reaction: 'like', active: true },
      {
        secure: true,
        protocol: 'https',
        headers: {
          host: 'example.com',
          'sec-fetch-site': 'same-origin',
          'content-type': 'application/json',
        },
      } as any,
      createMockResponse() as any,
    );
    expect(httpsMetaProvider.getSiteInfo).toHaveBeenCalledTimes(1);

    // Hostname aliases (trailing dot / alias subdomain) over HTTP must still be rejected when baseUrl is HTTPS.
    for (const aliasHost of ['example.com.', 'example.com:80', 'alias.example.com']) {
      await expect(
        httpsController.setArticleReaction(
          '12',
          { reaction: 'like', active: true },
          {
            secure: false,
            protocol: 'http',
            headers: {
              host: aliasHost,
              'sec-fetch-site': 'same-origin',
              'content-type': 'application/json',
            },
          } as any,
          createMockResponse() as any,
        ),
      ).rejects.toMatchObject({ status: 403 });
    }

    await expect(
      httpsController.setArticleReaction(
        '12',
        { reaction: 'like', active: true },
        {
          secure: true,
          protocol: 'https',
          headers: {
            host: 'example.com.',
            origin: 'https://example.com',
            'content-type': 'application/json',
          },
        } as any,
        createMockResponse() as any,
      ),
    ).resolves.toMatchObject({ statusCode: 200 });

    // Expiry refresh, concurrent cold-cache misses, and stale-value fallback on getSiteInfo failure.
    const timedGetSiteInfo = jest.fn().mockResolvedValue({ baseUrl: 'https://example.com' });
    const { provider: cacheProviderUnderTest } = buildProvider({
      metaProvider: { getSiteInfo: timedGetSiteInfo },
    });
    const cacheController = new PublicReactionController(cacheProviderUnderTest);
    const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(10000);
    await Promise.all([
      cacheController.setArticleReaction(
        '12',
        { reaction: 'like', active: true },
        {
          secure: true,
          protocol: 'https',
          headers: {
            host: 'example.com',
            origin: 'https://example.com',
            'content-type': 'application/json',
          },
        } as any,
        createMockResponse() as any,
      ),
      cacheController.setArticleReaction(
        '12',
        { reaction: 'fire', active: true },
        {
          secure: true,
          protocol: 'https',
          headers: {
            host: 'example.com',
            origin: 'https://example.com',
            'content-type': 'application/json',
          },
        } as any,
        createMockResponse() as any,
      ),
    ]);
    expect(timedGetSiteInfo).toHaveBeenCalledTimes(1);

    // Explicit non-default port on HTTPS origin (e.g. https://example.com:80) must be rejected against Host: example.com.
    await expect(
      httpsController.setArticleReaction(
        '12',
        { reaction: 'like', active: true },
        {
          secure: true,
          protocol: 'https',
          headers: {
            host: 'example.com',
            origin: 'https://example.com:80',
            'content-type': 'application/json',
          },
        } as any,
        createMockResponse() as any,
      ),
    ).rejects.toMatchObject({ status: 403 });

    // Leading-zero default ports (:00443 HTTPS, :00080 HTTP) normalize cleanly; malformed multi-colon hosts fail.
    await expect(
      httpsController.setArticleReaction(
        '12',
        { reaction: 'like', active: true },
        {
          secure: true,
          protocol: 'https',
          headers: {
            host: 'example.com:00443',
            origin: 'https://example.com',
            'content-type': 'application/json',
          },
        } as any,
        createMockResponse() as any,
      ),
    ).resolves.toMatchObject({ statusCode: 200 });

    await expect(
      controller.setArticleReaction(
        '12',
        { reaction: 'like', active: true },
        {
          headers: {
            host: '127.0.0.1:00080',
            origin: 'http://127.0.0.1',
            'content-type': 'application/json',
          },
        } as any,
        createMockResponse() as any,
      ),
    ).resolves.toMatchObject({ statusCode: 200 });

    for (const malformedHost of ['example.com::80', 'example.com:80:443', ':80']) {
      await expect(
        httpsController.setArticleReaction(
          '12',
          { reaction: 'like', active: true },
          {
            secure: true,
            protocol: 'https',
            headers: {
              host: malformedHost,
              origin: 'https://example.com',
              'content-type': 'application/json',
            },
          } as any,
          createMockResponse() as any,
        ),
      ).rejects.toMatchObject({ status: 403 });
    }

    // Advance past 5s TTL and verify refresh triggers and stale HTTPS value is retained if refresh fails.
    nowSpy.mockReturnValue(20000);
    timedGetSiteInfo.mockRejectedValueOnce(new Error('transient db glitch'));
    await expect(
      cacheController.setArticleReaction(
        '12',
        { reaction: 'like', active: true },
        {
          secure: false,
          protocol: 'http',
          headers: {
            host: 'example.com',
            'sec-fetch-site': 'same-origin',
            'content-type': 'application/json',
          },
        } as any,
        createMockResponse() as any,
      ),
    ).rejects.toMatchObject({ status: 403 });
    expect(timedGetSiteInfo).toHaveBeenCalledTimes(2);

    // Next expired read succeeds, updates cached value (http:// -> allows HTTP same-origin), and renews TTL.
    nowSpy.mockReturnValue(26000);
    timedGetSiteInfo.mockResolvedValueOnce({ baseUrl: 'http://example.com' });
    await expect(
      cacheController.setArticleReaction(
        '12',
        { reaction: 'like', active: true },
        {
          secure: false,
          protocol: 'http',
          headers: {
            host: 'example.com',
            'sec-fetch-site': 'same-origin',
            'content-type': 'application/json',
          },
        } as any,
        createMockResponse() as any,
      ),
    ).resolves.toMatchObject({ statusCode: 200 });
    expect(timedGetSiteInfo).toHaveBeenCalledTimes(3);

    nowSpy.mockReturnValue(28000);
    await expect(
      cacheController.setArticleReaction(
        '12',
        { reaction: 'fire', active: true },
        {
          secure: false,
          protocol: 'http',
          headers: {
            host: 'example.com',
            'sec-fetch-site': 'same-origin',
            'content-type': 'application/json',
          },
        } as any,
        createMockResponse() as any,
      ),
    ).resolves.toMatchObject({ statusCode: 200 });
    expect(timedGetSiteInfo).toHaveBeenCalledTimes(3);
    nowSpy.mockRestore();

    // Cheap validation rejections (cross-site host, non-JSON, invalid body) must not query getSiteInfo.
    const { provider: freshProvider, metaProvider: freshMetaProvider } = buildProvider();
    const freshController = new PublicReactionController(freshProvider);
    await expect(
      freshController.setArticleReaction(
        '12',
        { reaction: 'like', active: true },
        {
          headers: {
            host: 'example.com',
            origin: 'https://evil.example',
            'content-type': 'application/json',
          },
        } as any,
        createMockResponse() as any,
      ),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      freshController.setArticleReaction(
        '12',
        { reaction: 'like', active: true },
        {
          headers: {
            host: 'example.com',
            origin: 'https://example.com',
            'content-type': 'text/plain',
          },
        } as any,
        createMockResponse() as any,
      ),
    ).rejects.toMatchObject({ status: 415 });
    await expect(
      freshController.setArticleReaction(
        '12',
        { reaction: 'invalid-kind', active: true },
        {
          headers: {
            host: 'example.com',
            origin: 'https://example.com',
            'content-type': 'application/json',
          },
        } as any,
        createMockResponse() as any,
      ),
    ).rejects.toMatchObject({ status: 400 });
    expect(freshMetaProvider.getSiteInfo).not.toHaveBeenCalled();

    await expect(
      controller.setArticleReaction(
        '12',
        { reaction: 'like', active: true },
        {
          headers: {
            host: 'example.com',
            origin: 'https://example.com',
            'content-type': 'text/plain',
          },
        } as any,
        createMockResponse() as any,
      ),
    ).rejects.toMatchObject({ status: 415 });

    const guard = new AccessGuard();
    await expect(
      guard.validateRequest({
        route: { path: '/api/admin/welcome/insights', methods: { get: true } },
        user: { id: 1, permissions: ['all'] },
      }),
    ).resolves.toBe(false);
    await expect(
      guard.validateRequest({
        route: { path: '/api/admin/welcome/insights', methods: { get: true } },
        user: { id: 0 },
      }),
    ).resolves.toBe(true);
    expect(isRouteAllowedForApiTokenScopes('get-/api/admin/welcome/insights', ['content:read'])).toBe(
      false,
    );
    expect(isRouteAllowedForApiTokenScopes('get-/api/admin/welcome/insights', ['admin:full'])).toBe(
      true,
    );
  });
});
