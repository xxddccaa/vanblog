import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';
import { CacheProvider } from '../cache/cache.provider';
import { getRateLimitBucket, getRequestIp } from '../log/utils';
import { RATE_LIMIT_METADATA_KEY, RateLimitRule } from './rate-limit.decorator';

const DEFAULT_RATE_LIMIT_MESSAGE = 'Too many requests, please try again later';

@Injectable()
export class RateLimitGuard implements CanActivate {
  private readonly logger = new Logger(RateLimitGuard.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly cacheProvider: CacheProvider,
  ) {}

  private buildCacheKey(rule: RateLimitRule, bucket: string, req: Request): string {
    const suffix = rule.keyBuilder ? String(rule.keyBuilder(req) ?? '') : '';
    const rawIdentity = suffix ? `${bucket}\0${suffix}` : bucket;
    const digest = createHash('sha256').update(rawIdentity).digest('hex').slice(0, 32);
    return `rate-limit:${rule.scope}:${digest}`;
  }

  private setNoStoreHeaders(res: Response | undefined, windowSeconds: number): void {
    if (!res || typeof res.setHeader !== 'function') {
      return;
    }
    // Prevent CDNs and browsers from caching a visitor-specific 429 error.
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('CDN-Cache-Control', 'no-store');
    res.setHeader('Cloudflare-CDN-Cache-Control', 'no-store');
    res.setHeader('Retry-After', String(windowSeconds));
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const rules = this.reflector.getAllAndOverride<RateLimitRule[]>(RATE_LIMIT_METADATA_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!Array.isArray(rules) || rules.length === 0) {
      return true;
    }

    const http = context.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();
    const bucket = getRateLimitBucket(getRequestIp(req));

    for (const rule of rules) {
      if (rule.when && !rule.when(req)) {
        continue;
      }
      const limit = Math.floor(Number(rule.limit));
      const windowSeconds = Math.floor(Number(rule.windowSeconds));
      if (
        !Number.isFinite(limit) ||
        limit <= 0 ||
        !Number.isFinite(windowSeconds) ||
        windowSeconds <= 0
      ) {
        continue;
      }

      const key = this.buildCacheKey(rule, bucket, req);
      const count = await this.cacheProvider.incrementWithTtl(key, windowSeconds);
      if (count > limit) {
        this.setNoStoreHeaders(res, windowSeconds);
        this.logger.warn(
          `Rate limit exceeded: scope=${rule.scope} bucket=${bucket} count=${count} limit=${limit} window=${windowSeconds}s`,
        );
        throw new HttpException(
          {
            statusCode: HttpStatus.TOO_MANY_REQUESTS,
            message: rule.message || DEFAULT_RATE_LIMIT_MESSAGE,
            retryAfterSeconds: windowSeconds,
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    }

    return true;
  }
}
