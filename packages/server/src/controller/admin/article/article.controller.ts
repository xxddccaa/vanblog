import { Body, ConflictException, Controller, Delete, Get, Logger, Optional, Param, Post, Put, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ApiHeader, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { config } from 'src/config';
import { ZodValidationPipe } from 'src/pipe/zod-validation.pipe';
import { batchUpdateArticleSchema } from 'src/types/validation.schemas';
import { BatchUpdateArticlesDto, CreateArticleDto, UpdateArticleDto } from 'src/types/article.dto';
import { SortOrder } from 'src/types/sort';
import { ArticleProvider } from 'src/provider/article/article.provider';
import { AdminGuard } from 'src/provider/auth/auth.guard';
import { ISRProvider } from 'src/provider/isr/isr.provider';
import { PipelineProvider } from 'src/provider/pipeline/pipeline.provider';
import { SearchIndexProvider } from 'src/provider/search-index/search-index.provider';
import { ApiToken } from 'src/provider/swagger/token';
@ApiTags('article')
@ApiToken
@UseGuards(...AdminGuard)
@Controller('/api/admin/article')
export class ArticleController {
  private readonly logger = new Logger(ArticleController.name);

  constructor(
    private readonly articleProvider: ArticleProvider,
    private readonly isrProvider: ISRProvider,
    private readonly pipelineProvider: PipelineProvider,
    @Optional() private readonly searchIndexProvider?: SearchIndexProvider,
  ) {}

  private normalizePositiveInt(value: string | number | undefined, fallback: number, max: number) {
    const parsed = parseInt(String(value ?? ''), 10);
    if (Number.isNaN(parsed) || parsed <= 0) {
      return fallback;
    }
    return Math.min(parsed, max);
  }

  private triggerSearchSyncAsync(task: Promise<any> | undefined, reason: string) {
    if (!task) return;
    void Promise.resolve(task).catch((error) => {
      this.logger.error(`[SearchSync] ${reason} failed: ${error?.message || error}`, error?.stack);
    });
  }

  private triggerIsrAsync(task: Promise<any>, reason: string) {
    void Promise.resolve(task).catch((error) => {
      this.logger.error(`[ISR] ${reason} failed: ${error?.message || error}`, error?.stack);
    });
  }

  private isSuperAdminSession(request: any): boolean {
    return request?.user?.id === 0 && request?.user?.tokenType !== 'api';
  }

  private sanitizeArticlePayloadForRequester(request: any, payload: any) {
    if (this.isSuperAdminSession(request) || !payload) {
      return payload;
    }

    if (Array.isArray(payload?.articles)) {
      return {
        ...payload,
        articles: payload.articles.map((article: any) => {
          const base =
            typeof article?.toObject === 'function'
              ? article.toObject()
              : article?._doc || article || {};
          return {
            ...base,
            password: undefined,
          };
        }),
      };
    }

    const base =
      typeof payload?.toObject === 'function' ? payload.toObject() : payload?._doc || payload || {};
    return {
      ...base,
      password: undefined,
    };
  }

  @Get('/')
  async getByOption(
    @Req() req: any,
    @Query('page') page: number,
    @Query('pageSize') pageSize = 5,
    @Query('toListView') toListView = false,
    @Query('regMatch') regMatch = true,
    @Query('category') category?: string,
    @Query('tags') tags?: string,
    @Query('title') title?: string,
    @Query('sortCreatedAt') sortCreatedAt?: SortOrder,
    @Query('sortTop') sortTop?: SortOrder,
    @Query('sortViewer') sortViewer?: SortOrder,
    @Query('startTime') startTime?: string,
    @Query('endTime') endTime?: string,
    @Query('hidden') hidden?: string,
    @Query('private') isPrivate?: string,
    @Query('contentFormat') contentFormat?: string,
    @Query('hasTop') hasTop?: string,
    @Query('seriesId') seriesId?: string,
  ) {
    const parsedHidden = hidden === 'true' ? true : hidden === 'false' ? false : undefined;
    const parsedPrivate = isPrivate === 'true' ? true : isPrivate === 'false' ? false : undefined;
    const parsedFormat: 'markdown' | 'html' | undefined =
      contentFormat === 'markdown' || contentFormat === 'html' ? contentFormat : undefined;
    const parsedHasTop = hasTop === 'true' ? true : hasTop === 'false' ? false : undefined;
    const parsedSeriesId = seriesId ? this.normalizePositiveInt(seriesId, 0, Number.MAX_SAFE_INTEGER) : 0;
    const option = {
      page: this.normalizePositiveInt(page, 1, 100000),
      pageSize: this.normalizePositiveInt(pageSize, 5, 100),
      category,
      tags,
      title,
      sortCreatedAt,
      sortTop,
      startTime,
      endTime,
      toListView,
      regMatch,
      sortViewer,
      hidden: parsedHidden,
      private: parsedPrivate,
      contentFormat: parsedFormat,
      hasTop: parsedHasTop,
      seriesId: parsedSeriesId > 0 ? parsedSeriesId : undefined,
    };
    const data = await this.articleProvider.getByOption(option, false);
    return {
      statusCode: 200,
      data: this.sanitizeArticlePayloadForRequester(req, data),
    };
  }

  @Post('/batch-update')
  async batchUpdate(
    @Body(new ZodValidationPipe(batchUpdateArticleSchema)) body: BatchUpdateArticlesDto,
  ) {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: '演示站禁止批量修改文章！',
      };
    }
    const data = await this.articleProvider.batchUpdate(body);
    if (data.updatedIds?.length) {
      this.isrProvider.activeAll('Batch article update triggered incremental rendering');
      for (const id of data.updatedIds) {
        this.triggerSearchSyncAsync(
          this.searchIndexProvider?.syncSource('article', id, 'article batch update'),
          'Article batch update',
        );
      }
      this.refreshTagPagesAsync('Article batch update');
    }
    return {
      statusCode: 200,
      data,
    };
  }

  @Get('/search')
  async searchArticle(@Query('value') search: string) {
    const data = await this.articleProvider.searchByString(search, true);
    return {
      statusCode: 200,
      data: {
        total: data.length,
        data: this.articleProvider.toSearchResult(data),
      },
    };
  }

  @Get('/:id/revisions')
  async getRevisions(@Param('id') id: number, @Query('limit') limit = 30) {
    const articleId = this.normalizePositiveInt(id, 0, Number.MAX_SAFE_INTEGER);
    if (!articleId) {
      return {
        statusCode: 400,
        message: 'Invalid article id',
      };
    }
    const safeLimit = this.normalizePositiveInt(limit, 30, 100);
    const data = await this.articleProvider.listRevisions(articleId, safeLimit);
    return {
      statusCode: 200,
      data,
    };
  }

  @Get('/:id/revisions/:revisionId')
  async getRevision(@Param('id') id: number, @Param('revisionId') revisionId: number) {
    const articleId = this.normalizePositiveInt(id, 0, Number.MAX_SAFE_INTEGER);
    const targetRevisionId = this.normalizePositiveInt(revisionId, 0, Number.MAX_SAFE_INTEGER);
    if (!articleId || !targetRevisionId) {
      return {
        statusCode: 400,
        message: 'Invalid article or revision id',
      };
    }
    const data = await this.articleProvider.getRevision(articleId, targetRevisionId);
    return {
      statusCode: 200,
      data,
    };
  }

  @Post('/:id/revisions/:revisionId/restore')
  async restoreRevision(
    @Req() req: any,
    @Param('id') id: number,
    @Param('revisionId') revisionId: number,
  ) {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: 'Demo site prohibits modifying articles',
      };
    }

    const articleId = this.normalizePositiveInt(id, 0, Number.MAX_SAFE_INTEGER);
    const targetRevisionId = this.normalizePositiveInt(revisionId, 0, Number.MAX_SAFE_INTEGER);
    if (!articleId || !targetRevisionId) {
      return {
        statusCode: 400,
        message: 'Invalid article or revision id',
      };
    }

    const beforeObj = await this.articleProvider.getById(articleId, 'admin');
    const data = await this.articleProvider.restoreRevision(articleId, targetRevisionId);

    this.triggerIsrAsync(
      this.isrProvider.activeArticleById(articleId, 'update', beforeObj),
      'Article revision restore',
    );
    this.triggerSearchSyncAsync(
      this.searchIndexProvider?.syncSource('article', articleId, 'article revision restore'),
      'Article revision restore',
    );
    this.refreshTagPagesAsync('Article revision restore');

    return {
      statusCode: 200,
      data: {
        ...data,
        article: this.sanitizeArticlePayloadForRequester(req, data?.article),
      },
    };
  }

  @Get('/:id')
  async getOneByIdOrPathname(@Req() req: any, @Param('id') id: string) {
    const data = await this.articleProvider.getByIdOrPathname(id, 'admin');
    return {
      statusCode: 200,
      data: this.sanitizeArticlePayloadForRequester(req, data),
    };
  }

  @Put('/:id')
  async updateArticle(
    @Param('id') id: number,
    @Body() updateArticleDto: UpdateArticleDto,
    @Res({ passthrough: true }) res?: Response,
  ) {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: '演示站禁止修改此项！',
      };
    }

    const articleId = this.normalizePositiveInt(id, 0, Number.MAX_SAFE_INTEGER);
    if (!articleId) {
      return {
        statusCode: 400,
        message: '文章 ID 无效',
      };
    }

    const { expectedUpdatedAt, ...updatePayload } = updateArticleDto || ({} as UpdateArticleDto);
    const hasExpectedUpdatedAt =
      expectedUpdatedAt !== undefined && expectedUpdatedAt !== null && expectedUpdatedAt !== '';
    let expectedUpdatedAtTime: number | null = null;
    if (hasExpectedUpdatedAt) {
      expectedUpdatedAtTime = new Date(expectedUpdatedAt).getTime();
      if (Number.isNaN(expectedUpdatedAtTime)) {
        res?.status(400);
        return {
          statusCode: 400,
          message: 'Invalid expectedUpdatedAt timestamp',
        };
      }
    }

    // 验证自定义路径名不能为纯数字
    if (updatePayload.pathname && /^\d+$/.test(updatePayload.pathname.trim())) {
      return {
        statusCode: 400,
        message: '自定义路径名不能为纯数字，避免与文章ID冲突',
      };
    }

    // 验证自定义路径名的唯一性
    if (updatePayload.pathname && updatePayload.pathname.trim()) {
      const existingArticle = await this.articleProvider.getByPathName(
        updatePayload.pathname.trim(),
        'admin',
      );
      if (existingArticle && existingArticle.id !== articleId) {
        return {
          statusCode: 400,
          message: `自定义路径名 "${updatePayload.pathname.trim()}" 已被其他文章使用，请使用不同的路径名`,
        };
      }
    }

    // 获取更新前的文章信息，用于增量渲染比较
    const beforeObj = await this.articleProvider.getById(articleId, 'admin');
    if (expectedUpdatedAtTime !== null) {
      const currentUpdatedAt = beforeObj?.updatedAt ?? null;
      const currentUpdatedAtTime = currentUpdatedAt ? new Date(currentUpdatedAt).getTime() : NaN;
      if (!beforeObj || Number.isNaN(currentUpdatedAtTime) || currentUpdatedAtTime !== expectedUpdatedAtTime) {
        res?.status(409);
        return {
          statusCode: 409,
          message: 'Article was modified by another session',
          data: {
            updatedAt: currentUpdatedAt,
          },
        };
      }
    }

    let data: any;
    try {
      data =
        expectedUpdatedAtTime !== null
          ? await this.articleProvider.updateById(
              articleId,
              updatePayload,
              undefined,
              undefined,
              { expectedUpdatedAt: new Date(expectedUpdatedAtTime).toISOString() },
            )
          : await this.articleProvider.updateById(articleId, updatePayload);
    } catch (error) {
      if (error instanceof ConflictException) {
        res?.status(409);
        const body = error.getResponse();
        return typeof body === 'object' && body !== null
          ? body
          : { statusCode: 409, message: 'Article was modified by another session' };
      }
      throw error;
    }

    // 使用精确的增量渲染，而不是全量渲染
    this.triggerIsrAsync(this.isrProvider.activeArticleById(articleId, 'update', beforeObj), '文章更新');
    this.triggerSearchSyncAsync(
      this.searchIndexProvider?.syncSource('article', articleId, 'article update'),
      'Article update',
    );

    this.refreshTagPagesAsync('文章更新');

    return {
      statusCode: 200,
      data,
    };
  }

  @Post()
  async createArticle(@Body() createArticleDto: CreateArticleDto, @Req() req?: any) {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: '演示站禁止修改此项！',
      };
    }

    // 验证自定义路径名不能为纯数字
    if (createArticleDto.pathname && /^\d+$/.test(createArticleDto.pathname.trim())) {
      return {
        statusCode: 400,
        message: '自定义路径名不能为纯数字，避免与文章ID冲突',
      };
    }

    // 验证自定义路径名的唯一性
    if (createArticleDto.pathname && createArticleDto.pathname.trim()) {
      const existingArticle = await this.articleProvider.getByPathName(
        createArticleDto.pathname.trim(),
        'admin',
      );
      if (existingArticle) {
        return {
          statusCode: 400,
          message: `自定义路径名 "${createArticleDto.pathname.trim()}" 已被其他文章使用，请使用不同的路径名`,
        };
      }
    }

    const data = await this.articleProvider.create(createArticleDto);

    // 使用精确的增量渲染，而不是全量渲染
    this.triggerIsrAsync(this.isrProvider.activeArticleById(data.id, 'create'), '文章创建');
    this.triggerSearchSyncAsync(
      this.searchIndexProvider?.syncSource('article', data.id, 'article create'),
      'Article create',
    );

    this.refreshTagPagesAsync('文章创建');

    return {
      statusCode: 200,
      data: this.sanitizeArticlePayloadForRequester(req, data),
    };
  }

  @Post('searchByLink')
  async searchArtcilesByLink(@Body() searchDto: { link: string }) {
    const data = await this.articleProvider.searchArticlesByLink(searchDto?.link || '');
    return {
      statusCode: 200,
      data,
    };
  }

  @Delete('/:id')
  async deleteArticle(@Param('id') id: number) {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: '演示站禁止修改此项！',
      };
    }

    const articleId = this.normalizePositiveInt(id, 0, Number.MAX_SAFE_INTEGER);
    if (!articleId) {
      return {
        statusCode: 400,
        message: '文章 ID 无效',
      };
    }

    // 获取删除前的文章信息
    const beforeObj = await this.articleProvider.getById(articleId, 'admin');
    const data = await this.articleProvider.deleteById(articleId);

    // 删除文章后按受影响页面做定向刷新，避免整站缓存联动失效
    this.triggerIsrAsync(this.isrProvider.activeArticleById(articleId, 'delete', beforeObj), '文章删除');
    this.triggerSearchSyncAsync(
      this.searchIndexProvider?.deleteSource('article', articleId),
      'Article delete',
    );

    this.refreshTagPagesAsync('文章删除');

    return {
      statusCode: 200,
      data,
    };
  }

  @Post('/reorder')
  async reorderArticles() {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: '演示站禁止修改此项！',
      };
    }

    try {
      const data = await this.articleProvider.reorderArticleIds();

      // 触发全量ISR更新，因为文章ID都变了
      this.isrProvider.activeAll('文章重排', undefined, { forceActice: true });
      this.triggerSearchSyncAsync(
        this.searchIndexProvider?.rebuildAll({ backfillEmbeddings: true }),
        'Article reorder',
      );

      this.refreshTagPagesAsync('文章重排');

      return {
        statusCode: 200,
        data,
      };
    } catch (error) {
      return {
        statusCode: 500,
        message: `文章重排失败: ${error.message}`,
      };
    }
  }

  @Post('/fix-negative-ids')
  async fixNegativeIds() {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: '演示站禁止修改此项！',
      };
    }

    try {
      const data = await this.articleProvider.fixNegativeIds();
      this.isrProvider.activeAll('修复负数文章 ID 触发增量渲染！', undefined, {
        forceActice: true,
      });
      this.triggerSearchSyncAsync(
        this.searchIndexProvider?.rebuildAll({ backfillEmbeddings: true }),
        'Fix negative IDs',
      );

      return {
        statusCode: 200,
        data,
      };
    } catch (error) {
      return {
        statusCode: 500,
        message: `修复负数ID失败: ${error.message}`,
      };
    }
  }

  @Post('/cleanup-temp-ids')
  async cleanupTempIds() {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: '演示站禁止修改此项！',
      };
    }

    try {
      const data = await this.articleProvider.cleanupTempIds();
      this.isrProvider.activeAll('清理临时文章 ID 触发增量渲染！', undefined, {
        forceActice: true,
      });
      this.triggerSearchSyncAsync(
        this.searchIndexProvider?.rebuildAll({ backfillEmbeddings: true }),
        'Cleanup temp IDs',
      );

      return {
        statusCode: 200,
        data,
      };
    } catch (error) {
      return {
        statusCode: 500,
        message: `清理临时ID失败: ${error.message}`,
      };
    }
  }

  @Post('/cleanup-duplicate-pathnames')
  async cleanupDuplicatePathnames() {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: '演示站禁止修改此项！',
      };
    }

    try {
      const data = await this.articleProvider.cleanupDuplicatePathnames();
      this.isrProvider.activeAll('清理重复路径名触发增量渲染！', undefined, {
        forceActice: true,
      });
      this.triggerSearchSyncAsync(
        this.searchIndexProvider?.syncPublicArticlesForMaskOrCategoryChange('cleanup duplicate pathnames'),
        'Cleanup duplicate pathnames',
      );

      return {
        statusCode: 200,
        data,
        message: `已清理 ${data.cleanedCount} 篇文章的重复路径名`,
      };
    } catch (error) {
      return {
        statusCode: 500,
        message: `清理重复路径名失败: ${error.message}`,
      };
    }
  }

  /**
   * 标签数据已在主流程更新，这里只做标签页 ISR 刷新
   */
  private refreshTagPagesAsync(operation: string) {
    setTimeout(async () => {
      try {
        this.isrProvider.activeUrl('/tag', false);
        this.isrProvider.activePath('tag');
        this.logger.log(`[${operation}] Tag page refresh triggered`);
      } catch (error) {
        this.logger.error(
          `[${operation}] Tag page refresh failed: ${(error as any)?.message || error}`,
          (error as any)?.stack,
        );
      }
    }, 500);
  }
}
