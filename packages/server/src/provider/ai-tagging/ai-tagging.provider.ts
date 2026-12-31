import { BadRequestException, Injectable } from '@nestjs/common';
import { StructuredDataService } from 'src/storage/structured-data.service';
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

export type AiAssistAction = 'summary' | 'title_slug' | 'tags' | 'rewrite' | 'proofread';

const VALID_AI_ASSIST_ACTIONS = new Set<AiAssistAction>([
  'summary',
  'title_slug',
  'tags',
  'rewrite',
  'proofread',
]);

const MAX_AI_ASSIST_CONTENT_CHARS = 16000;
const MAX_AI_ASSIST_SELECTION_CHARS = 6000;

function extractJsonObject(raw: string): Record<string, any> | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed) {
    return null;
  }
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    const parsed = JSON.parse(candidate);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    const firstBrace = candidate.indexOf('{');
    const lastBrace = candidate.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      try {
        const parsed = JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
      } catch {
        return null;
      }
    }
    return null;
  }
}

function sanitizeSlugCandidate(raw: unknown): string {
  const base = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  if (!base || /^\d+$/.test(base)) {
    return '';
  }
  return base;
}

@Injectable()
export class AITaggingProvider {
  constructor(
    private readonly structuredDataService: StructuredDataService,
    private readonly articleProvider: ArticleProvider,
  ) {}

  async getConfig() {
    const setting = await this.structuredDataService.getSetting('aiTagging');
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
    await this.structuredDataService.upsertSetting('aiTagging', config);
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

  async assistWriting(params: {
    action: AiAssistAction;
    title?: string;
    content?: string;
    selection?: string;
    existingTags?: string[];
    instruction?: string;
  }) {
    const action = params?.action;
    if (!action || !VALID_AI_ASSIST_ACTIONS.has(action)) {
      throw new BadRequestException('Unsupported AI writing assist action');
    }

    const stored = await this.getConfig();
    const storedBaseUrl = normalizeComparableBaseUrl(stored?.baseUrl);
    const storedApiKey = typeof stored?.apiKey === 'string' ? stored.apiKey.trim() : '';
    if (!storedBaseUrl || !storedApiKey) {
      throw new BadRequestException(
        'AI writing assistant requires baseUrl and apiKey configured in AI Tagging settings',
      );
    }

    const title = typeof params?.title === 'string' ? params.title.trim().slice(0, 300) : '';
    const content =
      typeof params?.content === 'string'
        ? params.content.trim().slice(0, MAX_AI_ASSIST_CONTENT_CHARS)
        : '';
    const selection =
      typeof params?.selection === 'string'
        ? params.selection.trim().slice(0, MAX_AI_ASSIST_SELECTION_CHARS)
        : '';
    const instruction =
      typeof params?.instruction === 'string' ? params.instruction.trim().slice(0, 500) : '';
    const existingTags = Array.isArray(params?.existingTags)
      ? params.existingTags
          .map((tag) => String(tag || '').trim())
          .filter(Boolean)
          .slice(0, 80)
      : [];

    const sourceText =
      (action === 'rewrite' || action === 'proofread') && selection ? selection : content;
    if (!sourceText && !title) {
      throw new BadRequestException('Content or title is required for AI writing assist');
    }

    let systemPrompt = '';
    let userPrompt = '';
    let maxTokens = 500;

    if (action === 'summary') {
      systemPrompt =
        'You are a concise technical blog editor. Return strict JSON: {"summary":"..."} in the same language as the article. The summary must be plain text, faithful to the content, and at most 220 characters.';
      userPrompt = `Title: ${title || '(untitled)'}\n\nContent:\n${sourceText}`;
      maxTokens = 350;
    } else if (action === 'title_slug') {
      systemPrompt =
        'You are a technical blog editor. Return strict JSON: {"titles":["...","...","..."],"slug":"kebab-case-english-slug"}. Provide 3 strong, accurate titles in the article language and 1 concise lowercase ASCII kebab-case URL slug (never digits-only).';
      userPrompt = `Current title: ${title || '(untitled)'}\n\nContent:\n${sourceText}`;
      maxTokens = 400;
    } else if (action === 'tags') {
      systemPrompt =
        'You are a technical blog taxonomy editor. Return strict JSON: {"tags":["tag1","tag2"]}. Suggest 2 to 6 concise, relevant tags. Prefer reusing matching tags from the existing tag list when appropriate.';
      userPrompt = `Existing site tags: ${existingTags.join(', ') || '(none)'}\nTitle: ${title || '(untitled)'}\n\nContent:\n${sourceText}`;
      maxTokens = 300;
    } else if (action === 'rewrite') {
      systemPrompt =
        'You are a careful writing editor. Improve clarity, flow, and structure while preserving technical accuracy, Markdown formatting, code blocks, links, and the original language. Return strict JSON: {"text":"...","notes":["short change note"]}.';
      userPrompt = `${instruction ? `Author instruction: ${instruction}\n\n` : ''}Title: ${title || '(untitled)'}\n\nText to rewrite:\n${sourceText}`;
      maxTokens = 1600;
    } else {
      systemPrompt =
        'You are a meticulous proofreader. Fix typos, grammar, punctuation, and awkward phrasing while preserving meaning, Markdown syntax, code blocks, and links in the original language. Return strict JSON: {"text":"...","notes":["short issue fixed"]}.';
      userPrompt = `${instruction ? `Author instruction: ${instruction}\n\n` : ''}Title: ${title || '(untitled)'}\n\nText to proofread:\n${sourceText}`;
      maxTokens = 1600;
    }

    const raw = await this.generateTags({
      baseUrl: storedBaseUrl,
      apiKey: storedApiKey,
      model: typeof stored?.model === 'string' && stored.model.trim() ? stored.model.trim() : 'gpt-4o',
      temperature: action === 'proofread' ? 0.2 : Number(stored?.temperature ?? 0.6),
      topP: Number(stored?.topP ?? 0.8),
      maxTokens,
      conversations: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
    });

    const parsed = extractJsonObject(raw);
    if (action === 'summary') {
      const summary = String(parsed?.summary ?? raw ?? '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 500);
      return { action, summary };
    }
    if (action === 'title_slug') {
      const titles = Array.isArray(parsed?.titles)
        ? Array.from(
            new Set(
              parsed.titles
                .map((item: unknown) => String(item || '').trim())
                .filter(Boolean),
            ),
          ).slice(0, 5)
        : [];
      const slug = sanitizeSlugCandidate(parsed?.slug);
      return { action, titles, slug };
    }
    if (action === 'tags') {
      const rawTags: unknown[] = Array.isArray(parsed?.tags)
        ? parsed.tags
        : String(raw || '')
            .split(/[,，\n]/)
            .map((item) => item.replace(/^[-*\d.\s]+/, '').trim());
      const tags = Array.from(
        new Set(rawTags.map((item) => String(item || '').trim()).filter(Boolean)),
      ).slice(0, 8);
      return { action, tags };
    }
    const text =
      typeof parsed?.text === 'string' && parsed.text.trim()
        ? parsed.text.trim()
        : String(raw || '').trim();
    const notes = Array.isArray(parsed?.notes)
      ? parsed.notes.map((item: unknown) => String(item || '').trim()).filter(Boolean).slice(0, 10)
      : [];
    return { action, text, notes };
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
