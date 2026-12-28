import { Controller, Get, HttpStatus, Logger, Optional, Res } from '@nestjs/common';
import { Response } from 'express';
import { AppService } from './app.service';
import { CacheProvider } from './provider/cache/cache.provider';
import { MetaProvider } from './provider/meta/meta.provider';
import { PublicMaskProvider } from './provider/public-mask/public-mask.provider';
import { PostgresStoreService } from './storage/postgres-store.service';

export const HEALTH_CHECK_TIMEOUT_MS = 3_000;
export const HEALTH_CHECK_CACHE_TTL_MS = 2_000;

interface HealthCheckResult {
  postgresUp: boolean;
  redisUp: boolean;
}

@Controller()
export class AppController {
  private readonly logger = new Logger(AppController.name);
  private cachedHealthCheck: { expiresAt: number; result: HealthCheckResult } | null = null;
  private healthCheckInFlight: Promise<HealthCheckResult> | null = null;

  constructor(
    private readonly appService: AppService,
    private readonly metaProvider: MetaProvider,
    @Optional() private readonly publicMaskProvider?: PublicMaskProvider,
    @Optional() private readonly postgresStore?: PostgresStoreService,
    @Optional() private readonly cacheProvider?: CacheProvider,
  ) {}

  @Get()
  getHello(): string {
    return this.appService.getHello();
  }

  @Get('api/health')
  async getHealth(@Res() res: Response) {
    const { postgresUp, redisUp } = await this.getCachedHealthStatus();
    const healthy = postgresUp && redisUp;

    res.setHeader?.('Cache-Control', 'no-store');
    // Return only fixed status enums so dependency errors can never leak
    // database/Redis URLs, credentials, or internal hostnames.
    return res.status(healthy ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE).json({
      status: healthy ? 'ok' : 'error',
      checks: {
        postgres: postgresUp ? 'up' : 'down',
        redis: redisUp ? 'up' : 'down',
      },
    });
  }

  private async getCachedHealthStatus(): Promise<HealthCheckResult> {
    const now = Date.now();
    if (this.cachedHealthCheck && this.cachedHealthCheck.expiresAt > now) {
      return this.cachedHealthCheck.result;
    }
    if (this.healthCheckInFlight) {
      return await this.healthCheckInFlight;
    }
    const flight = Promise.all([this.checkPostgres(), this.checkRedis()])
      .then(([postgresUp, redisUp]) => {
        const result = { postgresUp, redisUp };
        this.cachedHealthCheck = {
          result,
          expiresAt: Date.now() + HEALTH_CHECK_CACHE_TTL_MS,
        };
        return result;
      })
      .finally(() => {
        if (this.healthCheckInFlight === flight) {
          this.healthCheckInFlight = null;
        }
      });
    this.healthCheckInFlight = flight;
    return await flight;
  }

  private async runProbeWithTimeout(probe: () => Promise<boolean>): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        probe(),
        new Promise<boolean>((resolve) => {
          timer = setTimeout(() => resolve(false), HEALTH_CHECK_TIMEOUT_MS);
          timer.unref?.();
        }),
      ]);
    } catch {
      return false;
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
    }
  }

  private async checkPostgres(): Promise<boolean> {
    if (!this.postgresStore) {
      return false;
    }
    return this.runProbeWithTimeout(async () => {
      try {
        await this.postgresStore!.query('SELECT 1');
        return true;
      } catch (error) {
        this.logger.warn(`Health check PostgreSQL probe failed: ${error?.code || 'error'}`);
        return false;
      }
    });
  }

  private async checkRedis(): Promise<boolean> {
    if (!this.cacheProvider) {
      return false;
    }
    return this.runProbeWithTimeout(async () => {
      try {
        return await this.cacheProvider!.ping();
      } catch (error) {
        this.logger.warn(`Health check Redis probe failed: ${error?.code || 'error'}`);
        return false;
      }
    });
  }

  @Get('favicon.ico')
  async getFavicon(@Res() res: Response) {
    return this.redirectToFavicon(res);
  }

  @Get('static/img/favicon.ico')
  async getRewrittenFavicon(@Res() res: Response) {
    return this.redirectToFavicon(res);
  }

  private isLoopFaviconTarget(value: string) {
    return value === '/favicon.ico' || value === '/static/img/favicon.ico';
  }

  private async resolveCandidateFavicon(value?: string) {
    const trimmed = String(value || '').trim();
    if (!trimmed || this.isLoopFaviconTarget(trimmed)) {
      return '';
    }
    if (this.publicMaskProvider) {
      // The redirect target is public; fall back to the next icon candidate if it would
      // reveal a masked term.
      const masker = await this.publicMaskProvider.getMasker();
      if (masker.hasHit(trimmed)) {
        return '';
      }
    }
    return trimmed;
  }

  private async redirectToFavicon(res: Response) {
    const siteInfo = await this.metaProvider.getSiteInfo();
    const candidates = [siteInfo?.favicon, siteInfo?.authorLogo, siteInfo?.siteLogo];
    let resolved = '';
    for (const candidate of candidates) {
      resolved = await this.resolveCandidateFavicon(candidate);
      if (resolved) {
        break;
      }
    }

    res.redirect(resolved || '/logo.svg');
  }
}
