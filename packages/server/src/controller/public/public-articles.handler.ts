import { HttpException, HttpStatus } from '@nestjs/common';
import type { Request, Response } from 'express';
import { createHash } from 'node:crypto';
import type { SortOrder } from 'src/types/sort';
import type { SearchMode } from 'src/types/search.dto';
import { getRateLimitBucket, getRequestIp } from 'src/provider/log/utils';
import { isTrue } from 'src/utils/isTrue';
import { INACTIVE_PUBLIC_MASKER } from 'src/utils/publicMask';
import { sanitizePublicImageUrl } from 'src/utils/publicArticlePolicy';
import {
  PublicControllerSupport,
  getArchiveSummaryLastModified,
  getLatestTimestampCandidate,
  normalizePositiveInt,
  pickLatestRecord,
  setLastModified,
  toArticleShell,
  unwrapCachedPayload,
  validateAdminTokenPayload,
  validatePublicArticleIdentifier,
  validatePublicSearchQuery,
} from './public.controller.helpers';

/** Implements public article, archive, timeline, works, search, unlock, and viewer endpoints. */
export class PublicArticlesHandler {
  constructor(private readonly support: PublicControllerSupport) {}

  private get deps() {
    return this.support.deps;
  }

  async getArticleByIdOrPathname(id: string, res?: Response) {
    const article = await this.deps.articleProvider.getPublicArticleByIdOrPathname(id, 'public');
    setLastModified(res, article?.updatedAt, article?.createdAt);
    return {
      statusCode: 200,
      data: {
        article: toArticleShell(article as any),
      },
    };
  }

  async getArticleMarkdown(id: string, res?: Response): Promise<string> {
    const article: any = await this.deps.articleProvider.getPublicArticleByIdOrPathname(
      id,
      'public',
    );
    if (
      !article ||
      article.private ||
      article.hidden ||
      article.publicDiscoverable === false ||
      article.contentFormat === 'html'
    ) {
      throw new HttpException('Markdown source is unavailable for this article', HttpStatus.NOT_FOUND);
    }

    let masker = INACTIVE_PUBLIC_MASKER;
    if (this.deps.publicMaskProvider) {
      try {
        masker = await this.deps.publicMaskProvider.getMasker();
      } catch {
        // Fail closed when public mask configuration cannot be loaded.
        throw new HttpException('Markdown source is unavailable', HttpStatus.NOT_FOUND);
      }
    }

    const maskText = (value: unknown) => {
      const text = String(value ?? '');
      return masker.active ? masker.mask(text) : text;
    };
    const yamlQuote = (value: string) => JSON.stringify(value.replace(/[\r\n]+/g, ' ').trim());

    const title = maskText(article.title || '');
    const summary = article.summary ? maskText(article.summary) : '';
    const rawBody = maskText(String(article.content || '').replace(/<!--\s*more\s*-->/gi, '').trim());
    const categories = (
      Array.isArray(article.categories) && article.categories.length
        ? article.categories
        : article.category
          ? [article.category]
          : []
    )
      .map((item: unknown) => maskText(item).trim())
      .filter(Boolean);
    const tags = (Array.isArray(article.tags) ? article.tags : [])
      .map((item: unknown) => maskText(item).trim())
      .filter(Boolean);
    const publicPath = this.deps.publicMaskProvider
      ? this.deps.publicMaskProvider.toPublicArticlePath(article, masker)
      : article.pathname || String(article.id);
    const siteInfo = await this.deps.metaProvider.getSiteInfo();
    const baseUrl = String((siteInfo as any)?.baseUrl || '').replace(/\/+$/, '');
    const canonicalUrl = baseUrl ? `${baseUrl}/post/${publicPath}` : `/post/${publicPath}`;

    const frontmatterLines = [
      '---',
      `title: ${yamlQuote(title)}`,
      `url: ${yamlQuote(canonicalUrl)}`,
      ...(article.createdAt ? [`date: ${yamlQuote(new Date(article.createdAt).toISOString())}`] : []),
      ...(article.updatedAt ? [`updated: ${yamlQuote(new Date(article.updatedAt).toISOString())}`] : []),
      ...(categories.length ? [`categories: [${categories.map(yamlQuote).join(', ')}]`] : []),
      ...(tags.length ? [`tags: [${tags.map(yamlQuote).join(', ')}]`] : []),
      ...(summary ? [`summary: ${yamlQuote(summary)}`] : []),
      '---',
    ];

    setLastModified(res, article?.updatedAt, article?.createdAt);
    res?.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    // Preserve no-store headers set by PublicCacheMiddleware for authenticated callers.
    const existingCacheControl = String(res?.getHeader?.('Cache-Control') || '').toLowerCase();
    if (!existingCacheControl.includes('no-store')) {
      res?.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
      res?.setHeader('CDN-Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400');
      res?.setHeader(
        'Cloudflare-CDN-Cache-Control',
        'public, s-maxage=3600, stale-while-revalidate=86400',
      );
    }

    return `${frontmatterLines.join('\n')}\n\n# ${title}\n\n${rawBody}\n`;
  }

  async getArticleNavByIdOrPathname(id: string, res?: Response) {
    const data = await this.deps.articleProvider.getArticleNavByIdOrPathname(id, 'public');
    setLastModified(res, data?.pre?.updatedAt, data?.next?.updatedAt);
    return {
      statusCode: 200,
      data,
    };
  }

  async getArticleEngagement(id: string, res?: Response) {
    const cacheKey = `public:article:engagement:${id}`;
    const payload = await this.support.getCachedPublicPayload(cacheKey, 60, async () => {
      const article = await this.deps.articleProvider.getPublicArticleByIdOrPathname(id, 'list');
      const [viewer, commentCount] = await Promise.all([
        this.deps.visitProvider.getByArticleId(article.id),
        this.deps.commentProvider.countForArticle(article.id),
      ]);
      const idDelta = this.deps.statsBufferProvider
        ? await this.deps.statsBufferProvider.getBufferedVisitDelta(`/post/${article.id}`)
        : { viewer: 0, visited: 0, lastVisitedTime: null };
      const slugDelta =
        this.deps.statsBufferProvider &&
        article?.pathname &&
        String(article.pathname) !== String(article.id)
          ? await this.deps.statsBufferProvider.getBufferedVisitDelta(`/post/${article.pathname}`)
          : { viewer: 0, visited: 0, lastVisitedTime: null };
      const buffered = {
        viewer: idDelta.viewer + slugDelta.viewer,
        visited: idDelta.visited + slugDelta.visited,
        lastVisitedTime: getLatestTimestampCandidate(
          idDelta.lastVisitedTime,
          slugDelta.lastVisitedTime,
        ),
      };

      return {
        __lastModified: getLatestTimestampCandidate(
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
    const data = unwrapCachedPayload(res, payload);

    return {
      statusCode: 200,
      data,
    };
  }

  async getArticleFragments(id: string, limit = '4', res?: Response) {
    const size = Math.min(Math.max(parseInt(limit, 10) || 4, 1), 8);
    const cacheKey = `public:article:fragments:${id}:${size}`;
    const payload = await this.support.getCachedPublicPayload(cacheKey, 120, async () => {
      const article = await this.deps.articleProvider.getPublicArticleByIdOrPathname(id, 'list');
      const [related, latest, hot, commentCount] = await Promise.all([
        this.deps.articleProvider.getRelatedPublicArticles(id, size),
        this.deps.articleProvider.getLatestPublicArticles(size, article.id),
        this.deps.articleProvider.getHotPublicArticles(size, article.id),
        this.deps.commentProvider.countForArticle(article.id),
      ]);

      return {
        __lastModified: getLatestTimestampCandidate(
          article?.updatedAt,
          article?.createdAt,
          ...related.flatMap((item) => [item?.updatedAt, item?.createdAt]),
          ...latest.flatMap((item) => [item?.updatedAt, item?.createdAt]),
          ...hot.flatMap((item) => [item?.updatedAt, item?.createdAt]),
        ),
        data: {
          commentCount,
          related: related.map((item) => toArticleShell(item as any)),
          latest: latest.map((item) => toArticleShell(item as any)),
          hot: hot.map((item) => toArticleShell(item as any)),
        },
      };
    });
    const data = unwrapCachedPayload(res, payload);

    return {
      statusCode: 200,
      data,
    };
  }

  async getPublicWorks(page = 1, pageSize = 18, tag?: string, category?: string) {
    const safePage = normalizePositiveInt(page as any, 1, 10_000);
    const safePageSize = normalizePositiveInt(pageSize as any, 18, 60);
    let masker = INACTIVE_PUBLIC_MASKER;
    if (this.deps.publicMaskProvider) {
      try {
        masker = await this.deps.publicMaskProvider.getMasker();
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
        ? await this.support.resolvePublicTaxonomyName('tag', String(tag).trim())
        : undefined;
    const resolvedCategory =
      category && String(category).trim()
        ? await this.support.resolvePublicTaxonomyName('category', String(category).trim())
        : undefined;
    const result = await this.deps.articleProvider.getPublicWorks({
      page: safePage,
      pageSize: safePageSize,
      tag: resolvedTag,
      category: resolvedCategory,
    });
    const items = (result.items || []).map((item: any) => {
      const cleanCover = sanitizePublicImageUrl(item.coverImage);
      const coverImage =
        cleanCover && !(masker.active && masker.hasHit(cleanCover)) ? cleanCover : null;
      const publicPath = this.deps.publicMaskProvider
        ? this.deps.publicMaskProvider.toPublicArticlePath(item, masker)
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

  async getArchiveSummary(res?: Response) {
    const payload = await this.support.getCachedPublicPayload(
      'public:archive:summary',
      300,
      async () => {
        const summary = await this.deps.articleProvider.getArchiveSummary();
        return {
          __lastModified: getArchiveSummaryLastModified(summary),
          data: {
            totalArticles: summary.totalArticles,
            years: summary.years,
          },
        };
      },
    );
    const data = unwrapCachedPayload(res, payload);

    return {
      statusCode: 200,
      data,
    };
  }

  async getArchiveMonthArticles(year: string, month: string, res?: Response) {
    const cacheKey = `public:archive:${year}:${month}`;
    const payload = await this.support.getCachedPublicPayload(cacheKey, 300, async () => {
      const result = await this.deps.articleProvider.getArchiveMonthArticles(year, month);
      return {
        __lastModified: result.latestTimestamp,
        data: result.articles.map((article: any) => toArticleShell(article)),
      };
    });
    const data = unwrapCachedPayload(res, payload);

    return {
      statusCode: 200,
      data,
    };
  }

  async getArticleByIdOrPathnameWithPassword(
    id: number | string,
    body: { password: string },
    req?: Request,
  ) {
    // Key the limit on the resolved article, not the raw path segment: "2",
    // "02" and "002" all resolve to the same article and must share a counter.
    const target = await this.deps.articleProvider.getByIdOrPathname(id, 'list');
    const articleIdentity = target ? `article:${target.id}` : 'article:missing';
    const retryIdentity = createHash('sha256')
      .update(`${getRateLimitBucket(getRequestIp(req))}\0${articleIdentity}`)
      .digest('hex')
      .slice(0, 32);
    const retryKey = `article-unlock:${retryIdentity}`;
    // Count before password verification so concurrent guesses cannot all
    // pass a check-then-set window.
    const attempt = await this.deps.cacheProvider.incrementWithTtl(retryKey, 60);
    if (attempt > 5) {
      throw new HttpException('尝试次数过多，请稍后再试', HttpStatus.TOO_MANY_REQUESTS);
    }
    const data = await this.deps.articleProvider.getByIdWithPassword(id, body?.password);
    if (data) {
      await this.deps.cacheProvider.del(retryKey);
    }
    return {
      statusCode: 200,
      data,
    };
  }

  async getArticleByIdOrPathnameWithAdminToken(id: number | string, body: { token: string }) {
    const validatedId = validatePublicArticleIdentifier(id);
    const validatedToken = validateAdminTokenPayload(body);

    // Restrict public preview unlock to super-admin session tokens rather than long-lived API tokens.
    const isValidToken = await this.deps.tokenProvider.checkSuperAdminSessionToken(validatedToken);
    if (!isValidToken) {
      return {
        statusCode: 401,
        data: null,
        message: 'Invalid token',
      };
    }

    const data = await this.deps.articleProvider.getByIdOrPathname(validatedId, 'admin');
    if (data) {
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

  async verifyAdminToken(body: { token: string }) {
    const validatedToken = validateAdminTokenPayload(body);
    const isValidToken = await this.deps.tokenProvider.checkSuperAdminSessionToken(validatedToken);
    return {
      statusCode: isValidToken ? 200 : 401,
      data: { valid: isValidToken },
      message: isValidToken ? 'Token is valid' : 'Invalid token',
    };
  }

  async searchArticle(search: string, mode?: SearchMode, limit?: string, req?: Request) {
    const validated = validatePublicSearchQuery(search, mode, limit);

    if (this.deps.searchIndexProvider) {
      const parsedLimit =
        validated.limit !== undefined ? normalizePositiveInt(validated.limit, 20, 100) : 20;
      const rateLimitKey = req ? getRateLimitBucket(getRequestIp(req)) : undefined;
      const payload = await this.deps.searchIndexProvider.searchPublic({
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

    const data = await this.deps.articleProvider.searchByString(
      validated.value,
      false,
      await this.support.getPublicOutputOptions(),
    );
    const limited = data.slice(0, 100);

    return {
      statusCode: 200,
      data: {
        total: data.length,
        data: this.deps.articleProvider.toSearchResult(limited),
      },
    };
  }

  async addViewer(isNew: boolean | string, isNewByPath: boolean | string, req: Request) {
    const refer = Array.isArray(req.headers.referer) ? req.headers.referer[0] : req.headers.referer;
    if (!refer) {
      this.deps.logger.warn('Skipping viewer tracking: missing referer header');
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
        this.deps.logger.warn('Skipping viewer tracking: cross-origin referer header');
        return { statusCode: 200, data: null };
      }
      pathname = decodeURIComponent(refererUrl.pathname || '/');
    } catch {
      this.deps.logger.warn(`Skipping viewer tracking: invalid referer header (${refer})`);
      return {
        statusCode: 200,
        data: null,
      };
    }
    const normalizeBoolean = (value: boolean | string) =>
      value === true || String(value).toLowerCase() === 'true';
    const isNewFlag = normalizeBoolean(isNew);
    const isNewByPathFlag = normalizeBoolean(isNewByPath);
    const data = this.deps.statsBufferProvider
      ? await this.deps.statsBufferProvider.recordPageview(isNewFlag, pathname, isNewByPathFlag)
      : await this.deps.metaProvider.addViewer(isNewFlag, pathname, isNewByPathFlag);
    return {
      statusCode: 200,
      data,
    };
  }

  async getViewer(res?: Response) {
    const [data, meta] = await Promise.all([
      this.deps.statsBufferProvider
        ? this.deps.statsBufferProvider.getSiteViewerSnapshot()
        : this.deps.metaProvider.getViewer(),
      this.deps.metaProvider.getAll(),
    ]);
    setLastModified(res, (meta as any)?.updatedAt);
    return {
      statusCode: 200,
      data,
    };
  }

  async getViewerByArticleIdOrPathname(id: number | string, res?: Response) {
    const data = await this.deps.visitProvider.getByArticleId(id);
    let buffered = { viewer: 0, visited: 0, lastVisitedTime: null as any };
    if (this.deps.statsBufferProvider) {
      if (id == 0) {
        buffered = await this.deps.statsBufferProvider.getBufferedVisitDelta('/about');
      } else {
        const rawSegment = String(id ?? '');
        const primaryDelta = await this.deps.statsBufferProvider.getBufferedVisitDelta(
          `/post/${rawSegment}`,
        );
        let idDelta = { viewer: 0, visited: 0, lastVisitedTime: null as any };
        let pathnameDelta = { viewer: 0, visited: 0, lastVisitedTime: null as any };
        if (typeof (this.deps.articleProvider as any)?.getPublicArticleByIdOrPathname === 'function') {
          try {
            const article = await this.deps.articleProvider.getPublicArticleByIdOrPathname(
              id,
              'list',
            );
            if (article?.id !== undefined && String(article.id) !== rawSegment) {
              idDelta = await this.deps.statsBufferProvider.getBufferedVisitDelta(
                `/post/${article.id}`,
              );
            }
            if (
              article?.pathname &&
              String(article.pathname) !== rawSegment &&
              String(article.pathname) !== String(article?.id)
            ) {
              pathnameDelta = await this.deps.statsBufferProvider.getBufferedVisitDelta(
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
          lastVisitedTime: getLatestTimestampCandidate(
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
              getLatestTimestampCandidate(buffered.lastVisitedTime, data?.lastVisitedTime) ||
              data?.lastVisitedTime,
          }
        : data;
    setLastModified(res, mergedData?.lastVisitedTime, mergedData?.createdAt);
    return {
      statusCode: 200,
      data: mergedData,
    };
  }

  async getByOption(params: {
    page: number;
    pageSize: number;
    toListView: boolean;
    withPreviewContent: boolean;
    withWordCount: boolean;
    category?: string;
    tags?: string;
    sortCreatedAt?: SortOrder;
    sortTop?: SortOrder;
    res?: Response;
  }) {
    const safePage = normalizePositiveInt(params.page as any, 1, 10_000);
    const safePageSize = normalizePositiveInt(params.pageSize as any, 5, 100);
    // Query values arrive as strings, so "false" must not be treated as truthy.
    // Public callers always get exact category/tag matching; substring matching would
    // let anyone probe raw taxonomy names.
    const option = {
      page: safePage,
      pageSize: safePageSize,
      category: params.category
        ? await this.support.resolvePublicTaxonomyName('category', String(params.category).trim())
        : params.category,
      tags: await this.support.resolvePublicTagList(params.tags),
      toListView: isTrue(params.toListView as any),
      withPreviewContent: isTrue(params.withPreviewContent as any),
      regMatch: false,
      sortTop: params.sortTop,
      sortCreatedAt: params.sortCreatedAt,
      withWordCount: isTrue(params.withWordCount as any),
    };
    const data = await this.deps.articleProvider.getByOption(
      option,
      true,
      await this.support.getPublicOutputOptions(),
    );
    const articles = Array.isArray(data?.articles)
      ? data.articles.map((article: any) => toArticleShell(article))
      : [];
    const latestArticle = pickLatestRecord(data?.articles);
    setLastModified(params.res, latestArticle?.updatedAt, latestArticle?.createdAt);
    return {
      statusCode: 200,
      data: {
        ...data,
        articles,
      },
    };
  }

  async getTimeLineSummary(res?: Response) {
    const payload = await this.support.getCachedPublicPayload(
      'public:timeline:summary',
      300,
      async () => {
        const summary = await this.deps.articleProvider.getTimeLineSummaryPayload();
        return {
          data: summary.summary,
          __lastModified: summary.latestTimestamp,
        };
      },
    );
    const data = unwrapCachedPayload(res, payload);
    return {
      statusCode: 200,
      data,
    };
  }

  async getTimeLineArticlesByYear(year: string, res?: Response) {
    const data = await this.support.getCachedPublicPayload(`public:timeline:${year}`, 300, async () =>
      this.deps.articleProvider.getTimeLineArticlesByYear(year),
    );
    const latestArticle = pickLatestRecord(data);
    setLastModified(res, latestArticle?.updatedAt, latestArticle?.createdAt);
    return {
      statusCode: 200,
      data: (data || []).map((article: any) => toArticleShell(article)),
    };
  }

  async getTimeLineInfo(res?: Response) {
    const data = await this.support.getCachedPublicPayload('public:timeline', 300, async () =>
      this.deps.articleProvider.getTimeLineInfo(),
    );
    const latestArticle = pickLatestRecord((Object.values(data || {}) as any[]).flat());
    setLastModified(res, latestArticle?.updatedAt, latestArticle?.createdAt);
    return {
      statusCode: 200,
      data,
    };
  }
}
