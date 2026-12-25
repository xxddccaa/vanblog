import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectModel } from 'src/storage/mongoose-compat';
import { Model } from 'src/storage/mongoose-compat';
import { Setting, SettingDocument } from 'src/scheme/setting.schema';
import { ArticleProvider } from '../article/article.provider';
import axios from 'axios';
import {
  getSafeOutboundAxiosConfig,
  normalizeAiRequestBaseUrl,
} from 'src/utils/aiRequestUrl';

function maskApiKey(rawKey: unknown): string {
  const trimmed = typeof rawKey === 'string' ? rawKey.trim() : '';
  if (!trimmed) {
    return '';
  }
  if (trimmed.length <= 8) {
    return '****';
  }
  return `${trimmed.slice(0, 3)}****${trimmed.slice(-4)}`;
}

function normalizeComparableBaseUrl(rawUrl: unknown): string {
  const raw = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!raw) {
    return '';
  }
  try {
    return normalizeAiRequestBaseUrl(raw);
  } catch {
    return raw.replace(/\/+$/, '');
  }
}

@Injectable()
export class AITaggingProvider {
  constructor(
    @InjectModel(Setting.name) private settingModel: Model<SettingDocument>,
    private readonly articleProvider: ArticleProvider,
  ) {}

  async getConfig() {
    const setting = await this.settingModel.findOne({ type: 'aiTagging' }).exec();
    return setting?.value || null;
  }

  async getMaskedConfig() {
    const stored = await this.getConfig();
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) {
      return null;
    }
    const rawApiKey = typeof stored.apiKey === 'string' ? stored.apiKey.trim() : '';
    return {
      ...stored,
      apiKey: '',
      hasApiKey: Boolean(rawApiKey),
      apiKeyMasked: maskApiKey(rawApiKey),
    };
  }

  async updateConfig(config: any) {
    await this.settingModel.updateOne(
      { type: 'aiTagging' },
      { value: config },
      { upsert: true },
    );
    return { message: '配置更新成功' };
  }

  async updateAdminConfig(input: unknown) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new BadRequestException('Invalid AI tagging config payload');
    }

    const payload: Record<string, any> = { ...(input as Record<string, any>) };
    delete payload.hasApiKey;
    delete payload.apiKeyMasked;

    const existing = await this.getConfig();
    const existingBaseUrl = normalizeComparableBaseUrl(existing?.baseUrl);
    const existingApiKey =
      typeof existing?.apiKey === 'string' ? existing.apiKey.trim() : '';

    let nextBaseUrl = '';
    if (payload.baseUrl !== undefined) {
      if (typeof payload.baseUrl !== 'string') {
        throw new BadRequestException('baseUrl must be a string');
      }
      const trimmedBaseUrl = payload.baseUrl.trim();
      nextBaseUrl = trimmedBaseUrl ? normalizeAiRequestBaseUrl(trimmedBaseUrl) : '';
    } else {
      nextBaseUrl = existingBaseUrl;
    }
    payload.baseUrl = nextBaseUrl;

    if (payload.apiKey === null) {
      payload.apiKey = '';
    } else if (payload.apiKey === undefined) {
      if (existingApiKey && existingBaseUrl && nextBaseUrl === existingBaseUrl) {
        payload.apiKey = existingApiKey;
      } else if (existingApiKey && nextBaseUrl !== existingBaseUrl) {
        throw new BadRequestException('A new API key is required when changing baseUrl');
      } else {
        payload.apiKey = '';
      }
    } else if (typeof payload.apiKey === 'string') {
      const trimmedApiKey = payload.apiKey.trim();
      if (trimmedApiKey) {
        payload.apiKey = trimmedApiKey;
      } else if (existingApiKey && existingBaseUrl && nextBaseUrl === existingBaseUrl) {
        payload.apiKey = existingApiKey;
      } else if (existingApiKey && nextBaseUrl !== existingBaseUrl) {
        throw new BadRequestException('A new API key is required when changing baseUrl');
      } else {
        payload.apiKey = '';
      }
    } else {
      throw new BadRequestException('apiKey must be a string or null');
    }

    return await this.updateConfig(payload);
  }

  async getArticlesForTagging() {
    const articles = await this.articleProvider.getAll('list', true);
    return articles
      .filter((article) => !article.deleted && !article.hidden)
      .map((article) => ({
        id: article.id,
        title: article.title,
        tags: article.tags || [],
      }));
  }

  async generateTags(params: { 
    baseUrl: string; 
    apiKey?: string;
    model?: string;
    temperature?: number;
    topP?: number;
    maxTokens?: number;
    conversations: any[] 
  }) {
    const { baseUrl, apiKey, model, temperature, topP, maxTokens, conversations } = params;
    const normalizedBaseUrl = normalizeAiRequestBaseUrl(baseUrl);
    let resolvedApiKey = typeof apiKey === 'string' ? apiKey.trim() : '';

    if (!resolvedApiKey) {
      const stored = await this.getConfig();
      const storedBaseUrl = normalizeComparableBaseUrl(stored?.baseUrl);
      const storedApiKey = typeof stored?.apiKey === 'string' ? stored.apiKey.trim() : '';
      // Reuse the stored API key only when targeting the exact same saved baseUrl.
      if (storedApiKey && storedBaseUrl && storedBaseUrl === normalizedBaseUrl) {
        resolvedApiKey = storedApiKey;
      } else {
        throw new BadRequestException('API key is required for the requested baseUrl');
      }
    }
    
    try {
      const response = await axios.post(`${normalizedBaseUrl}/chat/completions`, {
        model: model || 'gpt-4o',
        messages: conversations,
        temperature: temperature || 0.8,
        top_p: topP || 0.8,
        max_tokens: maxTokens || 150,
      }, {
        ...getSafeOutboundAxiosConfig(normalizedBaseUrl),
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${resolvedApiKey}`,
        },
      });

      const content = response.data?.choices?.[0]?.message?.content;
      
      if (!content) {
        throw new Error('AI返回结果格式错误');
      }

      return content;
    } catch (error) {
      throw new Error(`AI标签生成失败: ${this.getAiErrorMessage(error)}`);
    }
  }

  async updateArticleTags(articleId: number, tags: string[]) {
    await this.articleProvider.updateById(articleId, { tags });
    return { message: '标签更新成功' };
  }

  private getAiErrorMessage(error: unknown) {
    const responseMessage = this.extractAxiosResponseMessage(
      axios.isAxiosError(error) ? error.response?.data : (error as any)?.response?.data,
    );
    if (responseMessage) {
      return responseMessage;
    }

    if (error instanceof Error) {
      return error.message;
    }

    return '未知错误';
  }

  private extractAxiosResponseMessage(data: any) {
    if (!data) {
      return null;
    }

    if (typeof data === 'string') {
      return data;
    }

    if (typeof data?.error?.message === 'string') {
      return data.error.message;
    }

    if (typeof data?.message === 'string') {
      return data.message;
    }

    return null;
  }
} 
