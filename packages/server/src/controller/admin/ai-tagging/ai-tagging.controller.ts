import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Logger,
  Optional,
  Param,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { AdminGuard } from 'src/provider/auth/auth.guard';
import { ApiToken } from 'src/provider/swagger/token';
import { AITaggingProvider } from 'src/provider/ai-tagging/ai-tagging.provider';
import { ISRProvider } from 'src/provider/isr/isr.provider';
import { SearchIndexProvider } from 'src/provider/search-index/search-index.provider';
import { config } from 'src/config';
import { ZodValidationPipe } from 'src/pipe/zod-validation.pipe';
import {
  aiAssistWritingSchema,
  aiGenerateTagsSchema,
  aiTaggingConfigSchema,
  aiUpdateArticleTagsSchema,
  type AIAssistWritingInput,
  type AIGenerateTagsInput,
  type AITaggingConfigInput,
  type AIUpdateArticleTagsInput,
} from 'src/types/validation.schemas';

@ApiTags('ai-tagging')
@UseGuards(...AdminGuard)
@ApiToken
@Controller('/api/admin/ai-tagging')
export class AITaggingController {
  private readonly logger = new Logger(AITaggingController.name);

  constructor(
    private readonly aiTaggingProvider: AITaggingProvider,
    private readonly isrProvider: ISRProvider,
    @Optional() private readonly searchIndexProvider?: SearchIndexProvider,
  ) {}

  @Get('/config')
  async getConfig() {
    const data = await this.aiTaggingProvider.getMaskedConfig();
    return {
      statusCode: 200,
      data,
    };
  }

  @Put('/config')
  async updateConfig(
    @Body(new ZodValidationPipe(aiTaggingConfigSchema)) body: AITaggingConfigInput,
  ) {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: '演示站禁止修改此项！',
      };
    }
    const data = await this.aiTaggingProvider.updateAdminConfig(body);
    return {
      statusCode: 200,
      data,
    };
  }

  @Get('/articles')
  async getArticles() {
    const data = await this.aiTaggingProvider.getArticlesForTagging();
    return {
      statusCode: 200,
      data,
    };
  }

  @Post('/generate')
  async generateTags(
    @Body(new ZodValidationPipe(aiGenerateTagsSchema)) body: AIGenerateTagsInput,
  ) {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: '演示站禁止修改此项！',
      };
    }
    const data = await this.aiTaggingProvider.generateTags(body);
    return {
      statusCode: 200,
      data,
    };
  }

  @Post('/assist')
  async assistWriting(
    @Body(new ZodValidationPipe(aiAssistWritingSchema)) body: AIAssistWritingInput,
  ) {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: '演示站禁止使用 AI 写作助手！',
      };
    }
    const data = await this.aiTaggingProvider.assistWriting(body);
    return {
      statusCode: 200,
      data,
    };
  }

  @Put('/article/:id/tags')
  async updateArticleTags(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(aiUpdateArticleTagsSchema)) body: AIUpdateArticleTagsInput,
  ) {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: '演示站禁止修改此项！',
      };
    }
    const trimmedId = String(id ?? '').trim();
    if (!/^\d+$/.test(trimmedId)) {
      throw new BadRequestException('Invalid article id');
    }
    const articleId = Number(trimmedId);
    if (!Number.isSafeInteger(articleId) || articleId <= 0) {
      throw new BadRequestException('Invalid article id');
    }
    if (!body || typeof body !== 'object' || !Array.isArray(body.tags)) {
      throw new BadRequestException('tags must be an array of strings');
    }
    if (!body.tags.every((tag: unknown) => typeof tag === 'string')) {
      throw new BadRequestException('tags must contain only strings');
    }
    const normalizedTags = body.tags
      .map((tag: string) => tag.trim())
      .filter((tag: string) => tag.length > 0);

    const data = await this.aiTaggingProvider.updateArticleTags(articleId, normalizedTags);
    if (this.searchIndexProvider && Number.isFinite(articleId)) {
      void this.searchIndexProvider.syncSource('article', articleId, 'AI tagging updated').catch(() => undefined);
    }

    if (!body.skipISR) {
      this.isrProvider.activeAll('AI打标更新文章触发增量渲染！');
      this.refreshTagPagesAsync('AI标签更新');
    }

    return {
      statusCode: 200,
      data,
    };
  }

  @Post('/trigger-isr')
  async triggerISR() {
    this.isrProvider.activeAll('手动触发AI打标相关增量渲染！');
    return {
      statusCode: 200,
      data: '渲染已触发',
    };
  }

  /**
   * 标签数据已在文章更新主流程中同步，这里只做标签页 ISR 刷新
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
