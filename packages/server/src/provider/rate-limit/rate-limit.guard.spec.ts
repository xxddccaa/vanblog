import {
  Controller,
  ExecutionContext,
  Get,
  HttpException,
  HttpStatus,
  UseGuards,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { CacheProvider } from '../cache/cache.provider';
import { RateLimit, RateLimitGuard, RateLimitRule } from './index';

describe('RateLimitGuard', () => {
  const createCacheProvider = () => {
    const store = new Map<string, number>();
    return {
      store,
      incrementWithTtl: jest.fn(async (key: string) => {
        const next = (store.get(key) || 0) + 1;
        store.set(key, next);
        return next;
      }),
    };
  };

  const createResponse = () => {
    const headers = new Map<string, string>();
    return {
      headers,
      setHeader: jest.fn((name: string, value: string) => {
        headers.set(name.toLowerCase(), value);
      }),
    };
  };

  const createContext = (
    handler: () => void,
    controllerClass: new () => unknown,
    req: Record<string, any>,
    res: ReturnType<typeof createResponse>,
  ): ExecutionContext =>
    ({
      getHandler: () => handler,
      getClass: () => controllerClass,
      switchToHttp: () => ({
        getRequest: () => req,
        getResponse: () => res,
      }),
    }) as unknown as ExecutionContext;

  it('allows requests when no rate limit metadata is attached', async () => {
    class OpenController {
      handle() {}
    }

    const cache = createCacheProvider();
    const guard = new RateLimitGuard(new Reflector(), cache as any);
    const res = createResponse();
    const ctx = createContext(
      OpenController.prototype.handle,
      OpenController,
      { socket: { remoteAddress: '203.0.113.10' } },
      res,
    );

    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(cache.incrementWithTtl).not.toHaveBeenCalled();
  });

  it('returns 429 with Cache-Control: no-store and Retry-After once the limit is exceeded', async () => {
    class LimitedController {
      @RateLimit({ scope: 'test:single', limit: 2, windowSeconds: 60, message: 'Slow down' })
      handle() {}
    }

    const cache = createCacheProvider();
    const guard = new RateLimitGuard(new Reflector(), cache as any);
    const req = { socket: { remoteAddress: '203.0.113.11' } };

    for (let i = 0; i < 2; i++) {
      const res = createResponse();
      const ctx = createContext(LimitedController.prototype.handle, LimitedController, req, res);
      await expect(guard.canActivate(ctx)).resolves.toBe(true);
      expect(res.headers.size).toBe(0);
    }

    const rejectedRes = createResponse();
    const rejectedCtx = createContext(
      LimitedController.prototype.handle,
      LimitedController,
      req,
      rejectedRes,
    );

    let thrown: unknown;
    try {
      await guard.canActivate(rejectedCtx);
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(HttpException);
    const httpError = thrown as HttpException;
    expect(httpError.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
    expect(httpError.getResponse()).toEqual({
      statusCode: 429,
      message: 'Slow down',
      retryAfterSeconds: 60,
    });
    expect(rejectedRes.headers.get('cache-control')).toBe('no-store');
    expect(rejectedRes.headers.get('cdn-cache-control')).toBe('no-store');
    expect(rejectedRes.headers.get('cloudflare-cdn-cache-control')).toBe('no-store');
    expect(rejectedRes.headers.get('retry-after')).toBe('60');
  });

  it('enforces tiered rules and evaluates conditional rules only when their predicate matches', async () => {
    const rules: RateLimitRule[] = [
      { scope: 'search:general', limit: 5, windowSeconds: 60 },
      {
        scope: 'search:semantic',
        limit: 2,
        windowSeconds: 60,
        when: (req) => req?.query?.mode === 'hybrid',
      },
    ];

    class SearchController {
      @RateLimit(rules)
      search() {}
    }

    const cache = createCacheProvider();
    const guard = new RateLimitGuard(new Reflector(), cache as any);
    const baseIp = { socket: { remoteAddress: '203.0.113.12' } };

    // Two hybrid calls succeed; the third hits the stricter semantic tier.
    for (let i = 0; i < 2; i++) {
      const res = createResponse();
      const ctx = createContext(
        SearchController.prototype.search,
        SearchController,
        { ...baseIp, query: { mode: 'hybrid' } },
        res,
      );
      await expect(guard.canActivate(ctx)).resolves.toBe(true);
    }

    const semanticRes = createResponse();
    await expect(
      guard.canActivate(
        createContext(
          SearchController.prototype.search,
          SearchController,
          { ...baseIp, query: { mode: 'hybrid' } },
          semanticRes,
        ),
      ),
    ).rejects.toMatchObject({ status: HttpStatus.TOO_MANY_REQUESTS });
    expect(semanticRes.headers.get('cache-control')).toBe('no-store');

    // Keyword calls still have general quota remaining (3 already consumed, 2 left).
    for (let i = 0; i < 2; i++) {
      const res = createResponse();
      const ctx = createContext(
        SearchController.prototype.search,
        SearchController,
        { ...baseIp, query: { mode: 'keyword' } },
        res,
      );
      await expect(guard.canActivate(ctx)).resolves.toBe(true);
    }

    // Sixth overall request exceeds the general tier.
    const generalRes = createResponse();
    await expect(
      guard.canActivate(
        createContext(
          SearchController.prototype.search,
          SearchController,
          { ...baseIp, query: { mode: 'keyword' } },
          generalRes,
        ),
      ),
    ).rejects.toMatchObject({ status: HttpStatus.TOO_MANY_REQUESTS });
    expect(generalRes.headers.get('cache-control')).toBe('no-store');
  });

  it('groups IPv6 clients by /64 prefix and isolates distinct keyBuilder scopes', async () => {
    class ScopedController {
      @RateLimit({
        scope: 'scoped:resource',
        limit: 1,
        windowSeconds: 60,
        keyBuilder: (req) => String(req?.params?.id || ''),
      })
      access() {}
    }

    const cache = createCacheProvider();
    const guard = new RateLimitGuard(new Reflector(), cache as any);

    const firstRes = createResponse();
    await expect(
      guard.canActivate(
        createContext(
          ScopedController.prototype.access,
          ScopedController,
          { socket: { remoteAddress: '2001:db8:abcd:0012::1' }, params: { id: 'a' } },
          firstRes,
        ),
      ),
    ).resolves.toBe(true);

    // A different host in the same /64 shares the bucket for resource "a".
    const sameSubnetRes = createResponse();
    await expect(
      guard.canActivate(
        createContext(
          ScopedController.prototype.access,
          ScopedController,
          { socket: { remoteAddress: '2001:db8:abcd:0012::ffff' }, params: { id: 'a' } },
          sameSubnetRes,
        ),
      ),
    ).rejects.toMatchObject({ status: HttpStatus.TOO_MANY_REQUESTS });
    expect(sameSubnetRes.headers.get('cache-control')).toBe('no-store');

    // A different resource id gets its own counter.
    const otherResourceRes = createResponse();
    await expect(
      guard.canActivate(
        createContext(
          ScopedController.prototype.access,
          ScopedController,
          { socket: { remoteAddress: '2001:db8:abcd:0012::ffff' }, params: { id: 'b' } },
          otherResourceRes,
        ),
      ),
    ).resolves.toBe(true);
  });

  it('sends HTTP 429 with Cache-Control: no-store through the NestJS HTTP pipeline', async () => {
    @Controller('rate-limit-test')
    class HttpRateLimitController {
      @Get('ping')
      @UseGuards(RateLimitGuard)
      @RateLimit({ scope: 'http:ping', limit: 1, windowSeconds: 30, message: 'Rate limited' })
      ping() {
        return { ok: true };
      }
    }

    const cache = createCacheProvider();
    const moduleRef = await Test.createTestingModule({
      controllers: [HttpRateLimitController],
      providers: [RateLimitGuard, { provide: CacheProvider, useValue: cache }],
    }).compile();

    const app = moduleRef.createNestApplication();
    await app.init();

    try {
      await request(app.getHttpServer()).get('/rate-limit-test/ping').expect(200);
      const blocked = await request(app.getHttpServer()).get('/rate-limit-test/ping').expect(429);
      expect(blocked.headers['cache-control']).toBe('no-store');
      expect(blocked.headers['cdn-cache-control']).toBe('no-store');
      expect(blocked.headers['retry-after']).toBe('30');
      expect(blocked.body).toEqual({
        statusCode: 429,
        message: 'Rate limited',
        retryAfterSeconds: 30,
      });
    } finally {
      await app.close();
    }
  });
});
