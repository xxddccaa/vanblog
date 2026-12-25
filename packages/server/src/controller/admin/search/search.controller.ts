import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Optional,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { config } from 'src/config';
import { AdminGuard } from 'src/provider/auth/auth.guard';
import { SearchEmbeddingService } from 'src/provider/search-index/search-embedding.service';
import { SearchIndexProvider } from 'src/provider/search-index/search-index.provider';
import { SettingProvider } from 'src/provider/setting/setting.provider';
import { ApiToken } from 'src/provider/swagger/token';
import { StructuredDataService } from 'src/storage/structured-data.service';
import { SearchMode, SearchSourceType } from 'src/types/search.dto';
import { applySearchSettingUpdate } from 'src/utils/searchSetting';

export const ADMIN_SEARCH_QUERY_MAX_LENGTH = 200;

@ApiTags('search')
@UseGuards(...AdminGuard)
@ApiToken
@Controller('/api/admin/search')
export class SearchController {
  constructor(
    private readonly searchIndexProvider: SearchIndexProvider,
    @Optional() private readonly settingProvider?: SettingProvider,
    @Optional() private readonly searchEmbeddingService?: SearchEmbeddingService,
    @Optional() private readonly structuredDataService?: StructuredDataService,
  ) {}

  private parseSearchType(type?: string): SearchSourceType | undefined {
    if (
      type === 'article' ||
      type === 'moment' ||
      type === 'draft' ||
      type === 'document' ||
      type === 'mindmap'
    ) {
      return type;
    }
    return undefined;
  }

  private parseSearchMode(mode?: string): SearchMode {
    if (mode === 'keyword' || mode === 'hybrid' || mode === 'auto') {
      return mode;
    }
    return 'auto';
  }

  @Get('/all')
  async searchAllContent(
    @Query('value') search: string,
    @Query('limit') limit: string = '20',
    @Query('mode') mode?: string,
    @Query('type') type?: string,
    @Req() req?: Request,
  ) {
    let normalizedSearch = '';
    if (search !== undefined) {
      if (typeof search !== 'string') {
        throw new BadRequestException('Search query must be a string');
      }
      if (search.length > ADMIN_SEARCH_QUERY_MAX_LENGTH || search.includes('\0')) {
        throw new BadRequestException(
          `Search query must be within ${ADMIN_SEARCH_QUERY_MAX_LENGTH} characters`,
        );
      }
      normalizedSearch = search;
    }

    const size = Math.min(Math.max(parseInt(limit, 10) || 20, 1), 100);
    const parsedType = this.parseSearchType(type);
    const user: any = (req as any)?.user;
    let sourceTypes: SearchSourceType[] | undefined;

    if (user?.tokenType === 'api') {
      const scopes: string[] = Array.isArray(user?.scopes) ? user.scopes : [];
      if (!scopes.includes('admin:full')) {
        if (!scopes.includes('content:read')) {
          throw new ForbiddenException('content:read scope is required to search blog content');
        }
        if (parsedType === 'mindmap') {
          throw new ForbiddenException(
            'Scoped API tokens require admin:full scope to search mindmaps',
          );
        }
        if (!parsedType) {
          sourceTypes = ['article', 'moment', 'draft', 'document'];
        }
      }
    }

    const data = await this.searchIndexProvider.searchAdmin({
      value: normalizedSearch,
      limit: size,
      mode: this.parseSearchMode(mode),
      type: parsedType,
      ...(sourceTypes ? { sourceTypes } : {}),
    });

    return {
      statusCode: 200,
      data,
    };
  }

  @Get('/status')
  async getStatus() {
    const data = await this.searchIndexProvider.getStatus();
    const stats = data.stats ?? {
      pgvectorAvailable: Boolean(data.pgvectorAvailable),
      vectorDimensions: Number(data.dimensions || 1024),
      totalChunks: Number(data.totalChunks || 0),
      publicChunks: Number(data.publicChunks || 0),
      adminChunks: Number(data.adminChunks || 0),
      embeddedChunks: Number(data.embeddedChunks || 0),
      pendingEmbeddingChunks: Number(data.pendingChunks || 0),
    };
    return {
      statusCode: 200,
      data: {
        ...data,
        stats,
        pgvectorAvailable: stats.pgvectorAvailable,
        vectorDimensions: stats.vectorDimensions,
        totalChunks: stats.totalChunks,
        publicChunks: stats.publicChunks,
        adminChunks: stats.adminChunks,
        embeddedChunks: stats.embeddedChunks,
        pendingEmbeddingChunks: stats.pendingEmbeddingChunks,
        dimensions: stats.vectorDimensions,
      },
    };
  }

  @Get('/reindex')
  async getReindexStatus() {
    const data = this.searchIndexProvider.getReindexStatus();
    return {
      statusCode: 200,
      data,
    };
  }

  @Post('/reindex')
  async startReindex(
    @Body() body?: { backfillEmbeddings?: boolean; onlyMissingEmbeddings?: boolean },
  ) {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: 'Demo site forbids modifying this setting',
      };
    }
    const data = this.searchIndexProvider.startReindexInBackground({
      backfillEmbeddings: body?.backfillEmbeddings,
      onlyMissingEmbeddings: body?.onlyMissingEmbeddings,
    });
    return {
      statusCode: 200,
      data,
    };
  }

  @Post('/test')
  async testEmbeddingConnection(@Body() body?: Record<string, unknown>) {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: 'Demo site forbids modifying this setting',
      };
    }
    if (!this.settingProvider || !this.searchEmbeddingService) {
      return {
        statusCode: 500,
        message: 'Search embedding service is unavailable',
      };
    }

    const stored = await this.settingProvider.getSearchSetting();
    const draft = body && typeof body === 'object' ? { ...body } : {};
    const draftApiKey = typeof draft.apiKey === 'string' ? draft.apiKey.trim() : '';
    const draftBaseUrl = typeof draft.baseUrl === 'string' ? draft.baseUrl.trim() : '';
    const candidateBaseUrl = draftBaseUrl || stored.baseUrl;
    const isChangingStoredBaseUrl =
      Boolean(stored.baseUrl) &&
      Boolean(candidateBaseUrl) &&
      candidateBaseUrl.replace(/\/+$/, '') !== stored.baseUrl.replace(/\/+$/, '');

    // Never forward a saved API key to a different unverified baseUrl unless the caller supplies a key explicitly.
    const effectiveDraft =
      isChangingStoredBaseUrl && !draftApiKey
        ? { ...draft, apiKey: '' }
        : draft;

    const baseSetting =
      isChangingStoredBaseUrl && !draftApiKey
        ? { ...stored, apiKey: '' }
        : stored;

    // Evaluate probe with semanticEnabled=true so unsaved credentials can be verified before enabling.
    const candidate = applySearchSettingUpdate(baseSetting, {
      ...effectiveDraft,
      semanticEnabled: true,
    });
    const pgvectorAvailable =
      typeof this.structuredDataService?.isPgvectorAvailable === 'function'
        ? await this.structuredDataService.isPgvectorAvailable()
        : false;
    const data = await this.searchEmbeddingService.testConnection(candidate, pgvectorAvailable);
    return {
      statusCode: 200,
      data,
    };
  }
}
