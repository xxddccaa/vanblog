import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Logger,
  Optional,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { Request, Response } from 'express';
import { SortOrder } from 'src/types/sort';
import { ArticleProvider } from 'src/provider/article/article.provider';
import { CategoryProvider } from 'src/provider/category/category.provider';
import { MetaProvider } from 'src/provider/meta/meta.provider';
import { SettingProvider } from 'src/provider/setting/setting.provider';
import { TagProvider } from 'src/provider/tag/tag.provider';
import { VisitProvider } from 'src/provider/visit/visit.provider';
import { version } from 'src/utils/loadConfig';
import { CustomPageProvider } from 'src/provider/customPage/customPage.provider';
import { encode } from 'js-base64';
import { TokenProvider } from 'src/provider/token/token.provider';
import { IconProvider } from 'src/provider/icon/icon.provider';
import { StaticProvider } from 'src/provider/static/static.provider';
import { CacheProvider } from 'src/provider/cache/cache.provider';
import { CommentProvider } from 'src/provider/comment/comment.provider';
import { normalizeCustomPageRoutePath } from 'src/utils/customPagePath';
import { getRateLimitBucket, getRequestIp } from 'src/provider/log/utils';
import { createHash } from 'node:crypto';
import { isTrue } from 'src/utils/isTrue';
import { PublicArticleOutputOptions } from 'src/provider/article/article.provider';
import { PublicMaskProvider } from 'src/provider/public-mask/public-mask.provider';
import { PublicMaskBase64Fields } from 'src/provider/public-mask/public-mask.decorators';
import { PUBLIC_MASK_UNMATCHABLE_INPUT } from 'src/provider/public-mask/public-output.interceptor';
import { INACTIVE_PUBLIC_MASKER } from 'src/utils/publicMask';
import { PrivateSiteProvider } from 'src/provider/private-site/private-site.provider';
import { isPublicRssEnabled } from 'src/provider/public-api-guard/public-api-guard.middleware';
import { SearchIndexProvider } from 'src/provider/search-index/search-index.provider';
import { StatsBufferProvider } from 'src/provider/stats-buffer/stats-buffer.provider';
import { SearchMode } from 'src/types/search.dto';
import { sanitizeArticleSummary, sanitizePublicImageUrl } from 'src/utils/publicArticlePolicy';
import { RateLimit, RateLimitGuard, RateLimitRule } from 'src/provider/rate-limit';

export const PUBLIC_ADMIN_TOKEN_MAX_LENGTH = 2048;
export const PUBLIC_ARTICLE_ID_MAX_LENGTH = 256;
export const PUBLIC_SEARCH_QUERY_MAX_LENGTH = 200;

const ALLOWED_PUBLIC_SEARCH_MODES = new Set<SearchMode>(['auto', 'keyword', 'hybrid']);

export function isHybridSearchRequest(req: Request): boolean {
  const rawMode = req?.query?.mode;
  const mode = typeof rawMode === 'string' ? rawMode.trim().toLowerCase() : '';
  return mode === 'hybrid';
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

function validateAdminTokenPayload(body: unknown): string {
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

function validatePublicArticleIdentifier(id: unknown): number | string {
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

function validatePublicSearchQuery(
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

@ApiTags('public')
@Controller('/api/public/')
export class PublicController {
  private readonly logger = new Logger(PublicController.name);
  constructor(
    private readonly articleProvider: ArticleProvider,
    private readonly categoryProvider: CategoryProvider,
    private readonly tagProvider: TagProvider,
    private readonly metaProvider: MetaProvider,
    private readonly visitProvider: VisitProvider,
    private readonly settingProvider: SettingProvider,
    private readonly customPageProvider: CustomPageProvider,
    private readonly tokenProvider: TokenProvider,
    private readonly iconProvider: IconProvider,
    private readonly staticProvider: StaticProvider,
    private readonly cacheProvider: CacheProvider,
    private readonly commentProvider: CommentProvider,
    @Optional() private readonly publicMaskProvider?: PublicMaskProvider,
    @Optional() private readonly privateSiteProvider?: PrivateSiteProvider,
    @Optional() private readonly statsBufferProvider?: StatsBufferProvider,
    @Optional() private readonly searchIndexProvider?: SearchIndexProvider,
  ) {}

  private async getPublicMasker() {
    return this.publicMaskProvider ? this.publicMaskProvider.getMasker() : INACTIVE_PUBLIC_MASKER;
  }

  /** Options that make article previews, word counts, and search use masked text. */
  private async getPublicOutputOptions(): Promise<PublicArticleOutputOptions> {
    if (!this.publicMaskProvider) {
      return {};
    }
    const masker = await this.publicMaskProvider.getMasker();
    return { maskText: this.publicMaskProvider.createTextMasker(masker) };
  }

  /**
   * Maps a tag or category name from a public URL (which carries masked names) to
   * its stored name. Names that cannot be resolved unambiguously match nothing.
   */
  private async resolvePublicTaxonomyName(kind: 'tag' | 'category', name: string) {
    if (!this.publicMaskProvider || !name) {
      return name;
    }
    const masker = await this.publicMaskProvider.getMasker();
    const resolved = await this.publicMaskProvider.resolvePublicTaxonomyName(kind, name, masker);
    return resolved ?? PUBLIC_MASK_UNMATCHABLE_INPUT;
  }

  private async resolvePublicTagList(value?: string) {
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

  private async getCachedPublicPayload<T>(
    key: string,
    ttlSeconds: number,
    loader: () => Promise<T>,
  ) {
    const cached = await this.cacheProvider.get(key);
    if (cached) {
      return cached as T;
    }
    const data = await loader();
    await this.cacheProvider.set(key, data, ttlSeconds);
    return data;
  }

  /**
   * List shells never carry article bodies or credentials, even if an upstream
   * query starts returning them again.
   */
  private toListShell(article: Record<string, any> | null | undefined) {
    const payload = this.toArticleShell(article);
    if (payload) {
      delete payload.content;
      delete payload.password;
    }
    return payload;
  }

  private toArticleShell(article: Record<string, any> | null | undefined) {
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
    if (payload.private || payload.hidden || payload.deleted || payload.publicDiscoverable === false) {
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

  private setLastModified(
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

  private getLatestTimestampCandidate(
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

  private normalizePositiveInt(value: string | number | undefined, fallback: number, max: number) {
    const parsed = parseInt(String(value ?? ''), 10);
    if (Number.isNaN(parsed) || parsed <= 0) {
      return fallback;
    }
    return Math.min(parsed, max);
  }

  private unwrapCachedPayload<T>(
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
      this.setLastModified(res, envelope.__lastModified);
      return envelope.data;
    }

    return payload as T;
  }

  private getArchiveSummaryLastModified(summary: { latestTimestamp?: string | null }) {
    return summary?.latestTimestamp || null;
  }

  @Get('/customPage/all')
  async getAll(@Res({ passthrough: true }) res?: Response) {
    const allPages = await this.getCachedPublicPayload('public:customPage:all', 300, async () =>
      this.customPageProvider.getAll(),
    );
    // Pages whose path contains a masked term are not listed at all.
    const masker = await this.getPublicMasker();
    const data = masker.active
      ? (allPages || []).filter((page: any) => !masker.hasHit(String(page?.path || '')))
      : allPages;
    const latestPage = (data || []).reduce((latest: any, page: any) => {
      if (!latest) {
        return page;
      }
      return new Date(page?.updatedAt || page?.createdAt).getTime() >
        new Date(latest?.updatedAt || latest?.createdAt).getTime()
        ? page
        : latest;
    }, null);
    this.setLastModified(res, latestPage?.updatedAt, latestPage?.createdAt);
    return {
      statusCode: 200,
      data,
    };
  }
  @Get('/customPage')
  @PublicMaskBase64Fields(['data.html'])
  async getOneByPath(@Query('path') path: string, @Res({ passthrough: true }) res?: Response) {
    const normalizedPath = normalizeCustomPageRoutePath(path);
    const data = await this.getCachedPublicPayload(
      `public:customPage:${normalizedPath}`,
      300,
      async () => this.customPageProvider.getCustomPageByPath(path),
    );
    this.setLastModified(res, data?.updatedAt, data?.createdAt);

    return {
      statusCode: 200,
      data: {
        ...data,
        html: data?.html ? encode(data?.html) : '',
      },
    };
  }
  @Get('/article/:id')
  async getArticleByIdOrPathname(
    @Param('id') id: string,
    @Res({ passthrough: true }) res?: Response,
  ) {
    const article = await this.articleProvider.getPublicArticleByIdOrPathname(id, 'public');
    this.setLastModified(res, article?.updatedAt, article?.createdAt);
    return {
      statusCode: 200,
      data: {
        article: this.toArticleShell(article as any),
      },
    };
  }

  @Get('/article/:id/nav')
  async getArticleNavByIdOrPathname(
    @Param('id') id: string,
    @Res({ passthrough: true }) res?: Response,
  ) {
    const data = await this.articleProvider.getArticleNavByIdOrPathname(id, 'public');
    this.setLastModified(res, data?.pre?.updatedAt, data?.next?.updatedAt);
    return {
      statusCode: 200,
      data,
    };
  }

  @Get('/article/:id/engagement')
  async getArticleEngagement(@Param('id') id: string, @Res({ passthrough: true }) res?: Response) {
    const cacheKey = `public:article:engagement:${id}`;
    const payload = await this.getCachedPublicPayload(cacheKey, 60, async () => {
      const article = await this.articleProvider.getPublicArticleByIdOrPathname(id, 'list');
      const [viewer, commentCount] = await Promise.all([
        this.visitProvider.getByArticleId(article.id),
        this.commentProvider.countForArticle(article.id),
      ]);
      const idDelta = this.statsBufferProvider
        ? await this.statsBufferProvider.getBufferedVisitDelta(`/post/${article.id}`)
        : { viewer: 0, visited: 0, lastVisitedTime: null };
      const slugDelta =
        this.statsBufferProvider &&
        article?.pathname &&
        String(article.pathname) !== String(article.id)
          ? await this.statsBufferProvider.getBufferedVisitDelta(`/post/${article.pathname}`)
          : { viewer: 0, visited: 0, lastVisitedTime: null };
      const buffered = {
        viewer: idDelta.viewer + slugDelta.viewer,
        visited: idDelta.visited + slugDelta.visited,
        lastVisitedTime: this.getLatestTimestampCandidate(
          idDelta.lastVisitedTime,
          slugDelta.lastVisitedTime,
        ),
      };

      return {
        __lastModified: this.getLatestTimestampCandidate(
          buffered.lastVisitedTime,
          viewer?.lastVisitedTime,
          viewer?.updatedAt,
          viewer?.createdAt,
          article?.updatedAt,
          article?.createdAt,
        ),
        data: {
          viewer: Number(viewer?.viewer || 0) + buffered.viewer,
          visited: Number(viewer?.visited || 0) + buffered.visited,
          commentCount: Number(commentCount || 0),
        },
      };
    });
    const data = this.unwrapCachedPayload(res, payload);

    return {
      statusCode: 200,
      data,
    };
  }

  @Get('/article/:id/fragments')
  async getArticleFragments(
    @Param('id') id: string,
    @Query('limit') limit: string = '4',
    @Res({ passthrough: true }) res?: Response,
  ) {
    const size = Math.min(Math.max(parseInt(limit, 10) || 4, 1), 8);
    const cacheKey = `public:article:fragments:${id}:${size}`;
    const payload = await this.getCachedPublicPayload(cacheKey, 120, async () => {
      const article = await this.articleProvider.getPublicArticleByIdOrPathname(id, 'list');
      const [related, latest, hot, commentCount] = await Promise.all([
        this.articleProvider.getRelatedPublicArticles(id, size),
        this.articleProvider.getLatestPublicArticles(size, article.id),
        this.articleProvider.getHotPublicArticles(size, article.id),
        this.commentProvider.countForArticle(article.id),
      ]);

      return {
        __lastModified: this.getLatestTimestampCandidate(
          article?.updatedAt,
          article?.createdAt,
          ...related.flatMap((item) => [item?.updatedAt, item?.createdAt]),
          ...latest.flatMap((item) => [item?.updatedAt, item?.createdAt]),
          ...hot.flatMap((item) => [item?.updatedAt, item?.createdAt]),
        ),
        data: {
          commentCount,
          related: related.map((item) => this.toArticleShell(item as any)),
          latest: latest.map((item) => this.toArticleShell(item as any)),
          hot: hot.map((item) => this.toArticleShell(item as any)),
        },
      };
    });
    const data = this.unwrapCachedPayload(res, payload);

    return {
      statusCode: 200,
      data,
    };
  }

  @Get('/works')
  async getPublicWorks(
    @Query('page') page = 1,
    @Query('pageSize') pageSize = 18,
    @Query('tag') tag?: string,
    @Query('category') category?: string,
  ) {
    const safePage = this.normalizePositiveInt(page as any, 1, 10_000);
    const safePageSize = this.normalizePositiveInt(pageSize as any, 18, 60);
    let masker = INACTIVE_PUBLIC_MASKER;
    if (this.publicMaskProvider) {
      try {
        masker = await this.publicMaskProvider.getMasker();
      } catch {
        return {
          statusCode: 200,
          data: {
            items: [],
            total: 0,
            page: safePage,
            pageSize: safePageSize,
          },
        };
      }
    }
    const resolvedTag =
      tag && String(tag).trim()
        ? await this.resolvePublicTaxonomyName('tag', String(tag).trim())
        : undefined;
    const resolvedCategory =
      category && String(category).trim()
        ? await this.resolvePublicTaxonomyName('category', String(category).trim())
        : undefined;
    const result = await this.articleProvider.getPublicWorks({
      page: safePage,
      pageSize: safePageSize,
      tag: resolvedTag,
      category: resolvedCategory,
    });
    const items = (result.items || []).map((item: any) => {
      const cleanCover = sanitizePublicImageUrl(item.coverImage);
      const coverImage =
        cleanCover && !(masker.active && masker.hasHit(cleanCover)) ? cleanCover : null;
      const publicPath = this.publicMaskProvider
        ? this.publicMaskProvider.toPublicArticlePath(item, masker)
        : item.pathname || String(item.id);
      return {
        ...item,
        coverImage,
        path: publicPath,
      };
    });
    return {
      statusCode: 200,
      data: {
        items,
        total: result.total,
        page: result.page,
        pageSize: result.pageSize,
      },
    };
  }

  @Get('/archive/summary')
  async getArchiveSummary(@Res({ passthrough: true }) res?: Response) {
    const payload = await this.getCachedPublicPayload('public:archive:summary', 300, async () => {
      const summary = await this.articleProvider.getArchiveSummary();
      return {
        __lastModified: this.getArchiveSummaryLastModified(summary),
        data: {
          totalArticles: summary.totalArticles,
          years: summary.years,
        },
      };
    });
    const data = this.unwrapCachedPayload(res, payload);

    return {
      statusCode: 200,
      data,
    };
  }

  @Get('/archive/:year/:month/articles')
  async getArchiveMonthArticles(
    @Param('year') year: string,
    @Param('month') month: string,
    @Res({ passthrough: true }) res?: Response,
  ) {
    const cacheKey = `public:archive:${year}:${month}`;
    const payload = await this.getCachedPublicPayload(cacheKey, 300, async () => {
      const result = await this.articleProvider.getArchiveMonthArticles(year, month);
      return {
        __lastModified: result.latestTimestamp,
        data: result.articles.map((article: any) => this.toArticleShell(article)),
      };
    });
    const data = this.unwrapCachedPayload(res, payload);

    return {
      statusCode: 200,
      data,
    };
  }
  @Post('/article/:id')
  async getArticleByIdOrPathnameWithPassword(
    @Param('id') id: number | string,
    @Body() body: { password: string },
    @Req() req?: Request,
  ) {
    // Key the limit on the resolved article, not the raw path segment: "2",
    // "02" and "002" all resolve to the same article and must share a counter.
    const target = await this.articleProvider.getByIdOrPathname(id, 'list');
    const articleIdentity = target ? `article:${target.id}` : 'article:missing';
    const retryIdentity = createHash('sha256')
      .update(`${getRateLimitBucket(getRequestIp(req))}\0${articleIdentity}`)
      .digest('hex')
      .slice(0, 32);
    const retryKey = `article-unlock:${retryIdentity}`;
    // Count before password verification so concurrent guesses cannot all
    // pass a check-then-set window.
    const attempt = await this.cacheProvider.incrementWithTtl(retryKey, 60);
    if (attempt > 5) {
      throw new HttpException('尝试次数过多，请稍后再试', HttpStatus.TOO_MANY_REQUESTS);
    }
    const data = await this.articleProvider.getByIdWithPassword(id, body?.password);
    if (data) {
      await this.cacheProvider.del(retryKey);
    }
    return {
      statusCode: 200,
      data: data,
    };
  }

  @Post('/article/:id/admin')
  @UseGuards(RateLimitGuard)
  @RateLimit(PUBLIC_ARTICLE_ADMIN_RATE_LIMITS)
  async getArticleByIdOrPathnameWithAdminToken(
    @Param('id') id: number | string,
    @Body() body: { token: string },
  ) {
    const validatedId = validatePublicArticleIdentifier(id);
    const validatedToken = validateAdminTokenPayload(body);

    // 仅允许超管登录会话 token，避免长期 API Token 落到前台公开解锁链
    const isValidToken = await this.tokenProvider.checkSuperAdminSessionToken(validatedToken);
    if (!isValidToken) {
      return {
        statusCode: 401,
        data: null,
        message: 'Invalid token',
      };
    }

    // 如果token有效，直接获取文章内容（使用admin视图）
    const data = await this.articleProvider.getByIdOrPathname(validatedId, 'admin');
    if (data) {
      // 移除密码字段，使用类型断言处理mongoose文档
      const articleData = (data as any)?._doc || data;
      return {
        statusCode: 200,
        data: { ...articleData, password: undefined },
      };
    }
    return {
      statusCode: 404,
      data: null,
      message: 'Article not found',
    };
  }

  @Post('/verify-admin-token')
  @UseGuards(RateLimitGuard)
  @RateLimit(PUBLIC_VERIFY_ADMIN_TOKEN_RATE_LIMITS)
  async verifyAdminToken(@Body() body: { token: string }) {
    const validatedToken = validateAdminTokenPayload(body);
    const isValidToken = await this.tokenProvider.checkSuperAdminSessionToken(validatedToken);
    return {
      statusCode: isValidToken ? 200 : 401,
      data: { valid: isValidToken },
      message: isValidToken ? 'Token is valid' : 'Invalid token',
    };
  }

  @Get('/search')
  @UseGuards(RateLimitGuard)
  @RateLimit(PUBLIC_SEARCH_RATE_LIMITS)
  async searchArticle(
    @Query('value') search: string,
    @Query('mode') mode?: SearchMode,
    @Query('limit') limit?: string,
    @Req() req?: Request,
  ) {
    const validated = validatePublicSearchQuery(search, mode, limit);

    if (this.searchIndexProvider) {
      const parsedLimit =
        validated.limit !== undefined ? this.normalizePositiveInt(validated.limit, 20, 100) : 20;
      const rateLimitKey = req ? getRateLimitBucket(getRequestIp(req)) : undefined;
      const payload = await this.searchIndexProvider.searchPublic({
        value: validated.value,
        mode: validated.mode,
        limit: parsedLimit,
        ...(rateLimitKey ? { rateLimitKey } : {}),
      });
      return {
        statusCode: 200,
        data: payload,
      };
    }

    const data = await this.articleProvider.searchByString(
      validated.value,
      false,
      await this.getPublicOutputOptions(),
    );
    const limited = data.slice(0, 100);

    return {
      statusCode: 200,
      data: {
        total: data.length,
        data: this.articleProvider.toSearchResult(limited),
      },
    };
  }

  @Post('/viewer')
  async addViewer(
    @Query('isNew') isNew: boolean | string,
    @Query('isNewByPath') isNewByPath: boolean | string,
    @Req() req: Request,
  ) {
    const refer = Array.isArray(req.headers.referer) ? req.headers.referer[0] : req.headers.referer;
    if (!refer) {
      this.logger.warn('viewer 统计缺少 referer，已跳过本次记录');
      return {
        statusCode: 200,
        data: null,
      };
    }
    let pathname = '/';
    try {
      const refererUrl = new URL(refer);
      const requestHost = req.get('host');
      if (!requestHost || refererUrl.host !== requestHost) {
        this.logger.warn('viewer 统计 referer 非本站来源，已跳过本次记录');
        return { statusCode: 200, data: null };
      }
      pathname = decodeURIComponent(refererUrl.pathname || '/');
    } catch (err) {
      this.logger.warn(`viewer 统计 referer 非法，已跳过本次记录: ${refer}`);
      return {
        statusCode: 200,
        data: null,
      };
    }
    const normalizeBoolean = (value: boolean | string) =>
      value === true || String(value).toLowerCase() === 'true';
    const isNewFlag = normalizeBoolean(isNew);
    const isNewByPathFlag = normalizeBoolean(isNewByPath);
    const data = this.statsBufferProvider
      ? await this.statsBufferProvider.recordPageview(isNewFlag, pathname, isNewByPathFlag)
      : await this.metaProvider.addViewer(isNewFlag, pathname, isNewByPathFlag);
    return {
      statusCode: 200,
      data: data,
    };
  }

  @Get('/viewer')
  async getViewer(@Res({ passthrough: true }) res?: Response) {
    const [data, meta] = await Promise.all([
      this.statsBufferProvider
        ? this.statsBufferProvider.getSiteViewerSnapshot()
        : this.metaProvider.getViewer(),
      this.metaProvider.getAll(),
    ]);
    this.setLastModified(res, (meta as any)?.updatedAt);
    return {
      statusCode: 200,
      data: data,
    };
  }

  @Get('/music/setting')
  async getMusicSetting(@Res({ passthrough: true }) res?: Response) {
    const payload = await this.getCachedPublicPayload('public:music:setting', 300, async () =>
      this.settingProvider.getMusicSettingRecord(),
    );
    this.setLastModified(res, (payload as any)?.updatedAt);
    return {
      statusCode: 200,
      data: (payload as any)?.value || payload,
    };
  }

  @Get('/music/list')
  async getMusicList(@Res({ passthrough: true }) res?: Response) {
    const data = await this.getCachedPublicPayload('public:music:list', 300, async () =>
      this.staticProvider.getAll('music', 'public'),
    );
    const latestItem = (data || []).reduce((latest: any, item: any) => {
      if (!latest) {
        return item;
      }
      return new Date(item?.updatedAt || item?.createdAt).getTime() >
        new Date(latest?.updatedAt || latest?.createdAt).getTime()
        ? item
        : latest;
    }, null);
    this.setLastModified(res, latestItem?.updatedAt, latestItem?.createdAt);
    return {
      statusCode: 200,
      data: data,
    };
  }

  @Get('/article/viewer/:id')
  async getViewerByArticleIdOrPathname(
    @Param('id') id: number | string,
    @Res({ passthrough: true }) res?: Response,
  ) {
    const data = await this.visitProvider.getByArticleId(id);
    let buffered = { viewer: 0, visited: 0, lastVisitedTime: null as any };
    if (this.statsBufferProvider) {
      if (id == 0) {
        buffered = await this.statsBufferProvider.getBufferedVisitDelta('/about');
      } else {
        const rawSegment = String(id ?? '');
        const primaryDelta = await this.statsBufferProvider.getBufferedVisitDelta(
          `/post/${rawSegment}`,
        );
        let idDelta = { viewer: 0, visited: 0, lastVisitedTime: null as any };
        let pathnameDelta = { viewer: 0, visited: 0, lastVisitedTime: null as any };
        if (typeof (this.articleProvider as any)?.getPublicArticleByIdOrPathname === 'function') {
          try {
            const article = await this.articleProvider.getPublicArticleByIdOrPathname(id, 'list');
            if (article?.id !== undefined && String(article.id) !== rawSegment) {
              idDelta = await this.statsBufferProvider.getBufferedVisitDelta(`/post/${article.id}`);
            }
            if (
              article?.pathname &&
              String(article.pathname) !== rawSegment &&
              String(article.pathname) !== String(article?.id)
            ) {
              pathnameDelta = await this.statsBufferProvider.getBufferedVisitDelta(
                `/post/${article.pathname}`,
              );
            }
          } catch {
            // Fall back to direct path delta when the article cannot be resolved.
          }
        }
        buffered = {
          viewer: primaryDelta.viewer + idDelta.viewer + pathnameDelta.viewer,
          visited: primaryDelta.visited + idDelta.visited + pathnameDelta.visited,
          lastVisitedTime: this.getLatestTimestampCandidate(
            primaryDelta.lastVisitedTime,
            idDelta.lastVisitedTime,
            pathnameDelta.lastVisitedTime,
          ),
        };
      }
    }
    const mergedData =
      buffered.viewer > 0 || buffered.visited > 0
        ? {
            ...(data || { pathname: id == 0 ? '/about' : `/post/${id}` }),
            viewer: Number(data?.viewer || 0) + buffered.viewer,
            visited: Number(data?.visited || 0) + buffered.visited,
            lastVisitedTime:
              this.getLatestTimestampCandidate(buffered.lastVisitedTime, data?.lastVisitedTime) ||
              data?.lastVisitedTime,
          }
        : data;
    this.setLastModified(res, mergedData?.lastVisitedTime, mergedData?.createdAt);
    return {
      statusCode: 200,
      data: mergedData,
    };
  }

  @Get('/tag-articles/:name')
  async getArticlesByTagName(
    @Param('name') name: string,
    @Res({ passthrough: true }) res?: Response,
  ) {
    const tagName = await this.resolvePublicTaxonomyName('tag', name);
    const data = await this.tagProvider.getArticlesByTag(tagName, false);
    const latestArticle = (data || []).reduce((latest: any, article: any) => {
      if (!latest) {
        return article;
      }
      return new Date(article?.updatedAt || article?.createdAt).getTime() >
        new Date(latest?.updatedAt || latest?.createdAt).getTime()
        ? article
        : latest;
    }, null);
    this.setLastModified(res, latestArticle?.updatedAt, latestArticle?.createdAt);
    return {
      statusCode: 200,
      data: this.articleProvider
        .toPublic(data)
        .map((article) => this.toArticleShell(article as any)),
    };
  }
  @Get('article')
  async getByOption(
    @Query('page') page: number,
    @Query('pageSize') pageSize = 5,
    @Query('toListView') toListView = false,
    @Query('withPreviewContent') withPreviewContent = false,
    // Accepted for backward compatibility but ignored: public matching is always exact.
    @Query('regMatch') _regMatch = false,
    @Query('withWordCount') withWordCount = false,
    @Query('category') category?: string,
    @Query('tags') tags?: string,
    @Query('sortCreatedAt') sortCreatedAt?: SortOrder,
    @Query('sortTop') sortTop?: SortOrder,
    @Res({ passthrough: true }) res?: Response,
  ) {
    const safePage = this.normalizePositiveInt(page as any, 1, 10_000);
    const safePageSize = this.normalizePositiveInt(pageSize as any, 5, 100);
    // Query values arrive as strings, so "false" must not be treated as truthy.
    // Public callers always get exact category/tag matching; substring matching would
    // let anyone probe raw taxonomy names.
    const option = {
      page: safePage,
      pageSize: safePageSize,
      category: category
        ? await this.resolvePublicTaxonomyName('category', String(category).trim())
        : category,
      tags: await this.resolvePublicTagList(tags),
      toListView: isTrue(toListView as any),
      withPreviewContent: isTrue(withPreviewContent as any),
      regMatch: false,
      sortTop,
      sortCreatedAt,
      withWordCount: isTrue(withWordCount as any),
    };
    // 三个 sort 是完全排他的。
    const data = await this.articleProvider.getByOption(
      option,
      true,
      await this.getPublicOutputOptions(),
    );
    const articles = Array.isArray(data?.articles)
      ? data.articles.map((article: any) => this.toArticleShell(article))
      : [];
    const latestArticle = (data?.articles || []).reduce((latest: any, article: any) => {
      if (!latest) {
        return article;
      }
      return new Date(article?.updatedAt || article?.createdAt).getTime() >
        new Date(latest?.updatedAt || latest?.createdAt).getTime()
        ? article
        : latest;
    }, null);
    this.setLastModified(res, latestArticle?.updatedAt, latestArticle?.createdAt);
    return {
      statusCode: 200,
      data: {
        ...data,
        articles,
      },
    };
  }
  @Get('timeline/summary')
  async getTimeLineSummary(@Res({ passthrough: true }) res?: Response) {
    const payload = await this.getCachedPublicPayload('public:timeline:summary', 300, async () => {
      const summary = await this.articleProvider.getTimeLineSummaryPayload();
      return {
        data: summary.summary,
        __lastModified: summary.latestTimestamp,
      };
    });
    const data = this.unwrapCachedPayload(res, payload);
    return {
      statusCode: 200,
      data,
    };
  }

  @Get('timeline/:year/articles')
  async getTimeLineArticlesByYear(
    @Param('year') year: string,
    @Res({ passthrough: true }) res?: Response,
  ) {
    const data = await this.getCachedPublicPayload(`public:timeline:${year}`, 300, async () =>
      this.articleProvider.getTimeLineArticlesByYear(year),
    );
    const latestArticle = (data || []).reduce((latest: any, article: any) => {
      if (!latest) {
        return article;
      }
      return new Date(article?.updatedAt || article?.createdAt).getTime() >
        new Date(latest?.updatedAt || latest?.createdAt).getTime()
        ? article
        : latest;
    }, null);
    this.setLastModified(res, latestArticle?.updatedAt, latestArticle?.createdAt);
    return {
      statusCode: 200,
      data: (data || []).map((article: any) => this.toArticleShell(article)),
    };
  }

  @Get('timeline')
  async getTimeLineInfo(@Res({ passthrough: true }) res?: Response) {
    const data = await this.getCachedPublicPayload('public:timeline', 300, async () =>
      this.articleProvider.getTimeLineInfo(),
    );
    const latestArticle = (Object.values(data || {}) as any[])
      .flat()
      .reduce((latest: any, article: any) => {
        if (!latest) {
          return article;
        }
        return new Date(article?.updatedAt || article?.createdAt).getTime() >
          new Date(latest?.updatedAt || latest?.createdAt).getTime()
          ? article
          : latest;
      }, null);
    this.setLastModified(res, latestArticle?.updatedAt, latestArticle?.createdAt);
    return {
      statusCode: 200,
      data,
    };
  }

  @Get('category/summary')
  async getCategorySummary(@Res({ passthrough: true }) res?: Response) {
    const [data, categories] = await Promise.all([
      this.getCachedPublicPayload('public:category:summary', 300, async () =>
        this.categoryProvider.getCategorySummaries(false),
      ),
      this.categoryProvider.getAllCategories(true),
    ]);
    const categoryList = Array.isArray(categories) ? categories : [];
    const latestCategory = categoryList.reduce((latest: any, category: any) => {
      if (!latest) {
        return category;
      }
      return new Date(category?.updatedAt || category?.createdAt).getTime() >
        new Date(latest?.updatedAt || latest?.createdAt).getTime()
        ? category
        : latest;
    }, null);
    this.setLastModified(res, latestCategory?.updatedAt, latestCategory?.createdAt);
    return {
      statusCode: 200,
      data,
    };
  }

  @Get('category/:name/archive/summary')
  async getCategoryArchiveSummary(
    @Param('name') name: string,
    @Res({ passthrough: true }) res?: Response,
  ) {
    const categoryName = await this.resolvePublicTaxonomyName('category', decodeURIComponent(name));
    const payload = await this.getCachedPublicPayload(
      `public:category:archive:summary:${categoryName}`,
      300,
      async () => {
        const summary = await this.articleProvider.getArchiveSummary({
          category: categoryName,
        });
        return {
          __lastModified: this.getArchiveSummaryLastModified(summary),
          data: {
            totalArticles: summary.totalArticles,
            years: summary.years,
          },
        };
      },
    );
    const data = this.unwrapCachedPayload(res, payload);

    return {
      statusCode: 200,
      data,
    };
  }

  @Get('category/:name/archive/:year/:month/articles')
  async getCategoryArchiveMonthArticles(
    @Param('name') name: string,
    @Param('year') year: string,
    @Param('month') month: string,
    @Res({ passthrough: true }) res?: Response,
  ) {
    const categoryName = await this.resolvePublicTaxonomyName('category', decodeURIComponent(name));
    const payload = await this.getCachedPublicPayload(
      `public:category:archive:${categoryName}:${year}:${month}`,
      300,
      async () => {
        const result = await this.articleProvider.getArchiveMonthArticles(year, month, {
          category: categoryName,
        });
        return {
          __lastModified: result.latestTimestamp,
          data: result.articles.map((article: any) => this.toArticleShell(article)),
        };
      },
    );
    const data = this.unwrapCachedPayload(res, payload);

    return {
      statusCode: 200,
      data,
    };
  }

  @Get('category/:name/articles')
  async getArticlesByCategoryName(
    @Param('name') name: string,
    @Res({ passthrough: true }) res?: Response,
  ) {
    // Go through the public list query so private articles and private categories are
    // projected the same way as every other public list (no content, no password).
    const result = await this.articleProvider.getByOption(
      {
        page: 1,
        pageSize: -1,
        category: await this.resolvePublicTaxonomyName('category', decodeURIComponent(name)),
        regMatch: false,
        toListView: true,
      },
      true,
    );
    const data = result?.articles || [];
    const latestArticle = (data || []).reduce((latest: any, article: any) => {
      if (!latest) {
        return article;
      }
      return new Date(article?.updatedAt || article?.createdAt).getTime() >
        new Date(latest?.updatedAt || latest?.createdAt).getTime()
        ? article
        : latest;
    }, null);
    this.setLastModified(res, latestArticle?.updatedAt, latestArticle?.createdAt);
    return {
      statusCode: 200,
      data: (data || []).map((article: any) => this.toListShell(article)),
    };
  }

  @Get('category')
  async getArticlesByCategory(@Res({ passthrough: true }) res?: Response) {
    const payload = await this.getCachedPublicPayload(
      'public:category:all',
      300,
      async () => {
        const result = await this.categoryProvider.getCategoriesWithArticlePayload(false);
        return {
          data: result.data,
          __lastModified: result.latestTimestamp,
        };
      },
    );
    const data = this.unwrapCachedPayload(res, payload);
    return {
      statusCode: 200,
      data,
    };
  }
  @Get('tags/hot')
  @ApiOperation({ summary: '获取热门标签' })
  async getHotTags(
    @Query('limit') limit: string = '20',
    @Res({ passthrough: true }) res?: Response,
  ) {
    const data = await this.tagProvider.getHotTags(this.normalizePositiveInt(limit, 20, 50));
    const latestTag = (data || []).reduce((latest: any, tag: any) => {
      if (!latest) {
        return tag;
      }
      return new Date(tag?.updatedAt || tag?.createdAt).getTime() >
        new Date(latest?.updatedAt || latest?.createdAt).getTime()
        ? tag
        : latest;
    }, null);
    this.setLastModified(res, latestTag?.updatedAt, latestTag?.createdAt);
    return {
      statusCode: 200,
      data,
    };
  }

  @Get('tags/paginated')
  @ApiOperation({ summary: '分页获取标签列表（公共API）' })
  async getTagsPaginated(
    @Query('page') page: string = '1',
    @Query('pageSize') pageSize: string = '50',
    @Query('sortBy') sortBy: 'name' | 'articleCount' | 'createdAt' | 'updatedAt' = 'articleCount',
    @Query('sortOrder') sortOrder: 'asc' | 'desc' = 'desc',
    @Query('search') search?: string,
    @Res({ passthrough: true }) res?: Response,
  ) {
    const safePage = this.normalizePositiveInt(page, 1, 10_000);
    const safePageSize = this.normalizePositiveInt(pageSize, 50, 100);
    const masker = await this.getPublicMasker();
    let data: any;
    if (masker.active && (search || sortBy === 'name')) {
      // Searching or sorting raw names would reveal masked terms (or their prefixes)
      // through hit counts and ordering, so do both on masked names instead.
      const all: any = await this.tagProvider.getTagsPaginated(1, 100_000, sortBy, sortOrder);
      let tags = (all?.tags || []).map((tag: any) => ({
        ...tag,
        name: masker.mask(String(tag?.name || '')),
      }));
      const query = String(search || '')
        .trim()
        .toLocaleLowerCase();
      if (query) {
        tags = tags.filter((tag: any) => tag.name.toLocaleLowerCase().includes(query));
      }
      if (sortBy === 'name') {
        const direction = sortOrder === 'asc' ? 1 : -1;
        tags.sort((a: any, b: any) => a.name.localeCompare(b.name) * direction);
      }
      const total = tags.length;
      data = {
        tags: tags.slice((safePage - 1) * safePageSize, safePage * safePageSize),
        total,
        page: safePage,
        pageSize: safePageSize,
        totalPages: Math.ceil(total / safePageSize),
      };
    } else {
      data = await this.tagProvider.getTagsPaginated(
        safePage,
        safePageSize,
        sortBy,
        sortOrder,
        search,
      );
    }
    const latestTag = (data?.tags || []).reduce((latest: any, tag: any) => {
      if (!latest) {
        return tag;
      }
      return new Date(tag?.updatedAt || tag?.createdAt).getTime() >
        new Date(latest?.updatedAt || latest?.createdAt).getTime()
        ? tag
        : latest;
    }, null);
    this.setLastModified(res, latestTag?.updatedAt, latestTag?.createdAt);
    return {
      statusCode: 200,
      data,
    };
  }

  @Get('tags/all')
  async getArticlesByTag(@Res({ passthrough: true }) res?: Response) {
    const payload = await this.getCachedPublicPayload(
      'public:tag:all',
      300,
      async () => {
        const result = await this.tagProvider.getTagsWithArticlePayload(false);
        return {
          data: result.data,
          __lastModified: result.latestTimestamp,
        };
      },
    );
    const data = this.unwrapCachedPayload(res, payload);
    return {
      statusCode: 200,
      data,
    };
  }

  @Get('tag/:name/archive/summary')
  async getTagArchiveSummary(
    @Param('name') name: string,
    @Res({ passthrough: true }) res?: Response,
  ) {
    const tagName = await this.resolvePublicTaxonomyName('tag', decodeURIComponent(name));
    const payload = await this.getCachedPublicPayload(
      `public:tag:archive:summary:${tagName}`,
      300,
      async () => {
        const summary = await this.articleProvider.getArchiveSummary({
          tag: tagName,
        });
        return {
          __lastModified: this.getArchiveSummaryLastModified(summary),
          data: {
            totalArticles: summary.totalArticles,
            years: summary.years,
          },
        };
      },
    );
    const data = this.unwrapCachedPayload(res, payload);

    return {
      statusCode: 200,
      data,
    };
  }

  @Get('tag/:name/archive/:year/:month/articles')
  async getTagArchiveMonthArticles(
    @Param('name') name: string,
    @Param('year') year: string,
    @Param('month') month: string,
    @Res({ passthrough: true }) res?: Response,
  ) {
    const tagName = await this.resolvePublicTaxonomyName('tag', decodeURIComponent(name));
    const payload = await this.getCachedPublicPayload(
      `public:tag:archive:${tagName}:${year}:${month}`,
      300,
      async () => {
        const result = await this.articleProvider.getArchiveMonthArticles(year, month, {
          tag: tagName,
        });
        return {
          __lastModified: result.latestTimestamp,
          data: result.articles.map((article: any) => this.toArticleShell(article)),
        };
      },
    );
    const data = this.unwrapCachedPayload(res, payload);

    return {
      statusCode: 200,
      data,
    };
  }

  @Get('/meta')
  @PublicMaskBase64Fields(['data.layout.html', 'data.layout.css', 'data.layout.script'])
  async getBuildMeta(@Res({ passthrough: true }) res?: Response) {
    const cacheKey = 'public:meta';
    const cached = await this.cacheProvider.get(cacheKey);
    if (cached) {
      this.setLastModified(
        res,
        (cached as any)?.meta?.updatedAt,
        (cached as any)?.meta?.about?.updatedAt,
        (cached as any)?.meta?.siteInfo?.updatedAt,
      );
      return {
        statusCode: 200,
        data: {
          ...(cached as any),
          rssEnabled: isPublicRssEnabled(),
        } as any,
      };
    }

    const [
      tags,
      meta,
      categories,
      menuSetting,
      totalArticles,
      totalWordCount,
      layoutSetting,
      socialsWithIcons,
      fontSetting,
    ] = await Promise.all([
      this.tagProvider.getAllTags(false),
      this.metaProvider.getAll(),
      this.categoryProvider.getAllCategories(false),
      this.settingProvider.getMenuSetting(),
      this.articleProvider.getTotalNum(false),
      this.metaProvider.getTotalWords(),
      this.settingProvider.getLayoutSetting(),
      this.metaProvider.getSocials(),
      this.settingProvider.getFontSetting(),
    ]);
    const metaDoc = (meta as any)?._doc || meta;
    const layoutRes = layoutSetting
      ? this.settingProvider.encodeLayoutSetting(layoutSetting)
      : null;

    const data = {
      version: version,
      rssEnabled: isPublicRssEnabled(),
      tags,
      meta: {
        ...metaDoc,
        categories,
        socials: socialsWithIcons,
      },
      menus: menuSetting?.data || [],
      totalArticles,
      totalWordCount,
      ...(layoutRes ? { layout: layoutRes } : {}),
      ...(fontSetting && fontSetting.mode !== 'off' ? { font: fontSetting } : {}),
    };
    await this.cacheProvider.set(cacheKey, data, 30);
    this.setLastModified(
      res,
      data?.meta?.updatedAt,
      data?.meta?.about?.updatedAt,
      data?.meta?.siteInfo?.updatedAt,
    );
    return {
      statusCode: 200,
      data,
    };
  }

  @Get('/icon')
  async getAllIcons(@Res({ passthrough: true }) res?: Response) {
    const icons = await this.getCachedPublicPayload('public:icon:all', 300, async () =>
      this.iconProvider.getAllIcons(),
    );
    const latestIcon = (icons || []).reduce((latest: any, icon: any) => {
      if (!latest) {
        return icon;
      }
      return new Date(icon?.updatedAt || icon?.createdAt).getTime() >
        new Date(latest?.updatedAt || latest?.createdAt).getTime()
        ? icon
        : latest;
    }, null);
    this.setLastModified(res, latestIcon?.updatedAt, latestIcon?.createdAt);
    return {
      statusCode: 200,
      data: icons,
    };
  }

  @Get('/icon/:name')
  async getIconByName(@Param('name') name: string, @Res({ passthrough: true }) res?: Response) {
    try {
      const icon = await this.getCachedPublicPayload(`public:icon:${name}`, 300, async () =>
        this.iconProvider.getIconByName(name),
      );
      if (!icon) {
        return {
          statusCode: 404,
          message: '图标未找到',
        };
      }
      this.setLastModified(res, (icon as any)?.updatedAt, (icon as any)?.createdAt);
      return {
        statusCode: 200,
        data: icon,
      };
    } catch (error) {
      return {
        statusCode: 500,
        message: error.message,
      };
    }
  }

  /** Lets the website and the admin login page check private-site access. */
  @Get('/private-site/access')
  async getPrivateSiteAccess(@Req() req: Request, @Res({ passthrough: true }) res?: Response) {
    res?.setHeader('Cache-Control', 'private, no-store, max-age=0');
    const data = this.privateSiteProvider
      ? await this.privateSiteProvider.getAccess(req)
      : { privateSite: false, allowed: true };
    return {
      statusCode: 200,
      data,
    };
  }

  @Get('/site-info')
  async getBasicSiteInfo(@Res({ passthrough: true }) res?: Response) {
    const payload = await this.getCachedPublicPayload('public:site-info', 300, async () => {
      const [meta, adminTheme] = await Promise.all([
        this.metaProvider.getAll(),
        this.settingProvider.getAdminThemeSetting(),
      ]);
      const siteInfo = (meta as any)?.siteInfo || {};
      return {
        __lastModified: (meta as any)?.updatedAt || siteInfo.updatedAt,
        data: {
          siteName: siteInfo.siteName,
          siteDesc: siteInfo.siteDesc,
          siteLogo: siteInfo.siteLogo,
          favicon: siteInfo.favicon,
          adminLogo: siteInfo.adminLogo || '',
          adminFavicon: siteInfo.adminFavicon || '',
          adminTheme,
          beianNumber: siteInfo.beianNumber,
          beianUrl: siteInfo.beianUrl,
          gaBeianNumber: siteInfo.gaBeianNumber,
          gaBeianUrl: siteInfo.gaBeianUrl,
          gaBeianLogoUrl: siteInfo.gaBeianLogoUrl,
          since: siteInfo.since,
          baseUrl: siteInfo.baseUrl,
        },
      };
    });
    const data = this.unwrapCachedPayload(res, payload);

    return {
      statusCode: 200,
      data,
    };
  }

  @Get('/site-stats')
  async getSiteStats(@Res({ passthrough: true }) res?: Response) {
    const payload = await this.getCachedPublicPayload('public:site-stats', 300, async () => {
      const [postNum, categoryNames, tagNames, totalWordCount, meta] = await Promise.all([
        this.articleProvider.getTotalNum(false),
        this.categoryProvider.getAllCategories(false),
        this.tagProvider.getAllTags(false),
        this.metaProvider.getTotalWords(),
        this.metaProvider.getAll(),
      ]);

      return {
        __lastModified: this.getLatestTimestampCandidate(
          (meta as any)?.updatedAt,
          (meta as any)?.about?.updatedAt,
        ),
        data: {
          postNum,
          categoryNum: categoryNames.length,
          tagNum: tagNames.length,
          totalWordCount,
        },
      };
    });
    const data = this.unwrapCachedPayload(res, payload);

    return {
      statusCode: 200,
      data,
    };
  }
}
