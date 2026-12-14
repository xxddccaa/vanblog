import { Controller, ForbiddenException, Get, Query, Req, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { AdminGuard } from 'src/provider/auth/auth.guard';
import { LogProvider } from 'src/provider/log/log.provider';
import { EventType } from 'src/provider/log/types';
import { ApiToken } from 'src/provider/swagger/token';
@ApiTags('log')
@UseGuards(...AdminGuard)
@ApiToken
@Controller('/api/admin/log')
export class LogController {
  constructor(private readonly logProvider: LogProvider) {}

  private normalizePositiveInt(value: number | string | undefined, fallback: number, max: number) {
    const parsed = parseInt(String(value ?? ''), 10);
    if (Number.isNaN(parsed) || parsed <= 0) {
      return fallback;
    }
    return Math.min(parsed, max);
  }

  @Get()
  async get(
    @Query('page') page: number,
    @Query('pageSize') pageSize: number,
    @Query('event') event: EventType,
    @Query('tail') tail?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: number,
    @Query('tokenName') tokenName?: string,
    @Query('method') method?: string,
    @Req() req?: Request,
  ) {
    const user: any = (req as any)?.user;
    if (user?.tokenType === 'api') {
      const scopes: string[] = Array.isArray(user?.scopes) ? user.scopes : [];
      if (!scopes.includes('admin:full')) {
        if (!scopes.includes('pipeline:read') || event !== EventType.RUN_PIPELINE) {
          throw new ForbiddenException(
            'Scoped API tokens can only query runPipeline logs with pipeline:read scope',
          );
        }
      }
    }
    if (event === EventType.SYSTEM && tail === 'true') {
      const data = await this.logProvider.tailSystemLog(
        cursor,
        this.normalizePositiveInt(limit, 1000, 1000),
      );
      return {
        statusCode: 200,
        data,
      };
    }
    const safePage = this.normalizePositiveInt(page, 1, 100000);
    const safePageSize = this.normalizePositiveInt(pageSize, 20, 200);
    const hasFilters = Boolean(tokenName?.trim() || method?.trim());
    const data = hasFilters
      ? await this.logProvider.searchLog(safePage, safePageSize, event, {
          tokenName,
          method,
        })
      : await this.logProvider.searchLog(safePage, safePageSize, event);
    return {
      statusCode: 200,
      data,
    };
  }
}
