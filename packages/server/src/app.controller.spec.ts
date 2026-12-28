import { Test, TestingModule } from '@nestjs/testing';
import { AppController, HEALTH_CHECK_CACHE_TTL_MS, HEALTH_CHECK_TIMEOUT_MS } from './app.controller';
import { AppService } from './app.service';
import { CacheProvider } from './provider/cache/cache.provider';
import { MetaProvider } from './provider/meta/meta.provider';
import { PostgresStoreService } from './storage/postgres-store.service';

const createHealthResponse = () => {
  const headers = new Map<string, string>();
  const res: any = {
    statusCode: 200,
    body: undefined,
    headers,
    setHeader: jest.fn((name: string, value: string) => {
      headers.set(name.toLowerCase(), value);
    }),
    status: jest.fn(function (this: any, code: number) {
      this.statusCode = code;
      return this;
    }),
    json: jest.fn(function (this: any, payload: any) {
      this.body = payload;
      return this;
    }),
  };
  return res;
};

describe('AppController', () => {
  let appController: AppController;
  const metaProvider = {
    getSiteInfo: jest.fn(),
  };
  const postgresStore = {
    query: jest.fn(),
  };
  const cacheProvider = {
    ping: jest.fn(),
  };

  beforeEach(async () => {
    metaProvider.getSiteInfo.mockReset();
    postgresStore.query.mockReset();
    cacheProvider.ping.mockReset();
    const app: TestingModule = await Test.createTestingModule({
      controllers: [AppController],
      providers: [
        AppService,
        {
          provide: MetaProvider,
          useValue: metaProvider,
        },
        {
          provide: PostgresStoreService,
          useValue: postgresStore,
        },
        {
          provide: CacheProvider,
          useValue: cacheProvider,
        },
      ],
    }).compile();

    appController = app.get<AppController>(AppController);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('root', () => {
    it('should return "Hello World!"', () => {
      expect(appController.getHello()).toBe('Hello World!');
    });
  });

  describe('health', () => {
    it('returns 200 when PostgreSQL SELECT 1 and Redis ping both succeed', async () => {
      postgresStore.query.mockResolvedValue({ rows: [{ '?column?': 1 }] });
      cacheProvider.ping.mockResolvedValue(true);
      const res = createHealthResponse();

      await appController.getHealth(res);

      expect(postgresStore.query).toHaveBeenCalledWith('SELECT 1');
      expect(cacheProvider.ping).toHaveBeenCalledTimes(1);
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(res.statusCode).toBe(200);
      expect(res.body).toEqual({
        status: 'ok',
        checks: {
          postgres: 'up',
          redis: 'up',
        },
      });
    });

    it('returns 503 without leaking connection strings or passwords when PostgreSQL fails', async () => {
      postgresStore.query.mockRejectedValue(
        new Error('connect failed for postgresql://postgres:super-secret-pass@postgres:5432/vanblog'),
      );
      cacheProvider.ping.mockResolvedValue(true);
      const res = createHealthResponse();

      await appController.getHealth(res);

      expect(res.statusCode).toBe(503);
      expect(res.body).toEqual({
        status: 'error',
        checks: {
          postgres: 'down',
          redis: 'up',
        },
      });
      const serialized = JSON.stringify(res.body);
      expect(serialized).not.toContain('super-secret-pass');
      expect(serialized).not.toContain('postgresql://');
      expect(serialized).not.toContain('5432');
    });

    it('returns 503 without leaking credentials when Redis is down or throws', async () => {
      postgresStore.query.mockResolvedValue({ rows: [{ '?column?': 1 }] });
      cacheProvider.ping.mockResolvedValueOnce(false);
      const resDown = createHealthResponse();

      await appController.getHealth(resDown);

      expect(resDown.statusCode).toBe(503);
      expect(resDown.body).toEqual({
        status: 'error',
        checks: {
          postgres: 'up',
          redis: 'down',
        },
      });

      cacheProvider.ping.mockRejectedValueOnce(
        new Error('NOAUTH failed on redis://:redis-secret-pass@127.0.0.1:6379'),
      );
      (appController as any).cachedHealthCheck = null;
      const resThrow = createHealthResponse();

      await appController.getHealth(resThrow);

      expect(resThrow.statusCode).toBe(503);
      expect(resThrow.body).toEqual({
        status: 'error',
        checks: {
          postgres: 'up',
          redis: 'down',
        },
      });
      const serialized = JSON.stringify(resThrow.body);
      expect(serialized).not.toContain('redis-secret-pass');
      expect(serialized).not.toContain('redis://');
      expect(serialized).not.toContain('6379');
    });

    it('returns 503 when dependencies are missing or a probe times out', async () => {
      const bareController = new AppController(new AppService(), metaProvider as any);
      const resBare = createHealthResponse();
      await bareController.getHealth(resBare);
      expect(resBare.statusCode).toBe(503);
      expect(resBare.body).toEqual({
        status: 'error',
        checks: {
          postgres: 'down',
          redis: 'down',
        },
      });

      jest.useFakeTimers();
      postgresStore.query.mockImplementation(() => new Promise(() => undefined));
      cacheProvider.ping.mockResolvedValue(true);
      const resTimeout = createHealthResponse();
      const pending = appController.getHealth(resTimeout);
      // Flush already-resolved Redis probe microtasks before advancing the PG timeout.
      await Promise.resolve();
      await Promise.resolve();
      jest.advanceTimersByTime(HEALTH_CHECK_TIMEOUT_MS + 10);
      await pending;

      expect(resTimeout.statusCode).toBe(503);
      expect(resTimeout.body).toEqual({
        status: 'error',
        checks: {
          postgres: 'down',
          redis: 'up',
        },
      });
    });

    it('coalesces concurrent health probes and serves cached results within the short TTL', async () => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2026-12-28T00:00:00.000Z'));

      let resolvePg!: () => void;
      postgresStore.query.mockImplementation(
        () =>
          new Promise((resolve) => {
            resolvePg = () => resolve({ rows: [{ '?column?': 1 }] });
          }),
      );
      cacheProvider.ping.mockResolvedValue(true);

      const res1 = createHealthResponse();
      const res2 = createHealthResponse();
      const p1 = appController.getHealth(res1);
      const p2 = appController.getHealth(res2);
      resolvePg();
      await Promise.all([p1, p2]);

      expect(postgresStore.query).toHaveBeenCalledTimes(1);
      expect(cacheProvider.ping).toHaveBeenCalledTimes(1);
      expect(res1.statusCode).toBe(200);
      expect(res2.statusCode).toBe(200);

      const resCached = createHealthResponse();
      await appController.getHealth(resCached);
      expect(postgresStore.query).toHaveBeenCalledTimes(1);
      expect(cacheProvider.ping).toHaveBeenCalledTimes(1);

      jest.advanceTimersByTime(HEALTH_CHECK_CACHE_TTL_MS + 10);
      const resRefreshed = createHealthResponse();
      const p3 = appController.getHealth(resRefreshed);
      resolvePg();
      await p3;
      expect(postgresStore.query).toHaveBeenCalledTimes(2);
      expect(cacheProvider.ping).toHaveBeenCalledTimes(2);
    });
  });

  describe('favicon', () => {
    it('redirects favicon.ico to the configured site icon', async () => {
      metaProvider.getSiteInfo.mockResolvedValue({
        favicon: 'https://blog.example.com/static/img/favicon.webp',
      });
      const res = {
        redirect: jest.fn(),
      } as any;

      await appController.getFavicon(res);

      expect(res.redirect).toHaveBeenCalledWith(
        'https://blog.example.com/static/img/favicon.webp',
      );
    });

    it('redirects the caddy-rewritten static favicon path to the configured site icon', async () => {
      metaProvider.getSiteInfo.mockResolvedValue({
        favicon: 'https://blog.example.com/static/img/favicon.webp',
      });
      const res = {
        redirect: jest.fn(),
      } as any;

      await appController.getRewrittenFavicon(res);

      expect(res.redirect).toHaveBeenCalledWith(
        'https://blog.example.com/static/img/favicon.webp',
      );
    });

    it('falls back in order favicon -> authorLogo -> siteLogo -> /logo.svg and avoids redirect loops', async () => {
      metaProvider.getSiteInfo.mockResolvedValue({
        favicon: '',
        authorLogo: '/static/img/author-avatar.webp',
        siteLogo: '/static/img/site-logo.webp',
      });
      const resAuthor = { redirect: jest.fn() } as any;
      await appController.getFavicon(resAuthor);
      expect(resAuthor.redirect).toHaveBeenCalledWith('/static/img/author-avatar.webp');

      metaProvider.getSiteInfo.mockResolvedValue({
        favicon: '',
        authorLogo: '',
        siteLogo: '/static/img/site-logo.webp',
      });
      const resSite = { redirect: jest.fn() } as any;
      await appController.getFavicon(resSite);
      expect(resSite.redirect).toHaveBeenCalledWith('/static/img/site-logo.webp');

      metaProvider.getSiteInfo.mockResolvedValue({
        favicon: '',
        authorLogo: '',
        siteLogo: '',
      });
      const resDefault = { redirect: jest.fn() } as any;
      await appController.getFavicon(resDefault);
      expect(resDefault.redirect).toHaveBeenCalledWith('/logo.svg');

      for (const selfTarget of ['/favicon.ico', '/static/img/favicon.ico']) {
        metaProvider.getSiteInfo.mockResolvedValue({
          favicon: selfTarget,
          authorLogo: '/static/img/author-avatar.webp',
        });
        const resLoopWithAuthor = { redirect: jest.fn() } as any;
        await appController.getFavicon(resLoopWithAuthor);
        expect(resLoopWithAuthor.redirect).toHaveBeenCalledWith('/static/img/author-avatar.webp');

        metaProvider.getSiteInfo.mockResolvedValue({
          favicon: selfTarget,
        });
        const resLoopDefault = { redirect: jest.fn() } as any;
        await appController.getFavicon(resLoopDefault);
        expect(resLoopDefault.redirect).toHaveBeenCalledWith('/logo.svg');
      }
    });
  });
});
