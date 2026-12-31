import {
  PUBLIC_API_INTERNAL_ONLY_ENV,
  PUBLIC_RSS_ENABLED_ENV,
  createPublicApiGuardMiddleware,
  createPublicRssGuard,
  isPublicApiInteractiveRequest,
} from './public-api-guard.middleware';
import { PrivateSiteProvider } from '../private-site/private-site.provider';

const createResponse = () => {
  const res: any = {
    statusCode: 200,
    body: undefined,
    contentType: undefined,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    type(value: string) {
      this.contentType = value;
      return this;
    },
    json(body: any) {
      this.body = body;
      return this;
    },
    send(body: any) {
      this.body = body;
      return this;
    },
  };
  return res;
};

const createProvider = ({ validTokens = ['good-admin-token'] }: { validTokens?: string[] } = {}) => {
  const metaProvider = {
    getSiteInfo: jest.fn(async () => ({ privateSite: 'false' })),
  };
  const tokenProvider = {
    checkToken: jest.fn(async (token: string) => validTokens.includes(token)),
  };
  return new PrivateSiteProvider(metaProvider as any, tokenProvider as any);
};

const runApiGuard = async (
  provider: PrivateSiteProvider,
  method: string,
  url: string,
  headers: Record<string, string> = {},
) => {
  const req: any = { method, originalUrl: url, url, headers };
  const res = createResponse();
  const next = jest.fn();
  await createPublicApiGuardMiddleware(provider)(req, res, next);
  return { res, next };
};

describe('public api guard middleware', () => {
  const originalInternalSecret = process.env.VANBLOG_ISR_TOKEN;
  const originalSharedSecret = process.env.VANBLOG_SHARED_SECRET;
  const originalLegacySecret = process.env.WALINE_JWT_TOKEN;
  const originalNodeEnv = process.env.NODE_ENV;
  const originalApiFlag = process.env[PUBLIC_API_INTERNAL_ONLY_ENV];
  const originalRssFlag = process.env[PUBLIC_RSS_ENABLED_ENV];

  beforeEach(() => {
    process.env.VANBLOG_ISR_TOKEN = 'internal-secret-value';
    process.env.NODE_ENV = 'test';
    delete process.env[PUBLIC_API_INTERNAL_ONLY_ENV];
    delete process.env[PUBLIC_RSS_ENABLED_ENV];
  });

  afterAll(() => {
    process.env.VANBLOG_ISR_TOKEN = originalInternalSecret;
    if (originalSharedSecret === undefined) delete process.env.VANBLOG_SHARED_SECRET;
    else process.env.VANBLOG_SHARED_SECRET = originalSharedSecret;
    if (originalLegacySecret === undefined) delete process.env.WALINE_JWT_TOKEN;
    else process.env.WALINE_JWT_TOKEN = originalLegacySecret;
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
    if (originalApiFlag === undefined) delete process.env[PUBLIC_API_INTERNAL_ONLY_ENV];
    else process.env[PUBLIC_API_INTERNAL_ONLY_ENV] = originalApiFlag;
    if (originalRssFlag === undefined) delete process.env[PUBLIC_RSS_ENABLED_ENV];
    else process.env[PUBLIC_RSS_ENABLED_ENV] = originalRssFlag;
  });

  it.each([
    ['GET', '/api/public/article'],
    ['GET', '/api/public/article?page=1&pageSize=10'],
    ['GET', '/api/public/article/1'],
    ['GET', '/api/public/article/my-post'],
    ['GET', '/api/public/meta'],
    ['GET', '/api/public/timeline'],
    ['GET', '/api/public/timeline/summary'],
    ['GET', '/api/public/category'],
    ['GET', '/api/public/category/summary'],
    ['GET', '/api/public/archive/summary'],
    ['GET', '/api/public/tag/tech/archive/summary'],
    ['GET', '/api/public/tag-articles/tech'],
    ['GET', '/api/public/tags/all'],
    ['GET', '/api/public/tags/hot'],
    ['GET', '/api/public/customPage'],
    ['GET', '/api/public/customPage/all'],
    ['GET', '/api/public/nav/admin-data'],
    ['GET', '/api/public/comment/../article/1'],
    ['GET', '/api/public/%zz'],
  ])('blocks external %s %s with 404 by default', async (method, url) => {
    const provider = createProvider();
    const { res, next } = await runApiGuard(provider, method, url);
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(404);
  });

  it.each([
    ['GET', '/api/public/site-info'],
    ['HEAD', '/api/public/site-info'],
    ['GET', '/api/public/site-stats'],
    ['GET', '/api/public/private-site/access'],
    ['GET', '/api/public/viewer'],
    ['POST', '/api/public/viewer'],
    ['POST', '/api/public/verify-admin-token'],
    ['GET', '/api/public/search?value=vanblog'],
    ['GET', '/api/public/tags/paginated?page=1'],
    ['GET', '/api/public/nav/data'],
    ['GET', '/api/public/icon'],
    ['GET', '/api/public/icon/logo'],
    ['GET', '/api/public/music/setting'],
    ['GET', '/api/public/music/list'],
    ['GET', '/api/public/moment?page=1'],
    ['GET', '/api/public/comment?target=post:1'],
    ['GET', '/api/public/comment/?target=post:1'],
    ['GET', '/api/public/comment/count?targets=post:1'],
    ['GET', '/api/public/comment/identity'],
    ['GET', '/api/public/comment/liked'],
    ['POST', '/api/public/comment'],
    ['POST', '/api/public/comment/image'],
    ['POST', '/api/public/comment/42/like'],
    ['POST', '/api/public/comment/42/moderate'],
    ['GET', '/api/public/comment/42/replies?page=1&pageSize=10'],
    ['GET', '/api/public/article/viewer/12'],
    ['GET', '/api/public/article/12/engagement'],
    ['GET', '/api/public/article/12/fragments?limit=4'],
    ['GET', '/api/public/article/12/nav'],
    ['GET', '/api/public/article/12/series'],
    ['GET', '/api/public/article/12/markdown'],
    ['GET', '/api/public/og/post/42'],
    ['GET', '/api/public/og/series/pg-series'],
    ['GET', '/api/public/series/pg-series/items?page=1&pageSize=30'],
    ['GET', '/api/public/works?page=1&tag=Canvas'],
    ['POST', '/api/public/article/12'],
    ['POST', '/api/public/article/12/admin'],
    ['GET', '/api/public/timeline/2026/articles'],
    ['GET', '/api/public/category/System%20Design/articles'],
    ['GET', '/api/admin/article'],
    ['GET', '/api/health'],
    ['GET', '/sitemap/sitemap.xml'],
  ])('keeps interactive or non-public-raw route %s %s open', async (method, url) => {
    const provider = createProvider();
    const { next, res } = await runApiGuard(provider, method, url);
    expect(next).toHaveBeenCalled();
    expect(res.statusCode).toBe(200);
  });

  it('allows internal SSR requests and valid admin tokens onto blocked raw endpoints', async () => {
    const provider = createProvider();

    const ssrRes = await runApiGuard(provider, 'GET', '/api/public/article/1', {
      'x-vanblog-internal-token': 'internal-secret-value',
    });
    expect(ssrRes.next).toHaveBeenCalled();

    const badSsrRes = await runApiGuard(provider, 'GET', '/api/public/article/1', {
      'x-vanblog-internal-token': 'wrong-secret',
    });
    expect(badSsrRes.next).not.toHaveBeenCalled();
    expect(badSsrRes.res.statusCode).toBe(404);

    const adminRes = await runApiGuard(provider, 'GET', '/api/public/meta', {
      token: 'good-admin-token',
    });
    expect(adminRes.next).toHaveBeenCalled();
  });

  it('can be disabled explicitly via VANBLOG_PUBLIC_API_INTERNAL_ONLY=false', async () => {
    process.env[PUBLIC_API_INTERNAL_ONLY_ENV] = 'false';
    const provider = createProvider();
    const { next } = await runApiGuard(provider, 'GET', '/api/public/article/1');
    expect(next).toHaveBeenCalled();
    expect(isPublicApiInteractiveRequest('GET', '/api/public/article/1')).toBe(false);
  });

  it('only bypasses when NODE_ENV=development without a shared secret, and fails closed when NODE_ENV is unset', async () => {
    const originalNodeEnv = process.env.NODE_ENV;
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      delete process.env.VANBLOG_ISR_TOKEN;
      delete process.env.VANBLOG_SHARED_SECRET;
      delete process.env.WALINE_JWT_TOKEN;
      delete process.env.NODE_ENV;

      const provider = createProvider();
      const unsetNoSecret = await runApiGuard(provider, 'GET', '/api/public/article/1');
      expect(unsetNoSecret.next).not.toHaveBeenCalled();
      expect(unsetNoSecret.res.statusCode).toBe(404);

      process.env.NODE_ENV = 'development';
      const devNoSecret = await runApiGuard(provider, 'GET', '/api/public/article/1');
      expect(devNoSecret.next).toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledTimes(1);

      process.env.NODE_ENV = 'production';
      const prodNoSecret = await runApiGuard(provider, 'GET', '/api/public/article/1');
      expect(prodNoSecret.next).not.toHaveBeenCalled();
      expect(prodNoSecret.res.statusCode).toBe(404);

      process.env.NODE_ENV = 'development';
      process.env.VANBLOG_SHARED_SECRET = 'shared-dev-secret';
      const devWithSecret = await runApiGuard(provider, 'GET', '/api/public/article/1');
      expect(devWithSecret.next).not.toHaveBeenCalled();
      expect(devWithSecret.res.statusCode).toBe(404);
    } finally {
      if (originalNodeEnv === undefined) {
        delete process.env.NODE_ENV;
      } else {
        process.env.NODE_ENV = originalNodeEnv;
      }
      warnSpy.mockRestore();
    }
  });

  it('blocks /rss feeds by default and allows them only when VANBLOG_PUBLIC_RSS_ENABLED=true', () => {
    const middleware = createPublicRssGuard();

    for (const feedPath of ['/feed.xml', '/atom.xml', '/feed.json']) {
      const res1 = createResponse();
      const next1 = jest.fn();
      middleware({ path: feedPath, originalUrl: `/rss${feedPath}` } as any, res1, next1);
      expect(next1).not.toHaveBeenCalled();
      expect(res1.statusCode).toBe(404);
    }

    process.env[PUBLIC_RSS_ENABLED_ENV] = 'true';
    for (const feedPath of ['/feed.xml', '/atom.xml', '/feed.json']) {
      const res2 = createResponse();
      const next2 = jest.fn();
      middleware({ path: feedPath, originalUrl: `/rss${feedPath}` } as any, res2, next2);
      expect(next2).toHaveBeenCalled();
    }
  });

  it('requires content:read or admin:full scopes for API tokens on blocked raw routes', async () => {
    const tokenContexts: Record<string, { tokenType: 'api' | 'session'; scopes?: string[] }> = {
      'comment-only-token': { tokenType: 'api', scopes: ['comment:moderate'] },
      'media-only-token': { tokenType: 'api', scopes: ['media:upload'] },
      'content-read-token': { tokenType: 'api', scopes: ['content:read'] },
      'full-admin-token': { tokenType: 'api', scopes: ['admin:full'] },
      'session-token': { tokenType: 'session' },
    };
    const provider = new PrivateSiteProvider(
      { getSiteInfo: jest.fn(async () => ({ privateSite: 'false' })) } as any,
      {
        checkToken: jest.fn(async (t: string) => Boolean(tokenContexts[t])),
        getActiveTokenContext: jest.fn(async (t: string) => tokenContexts[t] || null),
      } as any,
    );

    const commentRes = await runApiGuard(provider, 'GET', '/api/public/meta', {
      token: 'comment-only-token',
    });
    expect(commentRes.next).not.toHaveBeenCalled();
    expect(commentRes.res.statusCode).toBe(404);

    const mediaRes = await runApiGuard(provider, 'GET', '/api/public/meta', {
      token: 'media-only-token',
    });
    expect(mediaRes.next).not.toHaveBeenCalled();
    expect(mediaRes.res.statusCode).toBe(404);

    const contentReadRes = await runApiGuard(provider, 'GET', '/api/public/meta', {
      token: 'content-read-token',
    });
    expect(contentReadRes.next).toHaveBeenCalled();

    const fullAdminRes = await runApiGuard(provider, 'GET', '/api/public/meta', {
      token: 'full-admin-token',
    });
    expect(fullAdminRes.next).toHaveBeenCalled();

    const sessionRes = await runApiGuard(provider, 'GET', '/api/public/meta', {
      token: 'session-token',
    });
    expect(sessionRes.next).toHaveBeenCalled();
  });

  it('keeps GET and POST article reaction endpoints interactively reachable', async () => {
    const provider = createProvider();
    const getRes = await runApiGuard(provider, 'GET', '/api/public/article/my-post/reactions');
    expect(getRes.next).toHaveBeenCalled();

    const postRes = await runApiGuard(provider, 'POST', '/api/public/article/42/reactions');
    expect(postRes.next).toHaveBeenCalled();
  });
});
