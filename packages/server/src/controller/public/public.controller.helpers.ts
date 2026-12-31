import { BadRequestException, Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { ArticleProvider, PublicArticleOutputOptions } from 'src/provider/article/article.provider';
import type { CategoryProvider } from 'src/provider/category/category.provider';
import type { MetaProvider } from 'src/provider/meta/meta.provider';
import type { SettingProvider } from 'src/provider/setting/setting.provider';
import type { TagProvider } from 'src/provider/tag/tag.provider';
import type { VisitProvider } from 'src/provider/visit/visit.provider';
import type { CustomPageProvider } from 'src/provider/customPage/customPage.provider';
import type { TokenProvider } from 'src/provider/token/token.provider';
import type { IconProvider } from 'src/provider/icon/icon.provider';
import type { StaticProvider } from 'src/provider/static/static.provider';
import type { CacheProvider } from 'src/provider/cache/cache.provider';
import type { CommentProvider } from 'src/provider/comment/comment.provider';
import type { PublicMaskProvider } from 'src/provider/public-mask/public-mask.provider';
import { PUBLIC_MASK_UNMATCHABLE_INPUT } from 'src/provider/public-mask/public-output.interceptor';
import { INACTIVE_PUBLIC_MASKER } from 'src/utils/publicMask';
import type { PrivateSiteProvider } from 'src/provider/private-site/private-site.provider';
import type { SearchIndexProvider } from 'src/provider/search-index/search-index.provider';
import type { StatsBufferProvider } from 'src/provider/stats-buffer/stats-buffer.provider';
import type { SearchMode } from 'src/types/search.dto';
import { sanitizeArticleSummary, sanitizePublicImageUrl } from 'src/utils/publicArticlePolicy';
import type { RateLimitRule } from 'src/provider/rate-limit';

export const PUBLIC_ADMIN_TOKEN_MAX_LENGTH = 2048;
export const PUBLIC_ARTICLE_ID_MAX_LENGTH = 256;
export const PUBLIC_SEARCH_QUERY_MAX_LENGTH = 200;

const ALLOWED_PUBLIC_SEARCH_MODES = new Set<SearchMode>(['auto', 'keyword', 'hybrid']);

export function isHybridSearchRequest(req: Request): boolean {
  const rawMode = req?.query?.mode;
  const mode = typeof rawMode === 'string' ? rawMode.trim().toLowerCase() : '';
  return mode !== 'keyword';
}

export const PUBLIC_VERIFY_ADMIN_TOKEN_RATE_LIMITS: RateLimitRule[] = [
  {
    scope: 'public-verify-admin-token:burst',
    limit: 5,
    windowSeconds: 60,
    message: 'Too many token verification attempts, please try again later',
  },
  {
    scope: 'public-verify-admin-token:sustained',
    limit: 20,
    windowSeconds: 600,
    message: 'Too many token verification attempts, please try again later',
  },
];

export const PUBLIC_ARTICLE_ADMIN_RATE_LIMITS: RateLimitRule[] = [
  {
    scope: 'public-article-admin:burst',
    limit: 10,
    windowSeconds: 60,
    message: 'Too many admin preview requests, please try again later',
  },
  {
    scope: 'public-article-admin:sustained',
    limit: 40,
    windowSeconds: 600,
    message: 'Too many admin preview requests, please try again later',
  },
];

export const PUBLIC_SEARCH_RATE_LIMITS: RateLimitRule[] = [
  {
    scope: 'public-search:burst',
    limit: 20,
    windowSeconds: 10,
    message: 'Too many search requests, please try again shortly',
  },
  {
    scope: 'public-search:sustained',
    limit: 60,
    windowSeconds: 60,
    message: 'Too many search requests, please try again later',
  },
  {
    scope: 'public-search-semantic:burst',
    limit: 6,
    windowSeconds: 60,
    when: isHybridSearchRequest,
    message: 'Too many semantic search requests, please try again later',
  },
  {
    scope: 'public-search-semantic:sustained',
    limit: 30,
    windowSeconds: 600,
    when: isHybridSearchRequest,
    message: 'Too many semantic search requests, please try again later',
  },
];

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function validateAdminTokenPayload(body: unknown): string {
  if (!isPlainRecord(body)) {
    throw new BadRequestException('Request body must be a JSON object');
  }
  const rawToken = body.token;
  if (typeof rawToken !== 'string') {
    throw new BadRequestException('Token must be a string');
  }
  const token = rawToken.trim();
  if (!token || token.length > PUBLIC_ADMIN_TOKEN_MAX_LENGTH || token.includes('\0')) {
    throw new BadRequestException(
      `Token must be a non-empty string within ${PUBLIC_ADMIN_TOKEN_MAX_LENGTH} characters`,
    );
  }
  return token;
}

export function validatePublicArticleIdentifier(id: unknown): number | string {
  if (typeof id === 'number') {
    if (!Number.isFinite(id)) {
      throw new BadRequestException('Invalid article identifier');
    }
    return id;
  }
  if (typeof id !== 'string') {
    throw new BadRequestException('Invalid article identifier');
  }
  const normalized = id.trim();
  if (!normalized || normalized.length > PUBLIC_ARTICLE_ID_MAX_LENGTH || normalized.includes('\0')) {
    throw new BadRequestException(
      `Article identifier must be within ${PUBLIC_ARTICLE_ID_MAX_LENGTH} characters`,
    );
  }
  return normalized;
}

export function validatePublicSearchQuery(
  search: unknown,
  mode: unknown,
  limit: unknown,
): { value: string; mode?: SearchMode; limit?: number } {
  let normalizedValue = '';
  if (search !== undefined) {
    if (typeof search !== 'string') {
      throw new BadRequestException('Search query must be a string');
    }
    if (search.length > PUBLIC_SEARCH_QUERY_MAX_LENGTH || search.includes('\0')) {
      throw new BadRequestException(
        `Search query must be within ${PUBLIC_SEARCH_QUERY_MAX_LENGTH} characters`,
      );
    }
    normalizedValue = search;
  }

  let normalizedMode: SearchMode | undefined;
  if (mode !== undefined && mode !== '') {
    if (typeof mode !== 'string') {
      throw new BadRequestException('Search mode must be a string');
    }
    const candidate = mode.trim().toLowerCase() as SearchMode;
    if (!ALLOWED_PUBLIC_SEARCH_MODES.has(candidate)) {
      throw new BadRequestException('Invalid search mode');
    }
    normalizedMode = candidate;
  }

  let normalizedLimit: number | undefined;
  if (limit !== undefined && limit !== '') {
    if (typeof limit === 'number') {
      if (!Number.isInteger(limit) || limit <= 0) {
        throw new BadRequestException('Search limit must be a positive integer');
      }
      normalizedLimit = limit;
    } else if (typeof limit === 'string') {
      const trimmed = limit.trim();
      if (!/^\d{1,10}$/.test(trimmed)) {
        throw new BadRequestException('Search limit must be a positive integer');
      }
      const parsed = parseInt(trimmed, 10);
      if (!Number.isSafeInteger(parsed) || parsed <= 0) {
        throw new BadRequestException('Search limit must be a positive integer');
      }
      normalizedLimit = parsed;
    } else {
      throw new BadRequestException('Search limit must be a positive integer');
    }
  }

  return {
    value: normalizedValue,
    mode: normalizedMode,
    limit: normalizedLimit,
  };
}

export function normalizePositiveInt(
  value: string | number | undefined,
  fallback: number,
  max: number,
) {
  const parsed = parseInt(String(value ?? ''), 10);
  if (Number.isNaN(parsed) || parsed <= 0) {
    return fallback;
  }
  return Math.min(parsed, max);
}

export function toArticleShell(article: Record<string, any> | null | undefined) {
  if (!article) {
    return article;
  }

  const payload = { ...(article as any) };
  if (payload.category !== undefined || payload.categories !== undefined) {
    const rawCategories = Array.isArray(payload.categories) ? payload.categories : [];
    const categories = rawCategories.length
      ? rawCategories
      : payload.category
        ? [payload.category]
        : [];
    payload.categories = Array.from(
      new Set(categories.map((item) => String(item || '').trim()).filter(Boolean)),
    );
    payload.category = payload.category || payload.categories[0];
  }
  delete (payload as any).hasPassword;
  delete (payload as any).privateCategory;
  if (
    payload.private ||
    payload.hidden ||
    payload.deleted ||
    payload.publicDiscoverable === false
  ) {
    payload.coverImage = null;
    payload.summary = null;
    payload.publicDiscoverable = false;
  } else {
    if (payload.coverImage !== undefined) {
      payload.coverImage = sanitizePublicImageUrl(payload.coverImage);
    }
    if (payload.summary !== undefined) {
      payload.summary = sanitizeArticleSummary(payload.summary);
    }
  }
  for (const key of [
    'viewer',
    'visited',
    'lastVisitedTime',
    'commentCount',
    'commentNum',
    'likeCount',
    'likeNum',
    'liked',
    'likes',
    'comments',
  ]) {
    delete payload[key];
  }
  return payload;
}

/** List shells never carry article bodies or credentials. */
export function toListShell(article: Record<string, any> | null | undefined) {
  const payload = toArticleShell(article);
  if (payload) {
    delete payload.content;
    delete payload.password;
  }
  return payload;
}

export function setLastModified(
  res: Response | undefined,
  ...candidates: Array<string | Date | number | null | undefined>
) {
  if (!res) {
    return;
  }

  const latest = candidates
    .map((candidate) => new Date(candidate as any).getTime())
    .filter((value) => !Number.isNaN(value))
    .sort((left, right) => right - left)[0];

  if (latest) {
    res.setHeader('Last-Modified', new Date(latest).toUTCString());
  }
}

export function getLatestTimestampCandidate(
  ...candidates: Array<string | Date | number | null | undefined>
) {
  const latest = candidates
    .map((candidate) => ({
      raw: candidate,
      value: new Date(candidate as any).getTime(),
    }))
    .filter((item) => !Number.isNaN(item.value))
    .sort((left, right) => right.value - left.value)[0];

  return latest?.raw;
}

export function pickLatestRecord(items: any[] | null | undefined) {
  return (items || []).reduce((latest: any, item: any) => {
    if (!latest) {
      return item;
    }
    return new Date(item?.updatedAt || item?.createdAt).getTime() >
      new Date(latest?.updatedAt || latest?.createdAt).getTime()
      ? item
      : latest;
  }, null);
}

export function unwrapCachedPayload<T>(
  res: Response | undefined,
  payload:
    | T
    | {
        data: T;
        __lastModified?: string | Date | number;
      },
) {
  if (
    payload &&
    typeof payload === 'object' &&
    !Array.isArray(payload) &&
    Object.prototype.hasOwnProperty.call(payload, 'data')
  ) {
    const envelope = payload as {
      data: T;
      __lastModified?: string | Date | number;
    };
    setLastModified(res, envelope.__lastModified);
    return envelope.data;
  }

  return payload as T;
}

export function getArchiveSummaryLastModified(summary: { latestTimestamp?: string | null }) {
  return summary?.latestTimestamp || null;
}

export interface PublicControllerDeps {
  logger: Logger;
  articleProvider: ArticleProvider;
  categoryProvider: CategoryProvider;
  tagProvider: TagProvider;
  metaProvider: MetaProvider;
  visitProvider: VisitProvider;
  settingProvider: SettingProvider;
  customPageProvider: CustomPageProvider;
  tokenProvider: TokenProvider;
  iconProvider: IconProvider;
  staticProvider: StaticProvider;
  cacheProvider: CacheProvider;
  commentProvider: CommentProvider;
  publicMaskProvider?: PublicMaskProvider;
  privateSiteProvider?: PrivateSiteProvider;
  statsBufferProvider?: StatsBufferProvider;
  searchIndexProvider?: SearchIndexProvider;
}

export class PublicControllerSupport {
  constructor(readonly deps: PublicControllerDeps) {}

  async getPublicMasker() {
    return this.deps.publicMaskProvider
      ? this.deps.publicMaskProvider.getMasker()
      : INACTIVE_PUBLIC_MASKER;
  }

  async getPublicOutputOptions(): Promise<PublicArticleOutputOptions> {
    if (!this.deps.publicMaskProvider) {
      return {};
    }
    const masker = await this.deps.publicMaskProvider.getMasker();
    return { maskText: this.deps.publicMaskProvider.createTextMasker(masker) };
  }

  async resolvePublicTaxonomyName(kind: 'tag' | 'category', name: string) {
    if (!this.deps.publicMaskProvider || !name) {
      return name;
    }
    const masker = await this.deps.publicMaskProvider.getMasker();
    const resolved = await this.deps.publicMaskProvider.resolvePublicTaxonomyName(
      kind,
      name,
      masker,
    );
    return resolved ?? PUBLIC_MASK_UNMATCHABLE_INPUT;
  }

  async resolvePublicTagList(value?: string) {
    if (!value) {
      return value;
    }
    const names = await Promise.all(
      String(value)
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean)
        .map((item) => this.resolvePublicTaxonomyName('tag', item)),
    );
    return names.join(',');
  }

  async getCachedPublicPayload<T>(key: string, ttlSeconds: number, loader: () => Promise<T>) {
    return await this.deps.cacheProvider.getOrSet(key, ttlSeconds, loader);
  }
}
