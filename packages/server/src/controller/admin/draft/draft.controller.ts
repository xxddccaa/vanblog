import { Body, ConflictException, Controller, Delete, Get, Logger, Optional, Param, Post, Put, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import {
  BatchUpdateDraftsDto,
  CreateDraftDto,
  PublishDraftDto,
  ScheduleDraftDto,
  UpdateDraftDto,
} from 'src/types/draft.dto';
import { SortOrder } from 'src/types/sort';
import { AdminGuard } from 'src/provider/auth/auth.guard';
import { DraftProvider } from 'src/provider/draft/draft.provider';
import { ArticleProvider } from 'src/provider/article/article.provider';
import { ISRProvider } from 'src/provider/isr/isr.provider';
import { config } from 'src/config';
import { ZodValidationPipe } from 'src/pipe/zod-validation.pipe';
import { batchUpdateDraftSchema } from 'src/types/validation.schemas';
import { PipelineProvider } from 'src/provider/pipeline/pipeline.provider';
import { ApiToken } from 'src/provider/swagger/token';
import { DocumentProvider } from 'src/provider/document/document.provider';
import { SearchIndexProvider } from 'src/provider/search-index/search-index.provider';
import { normalizeContentFormat } from 'src/types/content-format';

@ApiTags('draft')
@UseGuards(...AdminGuard)
@ApiToken
@Controller('/api/admin/draft')
export class DraftController {
  private readonly logger = new Logger(DraftController.name);

  constructor(
    private readonly draftProvider: DraftProvider,
    private readonly articleProvider: ArticleProvider,
    private readonly isrProvider: ISRProvider,
    private readonly pipelineProvider: PipelineProvider,
    private readonly documentProvider: DocumentProvider,
    @Optional() private readonly searchIndexProvider?: SearchIndexProvider,
  ) {}

  private sanitizeDraftPayload(payload: any): any {
    if (!payload) {
      return payload;
    }
    if (Array.isArray(payload?.drafts)) {
      return {
        ...payload,
        drafts: payload.drafts.map((item: any) => this.sanitizeDraftPayload(item)),
      };
    }
    if (
      payload?.scheduledOptions &&
      typeof payload.scheduledOptions === 'object' &&
      'password' in payload.scheduledOptions
    ) {
      const { password, ...restOptions } = payload.scheduledOptions;
      return {
        ...payload,
        scheduledOptions: {
          ...restOptions,
          ...(password ? { hasPassword: true } : {}),
        },
      };
    }
    return payload;
  }

  private normalizePositiveInt(value: string | number | undefined, fallback: number, max: number) {
    const parsed = parseInt(String(value ?? ''), 10);
    if (Number.isNaN(parsed) || parsed <= 0) {
      return fallback;
    }
    return Math.min(parsed, max);
  }

  @Get('/')
  async getByOption(
    @Query('page') page: number,
    @Query('pageSize') pageSize = 5,
    @Query('toListView') toListView = false,
    @Query('category') category?: string,
    @Query('tags') tags?: string,
    @Query('title') title?: string,
    @Query('sortCreatedAt') sortCreatedAt?: SortOrder,
    @Query('startTime') startTime?: string,
    @Query('endTime') endTime?: string,
    @Query('contentFormat') contentFormat?: string,
    @Query('scheduled') scheduled?: string,
  ) {
    const normalizedFormat: 'markdown' | 'html' | undefined =
      contentFormat === 'markdown' || contentFormat === 'html' ? contentFormat : undefined;
    const normalizedScheduled =
      scheduled === 'true' ? true : scheduled === 'false' ? false : undefined;
    const option = {
      page: this.normalizePositiveInt(page, 1, 100000),
      pageSize: this.normalizePositiveInt(pageSize, 5, 100),
      category,
      tags,
      title,
      sortCreatedAt,
      startTime,
      endTime,
      toListView,
      contentFormat: normalizedFormat,
      scheduled: normalizedScheduled,
    };
    const data = await this.draftProvider.getByOption(option);
    return {
      statusCode: 200,
      data: this.sanitizeDraftPayload(data),
    };
  }

  @Post('/batch-update')
  async batchUpdate(
    @Body(new ZodValidationPipe(batchUpdateDraftSchema)) body: BatchUpdateDraftsDto,
  ) {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: '演示站禁止批量修改草稿！',
      };
    }
    const data = await this.draftProvider.batchUpdate(body);
    if (this.searchIndexProvider && typeof this.searchIndexProvider.syncSource === 'function') {
      for (const id of data.updatedIds || []) {
        void this.searchIndexProvider.syncSource('draft', id, 'draft batch update').catch(() => undefined);
      }
    }
    return {
      statusCode: 200,
      data,
    };
  }

  @Get('/search')
  async searchDraft(@Query('value') search: string) {
    const data = await this.draftProvider.searchByString(search);
    return {
      statusCode: 200,
      data: {
        total: data.length,
        data: data.map((draft) => ({
          id: draft.id,
          title: draft.title,
          category: draft.category,
          tags: draft.tags,
          createdAt: draft.createdAt,
          updatedAt: draft.updatedAt,
        })),
      },
    };
  }

  @Get('/:id/revisions')
  async getRevisions(@Param('id') id: number, @Query('limit') limit = 30) {
    const draftId = this.normalizePositiveInt(id, 0, Number.MAX_SAFE_INTEGER);
    if (!draftId) {
      return {
        statusCode: 400,
        message: 'Invalid draft id',
      };
    }
    const safeLimit = this.normalizePositiveInt(limit, 30, 100);
    const data = await this.draftProvider.listRevisions(draftId, safeLimit);
    return {
      statusCode: 200,
      data,
    };
  }

  @Get('/:id/revisions/:revisionId')
  async getRevision(@Param('id') id: number, @Param('revisionId') revisionId: number) {
    const draftId = this.normalizePositiveInt(id, 0, Number.MAX_SAFE_INTEGER);
    const targetRevisionId = this.normalizePositiveInt(revisionId, 0, Number.MAX_SAFE_INTEGER);
    if (!draftId || !targetRevisionId) {
      return {
        statusCode: 400,
        message: 'Invalid draft or revision id',
      };
    }
    const data = await this.draftProvider.getRevision(draftId, targetRevisionId);
    return {
      statusCode: 200,
      data,
    };
  }

  @Post('/:id/revisions/:revisionId/restore')
  async restoreRevision(@Param('id') id: number, @Param('revisionId') revisionId: number) {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: '演示站禁止恢复草稿版本！',
      };
    }
    const draftId = this.normalizePositiveInt(id, 0, Number.MAX_SAFE_INTEGER);
    const targetRevisionId = this.normalizePositiveInt(revisionId, 0, Number.MAX_SAFE_INTEGER);
    if (!draftId || !targetRevisionId) {
      return {
        statusCode: 400,
        message: 'Invalid draft or revision id',
      };
    }
    const data = await this.draftProvider.restoreRevision(draftId, targetRevisionId);
    if (this.searchIndexProvider && typeof this.searchIndexProvider.syncSource === 'function') {
      void this.searchIndexProvider.syncSource('draft', draftId, 'draft revision restore').catch(() => undefined);
    }
    return {
      statusCode: 200,
      data: {
        ...data,
        draft: this.sanitizeDraftPayload(data?.draft),
      },
    };
  }

  @Get('/:id')
  async getOne(@Param('id') id: number) {
    const draftId = this.normalizePositiveInt(id, 0, Number.MAX_SAFE_INTEGER);
    if (!draftId) {
      return {
        statusCode: 400,
        message: '草稿 ID 无效',
      };
    }
    const data = await this.draftProvider.findById(draftId);
    return {
      statusCode: 200,
      data: this.sanitizeDraftPayload(data),
    };
  }

  @Put('/:id')
  async update(
    @Param('id') id: number,
    @Body() updateDto: UpdateDraftDto,
    @Res({ passthrough: true }) res?: Response,
  ) {
    const draftId = this.normalizePositiveInt(id, 0, Number.MAX_SAFE_INTEGER);
    if (!draftId) {
      return {
        statusCode: 400,
        message: '草稿 ID 无效',
      };
    }

    const { expectedUpdatedAt, ...initialPayload } = updateDto || ({} as UpdateDraftDto);
    const hasExpectedUpdatedAt =
      expectedUpdatedAt !== undefined && expectedUpdatedAt !== null && expectedUpdatedAt !== '';
    let expectedUpdatedAtIso: string | null = null;
    if (hasExpectedUpdatedAt) {
      const expectedUpdatedAtTime = new Date(expectedUpdatedAt).getTime();
      if (Number.isNaN(expectedUpdatedAtTime)) {
        res?.status(400);
        return {
          statusCode: 400,
          message: 'Invalid expectedUpdatedAt timestamp',
        };
      }
      expectedUpdatedAtIso = new Date(expectedUpdatedAtTime).toISOString();
      const existingDraft = await this.draftProvider.findById(draftId);
      const currentUpdatedAt = existingDraft?.updatedAt ?? null;
      const currentUpdatedAtTime = currentUpdatedAt ? new Date(currentUpdatedAt).getTime() : NaN;
      if (
        !existingDraft ||
        Number.isNaN(currentUpdatedAtTime) ||
        currentUpdatedAtTime !== expectedUpdatedAtTime
      ) {
        res?.status(409);
        return {
          statusCode: 409,
          message: 'Draft was modified by another session',
          data: {
            updatedAt: currentUpdatedAt,
          },
        };
      }
    }

    let updatePayload: UpdateDraftDto = initialPayload;
    const result = await this.pipelineProvider.dispatchEvent('beforeUpdateDraft', updatePayload);
    if (result.length > 0) {
      const lastResult = result[result.length - 1];
      const lastOuput = lastResult.output;
      if (lastOuput) {
        updatePayload = lastOuput;
      }
    }
    let data: any;
    try {
      data =
        expectedUpdatedAtIso !== null
          ? await this.draftProvider.updateById(draftId, updatePayload, {
              expectedUpdatedAt: expectedUpdatedAtIso,
            })
          : await this.draftProvider.updateById(draftId, updatePayload);
    } catch (error) {
      if (error instanceof ConflictException) {
        res?.status(409);
        const body = error.getResponse();
        return typeof body === 'object' && body !== null
          ? body
          : { statusCode: 409, message: 'Draft was modified by another session' };
      }
      throw error;
    }
    const updated = await this.draftProvider.findById(draftId);
    this.pipelineProvider.dispatchEvent('afterUpdateDraft', updated);
    if (this.searchIndexProvider && typeof this.searchIndexProvider.syncSource === 'function') {
      void this.searchIndexProvider.syncSource('draft', draftId, 'draft update').catch(() => undefined);
    }
    return {
      statusCode: 200,
      data,
    };
  }

  @Post()
  async create(@Req() req: any, @Body() createDto: CreateDraftDto) {
    const author = req?.user?.nickname || undefined;
    if (!createDto.author) {
      createDto.author = author;
    }
    const result = await this.pipelineProvider.dispatchEvent('beforeUpdateDraft', createDto);
    if (result.length > 0) {
      const lastResult = result[result.length - 1];
      const lastOuput = lastResult.output;
      if (lastOuput) {
        createDto = lastOuput;
      }
    }
    const data = await this.draftProvider.create(createDto);
    this.pipelineProvider.dispatchEvent('afterUpdateDraft', data);
    if (this.searchIndexProvider && typeof this.searchIndexProvider.syncSource === 'function' && data?.id !== undefined) {
      void this.searchIndexProvider.syncSource('draft', data.id, 'draft create').catch(() => undefined);
    }
    return {
      statusCode: 200,
      data: this.sanitizeDraftPayload(data),
    };
  }
  private sanitizePublishedArticleForRequester(request: any, payload: any) {
    const isSuperAdminSession =
      request?.user?.id === 0 && request?.user?.tokenType !== 'api';
    if (isSuperAdminSession || !payload || typeof payload !== 'object') {
      return payload;
    }
    const base =
      typeof payload?.toObject === 'function' ? payload.toObject() : payload?._doc || payload;
    const { password: _password, ...rest } = base;
    return rest;
  }

  @Post('/publish')
  async publish(@Query('id') id: number, @Body() publishDto: PublishDraftDto, @Req() req?: any) {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: '演示站禁止发布草稿！',
      };
    }

    const draftId = this.normalizePositiveInt(id, 0, Number.MAX_SAFE_INTEGER);
    if (!draftId) {
      return {
        statusCode: 400,
        message: '草稿 ID 无效',
      };
    }

    // 验证自定义路径名不能为纯数字
    if (publishDto.pathname && /^\d+$/.test(publishDto.pathname.trim())) {
      return {
        statusCode: 400,
        message: '自定义路径名不能为纯数字，避免与文章ID冲突',
      };
    }

    // 验证自定义路径名的唯一性
    if (publishDto.pathname && publishDto.pathname.trim()) {
      // 检查是否已有文章使用了相同的自定义路径名
      const existingArticleByPathname = await this.articleProvider.getByPathName(
        publishDto.pathname.trim(),
        'admin',
      );
      if (existingArticleByPathname) {
        return {
          statusCode: 400,
          message: `自定义路径名 "${publishDto.pathname.trim()}" 已被其他文章使用，请使用不同的路径名`,
        };
      }
    }

    const result = await this.pipelineProvider.dispatchEvent('beforeUpdateArticle', publishDto);
    if (result.length > 0) {
      const lastResult = result[result.length - 1];
      const lastOuput = lastResult.output;
      if (lastOuput) {
        publishDto = lastOuput;
      }
    }
    const data = await this.draftProvider.publish(draftId, publishDto);
    this.isrProvider.activeAll('发布草稿触发增量渲染！');
    this.pipelineProvider.dispatchEvent('afterUpdateArticle', data);
    if (this.searchIndexProvider) {
      if (typeof this.searchIndexProvider.deleteSource === 'function') {
        void this.searchIndexProvider.deleteSource('draft', draftId).catch(() => undefined);
      }
      if (typeof this.searchIndexProvider.syncSource === 'function' && data?.id !== undefined) {
        void this.searchIndexProvider.syncSource('article', data.id, 'draft publish').catch(() => undefined);
      }
    }

    this.refreshTagPagesAsync('草稿发布');

    return {
      statusCode: 200,
      data: this.sanitizePublishedArticleForRequester(req, data),
    };
  }

  @Post('/:id/schedule')
  async schedulePublish(@Param('id') id: number, @Body() scheduleDto: ScheduleDraftDto) {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: '演示站禁止定时发布草稿！',
      };
    }

    const draftId = this.normalizePositiveInt(id, 0, Number.MAX_SAFE_INTEGER);
    if (!draftId) {
      return {
        statusCode: 400,
        message: '草稿 ID 无效',
      };
    }

    const data = await this.draftProvider.schedulePublish(draftId, scheduleDto);
    return {
      statusCode: 200,
      data: this.sanitizeDraftPayload(data),
    };
  }

  @Delete('/:id')
  async delete(@Param('id') id: number) {
    const draftId = this.normalizePositiveInt(id, 0, Number.MAX_SAFE_INTEGER);
    if (!draftId) {
      return {
        statusCode: 400,
        message: '草稿 ID 无效',
      };
    }
    const toDeleteDraft = await this.draftProvider.findById(draftId);
    const data = await this.draftProvider.deleteById(draftId);
    this.pipelineProvider.dispatchEvent('deleteDraft', toDeleteDraft);
    if (this.searchIndexProvider && typeof this.searchIndexProvider.deleteSource === 'function') {
      void this.searchIndexProvider.deleteSource('draft', draftId).catch(() => undefined);
    }
    return {
      statusCode: 200,
      data,
    };
  }

  /**
   * 标签数据已在发布主流程更新，这里只做标签页 ISR 刷新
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

  @Post('/:id/convert-to-document')
  async convertToDocument(
    @Param('id') id: number,
    @Body() body: { libraryId: number; parentId?: number },
  ) {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: '演示站禁止此操作！',
      };
    }

    const draftId = this.normalizePositiveInt(id, 0, Number.MAX_SAFE_INTEGER);
    if (!draftId) {
      return {
        statusCode: 400,
        message: '草稿 ID 无效',
      };
    }

    // 获取要转换的草稿
    const draft = await this.draftProvider.getById(draftId);
    if (!draft) {
      return {
        statusCode: 404,
        message: '草稿不存在',
      };
    }

    if (normalizeContentFormat(draft.contentFormat) === 'html') {
      return {
        statusCode: 400,
        message: 'Single-file HTML drafts cannot be converted to private documents',
      };
    }

    // 创建文档
    const documentData = {
      title: draft.title,
      content: draft.content,
      author: draft.author,
      library_id: body.libraryId,
      parent_id: body.parentId || null,
      type: 'document' as 'document',
    };

    const document = await this.documentProvider.create(documentData);

    // 删除原草稿
    await this.draftProvider.deleteById(id);
    if (this.searchIndexProvider) {
      if (typeof this.searchIndexProvider.deleteSource === 'function') {
        void this.searchIndexProvider.deleteSource('draft', draftId).catch(() => undefined);
      }
      if (typeof this.searchIndexProvider.syncSource === 'function' && document?.id !== undefined) {
        void this.searchIndexProvider
          .syncSource('document', document.id, 'draft convert to document')
          .catch(() => undefined);
      }
    }

    return {
      statusCode: 200,
      data: document,
    };
  }
}
