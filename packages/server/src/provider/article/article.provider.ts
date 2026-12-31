import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { Article } from 'src/types/models';
import { StructuredDataService } from 'src/storage/structured-data.service';
import {
  BatchUpdateArticlesDto,
  CreateArticleDto,
  SearchArticleOption,
  UpdateArticleDto,
} from 'src/types/article.dto';
import { assertValidContentFormat, normalizeContentFormat } from 'src/types/content-format';
import {
  hashPasswordCredential,
  isArgonPasswordHash,
  verifyProtectedContentPassword,
} from 'src/utils/crypto';
import {
  normalizeOptionalArticleSummary,
  normalizeOptionalCoverImage,
  sanitizeArticleSummary,
  sanitizePublicImageUrl,
} from 'src/utils/publicArticlePolicy';
import { wordCount } from 'src/utils/wordCount';
import { CacheProvider } from '../cache/cache.provider';
import { MetaProvider } from '../meta/meta.provider';
import { VisitProvider } from '../visit/visit.provider';
import {
  ArchiveSummaryMonth,
  ArchiveSummaryPayload,
  ArchiveSummaryYear,
} from './article-archive.helper';
import {
  cleanupDuplicatePathnames as cleanupDuplicatePathnamesHelper,
  cleanupTempIds as cleanupTempIdsHelper,
  fixNegativeIds as fixNegativeIdsHelper,
  reorderArticleIds as reorderArticleIdsHelper,
} from './article-maintenance.helper';
import {
  mergeSemanticAndFallbackArticles,
  normalizeViewerDeltas,
  parseSemanticSearchProfile,
  shouldAcceptArticleIdFallback,
} from './article-query.helper';
import {
  ARTICLE_ADMIN_VIEW,
  ARTICLE_LIST_VIEW,
  ARTICLE_OVERVIEW_VIEW,
  ARTICLE_PUBLIC_VIEW,
  ArticleView,
  PublicArticleOutputOptions,
  applyPublicPrivacyWithCategoryMap,
  collectArticleCategoryNames,
  formatArticleOptionResult,
  getArticleViewProjection,
  hasArticleCategory,
  hasSubstantiveRevisionChange,
  maskArticleSearchFields,
  matchesSanitizedSearch,
  normalizeArticleCategoryPayload,
  normalizeCategoryList,
  normalizeRevisionStringList,
  projectArticleForView,
  projectPublicWorkItem,
  toArticleSearchResults,
  toPublicArticles,
  trimArticleList,
  withNormalizedCategoryFields,
} from './article-sanitizer.helper';
import { parseImgLinksOfMarkdown } from './parseImgOfMarkdown';

export type {
  ArchiveSummaryMonth,
  ArchiveSummaryPayload,
  ArchiveSummaryYear,
  ArticleView,
  PublicArticleOutputOptions,
};

@Injectable()
export class ArticleProvider {
  idLock = false;
  private articleOpChain: Promise<void> = Promise.resolve();
  private readonly articleOpLock = new AsyncLocalStorage<boolean>();
  publicView = ARTICLE_PUBLIC_VIEW;
  adminView = ARTICLE_ADMIN_VIEW;
  listView = ARTICLE_LIST_VIEW;
  overviewView = ARTICLE_OVERVIEW_VIEW;

  constructor(
    @Inject(forwardRef(() => MetaProvider))
    private readonly metaProvider: MetaProvider,
    private readonly visitProvider: VisitProvider,
    private readonly structuredDataService: StructuredDataService,
    @Optional() private readonly cacheProvider?: CacheProvider,
  ) {}

  toPublic(oldArticles: Article[]) {
    return toPublicArticles(oldArticles);
  }

  public normalizeCategoryList(article: { category?: string; categories?: string[] } = {}) {
    return normalizeCategoryList(article);
  }

  public getArticleCategories(article: { category?: string; categories?: string[] } = {}) {
    return normalizeCategoryList(article);
  }

  public hasCategory(article: { category?: string; categories?: string[] }, category: string) {
    return hasArticleCategory(article, category);
  }

  private async resolveCategoryPrivacyMap(
    categoryNames: string[],
  ): Promise<{ ok: boolean; privateMap: Map<string, boolean> }> {
    const cleanNames = Array.from(new Set((categoryNames || []).filter(Boolean)));
    if (cleanNames.length === 0) {
      return { ok: true, privateMap: new Map() };
    }
    try {
      if (typeof this.structuredDataService?.getCategoriesByNames !== 'function') {
        return { ok: false, privateMap: new Map() };
      }
      const categoryDocs = (await this.structuredDataService.getCategoriesByNames(cleanNames)) || [];
      return {
        ok: true,
        privateMap: new Map(
          categoryDocs.map((category: any) => [category.name, Boolean(category?.private)]),
        ),
      };
    } catch {
      return { ok: false, privateMap: new Map() };
    }
  }

  private async applyPublicPrivacyToArticles(articles: any[]) {
    if (!Array.isArray(articles) || articles.length === 0) {
      return [];
    }
    const categoryNames = collectArticleCategoryNames(articles);
    const categoryPrivacy = await this.resolveCategoryPrivacyMap(categoryNames);
    return applyPublicPrivacyWithCategoryMap(articles, categoryPrivacy);
  }

  async create(
    createArticleDto: CreateArticleDto,
    skipUpdateWordCount?: boolean,
    id?: number,
  ): Promise<Article> {
    const validatedFormat = assertValidContentFormat(createArticleDto.contentFormat);
    const normalizedDto: any = {
      ...normalizeArticleCategoryPayload(createArticleDto, true),
      contentFormat: validatedFormat || 'markdown',
    };
    if (createArticleDto.coverImage !== undefined) {
      normalizedDto.coverImage = normalizeOptionalCoverImage(createArticleDto.coverImage);
    }
    if (createArticleDto.summary !== undefined) {
      normalizedDto.summary = normalizeOptionalArticleSummary(createArticleDto.summary);
    }
    if (normalizedDto.password && !isArgonPasswordHash(normalizedDto.password)) {
      normalizedDto.password = await hashPasswordCredential(normalizedDto.password);
    }
    const newId = id || (await this.getNewId());
    const now = new Date();
    const articlePayload: any = {
      content: '',
      tags: [],
      top: 0,
      hidden: false,
      pathname: '',
      private: false,
      password: '',
      deleted: false,
      viewer: 0,
      visited: 0,
      coverImage: null,
      summary: null,
      createdAt: now,
      updatedAt: now,
      ...normalizedDto,
      id: newId,
    };
    if (!skipUpdateWordCount) {
      this.metaProvider.updateTotalWords('新建文章');
    }
    await this.structuredDataService.upsertArticle(articlePayload);
    return articlePayload as Article;
  }

  async searchArticlesByLink(link: string) {
    const normalizedLink = String(link || '').trim().toLowerCase();
    if (!normalizedLink) {
      return [];
    }
    const pgArticles = await this.structuredDataService.listArticles({
      includeHidden: true,
      includeDelete: false,
    });
    return pgArticles
      .filter((article) => (article.content || '').toLowerCase().includes(normalizedLink))
      .map((article) => projectArticleForView(article, 'list')) as any;
  }

  async getAllImageLinks() {
    const res = [];
    const articles = await this.structuredDataService.listArticles({
      includeHidden: true,
      includeDelete: false,
    });
    for (const article of articles) {
      const eachLinks = parseImgLinksOfMarkdown(article.content || '');
      res.push({
        articleId: article.id,
        title: article.title,
        links: eachLinks,
      });
    }
    return res;
  }

  async updateViewerByPathname(
    pathname: string,
    isNew: boolean,
    viewerDelta = 1,
    visitedDelta?: number,
    lastVisitedTime?: Date | string,
    alreadyDecoded = false,
  ) {
    const { safeViewerDelta, safeVisitedDelta } = normalizeViewerDeltas(
      viewerDelta,
      visitedDelta,
      isNew,
    );
    if (safeViewerDelta === 0 && safeVisitedDelta === 0) {
      return;
    }
    if (
      viewerDelta !== 1 ||
      visitedDelta !== undefined ||
      lastVisitedTime !== undefined ||
      alreadyDecoded
    ) {
      await this.structuredDataService.incrementArticleViewerByPathname(
        pathname,
        isNew === true,
        safeViewerDelta,
        safeVisitedDelta,
        lastVisitedTime,
        alreadyDecoded,
      );
    } else {
      await this.structuredDataService.incrementArticleViewerByPathname(pathname, isNew === true);
    }
  }

  private async incrementArticleViewer(
    article: any,
    isNew: boolean,
    viewerDelta = 1,
    visitedDelta?: number,
  ) {
    const { safeViewerDelta, safeVisitedDelta } = normalizeViewerDeltas(
      viewerDelta,
      visitedDelta,
      isNew,
    );
    if (safeViewerDelta !== 1 || safeVisitedDelta !== (isNew === true ? 1 : 0)) {
      await this.structuredDataService.incrementArticleViewer(
        article.id,
        isNew === true,
        safeViewerDelta,
        safeVisitedDelta,
      );
    } else {
      await this.structuredDataService.incrementArticleViewer(article.id, isNew === true);
    }
  }

  async updateViewer(id: number, isNew: boolean) {
    const article = await this.getById(id, 'admin');
    if (!article) {
      return;
    }
    await this.incrementArticleViewer(article, isNew);
  }

  async getRecentVisitedArticles(num: number, view: ArticleView) {
    const articles = await this.structuredDataService.getRecentVisitedArticles(num);
    return articles.map((article) => projectArticleForView(article, view));
  }

  async getTopViewer(view: ArticleView, num: number) {
    const articles = await this.structuredDataService.getTopViewerArticles(num);
    return articles.map((article) => projectArticleForView(article, view));
  }

  async getTopVisited(view: ArticleView, num: number) {
    const articles = await this.structuredDataService.getTopVisitedArticles(num);
    return articles.map((article) => projectArticleForView(article, view));
  }

  async washViewerInfoByVisitProvider() {
    const articles = await this.getAll('list', true);
    for (const a of articles) {
      const visitData = await this.visitProvider.getByArticleId(a.id);
      if (visitData) {
        await this.updateById(a.id, {
          viewer: visitData.viewer,
          visited: visitData.visited,
        });
      }
    }
  }

  async washViewerInfoToVisitProvider() {
    const articles = await this.getAll('list', true);
    for (const a of articles) {
      await this.visitProvider.rewriteToday(`/post/${a.id}`, a.viewer, a.visited);
    }
  }

  async importArticles(articles: Article[]) {
    for (const a of articles) {
      const { id, ...createDto } = withNormalizedCategoryFields(a);
      const oldArticle = await this.getById(id, 'admin');
      if (oldArticle) {
        this.updateById(
          oldArticle.id,
          {
            ...createDto,
            deleted: false,
            updatedAt: oldArticle.updatedAt || oldArticle.createdAt,
          },
          true,
        );
      } else {
        await this.create(
          {
            ...createDto,
            updatedAt: createDto.updatedAt || createDto.createdAt || new Date(),
          },
          true,
          id,
        );
      }
    }
    this.metaProvider.updateTotalWords('导入文章');
  }

  async countTotalWords() {
    let total = 0;
    const articles = await this.structuredDataService.listArticles({
      includeHidden: false,
      includeDelete: false,
      includeContent: true,
    });
    articles.forEach((a) => {
      if (normalizeContentFormat((a as any)?.contentFormat) !== 'html') {
        total += wordCount(a?.content);
      }
    });
    return total;
  }

  async getTotalNum(includeHidden: boolean) {
    return await this.structuredDataService.getTotalArticles(includeHidden);
  }

  getView(view: ArticleView) {
    return getArticleViewProjection(view);
  }

  async getAll(
    view: ArticleView,
    includeHidden: boolean,
    includeDelete?: boolean,
  ): Promise<Article[]> {
    const pgArticles = await this.structuredDataService.listArticles({
      includeHidden,
      includeDelete,
      includeContent: view !== 'list',
    });
    return pgArticles.map((article) => projectArticleForView(article, view)) as any;
  }

  async getLatestPublicArticles(limit: number = 5, excludeId?: number) {
    const safeLimit = Math.max(0, Math.trunc(limit || 0));
    if (safeLimit === 0) {
      return [];
    }
    const { articles } = await this.getByOption(
      {
        page: 1,
        pageSize: Math.max(safeLimit + (excludeId ? 1 : 0), safeLimit),
        regMatch: false,
        toListView: true,
        excludePrivate: true,
      },
      true,
    );
    return trimArticleList(
      (articles || []).filter((article: any) => !article?.private && !article?.hidden),
      safeLimit,
      excludeId,
    );
  }

  async getHotPublicArticles(limit: number = 5, excludeId?: number) {
    const safeLimit = Math.max(0, Math.trunc(limit || 0));
    if (safeLimit === 0) {
      return [];
    }
    const { articles } = await this.getByOption(
      {
        page: 1,
        pageSize: Math.max(safeLimit + (excludeId ? 1 : 0), safeLimit),
        regMatch: false,
        toListView: true,
        sortViewer: 'desc',
        excludePrivate: true,
      },
      true,
    );
    return trimArticleList(
      (articles || []).filter((article: any) => !article?.private && !article?.hidden),
      safeLimit,
      excludeId,
    );
  }

  private async resolveSemanticSearchConfig(): Promise<{ enabled: boolean; profile: string | null }> {
    if (typeof this.structuredDataService?.getSetting !== 'function') {
      return { enabled: true, profile: null };
    }
    try {
      const record = await this.structuredDataService.getSetting('search');
      return parseSemanticSearchProfile(record?.value);
    } catch {
      return { enabled: false, profile: null };
    }
  }

  private async getSemanticRelatedPublicArticles(
    current: any,
    limit: number,
  ): Promise<any[] | null> {
    const safeLimit = Math.max(0, Math.trunc(limit || 0));
    if (
      !safeLimit ||
      !current?.id ||
      current.private ||
      current.hidden ||
      typeof this.structuredDataService?.findRelatedPublicArticleIdsByVector !== 'function' ||
      typeof this.structuredDataService?.getArticlesByIds !== 'function'
    ) {
      return null;
    }

    const searchConfig = await this.resolveSemanticSearchConfig();
    if (!searchConfig.enabled) {
      return null;
    }

    const cacheKey = `public:article:related:vec:${current.id}:${safeLimit}`;
    let candidateIds: number[] | null = null;
    if (this.cacheProvider) {
      try {
        const cached = await this.cacheProvider.get(cacheKey);
        if (Array.isArray(cached) && cached.every((item) => Number.isSafeInteger(item) && item > 0)) {
          candidateIds = cached;
        }
      } catch {
        // Ignore cache read errors and query PostgreSQL directly.
      }
    }

    if (!candidateIds) {
      const hits = await this.structuredDataService.findRelatedPublicArticleIdsByVector(current.id, {
        limit: safeLimit,
        embeddingProfile: searchConfig.profile,
      });
      if (!Array.isArray(hits) || hits.length === 0) {
        return null;
      }
      candidateIds = hits
        .map((item) => Number(item.articleId))
        .filter((item) => Number.isSafeInteger(item) && item > 0 && item !== current.id);
      if (!candidateIds.length) {
        return null;
      }
      if (this.cacheProvider) {
        try {
          await this.cacheProvider.set(cacheKey, candidateIds, 1800);
        } catch {
          // Ignore cache write errors.
        }
      }
    }

    const semanticArticles = await this.structuredDataService.getArticlesByIds(candidateIds, {
      includeHidden: false,
      includeContent: false,
      excludePrivate: true,
    });
    const uniqueCount = new Set(
      (semanticArticles || []).map((article: any) => article?.id).filter((id: any) => id && id !== current.id),
    ).size;
    if (!uniqueCount) {
      return null;
    }
    const fallbackArticles =
      uniqueCount >= safeLimit
        ? []
        : await this.structuredDataService.getRelatedPublicArticles(
            current.id,
            safeLimit + uniqueCount,
          );
    return mergeSemanticAndFallbackArticles(current.id, semanticArticles, fallbackArticles, safeLimit);
  }

  async getPublicWorks(
    options: { page?: number; pageSize?: number; tag?: string; category?: string } = {},
  ) {
    const page = Math.max(1, Math.floor(Number(options.page || 1) || 1));
    const pageSize = Math.max(1, Math.min(60, Math.floor(Number(options.pageSize || 18) || 18)));
    const result = await this.structuredDataService.listPublicWorks({
      ...options,
      page,
      pageSize,
    });
    return {
      items: (result.items || []).map((item: any) => projectPublicWorkItem(item)),
      total: Number(result.total || 0),
      page: Number(result.page || page),
      pageSize: Number(result.pageSize || pageSize),
    };
  }

  async getRelatedPublicArticles(id: string | number, limit: number = 5) {
    const safeLimit = Math.max(0, Math.trunc(limit || 0));
    if (safeLimit === 0) {
      return [];
    }
    const current = await this.getPublicArticleByIdOrPathname(id, 'list');
    const semanticArticles = await this.getSemanticRelatedPublicArticles(current, safeLimit);
    if (semanticArticles && semanticArticles.length > 0) {
      return semanticArticles.map((article) => projectArticleForView(article, 'list')) as any;
    }
    const articles = (await this.structuredDataService.getRelatedPublicArticles(current.id, safeLimit))
      .filter((article: any) => !article?.private && !article?.hidden)
      .slice(0, safeLimit);
    return articles.map((article) => projectArticleForView(article, 'list')) as any;
  }

  async getTimeLineInfo() {
    const grouped = await this.structuredDataService.getTimelineArticlesGrouped(false);
    return Object.fromEntries(
      Object.entries(grouped).map(([year, articles]) => [
        year,
        ((articles as Article[]) || []).map((article) => projectArticleForView(article, 'list')),
      ]),
    );
  }

  async getTimeLineSummary() {
    return (await this.getTimeLineSummaryPayload()).summary;
  }

  async getTimeLineSummaryPayload() {
    return await this.structuredDataService.getTimelineSummaryPayload(false);
  }

  async getTimeLineArticlesByYear(year: string) {
    const numericYear = parseInt(year, 10);
    if (isNaN(numericYear)) {
      return [];
    }

    const start = new Date(numericYear, 0, 1);
    const end = new Date(numericYear + 1, 0, 1);

    const result = await this.structuredDataService.queryArticles(
      {
        page: 1,
        pageSize: -1,
        regMatch: false,
        startTime: start.toISOString(),
        endTime: new Date(end.getTime() - 1).toISOString(),
        toListView: true,
      },
      true,
    );
    return result.articles.map((article) => projectArticleForView(article, 'list')) as any;
  }

  async getArchiveSummary(
    filter?: { category?: string; tag?: string },
  ): Promise<ArchiveSummaryPayload> {
    return await this.structuredDataService.getArchiveSummary(false, filter);
  }

  async getArchiveMonthArticles(
    year: string,
    month: string,
    filter?: { category?: string; tag?: string },
  ) {
    const result = await this.structuredDataService.getArchiveMonthArticles(year, month, false, filter);
    return {
      latestTimestamp: result.latestTimestamp,
      articles: result.articles.map((article: any) => projectArticleForView(article, 'list')) as Article[],
    };
  }

  async getPublicSearchIndexArticles(): Promise<Article[]> {
    const { articles } = await this.getByOption(
      {
        page: 1,
        pageSize: -1,
        regMatch: false,
      },
      true,
    );
    return articles;
  }

  async getPublicArticlesForRss(): Promise<Article[]> {
    const { articles } = await this.getByOption(
      {
        page: 1,
        pageSize: -1,
        regMatch: false,
      },
      true,
      { allowFullPublicContent: true },
    );
    return articles;
  }

  async getByOption(
    option: SearchArticleOption,
    isPublic: boolean,
    outputOptions: PublicArticleOutputOptions = {},
  ): Promise<{ articles: Article[]; total: number; totalWordCount?: number }> {
    const pgResult = await this.structuredDataService.queryArticles(option, isPublic);
    let articles: any[] = pgResult.articles;
    const total = pgResult.total;

    if (isPublic) {
      articles = await this.applyPublicPrivacyToArticles(articles);
    }
    return formatArticleOptionResult(articles, total, option, isPublic, outputOptions);
  }

  async getByIdOrPathname(id: string | number, view: ArticleView) {
    const idString = String(id);
    const articleByPathname = await this.getByPathName(idString, view);
    if (articleByPathname) {
      return articleByPathname;
    }

    const numericId = Number(idString);
    if (isNaN(numericId)) {
      return null;
    }

    const articleById = await this.getById(numericId, view);
    return shouldAcceptArticleIdFallback(idString, articleById) ? articleById : null;
  }

  async getByPathName(pathname: string, view: ArticleView): Promise<Article> {
    const structuredArticle =
      view === 'list'
        ? await this.structuredDataService.getArticleByPathname(pathname, { includeContent: false })
        : await this.structuredDataService.getArticleByPathname(pathname);
    return structuredArticle ? (projectArticleForView(structuredArticle, view) as any) : (null as any);
  }

  async getById(id: number, view: ArticleView): Promise<Article> {
    const structuredArticle =
      view === 'list'
        ? await this.structuredDataService.getArticleById(id, { includeContent: false })
        : await this.structuredDataService.getArticleById(id);
    return structuredArticle ? (projectArticleForView(structuredArticle, view) as any) : (null as any);
  }

  async getByIdWithPassword(id: number | string, password: string): Promise<any> {
    const article: any = await this.getByIdOrPathname(id, 'admin');
    if (!password || !article) {
      return null;
    }
    if (article.hidden) {
      const siteInfo = await this.metaProvider.getSiteInfo();
      if (!siteInfo?.allowOpenHiddenPostByUrl || siteInfo?.allowOpenHiddenPostByUrl == 'false') {
        return null;
      }
    }
    const categoryDocs = await this.structuredDataService.getCategoriesByNames(
      this.getArticleCategories(article),
    );

    const privateCategory = (categoryDocs || []).find((category: any) => category?.private);
    const categoryPassword = privateCategory?.password;
    const targetPassword = categoryPassword ? categoryPassword : article.password;
    if (!targetPassword || targetPassword == '') {
      return { ...article, password: undefined };
    }
    if (await verifyProtectedContentPassword(targetPassword, password)) {
      return { ...article, password: undefined };
    }
    return null;
  }

  async getByIdOrPathnameWithPreNext(id: string | number, view: ArticleView) {
    const curArticle = await this.getPublicArticleByIdOrPathname(id, view);
    const res: any = { article: curArticle };
    const preArticle = await this.getPreArticleByArticle(curArticle, 'list');
    const nextArticle = await this.getNextArticleByArticle(curArticle, 'list');
    if (preArticle) {
      res.pre = preArticle;
    }
    if (nextArticle) {
      res.next = nextArticle;
    }
    return res;
  }

  async getPublicArticleByIdOrPathname(id: string | number, view: ArticleView) {
    const curArticle = await this.getByIdOrPathname(id, view);
    if (!curArticle) {
      throw new NotFoundException('找不到文章');
    }

    if (curArticle.hidden) {
      const siteInfo = await this.metaProvider.getSiteInfo();
      if (!siteInfo?.allowOpenHiddenPostByUrl || siteInfo?.allowOpenHiddenPostByUrl == 'false') {
        throw new NotFoundException('该文章是隐藏文章！');
      }
      (curArticle as any).coverImage = null;
      (curArticle as any).summary = null;
      (curArticle as any).publicDiscoverable = false;
    }
    if (curArticle.private) {
      curArticle.content = undefined;
      (curArticle as any).coverImage = null;
      (curArticle as any).summary = null;
      (curArticle as any).publicDiscoverable = false;
      return curArticle;
    }

    const categoryNames = this.getArticleCategories(curArticle);
    const categoryPrivacy = await this.resolveCategoryPrivacyMap(categoryNames);
    const isPrivateCategory =
      (!categoryPrivacy.ok && categoryNames.length > 0) ||
      categoryNames.some((name) => Boolean(categoryPrivacy.privateMap.get(name)));
    if (isPrivateCategory) {
      curArticle.private = true;
      curArticle.content = undefined;
      (curArticle as any).coverImage = null;
      (curArticle as any).summary = null;
      (curArticle as any).publicDiscoverable = false;
    } else if (curArticle.hidden) {
      (curArticle as any).coverImage = null;
      (curArticle as any).summary = null;
      (curArticle as any).publicDiscoverable = false;
    } else {
      (curArticle as any).coverImage = sanitizePublicImageUrl((curArticle as any).coverImage);
      (curArticle as any).summary = sanitizeArticleSummary((curArticle as any).summary);
      (curArticle as any).publicDiscoverable =
        (curArticle as any).publicDiscoverable !== undefined
          ? Boolean((curArticle as any).publicDiscoverable) && !curArticle.private
          : !curArticle.private;
    }

    return curArticle;
  }

  async getArticleNavByIdOrPathname(id: string | number, _view: ArticleView) {
    // Only id and createdAt are needed to locate adjacent posts; avoid loading the body.
    const curArticle = await this.getByIdOrPathname(id, 'list');
    if (!curArticle) {
      throw new NotFoundException('找不到文章');
    }

    const preArticle = await this.getPreArticleByArticle(curArticle, 'list');
    const nextArticle = await this.getNextArticleByArticle(curArticle, 'list');

    return {
      pre: preArticle || null,
      next: nextArticle || null,
    };
  }

  async getPreArticleByArticle(article: Article, view: ArticleView, includeHidden?: boolean) {
    const pgArticle = await this.structuredDataService.getAdjacentArticle(
      article,
      'prev',
      Boolean(includeHidden),
    );
    return pgArticle ? (projectArticleForView(pgArticle, view) as any) : null;
  }

  async getNextArticleByArticle(article: Article, view: ArticleView, includeHidden?: boolean) {
    const pgArticle = await this.structuredDataService.getAdjacentArticle(
      article,
      'next',
      Boolean(includeHidden),
    );
    return pgArticle ? (projectArticleForView(pgArticle, view) as any) : null;
  }

  async findOneByTitle(title: string): Promise<Article> {
    const article = await this.structuredDataService.getArticleByTitle(title);
    return (article as any) || null;
  }

  toSearchResult(articles: Article[]) {
    return toArticleSearchResults(articles);
  }

  async searchByString(
    str: string,
    includeHidden: boolean,
    outputOptions: PublicArticleOutputOptions = {},
  ): Promise<Article[]> {
    const normalizedSearch = String(str || '').trim().toLocaleLowerCase();
    if (!normalizedSearch) {
      return [];
    }
    let sortedData: any[] = (await this.structuredDataService.searchArticles(
      str,
      includeHidden,
      200,
      { excludePrivate: !includeHidden },
    )) as any;

    if (!includeHidden) {
      sortedData = await this.applyPublicPrivacyToArticles(sortedData);
      const { maskText } = outputOptions;
      // Re-check hits against masked fields so queries matching only masked text do not leak.
      sortedData = sortedData.filter((article) =>
        matchesSanitizedSearch(
          maskText ? maskArticleSearchFields(article, maskText) : article,
          normalizedSearch,
        ),
      );
    }

    const resData = [];
    for (const e of sortedData) {
      if (!resData.includes(e)) {
        resData.push(e);
      }
    }
    return resData;
  }

  async findAll(): Promise<Article[]> {
    return (await this.structuredDataService.listArticles({
      includeHidden: true,
      includeDelete: true,
    })) as any;
  }

  async deleteById(id: number) {
    const originalArticle = await this.getById(id, 'admin');
    if (originalArticle) {
      await this.structuredDataService.upsertArticle({
        ...originalArticle,
        deleted: true,
        updatedAt: new Date(),
      });
    }
    this.metaProvider.updateTotalWords('删除文章');
    return {
      acknowledged: true,
      matchedCount: originalArticle ? 1 : 0,
      modifiedCount: originalArticle ? 1 : 0,
    };
  }

  async updateById(
    id: number,
    updateArticleDto: UpdateArticleDto,
    skipUpdateWordCount?: boolean,
    revisionOptions?: { source?: string; skipRevision?: boolean },
    options?: { expectedUpdatedAt?: Date | string },
  ) {
    const validatedFormat = assertValidContentFormat(updateArticleDto.contentFormat);
    const normalizedCoverImage =
      updateArticleDto.coverImage !== undefined
        ? normalizeOptionalCoverImage(updateArticleDto.coverImage)
        : undefined;
    const normalizedSummary =
      updateArticleDto.summary !== undefined
        ? normalizeOptionalArticleSummary(updateArticleDto.summary)
        : undefined;
    const hasExpectedUpdatedAt =
      options?.expectedUpdatedAt !== undefined && options?.expectedUpdatedAt !== null;
    return await this.withIdLock(async () => {
      const originalArticle = await this.getById(id, 'admin');
      const originalSnapshot = originalArticle ? { ...originalArticle } : null;

      if (hasExpectedUpdatedAt && !originalSnapshot) {
        throw new ConflictException({
          statusCode: 409,
          message: 'Article was modified by another session',
          data: { updatedAt: null },
        });
      }

      const normalizedUpdateDto: any = normalizeArticleCategoryPayload(
        validatedFormat !== undefined
          ? { ...updateArticleDto, contentFormat: validatedFormat }
          : updateArticleDto,
        updateArticleDto.categories !== undefined || updateArticleDto.category !== undefined,
      );
      if (normalizedCoverImage !== undefined) {
        normalizedUpdateDto.coverImage = normalizedCoverImage;
      }
      if (normalizedSummary !== undefined) {
        normalizedUpdateDto.summary = normalizedSummary;
      }
      if (normalizedUpdateDto.password) {
        normalizedUpdateDto.password = isArgonPasswordHash(normalizedUpdateDto.password)
          ? normalizedUpdateDto.password
          : await hashPasswordCredential(normalizedUpdateDto.password);
      } else if (normalizedUpdateDto.password === '') {
        delete normalizedUpdateDto.password;
      }
      const updateData = {
        ...normalizedUpdateDto,
        updatedAt: new Date(),
      };
      const mergedAfter = originalSnapshot ? { ...originalSnapshot, ...updateData } : null;

      if (originalSnapshot) {
        if (hasExpectedUpdatedAt) {
          await this.structuredDataService.upsertArticle(
            {
              ...originalSnapshot,
              ...updateData,
            },
            { expectedUpdatedAt: options!.expectedUpdatedAt },
          );
        } else {
          await this.structuredDataService.upsertArticle({
            ...originalSnapshot,
            ...updateData,
          });
        }
      }

      // Persist revision only after the conditional update succeeds so 409 conflicts leave no stray history.
      if (
        originalSnapshot &&
        mergedAfter &&
        !revisionOptions?.skipRevision &&
        hasSubstantiveRevisionChange(originalSnapshot, mergedAfter) &&
        typeof this.structuredDataService?.createArticleRevision === 'function'
      ) {
        const originalContentFormat = normalizeContentFormat(originalSnapshot.contentFormat);
        // Never persist password credentials inside revision snapshots.
        await this.structuredDataService.createArticleRevision({
          articleId: id,
          title: String(originalSnapshot.title || ''),
          content: String(originalSnapshot.content || ''),
          contentFormat: originalContentFormat,
          category: originalSnapshot.category,
          categories: normalizeCategoryList(originalSnapshot),
          tags: normalizeRevisionStringList(originalSnapshot.tags),
          pathname: originalSnapshot.pathname,
          author: originalSnapshot.author,
          copyright: originalSnapshot.copyright,
          top: Number(originalSnapshot.top || 0),
          hidden: Boolean(originalSnapshot.hidden),
          private: Boolean(originalSnapshot.private),
          coverImage: originalSnapshot.coverImage ?? null,
          summary: originalSnapshot.summary ?? null,
          source: revisionOptions?.source || 'update',
          wordCount: originalContentFormat === 'html' ? 0 : wordCount(originalSnapshot.content || ''),
        });
      }

      if (!skipUpdateWordCount) {
        this.metaProvider.updateTotalWords('修改文章');
      }

      return {
        acknowledged: true,
        matchedCount: originalSnapshot ? 1 : 0,
        modifiedCount: originalSnapshot ? 1 : 0,
      };
    });
  }

  async getNewId() {
    return await this.structuredDataService.nextArticleId();
  }

  private async withIdLock<T>(task: () => Promise<T>): Promise<T> {
    if (this.articleOpLock.getStore()) {
      return await task();
    }
    const previous = this.articleOpChain;
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const gate = previous.then(() => current);
    this.articleOpChain = gate;

    await previous;
    this.idLock = true;
    try {
      return await this.articleOpLock.run(true, task);
    } finally {
      this.idLock = false;
      release();
      if (this.articleOpChain === gate) {
        this.articleOpChain = Promise.resolve();
      }
    }
  }

  private getRevisionMaintenanceHooks() {
    return {
      remapArticleIds: async (
        idMapping: Map<number, number>,
        deletedArticleIds: number[] = [],
        query?: any,
      ) => {
        if (typeof this.structuredDataService?.remapArticleRevisionIds === 'function') {
          await this.structuredDataService.remapArticleRevisionIds(
            idMapping,
            deletedArticleIds,
            query,
          );
        }
        if (typeof this.structuredDataService?.remapSeriesArticleIds === 'function') {
          await this.structuredDataService.remapSeriesArticleIds(
            idMapping,
            deletedArticleIds,
            query,
          );
        }
      },
      deleteArticleIds: async (articleIds: number[], query?: any) => {
        if (typeof this.structuredDataService?.deleteArticleRevisionsByArticleIds === 'function') {
          await this.structuredDataService.deleteArticleRevisionsByArticleIds(articleIds, query);
        }
        if (typeof this.structuredDataService?.deleteSeriesItemsByArticleIds === 'function') {
          await this.structuredDataService.deleteSeriesItemsByArticleIds(articleIds, query);
        }
      },
      remapReactionArticleIds: async (
        idMapping: Map<number, number>,
        deletedArticleIds: number[] = [],
      ) => {
        if (typeof this.structuredDataService?.remapReactionArticleIds === 'function') {
          await this.structuredDataService.remapReactionArticleIds(idMapping, deletedArticleIds);
        }
      },
      deleteReactionArticleIds: async (articleIds: number[]) => {
        if (typeof this.structuredDataService?.deleteReactionsByArticleIds === 'function') {
          await this.structuredDataService.deleteReactionsByArticleIds(articleIds);
        }
      },
    };
  }

  async reorderArticleIds() {
    return await this.withIdLock(() =>
      reorderArticleIdsHelper(this.structuredDataService, this.getRevisionMaintenanceHooks()),
    );
  }

  async fixNegativeIds() {
    return await this.withIdLock(() =>
      fixNegativeIdsHelper(this.structuredDataService, this.getRevisionMaintenanceHooks()),
    );
  }

  async cleanupTempIds() {
    return await this.withIdLock(() =>
      cleanupTempIdsHelper(this.structuredDataService, this.getRevisionMaintenanceHooks()),
    );
  }

  async cleanupDuplicatePathnames() {
    return await cleanupDuplicatePathnamesHelper(this.structuredDataService);
  }

  async listRevisions(articleId: number, limit = 30) {
    return await this.withIdLock(async () => {
      const article = await this.getById(articleId, 'admin');
      if (!article) {
        throw new NotFoundException(`Article ${articleId} not found`);
      }
      if (typeof this.structuredDataService?.listArticleRevisions !== 'function') {
        return [];
      }
      return await this.structuredDataService.listArticleRevisions(articleId, limit);
    });
  }

  async getRevision(articleId: number, revisionId: number) {
    return await this.withIdLock(async () => {
      const article = await this.getById(articleId, 'admin');
      if (!article) {
        throw new NotFoundException(`Article ${articleId} not found`);
      }
      if (typeof this.structuredDataService?.getArticleRevision !== 'function') {
        throw new NotFoundException(`Revision ${revisionId} not found`);
      }
      const revision = await this.structuredDataService.getArticleRevision(articleId, revisionId);
      if (!revision) {
        throw new NotFoundException(`Revision ${revisionId} not found`);
      }
      return revision;
    });
  }

  async restoreRevision(articleId: number, revisionId: number) {
    return await this.withIdLock(async () => {
      const currentArticle = await this.getById(articleId, 'admin');
      if (!currentArticle) {
        throw new NotFoundException(`Article ${articleId} not found`);
      }
      const revision = await this.getRevision(articleId, revisionId);
      const nextPathname = String(revision.pathname || '').trim();
      if (nextPathname && nextPathname !== String(currentArticle.pathname || '').trim()) {
        const existing = await this.getByPathName(nextPathname, 'admin');
        if (existing && existing.id !== articleId) {
          throw new BadRequestException(
            `Custom pathname "${nextPathname}" is already used by another article`,
          );
        }
      }

      const categories = normalizeCategoryList(revision);
      if (Boolean(revision.private) && !String(currentArticle.password || '').trim()) {
        const categoryDocs =
          (await this.structuredDataService?.getCategoriesByNames?.(categories)) || [];
        const hasCategoryPassword = categoryDocs.some(
          (category: any) =>
            Boolean(category?.private) && Boolean(String(category?.password || '').trim()),
        );
        if (!hasCategoryPassword) {
          throw new BadRequestException(
            'Cannot restore a private revision because no active article or category password is set; configure a password first',
          );
        }
      }

      const hasV2Metadata = Number(revision.metadataVersion || 1) >= 2;
      const restoredPayload: UpdateArticleDto = {
        title: revision.title,
        content: revision.content || '',
        contentFormat: normalizeContentFormat(revision.contentFormat),
        category: revision.category || categories[0] || '',
        categories,
        tags: Array.isArray(revision.tags) ? revision.tags : [],
        pathname: nextPathname || '',
        copyright: revision.copyright || '',
        top: Number(revision.top || 0),
        hidden: Boolean(revision.hidden),
        private: Boolean(revision.private),
        ...(revision.author ? { author: revision.author } : {}),
        ...(hasV2Metadata
          ? {
              coverImage: revision.coverImage ?? null,
              summary: revision.summary ?? null,
            }
          : {}),
      };

      await this.updateById(articleId, restoredPayload, false, { source: 'restore' });
      const updatedArticle = await this.getById(articleId, 'admin');
      return {
        article: updatedArticle,
        restoredFromRevisionId: revisionId,
      };
    });
  }

  async batchUpdate(dto: BatchUpdateArticlesDto) {
    const ids = Array.from(
      new Set(
        (Array.isArray(dto?.ids) ? dto.ids : [])
          .map((id) => Number(id))
          .filter((id) => Number.isSafeInteger(id) && id > 0),
      ),
    );
    if (!ids.length) {
      throw new BadRequestException('At least one valid article id is required');
    }

    const updatedIds: number[] = [];
    const failed: Array<{ id: number; message: string }> = [];
    const hasCategoriesInput = dto?.categories !== undefined || dto?.category !== undefined;
    const normalizedCategories = hasCategoriesInput
      ? Array.from(
          new Set(
            (Array.isArray(dto?.categories) && dto.categories.length
              ? dto.categories
              : dto?.category
                ? [dto.category]
                : []
            )
              .map((c) => String(c || '').trim())
              .filter(Boolean),
          ),
        )
      : undefined;
    const hasTagsInput = Array.isArray(dto?.tags);
    const inputTags = hasTagsInput
      ? Array.from(new Set(dto.tags.map((t) => String(t || '').trim()).filter(Boolean)))
      : [];
    const tagsMode = dto?.tagsMode || 'replace';
    const explicitPassword = typeof dto?.password === 'string' ? dto.password.trim() : '';

    for (const id of ids) {
      try {
        const current = await this.getById(id, 'admin');
        if (!current) {
          failed.push({ id, message: 'Article not found' });
          continue;
        }
        const payload: UpdateArticleDto = {};
        if (normalizedCategories && normalizedCategories.length > 0) {
          payload.categories = normalizedCategories;
          payload.category = normalizedCategories[0];
        }
        if (hasTagsInput) {
          const currentTags = Array.isArray(current.tags) ? current.tags.filter(Boolean) : [];
          if (tagsMode === 'add') {
            payload.tags = Array.from(new Set([...currentTags, ...inputTags]));
          } else if (tagsMode === 'remove') {
            const removeSet = new Set(inputTags);
            payload.tags = currentTags.filter((tag) => !removeSet.has(tag));
          } else {
            payload.tags = inputTags;
          }
        }
        if (typeof dto?.hidden === 'boolean') {
          payload.hidden = dto.hidden;
        }
        if (typeof dto?.top === 'number' && Number.isFinite(dto.top) && dto.top >= 0) {
          payload.top = Math.trunc(dto.top);
        }
        if (typeof dto?.private === 'boolean') {
          payload.private = dto.private;
          if (dto.private) {
            if (explicitPassword) {
              payload.password = explicitPassword;
            } else if (!String(current.password || '').trim()) {
              const targetCategories =
                payload.categories && payload.categories.length
                  ? payload.categories
                  : this.getArticleCategories(current);
              const categoryDocs =
                (await this.structuredDataService?.getCategoriesByNames?.(targetCategories)) || [];
              const hasCategoryPassword = categoryDocs.some(
                (cat: any) => Boolean(cat?.private) && Boolean(String(cat?.password || '').trim()),
              );
              if (!hasCategoryPassword) {
                failed.push({
                  id,
                  message:
                    'Private articles require a password or a password-protected category',
                });
                continue;
              }
            }
          }
        }

        if (Object.keys(payload).length === 0) {
          continue;
        }

        await this.updateById(id, payload, true);
        updatedIds.push(id);
      } catch (error: any) {
        failed.push({ id, message: error?.message || 'Batch update failed' });
      }
    }

    if (updatedIds.length > 0) {
      this.metaProvider.updateTotalWords('Batch update articles');
    }

    return {
      updatedCount: updatedIds.length,
      updatedIds,
      failed,
    };
  }
}
