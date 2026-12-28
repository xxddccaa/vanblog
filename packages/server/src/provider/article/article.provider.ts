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
import { Article, ArticleDocument } from 'src/scheme/article.schema';
import { CategoryDocument } from 'src/scheme/category.schema';
import { InjectModel, Model } from 'src/storage/mongoose-compat';
import { StructuredDataService } from 'src/storage/structured-data.service';
import { CreateArticleDto, SearchArticleOption, UpdateArticleDto } from 'src/types/article.dto';
import { assertValidContentFormat, normalizeContentFormat } from 'src/types/content-format';
import {
  hashPasswordCredential,
  isArgonPasswordHash,
  verifyProtectedContentPassword,
} from 'src/utils/crypto';
import { escapeRegExp } from 'src/utils/escapeRegExp';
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
  buildArchiveMonthResult,
  buildArchiveSummary,
  buildTimelineSummaryPayload,
  filterAndPaginatePublicWorks,
  groupArticlesByTimelineYear,
} from './article-archive.helper';
import {
  cleanupDuplicatePathnames as cleanupDuplicatePathnamesHelper,
  cleanupTempIds as cleanupTempIdsHelper,
  fixNegativeIds as fixNegativeIdsHelper,
  reorderArticleIds as reorderArticleIdsHelper,
} from './article-maintenance.helper';
import {
  NOT_DELETED_FILTER,
  NOT_HIDDEN_FILTER,
  buildAdjacentArticleFilter,
  buildArticleOptionQuery,
  buildArticleSearchFilter,
  mergeSemanticAndFallbackArticles,
  normalizeViewerDeltas,
  parseSemanticSearchProfile,
  rankLegacySearchArticles,
  scoreAndRankRelatedArticles,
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
    @InjectModel('Article')
    private articleModel: Model<ArticleDocument>,
    @InjectModel('Category') private categoryModal: Model<CategoryDocument>,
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
      let categoryDocs: any[] = [];
      if (typeof this.structuredDataService?.getCategoriesByNames === 'function') {
        categoryDocs = (await this.structuredDataService.getCategoriesByNames(cleanNames)) || [];
      }
      if (!categoryDocs.length && !this.structuredDataService?.isInitialized?.()) {
        if (typeof this.categoryModal?.find !== 'function') {
          return { ok: false, privateMap: new Map() };
        }
        categoryDocs =
          (await this.categoryModal
            .find({ name: { $in: cleanNames } })
            .lean()
            .exec()) || [];
      }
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

  private async resolvePrivateCategoryNames(): Promise<{ ok: boolean; names: string[] }> {
    if (typeof this.categoryModal?.find !== 'function') {
      return { ok: false, names: [] };
    }
    try {
      const categoryDocs: any[] =
        (await this.categoryModal
          .find({ private: true })
          .lean()
          .exec()) || [];
      const names: string[] = Array.from<string>(
        new Set(
          categoryDocs
            .filter((category: any) => Boolean(category?.private))
            .map((category: any) => String(category?.name || '').trim())
            .filter(Boolean),
        ),
      );
      return { ok: true, names };
    } catch {
      return { ok: false, names: [] };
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
    if (pgArticles.length || this.structuredDataService.isInitialized()) {
      return pgArticles
        .filter((article) => (article.content || '').toLowerCase().includes(normalizedLink))
        .map((article) => projectArticleForView(article, 'list')) as any;
    }
    const safePattern = escapeRegExp(normalizedLink);
    return await this.articleModel.find(
      {
        content: { $regex: safePattern, $options: 'i' },
        ...NOT_DELETED_FILTER,
      },
      this.listView,
    );
  }

  async getAllImageLinks() {
    const res = [];
    const pgArticles = await this.structuredDataService.listArticles({
      includeHidden: true,
      includeDelete: false,
    });
    const articles =
      pgArticles.length || this.structuredDataService.isInitialized()
        ? (pgArticles as any)
        : await this.articleModel.find(NOT_DELETED_FILTER);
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
    if (this.structuredDataService.isInitialized()) {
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
      return;
    }

    let article = await this.getByPathName(pathname, 'admin');
    if (!article) {
      const numericId = /^\d+$/.test(pathname) ? Number(pathname) : Number.NaN;
      if (Number.isSafeInteger(numericId)) {
        article = await this.getById(numericId, 'admin');
      }
      if (!article) {
        return;
      }
    }
    await this.incrementArticleViewer(
      article,
      isNew,
      safeViewerDelta,
      safeVisitedDelta,
      lastVisitedTime,
    );
  }

  private async incrementArticleViewer(
    article: any,
    isNew: boolean,
    viewerDelta = 1,
    visitedDelta?: number,
    lastVisitedTime?: Date | string,
  ) {
    const nowTime = lastVisitedTime ? new Date(lastVisitedTime) : new Date();
    const { safeViewerDelta, safeVisitedDelta } = normalizeViewerDeltas(
      viewerDelta,
      visitedDelta,
      isNew,
    );
    if (this.structuredDataService.isInitialized()) {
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
      return;
    }

    await this.articleModel.updateOne(
      { id: article.id },
      {
        $inc: { viewer: safeViewerDelta, visited: safeVisitedDelta },
        $set: { lastVisitedTime: nowTime },
      },
    );
    const refreshed = await this.getById(article.id, 'admin');
    await this.structuredDataService.upsertArticle({
      ...(refreshed?._doc || refreshed || article?._doc || article),
      lastVisitedTime: nowTime,
    });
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
    if (articles.length || this.structuredDataService.isInitialized()) {
      return articles.map((article) => projectArticleForView(article, view));
    }
    return await this.articleModel
      .find(
        {
          lastVisitedTime: { $exists: true },
          ...NOT_DELETED_FILTER,
        },
        this.getView(view),
      )
      .sort({ lastVisitedTime: -1 })
      .limit(num);
  }

  async getTopViewer(view: ArticleView, num: number) {
    const articles = await this.structuredDataService.getTopViewerArticles(num);
    if (articles.length || this.structuredDataService.isInitialized()) {
      return articles.map((article) => projectArticleForView(article, view));
    }
    return await this.articleModel
      .find(
        {
          viewer: { $ne: 0, $exists: true },
          ...NOT_DELETED_FILTER,
        },
        this.getView(view),
      )
      .sort({ viewer: -1 })
      .limit(num);
  }

  async getTopVisited(view: ArticleView, num: number) {
    const articles = await this.structuredDataService.getTopVisitedArticles(num);
    if (articles.length || this.structuredDataService.isInitialized()) {
      return articles.map((article) => projectArticleForView(article, view));
    }
    return await this.articleModel
      .find(
        {
          viewer: { $ne: 0, $exists: true },
          ...NOT_DELETED_FILTER,
        },
        this.getView(view),
      )
      .sort({ visited: -1 })
      .limit(num);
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
    const total = await this.structuredDataService.getTotalArticles(includeHidden);
    if (total || this.structuredDataService.isInitialized()) {
      return total;
    }
    const $and: Record<string, unknown>[] = [NOT_DELETED_FILTER];
    if (!includeHidden) {
      $and.push(NOT_HIDDEN_FILTER);
    }
    return await this.articleModel.countDocuments({ $and });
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
    if (pgArticles.length || this.structuredDataService.isInitialized()) {
      return pgArticles.map((article) => projectArticleForView(article, view)) as any;
    }
    const thisView: any =
      view === 'public' || view === 'list'
        ? { ...this.getView(view), password: 1 }
        : this.getView(view);
    const $and: Record<string, unknown>[] = [];
    if (!includeDelete) {
      $and.push(NOT_DELETED_FILTER);
    }
    if (!includeHidden) {
      $and.push(NOT_HIDDEN_FILTER);
    }

    const articles = await this.articleModel
      .find($and.length > 0 ? { $and } : undefined, thisView)
      .sort({ createdAt: -1 })
      .lean()
      .exec();
    const normalized = articles.map((article) => withNormalizedCategoryFields(article));
    if (view === 'public' || view === 'list') {
      const privacyChecked = await this.applyPublicPrivacyToArticles(normalized);
      return privacyChecked.map((article) => projectArticleForView(article, view)) as any;
    }
    return normalized as any;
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
    if (!this.structuredDataService?.isInitialized?.()) {
      const { articles } = await this.getByOption(
        {
          page: 1,
          pageSize: -1,
          toListView: true,
          regMatch: false,
        },
        true,
      );
      return filterAndPaginatePublicWorks(articles || [], { ...options, page, pageSize });
    }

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
    if (this.structuredDataService.isInitialized()) {
      const semanticArticles = await this.getSemanticRelatedPublicArticles(current, safeLimit);
      if (semanticArticles && semanticArticles.length > 0) {
        return semanticArticles.map((article) => projectArticleForView(article, 'list')) as any;
      }
      const articles = (await this.structuredDataService.getRelatedPublicArticles(current.id, safeLimit))
        .filter((article: any) => !article?.private && !article?.hidden)
        .slice(0, safeLimit);
      return articles.map((article) => projectArticleForView(article, 'list')) as any;
    }

    const { articles } = await this.getByOption(
      {
        page: 1,
        pageSize: -1,
        regMatch: false,
        toListView: true,
      },
      true,
    );
    return scoreAndRankRelatedArticles(current, articles || [], safeLimit);
  }

  async getTimeLineInfo() {
    const grouped = await this.structuredDataService.getTimelineArticlesGrouped(false);
    if (Object.keys(grouped).length || this.structuredDataService.isInitialized()) {
      return Object.fromEntries(
        Object.entries(grouped).map(([year, articles]) => [
          year,
          ((articles as Article[]) || []).map((article) => projectArticleForView(article, 'list')),
        ]),
      );
    }

    const articles = await this.getAll('list', false);
    return groupArticlesByTimelineYear(articles);
  }

  async getTimeLineSummary() {
    return (await this.getTimeLineSummaryPayload()).summary;
  }

  async getTimeLineSummaryPayload() {
    const payload = await this.structuredDataService.getTimelineSummaryPayload(false);
    if (payload.summary.length || this.structuredDataService.isInitialized()) {
      return payload;
    }

    const articles = await this.getAll('list', false);
    return buildTimelineSummaryPayload(articles);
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
    if (result.articles.length || this.structuredDataService.isInitialized()) {
      return result.articles.map((article) => projectArticleForView(article, 'list')) as any;
    }
    const fallbackArticles = await this.articleModel
      .find(
        {
          $and: [NOT_DELETED_FILTER, NOT_HIDDEN_FILTER, { createdAt: { $gte: start, $lt: end } }],
        },
        { ...this.listView, password: 1 },
      )
      .sort({ createdAt: -1 })
      .lean()
      .exec();
    const normalizedFallback = fallbackArticles.map((article) =>
      withNormalizedCategoryFields(article),
    );
    const privacyCheckedFallback = await this.applyPublicPrivacyToArticles(normalizedFallback);
    return privacyCheckedFallback.map((article) => projectArticleForView(article, 'list')) as any;
  }

  async getArchiveSummary(
    filter?: { category?: string; tag?: string },
  ): Promise<ArchiveSummaryPayload> {
    const summary = await this.structuredDataService.getArchiveSummary(false, filter);
    if (summary.years.length || this.structuredDataService.isInitialized()) {
      return summary;
    }
    const allArticles = await this.getAll('list', false);
    return buildArchiveSummary(allArticles, filter);
  }

  async getArchiveMonthArticles(
    year: string,
    month: string,
    filter?: { category?: string; tag?: string },
  ) {
    const result = await this.structuredDataService.getArchiveMonthArticles(year, month, false, filter);
    if (result.articles.length || this.structuredDataService.isInitialized()) {
      return {
        latestTimestamp: result.latestTimestamp,
        articles: result.articles.map((article: any) => projectArticleForView(article, 'list')) as Article[],
      };
    }

    const numericYear = parseInt(year, 10);
    const numericMonth = parseInt(month, 10);
    if (
      Number.isNaN(numericYear) ||
      Number.isNaN(numericMonth) ||
      numericMonth < 1 ||
      numericMonth > 12
    ) {
      return {
        latestTimestamp: null,
        articles: [],
      };
    }

    const allArticles = await this.getAll('list', false);
    return buildArchiveMonthResult(allArticles, year, month, filter);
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

    if (!articles.length && !total && !this.structuredDataService.isInitialized()) {
      return await this.getByOptionFallback(option, isPublic, outputOptions);
    }
    if (isPublic) {
      articles = await this.applyPublicPrivacyToArticles(articles);
    }
    return formatArticleOptionResult(articles, total, option, isPublic, outputOptions);
  }

  private async getByOptionFallback(
    option: SearchArticleOption,
    isPublic: boolean,
    outputOptions: PublicArticleOutputOptions = {},
  ): Promise<{ articles: Article[]; total: number; totalWordCount?: number }> {
    const privateCategories = option.excludePrivate
      ? await this.resolvePrivateCategoryNames()
      : undefined;
    const { query, $and, sort, queryView } = buildArticleOptionQuery(
      option,
      isPublic,
      privateCategories,
    );

    let articles: any[];
    if (option.pageSize !== -1 && isPublic) {
      const pageSize = option.pageSize;
      const page = option.page;
      const globalSkip = pageSize * (page - 1);
      const pinnedArticles = await this.articleModel
        .find({ $and: [...$and, { top: { $gt: 0 } }] }, queryView)
        .sort({ top: -1 })
        .lean()
        .exec();
      const numPinned = pinnedArticles.length;
      let result: any[] = [];
      if (globalSkip < numPinned) {
        result = pinnedArticles.slice(globalSkip, Math.min(numPinned, globalSkip + pageSize));
      }
      const nonPinnedNeeded = pageSize - result.length;
      if (nonPinnedNeeded > 0) {
        const nonPinnedSkip = Math.max(0, globalSkip - numPinned);
        const nonPinnedArticles = await this.articleModel
          .find({ $and: [...$and, { top: { $lte: 0 } }] }, queryView)
          .sort(sort)
          .skip(nonPinnedSkip)
          .limit(nonPinnedNeeded)
          .lean()
          .exec();
        result = [...result, ...nonPinnedArticles];
      }
      articles = result;
    } else if (option.pageSize !== -1 && !isPublic) {
      articles = await this.articleModel
        .find(query, queryView)
        .sort(sort)
        .skip(option.pageSize * option.page - option.pageSize)
        .limit(option.pageSize)
        .lean()
        .exec();
    } else {
      articles = await this.articleModel.find(query, queryView).sort(sort).lean().exec();
    }
    articles = articles.map((article) => withNormalizedCategoryFields(article));
    if (isPublic) {
      articles = await this.applyPublicPrivacyToArticles(articles);
    }
    const total = await this.articleModel.countDocuments(query).exec();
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
    if (structuredArticle || this.structuredDataService.isInitialized()) {
      return structuredArticle ? (projectArticleForView(structuredArticle, view) as any) : (null as any);
    }
    const queryView =
      view === 'public' || view === 'list'
        ? { ...this.getView(view), password: 1 }
        : this.getView(view);
    const modelArticle = await this.articleModel
      .findOne(
        {
          pathname: decodeURIComponent(pathname),
          $and: [NOT_DELETED_FILTER],
        },
        queryView,
      )
      .lean()
      .exec();
    if (!modelArticle) {
      return null as any;
    }
    if (view === 'public' || view === 'list') {
      const [privacyChecked] = await this.applyPublicPrivacyToArticles([modelArticle]);
      return projectArticleForView(privacyChecked, view) as any;
    }
    return withNormalizedCategoryFields(modelArticle as any) as any;
  }

  async getById(id: number, view: ArticleView): Promise<Article> {
    const structuredArticle =
      view === 'list'
        ? await this.structuredDataService.getArticleById(id, { includeContent: false })
        : await this.structuredDataService.getArticleById(id);
    if (structuredArticle || this.structuredDataService.isInitialized()) {
      return structuredArticle ? (projectArticleForView(structuredArticle, view) as any) : (null as any);
    }
    const queryView =
      view === 'public' || view === 'list'
        ? { ...this.getView(view), password: 1 }
        : this.getView(view);
    const modelArticle = await this.articleModel
      .findOne(
        {
          id,
          $and: [NOT_DELETED_FILTER],
        },
        queryView,
      )
      .lean()
      .exec();
    if (!modelArticle) {
      return null as any;
    }
    if (view === 'public' || view === 'list') {
      const [privacyChecked] = await this.applyPublicPrivacyToArticles([modelArticle]);
      return projectArticleForView(privacyChecked, view) as any;
    }
    return withNormalizedCategoryFields(modelArticle as any) as any;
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
    const categories = await this.structuredDataService.getCategoriesByNames(
      this.getArticleCategories(article),
    );
    let categoryDocs = categories;
    if (!categoryDocs.length && !this.structuredDataService.isInitialized()) {
      categoryDocs = await this.categoryModal
        .find({ name: { $in: this.getArticleCategories(article) } })
        .lean()
        .exec();
    }

    const privateCategory = (categoryDocs || []).find((category: any) => category?.private);
    const categoryPassword = privateCategory?.password;
    const targetPassword = categoryPassword ? categoryPassword : article.password;
    if (!targetPassword || targetPassword == '') {
      return { ...(article?._doc || article), password: undefined };
    }
    if (await verifyProtectedContentPassword(targetPassword, password)) {
      return { ...(article?._doc || article), password: undefined };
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
    if (pgArticle || this.structuredDataService.isInitialized()) {
      return pgArticle ? (projectArticleForView(pgArticle, view) as any) : null;
    }
    const { filter, sort, queryView } = buildAdjacentArticleFilter(
      article.createdAt,
      'prev',
      includeHidden,
      view,
    );
    const result = await this.articleModel.find(filter, queryView).sort(sort).lean().limit(1);
    if (result.length) {
      if (view === 'public' || view === 'list') {
        const [privacyChecked] = await this.applyPublicPrivacyToArticles([result[0]]);
        return projectArticleForView(privacyChecked, view);
      }
      return result[0];
    }
    return null;
  }

  async getNextArticleByArticle(article: Article, view: ArticleView, includeHidden?: boolean) {
    const pgArticle = await this.structuredDataService.getAdjacentArticle(
      article,
      'next',
      Boolean(includeHidden),
    );
    if (pgArticle || this.structuredDataService.isInitialized()) {
      return pgArticle ? (projectArticleForView(pgArticle, view) as any) : null;
    }
    const { filter, sort, queryView } = buildAdjacentArticleFilter(
      article.createdAt,
      'next',
      includeHidden,
      view,
    );
    const result = await this.articleModel.find(filter, queryView).sort(sort).lean().limit(1);
    if (result.length) {
      if (view === 'public' || view === 'list') {
        const [privacyChecked] = await this.applyPublicPrivacyToArticles([result[0]]);
        return projectArticleForView(privacyChecked, view);
      }
      return result[0];
    }
    return null;
  }

  async findOneByTitle(title: string): Promise<Article> {
    const article = await this.structuredDataService.getArticleByTitle(title);
    if (article || this.structuredDataService.isInitialized()) {
      return (article as any) || null;
    }
    return this.articleModel.findOne({ title }).exec();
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
    const pgResults = await this.structuredDataService.searchArticles(str, includeHidden, 200, {
      excludePrivate: !includeHidden,
    });
    let sortedData: any[];

    if (pgResults.length || this.structuredDataService.isInitialized()) {
      sortedData = pgResults as any;
    } else {
      const safePattern = escapeRegExp(normalizedSearch);
      const rawData = await this.articleModel
        .find(buildArticleSearchFilter(safePattern, includeHidden))
        .exec();
      sortedData = rankLegacySearchArticles(rawData, normalizedSearch);
    }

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
    const articles = await this.structuredDataService.listArticles({
      includeHidden: true,
      includeDelete: true,
    });
    if (articles.length || this.structuredDataService.isInitialized()) {
      return articles as any;
    }
    return this.articleModel.find({}).exec();
  }

  async deleteById(id: number) {
    const originalArticle = await this.getById(id, 'admin');
    if (originalArticle) {
      await this.structuredDataService.upsertArticle({
        ...(originalArticle?._doc || originalArticle),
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
      const originalSnapshot = originalArticle ? { ...(originalArticle?._doc || originalArticle) } : null;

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
}
