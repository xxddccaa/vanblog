import {
  BadRequestException,
  Inject,
  Injectable,
  Optional,
  forwardRef,
  NotFoundException,
  NotAcceptableException,
} from '@nestjs/common';
import { InjectModel } from 'src/storage/mongoose-compat';
import { Model } from 'src/storage/mongoose-compat';
import { CreateArticleDto, SearchArticleOption, UpdateArticleDto } from 'src/types/article.dto';
import { Article, ArticleDocument } from 'src/scheme/article.schema';
import { parseImgLinksOfMarkdown } from './parseImgOfMarkdown';
import { wordCount } from 'src/utils/wordCount';
import {
  cleanupDuplicatePathnames as cleanupDuplicatePathnamesHelper,
  cleanupTempIds as cleanupTempIdsHelper,
  fixNegativeIds as fixNegativeIdsHelper,
  reorderArticleIds as reorderArticleIdsHelper,
} from './article-maintenance.helper';
import { MetaProvider } from '../meta/meta.provider';
import { VisitProvider } from '../visit/visit.provider';
import { CategoryDocument } from 'src/scheme/category.schema';
import { buildArticleMarkdownPreview } from 'src/utils/articlePreview';
import {
  extractSearchableMarkdownContent,
  stripFencedBlocksWithMarkdownIt,
} from 'src/utils/htmlPreviewMarkdown';
import {
  assertValidContentFormat,
  HTML_ARTICLE_PREVIEW_TEXT,
  normalizeContentFormat,
} from 'src/types/content-format';
import {
  normalizeOptionalArticleSummary,
  normalizeOptionalCoverImage,
  sanitizeArticleSummary,
  sanitizePublicImageUrl,
} from 'src/utils/publicArticlePolicy';
import type { PublicTextMasker } from 'src/utils/publicMask/types';

export interface PublicArticleOutputOptions {
  /** When set, previews, word counts, and search matching use masked text. */
  maskText?: PublicTextMasker;
  /** Internal opt-in for RSS feeds that render full Markdown bodies without truncation. */
  allowFullPublicContent?: boolean;
}
import { AsyncLocalStorage } from 'node:async_hooks';
import { StructuredDataService } from 'src/storage/structured-data.service';
import { CacheProvider } from '../cache/cache.provider';
import { SEARCH_DEFAULT_DIMENSIONS } from 'src/types/search.dto';
import { normalizeStoredSearchSetting } from 'src/utils/searchSetting';
import { escapeRegExp } from 'src/utils/escapeRegExp';
import {
  hashPasswordCredential,
  isArgonPasswordHash,
  verifyProtectedContentPassword,
} from 'src/utils/crypto';

export type ArticleView = 'admin' | 'public' | 'list';

export interface ArchiveSummaryMonth {
  month: string;
  articleCount: number;
}

export interface ArchiveSummaryYear {
  year: string;
  articleCount: number;
  months: ArchiveSummaryMonth[];
}

export interface ArchiveSummaryPayload {
  totalArticles: number;
  years: ArchiveSummaryYear[];
  latestTimestamp?: string | null;
}

@Injectable()
export class ArticleProvider {
  idLock = false;
  private articleOpChain: Promise<void> = Promise.resolve();
  private readonly articleOpLock = new AsyncLocalStorage<boolean>();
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
  publicView = {
    title: 1,
    content: 1,
    contentFormat: 1,
    tags: 1,
    category: 1,
    categories: 1,
    updatedAt: 1,
    createdAt: 1,
    lastVisitedTime: 1,
    id: 1,
    top: 1,
    _id: 0,
    viewer: 1,
    visited: 1,
    private: 1,
    hidden: 1,
    author: 1,
    copyright: 1,
    pathname: 1,
    coverImage: 1,
    summary: 1,
  };

  adminView = {
    title: 1,
    content: 1,
    contentFormat: 1,
    tags: 1,
    category: 1,
    categories: 1,
    lastVisitedTime: 1,
    updatedAt: 1,
    createdAt: 1,
    id: 1,
    top: 1,
    hidden: 1,
    password: 1,
    private: 1,
    _id: 0,
    viewer: 1,
    visited: 1,
    author: 1,
    copyright: 1,
    pathname: 1,
    coverImage: 1,
    summary: 1,
  };

  listView = {
    title: 1,
    contentFormat: 1,
    tags: 1,
    category: 1,
    categories: 1,
    updatedAt: 1,
    lastVisitedTime: 1,
    createdAt: 1,
    id: 1,
    top: 1,
    hidden: 1,
    private: 1,
    _id: 0,
    viewer: 1,
    visited: 1,
    author: 1,
    copyright: 1,
    pathname: 1,
    coverImage: 1,
    summary: 1,
  };

  overviewView = {
    ...this.listView,
    content: 1,
  };

  toPublic(oldArticles: Article[]) {
    return oldArticles.map((item) => {
      const hasPassword = Boolean(
        String((item as any)?.password || '').trim() || (item as any)?.hasPassword,
      );
      const isNonDiscoverable = Boolean(
        (item as any)?.private ||
          (item as any)?.privateCategory ||
          (item as any)?.hidden ||
          (item as any)?.deleted ||
          hasPassword,
      );
      return {
        title: item.title,
        content: item.content,
        contentFormat: normalizeContentFormat((item as any).contentFormat),
        tags: item.tags,
        category: item.category,
        categories: this.getArticleCategories(item),
        coverImage: isNonDiscoverable ? null : sanitizePublicImageUrl((item as any).coverImage),
        summary: isNonDiscoverable ? null : sanitizeArticleSummary((item as any).summary),
        updatedAt: item.updatedAt,
        createdAt: item.createdAt,
        id: item.id,
        top: item.top,
      };
    });
  }

  private projectArticleForView(article: any, view: ArticleView) {
    if (!article) {
      return article;
    }
    const payload = this.withNormalizedCategoryFields({ ...(article?._doc || article) });
    const hasPassword = Boolean(String(payload.password || '').trim() || payload.hasPassword);
    const isPrivateCategory = Boolean(payload.privateCategory);
    const isProtected = Boolean(payload.private || isPrivateCategory || hasPassword);
    const isNonDiscoverable = Boolean(payload.deleted || payload.hidden || isProtected);
    delete payload.hasPassword;
    delete payload.privateCategory;

    if (view === 'list') {
      delete payload.content;
      delete payload.password;
    }
    if (view === 'public') {
      delete payload.password;
    }
    if (view === 'public' || view === 'list') {
      if (isProtected) {
        payload.private = true;
        payload.content = undefined;
      }
      if (isNonDiscoverable) {
        payload.coverImage = null;
        payload.summary = null;
        payload.publicDiscoverable = false;
      } else {
        payload.coverImage = sanitizePublicImageUrl(payload.coverImage);
        payload.summary = sanitizeArticleSummary(payload.summary);
        payload.publicDiscoverable =
          payload.publicDiscoverable === undefined ? true : Boolean(payload.publicDiscoverable);
      }
    }
    return payload;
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

  public normalizeCategoryList(article: { category?: string; categories?: string[] } = {}) {
    const rawCategories = Array.isArray(article.categories) ? article.categories : [];
    const source = rawCategories.length ? rawCategories : article.category ? [article.category] : [];
    return [...new Set(source.map((item) => String(item || '').trim()).filter(Boolean))];
  }

  public getArticleCategories(article: { category?: string; categories?: string[] } = {}) {
    return this.normalizeCategoryList(article);
  }

  public hasCategory(article: { category?: string; categories?: string[] }, category: string) {
    const normalizedCategory = String(category || '').trim();
    if (!normalizedCategory) {
      return false;
    }
    return this.getArticleCategories(article).includes(normalizedCategory);
  }

  private normalizeArticleCategoryPayload<T extends { category?: string; categories?: string[] }>(
    payload: T,
    requireCategory: boolean,
  ): T & { category?: string; categories?: string[] } {
    const categories = this.normalizeCategoryList(payload);
    if (requireCategory && categories.length === 0) {
      throw new NotAcceptableException('至少需要选择一个分类 / 专栏！');
    }
    if (categories.length === 0) {
      const { categories: _categories, category: _category, ...rest } = payload as any;
      return rest as T;
    }
    return {
      ...payload,
      category: categories[0],
      categories,
    };
  }

  private withNormalizedCategoryFields<T extends { category?: string; categories?: string[] }>(article: T): T {
    if (!article) {
      return article;
    }
    const categories = this.normalizeCategoryList(article);
    return {
      ...article,
      category: article.category || categories[0],
      categories,
      contentFormat: normalizeContentFormat((article as any).contentFormat),
    };
  }

  private trimArticleList<T extends { id: number }>(articles: T[], limit: number, excludeId?: number) {
    return articles.filter((article) => article.id !== excludeId).slice(0, limit);
  }

  private async applyPublicPrivacyToArticles(articles: any[]) {
    if (!Array.isArray(articles) || articles.length === 0) {
      return [];
    }

    const categoryNames = [
      ...new Set(
        articles
          .flatMap((article) => this.getArticleCategories(article?._doc || article))
          .filter(Boolean),
      ),
    ];
    const categoryPrivacy = await this.resolveCategoryPrivacyMap(categoryNames);

    return articles.map((article) => {
      const payload = { ...(article?._doc || article) };
      const articleCategories = this.getArticleCategories(payload);
      const isPrivateInArticle = Boolean(payload.private);
      const isPrivateInCategory =
        Boolean(payload.privateCategory) ||
        (!categoryPrivacy.ok && articleCategories.length > 0) ||
        articleCategories.some((category) => Boolean(categoryPrivacy.privateMap.get(category)));
      const hasPassword = Boolean(String(payload.password || '').trim() || payload.hasPassword);
      const isHiddenOrDeleted = Boolean(payload.hidden || payload.deleted);
      delete payload.password;
      delete payload.hasPassword;
      delete payload.privateCategory;

      if (isPrivateInArticle || isPrivateInCategory || hasPassword) {
        return {
          ...payload,
          content: undefined,
          coverImage: null,
          summary: null,
          private: true,
          publicDiscoverable: false,
        };
      }

      if (isHiddenOrDeleted) {
        return {
          ...payload,
          coverImage: null,
          summary: null,
          publicDiscoverable: false,
        };
      }

      return {
        ...payload,
        coverImage: sanitizePublicImageUrl(payload.coverImage),
        summary: sanitizeArticleSummary(payload.summary),
        publicDiscoverable: true,
      };
    });
  }

  private matchesSanitizedSearch(article: any, search: string) {
    if (!search) {
      return true;
    }

    const searchableContent = extractSearchableMarkdownContent(
      article?.content,
      article?.contentFormat,
    );
    const haystacks = [
      article?.title,
      searchableContent || undefined,
      article?.category,
      ...this.getArticleCategories(article),
      ...(Array.isArray(article?.tags) ? article.tags : []),
    ]
      .filter(Boolean)
      .map((item) => String(item).toLocaleLowerCase());

    return haystacks.some((item) => item.includes(search));
  }

  private maskArticleContent(article: any, maskText?: PublicTextMasker) {
    const content = article?.content || '';
    if (!maskText || !content) {
      return content;
    }
    return maskText(content, `article:${article?.id}:${article?.updatedAt || article?.createdAt || ''}`);
  }

  private maskSanitizedArticleContent(
    article: any,
    content: string,
    maskText?: PublicTextMasker,
  ) {
    if (!maskText || !content) {
      return content;
    }
    return maskText(
      content,
      `article:${article?.id}:${article?.updatedAt || article?.createdAt || ''}:sanitized`,
    );
  }

  private sanitizePublicListContent(
    article: any,
    options: { preview: boolean; maskText?: PublicTextMasker },
  ) {
    if (article?.private) {
      return undefined;
    }
    if (normalizeContentFormat(article?.contentFormat) === 'html') {
      return HTML_ARTICLE_PREVIEW_TEXT;
    }
    const stripped = stripFencedBlocksWithMarkdownIt(String(article?.content || ''), {
      onlyHtmlPreview: true,
      keepPreviewTitle: true,
    });
    const masked = this.maskSanitizedArticleContent(article, stripped, options.maskText);
    return options.preview ? buildArticleMarkdownPreview(masked) : masked;
  }

  /** Copies the fields public search matches against, masked. */
  private maskArticleSearchFields(article: any, maskText: PublicTextMasker) {
    const contentFormat = normalizeContentFormat(article?.contentFormat);
    return {
      title: maskText(String(article?.title || '')),
      contentFormat,
      content: contentFormat === 'html' ? '' : this.maskArticleContent(article, maskText),
      category: maskText(String(article?.category || '')),
      categories: this.getArticleCategories(article).map((item) => maskText(item)),
      tags: (Array.isArray(article?.tags) ? article.tags : []).map((item: string) =>
        maskText(String(item)),
      ),
    };
  }

  private async getCategoryByName(name?: string) {
    if (!name) {
      return null;
    }
    const category = await this.structuredDataService.getCategoryByName(name);
    if (category || this.structuredDataService.isInitialized()) {
      return category as any;
    }
    return await this.categoryModal.findOne({ name }).lean().exec();
  }

  async create(
    createArticleDto: CreateArticleDto,
    skipUpdateWordCount?: boolean,
    id?: number,
  ): Promise<Article> {
    const validatedFormat = assertValidContentFormat(createArticleDto.contentFormat);
    const normalizedDto: any = {
      ...this.normalizeArticleCategoryPayload(createArticleDto, true),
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
    const createdData = new this.articleModel(normalizedDto);
    const newId = id || (await this.getNewId());
    createdData.id = newId;
    if (!skipUpdateWordCount) {
      this.metaProvider.updateTotalWords('新建文章');
    }
    const res = await createdData.save();
    await this.structuredDataService.upsertArticle(res.toObject());
    return res;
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
        .map((article) => this.projectArticleForView(article, 'list')) as any;
    }
    const safePattern = escapeRegExp(normalizedLink);
    const artciles = await this.articleModel.find(
      {
        content: { $regex: safePattern, $options: 'i' },
        $or: [
          {
            deleted: false,
          },
          {
            deleted: { $exists: false },
          },
        ],
      },
      this.listView,
    );
    return artciles;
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
        : await this.articleModel.find({
            $or: [
              {
                deleted: false,
              },
              {
                deleted: { $exists: false },
              },
            ],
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
    const safeViewerDelta = Math.max(0, Math.trunc(viewerDelta));
    const safeVisitedDelta =
      visitedDelta !== undefined ? Math.max(0, Math.trunc(visitedDelta)) : isNew === true ? 1 : 0;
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
    const safeViewerDelta = Math.max(0, Math.trunc(viewerDelta));
    const safeVisitedDelta =
      visitedDelta !== undefined ? Math.max(0, Math.trunc(visitedDelta)) : isNew === true ? 1 : 0;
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
    if (articles.length) {
      return articles.map((article) => this.projectArticleForView(article, view));
    }
    return await this.articleModel
      .find(
        {
          lastVisitedTime: { $exists: true },
          $or: [
            {
              deleted: false,
            },
            {
              deleted: { $exists: false },
            },
          ],
        },
        this.getView(view),
      )
      .sort({ lastVisitedTime: -1 })
      .limit(num);
  }

  async getTopViewer(view: ArticleView, num: number) {
    const articles = await this.structuredDataService.getTopViewerArticles(num);
    if (articles.length) {
      return articles.map((article) => this.projectArticleForView(article, view));
    }
    return await this.articleModel
      .find(
        {
          viewer: { $ne: 0, $exists: true },
          $or: [
            {
              deleted: false,
            },
            {
              deleted: { $exists: false },
            },
          ],
        },
        this.getView(view),
      )
      .sort({ viewer: -1 })
      .limit(num);
  }
  async getTopVisited(view: ArticleView, num: number) {
    const articles = await this.structuredDataService.getTopVisitedArticles(num);
    if (articles.length) {
      return articles.map((article) => this.projectArticleForView(article, view));
    }
    return await this.articleModel
      .find(
        {
          viewer: { $ne: 0, $exists: true },
          $or: [
            {
              deleted: false,
            },
            {
              deleted: { $exists: false },
            },
          ],
        },
        this.getView(view),
      )
      .sort({ visited: -1 })
      .limit(num);
  }

  async washViewerInfoByVisitProvider() {
    // 用 visitProvider 里面的数据洗一下 article 的。
    const articles = await this.getAll('list', true);
    for (const a of articles) {
      const visitData = await this.visitProvider.getByArticleId(a.id);
      if (visitData) {
        const updateDto = {
          viewer: visitData.viewer,
          visited: visitData.visited,
        };
        await this.updateById(a.id, updateDto);
      }
    }
  }

  async washViewerInfoToVisitProvider() {
    // 用 visitProvider 里面的数据洗一下 article 的。
    const articles = await this.getAll('list', true);
    for (const a of articles) {
      await this.visitProvider.rewriteToday(`/post/${a.id}`, a.viewer, a.visited);
    }
  }

  async importArticles(articles: Article[]) {
    // 先获取一遍新的 id
    // for (let i = 0; i < articles.length; i++) {
    //   const newId = await this.getNewId();
    //   articles[i].id = newId;
    // }

    // id 相同就合并，以导入的优先
    for (const a of articles) {
      const { id, ...createDto } = this.withNormalizedCategoryFields(a);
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
    //! 默认不保存 hidden 文章的！
    let total = 0;
    const $and: any = [
      {
        $or: [
          {
            deleted: false,
          },
          {
            deleted: { $exists: false },
          },
        ],
      },
      {
        $or: [
          {
            hidden: false,
          },
          {
            hidden: { $exists: false },
          },
        ],
      },
    ];
    const articles = await this.articleModel
      .find({
        $and,
      })
      .exec();
    articles.forEach((a) => {
      if (normalizeContentFormat((a as any)?.contentFormat) !== 'html') {
        total = total + wordCount(a?.content);
      }
    });
    return total;
  }
  async getTotalNum(includeHidden: boolean) {
    const total = await this.structuredDataService.getTotalArticles(includeHidden);
    if (total || this.structuredDataService.isInitialized()) {
      return total;
    }
    const $and: any = [
      {
        $or: [
          {
            deleted: false,
          },
          {
            deleted: { $exists: false },
          },
        ],
      },
    ];
    if (!includeHidden) {
      $and.push({
        $or: [
          {
            hidden: false,
          },
          {
            hidden: { $exists: false },
          },
        ],
      });
    }
    return await this.articleModel
      .countDocuments({
        $and,
      });
  }

  getView(view: ArticleView) {
    let thisView: any = this.adminView;
    switch (view) {
      case 'admin':
        thisView = this.adminView;
        break;
      case 'list':
        thisView = this.listView;
        break;
      case 'public':
        thisView = this.publicView;
    }
    return thisView;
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
      return pgArticles.map((article) => this.projectArticleForView(article, view)) as any;
    }
    const thisView: any =
      view === 'public' || view === 'list'
        ? { ...this.getView(view), password: 1 }
        : this.getView(view);
    const $and: any = [];
    if (!includeDelete) {
      $and.push({
        $or: [
          {
            deleted: false,
          },
          {
            deleted: { $exists: false },
          },
        ],
      });
    }
    if (!includeHidden) {
      $and.push({
        $or: [
          {
            hidden: false,
          },
          {
            hidden: { $exists: false },
          },
        ],
      });
    }

    const articles = await this.articleModel
      .find(
        $and.length > 0
          ? {
              $and,
            }
          : undefined,
        thisView,
      )
      .sort({ createdAt: -1 })
      .lean()
      .exec();
    const normalized = articles.map((article) => this.withNormalizedCategoryFields(article));
    if (view === 'public' || view === 'list') {
      const privacyChecked = await this.applyPublicPrivacyToArticles(normalized);
      return privacyChecked.map((article) => this.projectArticleForView(article, view)) as any;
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
    return this.trimArticleList(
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
    return this.trimArticleList(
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
      const setting = normalizeStoredSearchSetting(record?.value);
      if (!setting.semanticEnabled) {
        return { enabled: false, profile: null };
      }
      const baseUrl = String(setting.baseUrl || '')
        .trim()
        .replace(/\/+$/, '')
        .toLowerCase();
      const model = String(setting.model || '').trim();
      const dimensions = Number(setting.dimensions || SEARCH_DEFAULT_DIMENSIONS);
      const profile = baseUrl && model ? `${baseUrl}|${model}|${dimensions}` : null;
      return { enabled: true, profile };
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
    const uniqueSemantic: any[] = [];
    const seenIds = new Set<number>([current.id]);
    for (const article of semanticArticles || []) {
      if (!article?.id || seenIds.has(article.id)) {
        continue;
      }
      seenIds.add(article.id);
      uniqueSemantic.push(article);
    }
    if (!uniqueSemantic.length) {
      return null;
    }
    if (uniqueSemantic.length >= safeLimit) {
      return uniqueSemantic.slice(0, safeLimit);
    }

    // Top up remaining slots with taxonomy/recency fallback when fewer than `limit` semantic matches exist.
    const fallbackArticles = await this.structuredDataService.getRelatedPublicArticles(
      current.id,
      safeLimit + uniqueSemantic.length,
    );
    for (const article of fallbackArticles || []) {
      if (!article?.id || seenIds.has(article.id) || article.private || article.hidden) {
        continue;
      }
      seenIds.add(article.id);
      uniqueSemantic.push(article);
      if (uniqueSemantic.length >= safeLimit) {
        break;
      }
    }
    return uniqueSemantic;
  }

  private projectPublicWorkItem(item: any) {
    const categories = this.normalizeCategoryList(item);
    const pathname = item?.pathname ? String(item.pathname).trim() : undefined;
    return {
      id: Number(item.id),
      title: String(item.title || ''),
      ...(pathname ? { pathname } : {}),
      contentFormat: 'html' as const,
      coverImage: sanitizePublicImageUrl(item?.coverImage),
      summary: sanitizeArticleSummary(item?.summary),
      category: item?.category || categories[0],
      categories,
      tags: Array.isArray(item?.tags) ? item.tags.filter(Boolean) : [],
      top: Number(item?.top || 0),
      createdAt: item?.createdAt,
      updatedAt: item?.updatedAt,
    };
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
      const tag = String(options.tag || '').trim();
      const category = String(options.category || '').trim();
      const filtered = (articles || []).filter((item: any) => {
        if (normalizeContentFormat(item?.contentFormat) !== 'html') {
          return false;
        }
        if (item?.publicDiscoverable !== true || item?.deleted || item?.hidden || item?.private) {
          return false;
        }
        if (tag && !(Array.isArray(item?.tags) && item.tags.includes(tag))) {
          return false;
        }
        if (category && !this.hasCategory(item, category)) {
          return false;
        }
        return true;
      });
      const start = (page - 1) * pageSize;
      return {
        items: filtered.slice(start, start + pageSize).map((item: any) => this.projectPublicWorkItem(item)),
        total: filtered.length,
        page,
        pageSize,
      };
    }

    const result = await this.structuredDataService.listPublicWorks({
      ...options,
      page,
      pageSize,
    });
    return {
      items: (result.items || []).map((item: any) => this.projectPublicWorkItem(item)),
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
        return semanticArticles.map((article) => this.projectArticleForView(article, 'list')) as any;
      }
      const articles = (await this.structuredDataService.getRelatedPublicArticles(current.id, safeLimit))
        .filter((article: any) => !article?.private && !article?.hidden)
        .slice(0, safeLimit);
      return articles.map((article) => this.projectArticleForView(article, 'list')) as any;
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
    const publicCandidates = (articles || []).filter(
      (article: any) => article.id !== current.id && !article?.private && !article?.hidden,
    );
    const currentTags = new Set(current.tags || []);
    const currentCategories = new Set(this.getArticleCategories(current));

    const scored = publicCandidates
      .map((article: any) => {
        const articleTags = article.tags || [];
        const overlapCount = articleTags.filter((tag: string) => currentTags.has(tag)).length;
        const categoryScore = this.getArticleCategories(article).some((category) =>
          currentCategories.has(category),
        )
          ? 3
          : 0;
        const tagScore = overlapCount * 2;
        const taxonomyScore = categoryScore + tagScore;
        const viewerScore = Math.min(Number(article.viewer || 0), 500) / 500;

        return {
          article,
          taxonomyScore,
          totalScore: taxonomyScore + viewerScore,
        };
      })
      .filter((item) => item.taxonomyScore > 0)
      .sort((left, right) => {
        if (right.totalScore !== left.totalScore) {
          return right.totalScore - left.totalScore;
        }
        const timeDiff =
          new Date(right.article.createdAt).getTime() - new Date(left.article.createdAt).getTime();
        if (timeDiff !== 0) {
          return timeDiff;
        }
        return Number(right.article.id || 0) - Number(left.article.id || 0);
      })
      .map((item) => item.article)
      .slice(0, safeLimit);

    return scored;
  }

  async getTimeLineInfo() {
    const grouped = await this.structuredDataService.getTimelineArticlesGrouped(false);
    if (Object.keys(grouped).length || this.structuredDataService.isInitialized()) {
      return Object.fromEntries(
        Object.entries(grouped).map(([year, articles]) => [
          year,
          ((articles as Article[]) || []).map((article) => this.projectArticleForView(article, 'list')),
        ]),
      );
    }

    const articles = await this.getAll('list', false);
    const years = Array.from(new Set(articles.map((a) => a.createdAt.getFullYear()))).sort(
      (a: number, b: number) => b - a,
    );
    const res: Record<string, Article[]> = {};
    years.forEach((year) => {
      res[String(year)] = articles.filter((a) => a.createdAt.getFullYear() === year);
    });
    return res;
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
    const yearMap = new Map<number, number>();
    let latestTimestamp: string | null = null;
    articles.forEach((article) => {
      const year = article.createdAt.getFullYear();
      yearMap.set(year, (yearMap.get(year) || 0) + 1);
      const candidate = article.updatedAt || article.createdAt;
      if (
        candidate &&
        (!latestTimestamp || new Date(candidate).getTime() > new Date(latestTimestamp).getTime())
      ) {
        latestTimestamp = new Date(candidate).toISOString();
      }
    });

    return {
      summary: Array.from(yearMap.entries())
        .map(([year, articleCount]) => ({
          year: String(year),
          articleCount,
        }))
        .sort((a, b) => parseInt(b.year, 10) - parseInt(a.year, 10)),
      latestTimestamp,
    };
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
      return result.articles.map((article) => this.projectArticleForView(article, 'list')) as any;
    }
    const fallbackArticles = await this.articleModel
      .find(
        {
          $and: [
            {
              $or: [
                {
                  deleted: false,
                },
                {
                  deleted: { $exists: false },
                },
              ],
            },
            {
              $or: [
                {
                  hidden: false,
                },
                {
                  hidden: { $exists: false },
                },
              ],
            },
            {
              createdAt: {
                $gte: start,
                $lt: end,
              },
            },
          ],
        },
        { ...this.listView, password: 1 },
      )
      .sort({ createdAt: -1 })
      .lean()
      .exec();
    const normalizedFallback = fallbackArticles.map((article) =>
      this.withNormalizedCategoryFields(article),
    );
    const privacyCheckedFallback = await this.applyPublicPrivacyToArticles(normalizedFallback);
    return privacyCheckedFallback.map((article) => this.projectArticleForView(article, 'list')) as any;
  }

  async getArchiveSummary(filter?: { category?: string; tag?: string }): Promise<ArchiveSummaryPayload> {
    const summary = await this.structuredDataService.getArchiveSummary(false, filter);
    if (summary.years.length || this.structuredDataService.isInitialized()) {
      return summary;
    }

    const allArticles = await this.getAll('list', false);
    const filteredArticles = allArticles.filter((article) => {
      if (filter?.category && !this.hasCategory(article, filter.category)) {
        return false;
      }
      if (filter?.tag && !(article.tags || []).includes(filter.tag)) {
        return false;
      }
      return true;
    });
    const yearMap = new Map<string, ArchiveSummaryYear>();
    let latestTimestamp: string | null = null;

    for (const article of filteredArticles) {
      const createdAt = new Date(article.createdAt);
      const year = String(createdAt.getFullYear());
      const month = String(createdAt.getMonth() + 1).padStart(2, '0');

      if (!yearMap.has(year)) {
        yearMap.set(year, {
          year,
          articleCount: 0,
          months: [],
        });
      }

      const yearEntry = yearMap.get(year);
      yearEntry.articleCount += 1;
      const monthEntry = yearEntry.months.find((item) => item.month === month);
      if (monthEntry) {
        monthEntry.articleCount += 1;
      } else {
        yearEntry.months.push({
          month,
          articleCount: 1,
        });
      }

      const articleTimestamp = new Date(article.updatedAt || article.createdAt).getTime();
      const currentLatest = latestTimestamp ? new Date(latestTimestamp).getTime() : NaN;
      if (!Number.isNaN(articleTimestamp) && (Number.isNaN(currentLatest) || articleTimestamp > currentLatest)) {
        latestTimestamp = new Date(articleTimestamp).toISOString();
      }
    }

    const years = [...yearMap.values()]
      .map((year) => ({
        ...year,
        months: [...year.months].sort((left, right) => parseInt(right.month, 10) - parseInt(left.month, 10)),
      }))
      .sort((left, right) => parseInt(right.year, 10) - parseInt(left.year, 10));

    return {
      totalArticles: filteredArticles.length,
      years,
      latestTimestamp,
    };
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
        articles: result.articles.map((article: any) => this.projectArticleForView(article, 'list')) as Article[],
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
    const filteredArticles = allArticles
      .filter((article) => {
        const createdAt = new Date(article.createdAt);
        if (
          createdAt.getFullYear() !== numericYear ||
          createdAt.getMonth() + 1 !== numericMonth
        ) {
          return false;
        }
        if (filter?.category && !this.hasCategory(article, filter.category)) {
          return false;
        }
        if (filter?.tag && !(article.tags || []).includes(filter.tag)) {
          return false;
        }
        return true;
      })
      .sort((left, right) => new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime());

    const latestTimestamp = filteredArticles
      .map((article) => new Date(article.updatedAt || article.createdAt).getTime())
      .filter((value) => !Number.isNaN(value))
      .sort((left, right) => right - left)[0];

    return {
      latestTimestamp: latestTimestamp ? new Date(latestTimestamp).toISOString() : null,
      articles: filteredArticles,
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
    const { maskText } = outputOptions;
    const pgResult = await this.structuredDataService.queryArticles(option, isPublic);
    let articles: any[] = pgResult.articles;
    const total = pgResult.total;

    if (!articles.length && !total && !this.structuredDataService.isInitialized()) {
      return await this.getByOptionFallback(option, isPublic, outputOptions);
    }
    // 过滤私有文章
    if (isPublic) {
      articles = await this.applyPublicPrivacyToArticles(articles);
      if (option.excludePrivate) {
        articles = articles.filter((article: any) => !article?.private);
      }
    }
    const resData: any = {};
    if (option.withWordCount) {
      let totalWordCount = 0;
      articles.forEach((a) => {
        if (!a?.private && normalizeContentFormat(a?.contentFormat) !== 'html') {
          const cleanBody = isPublic
            ? stripFencedBlocksWithMarkdownIt(String(a?.content || ''), {
                onlyHtmlPreview: true,
                keepPreviewTitle: true,
              })
            : String(a?.content || '');
          const maskedBody = isPublic
            ? this.maskSanitizedArticleContent(a, cleanBody, maskText)
            : this.maskArticleContent({ ...a, content: cleanBody }, maskText);
          totalWordCount = totalWordCount + wordCount(maskedBody);
        }
      });
      resData.totalWordCount = totalWordCount;
    }
    if (isPublic && !(option.withWordCount && option.toListView)) {
      if (option.withPreviewContent) {
        articles = articles.map((article: any) => ({
          ...article,
          content: this.sanitizePublicListContent(article, { preview: true, maskText }),
        }));
      } else if (!option.toListView && !outputOptions?.allowFullPublicContent) {
        articles = articles.map((article: any) => ({
          ...article,
          content: this.sanitizePublicListContent(article, { preview: false, maskText }),
        }));
      }
    }
    if (option.withWordCount && option.toListView) {
      // 重置视图
      resData.articles = articles.map((a: any) => ({
        ...(a?._doc || a),
        content: undefined,
        password: undefined,
      }));
    } else if (option.toListView && !option.withPreviewContent) {
      resData.articles = articles.map((article: any) => this.projectArticleForView(article, 'list'));
    } else if (isPublic) {
      resData.articles = articles.map((article: any) => this.projectArticleForView(article, 'public'));
    } else {
      resData.articles = articles;
    }

    resData.total = total;
    return resData;
  }

  private async getByOptionFallback(
    option: SearchArticleOption,
    isPublic: boolean,
    outputOptions: PublicArticleOutputOptions = {},
  ): Promise<{ articles: Article[]; total: number; totalWordCount?: number }> {
    const { maskText } = outputOptions;
    const query: any = {};
    const $and: any = [
      {
        $or: [
          {
            deleted: false,
          },
          {
            deleted: { $exists: false },
          },
        ],
      },
    ];
    const and = [];
    let sort: any = { createdAt: -1 };
    if (isPublic) {
      $and.push({
        $or: [
          {
            hidden: false,
          },
          {
            hidden: { $exists: false },
          },
        ],
      });
    }
    if (option.excludePrivate) {
      $and.push({
        $and: [
          { $or: [{ private: false }, { private: { $exists: false } }] },
          {
            $or: [
              { password: { $exists: false } },
              { password: null },
              { password: '' },
              { password: { $regex: '^\\s*$' } },
            ],
          },
        ],
      });
      const privateCategories = await this.resolvePrivateCategoryNames();
      if (!privateCategories.ok) {
        $and.push({
          $and: [
            { $or: [{ category: { $exists: false } }, { category: null }, { category: '' }] },
            { $or: [{ categories: { $exists: false } }, { 'categories.0': { $exists: false } }] },
          ],
        });
      } else if (privateCategories.names.length > 0) {
        $and.push({
          $and: [
            { category: { $nin: privateCategories.names } },
            { categories: { $nin: privateCategories.names } },
          ],
        });
      }
    }

    if (option.sortTop) {
      sort = { top: option.sortTop == 'asc' ? 1 : -1 };
    }
    if (option.sortViewer) {
      sort = { viewer: option.sortViewer == 'asc' ? 1 : -1 };
    }
    if (option.sortCreatedAt) {
      if (option.sortCreatedAt == 'asc') {
        sort = { createdAt: 1 };
      }
    }
    if (option.tags) {
      const tags = option.tags.split(',');
      const or: any = [];
      tags.forEach((t) => {
        if (option.regMatch) {
          or.push({
            tags: { $regex: `${t}`, $options: 'i' },
          });
        } else {
          or.push({
            tags: t,
          });
        }
      });
      and.push({ $or: or });
    }
    if (option.category) {
      if (option.regMatch) {
        and.push({
          $or: [
            { category: { $regex: `${option.category}`, $options: 'i' } },
            { categories: { $regex: `${option.category}`, $options: 'i' } },
          ],
        });
      } else {
        and.push({
          $or: [{ category: option.category }, { categories: option.category }],
        });
      }
    }
    if (option.title) {
      and.push({
        title: { $regex: `${option.title}`, $options: 'i' },
      });
    }
    if (option.startTime || option.endTime) {
      const obj: any = {};
      if (option.startTime) {
        obj['$gte'] = new Date(option.startTime);
      }
      if (option.endTime) {
        obj['$lte'] = new Date(option.endTime);
      }
      $and.push({ createdAt: obj });
    }
    if (and.length) {
      $and.push({ $and: and });
    }
    query.$and = $and;
    let view: any = isPublic ? this.publicView : this.adminView;
    if (option.toListView) {
      view = this.listView;
    }
    if (option.withPreviewContent) {
      view = this.overviewView;
    }
    if (option.withWordCount) {
      view = isPublic ? this.publicView : this.adminView;
    }
    const queryView = isPublic ? { ...view, password: 1 } : view;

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
    articles = articles.map((article) => this.withNormalizedCategoryFields(article));
    if (isPublic) {
      articles = await this.applyPublicPrivacyToArticles(articles);
      if (option.excludePrivate) {
        articles = articles.filter((article: any) => !article?.private);
      }
    }
    const total = await this.articleModel.countDocuments(query).exec();
    const resData: any = {};
    if (option.withWordCount) {
      let totalWordCount = 0;
      articles.forEach((a) => {
        if (!a?.private && normalizeContentFormat(a?.contentFormat) !== 'html') {
          const cleanBody = isPublic
            ? stripFencedBlocksWithMarkdownIt(String(a?.content || ''), {
                onlyHtmlPreview: true,
                keepPreviewTitle: true,
              })
            : String(a?.content || '');
          const maskedBody = isPublic
            ? this.maskSanitizedArticleContent(a, cleanBody, maskText)
            : this.maskArticleContent({ ...a, content: cleanBody }, maskText);
          totalWordCount = totalWordCount + wordCount(maskedBody);
        }
      });
      resData.totalWordCount = totalWordCount;
    }
    if (isPublic && !(option.withWordCount && option.toListView)) {
      if (option.withPreviewContent) {
        articles = articles.map((article: any) => ({
          ...article,
          content: this.sanitizePublicListContent(article, { preview: true, maskText }),
        }));
      } else if (!option.toListView && !outputOptions?.allowFullPublicContent) {
        articles = articles.map((article: any) => ({
          ...article,
          content: this.sanitizePublicListContent(article, { preview: false, maskText }),
        }));
      }
    }
    if (option.withWordCount && option.toListView) {
      resData.articles = articles.map((a: any) => ({
        ...(a?._doc || a),
        content: undefined,
        password: undefined,
      }));
    } else if (option.toListView && !option.withPreviewContent) {
      resData.articles = articles.map((article: any) => this.projectArticleForView(article, 'list'));
    } else if (isPublic) {
      resData.articles = articles.map((article: any) => this.projectArticleForView(article, 'public'));
    } else {
      resData.articles = articles;
    }
    resData.total = total;
    return resData;
  }

  async getByIdOrPathname(id: string | number, view: ArticleView) {
    const idString = String(id);
    // 先尝试通过 pathname 查找
    const articleByPathname = await this.getByPathName(idString, view);

    if (articleByPathname) {
      return articleByPathname;
    }
    
    // 检查 id 是否可以转换为有效的数字
    const numericId = Number(idString);
    if (isNaN(numericId)) {
      // 如果不是有效数字，说明传入的是 pathname，但找不到对应的文章
      return null;
    }
    
    // 通过 ID 查找文章
    const articleById = await this.getById(numericId, view);
    
    // 如果通过 ID 找到了文章，需要验证：
    // 1. 如果传入的 id 是数字字符串（如 "123"），说明是通过 ID 访问，直接返回
    // 2. 如果传入的 id 不是数字字符串（如 "my-article"），说明是通过 pathname 访问
    //    此时如果文章有 pathname 且与传入的不匹配，说明是旧的 pathname，应该返回 null
    if (articleById) {
      const isNumericInput = /^\d+$/.test(idString.trim());
      
      // 如果不是纯数字输入（说明是 pathname），但文章有 pathname 且不匹配，返回 null
      if (!isNumericInput && articleById.pathname && articleById.pathname !== idString) {
        // 这是旧的 pathname，应该返回 null 使旧路径失效
        return null;
      }
      
      // 其他情况都返回找到的文章
      return articleById;
    }
    
    return null;
  }

  async getByPathName(pathname: string, view: ArticleView): Promise<Article> {
    const structuredArticle = await this.structuredDataService.getArticleByPathname(pathname);
    if (structuredArticle) {
      return this.projectArticleForView(structuredArticle, view);
    }
    const $and: any = [
      {
        $or: [
          {
            deleted: false,
          },
          {
            deleted: { $exists: false },
          },
        ],
      },
    ];

    const queryView =
      view === 'public' || view === 'list'
        ? { ...this.getView(view), password: 1 }
        : this.getView(view);
    const modelArticle = await this.articleModel
      .findOne(
        {
          pathname: decodeURIComponent(pathname),
          $and,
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
      return this.projectArticleForView(privacyChecked, view);
    }
    return this.withNormalizedCategoryFields(modelArticle as any) as any;
  }

  async getById(id: number, view: ArticleView): Promise<Article> {
    const structuredArticle = await this.structuredDataService.getArticleById(id);
    if (structuredArticle) {
      return this.projectArticleForView(structuredArticle, view);
    }
    const $and: any = [
      {
        $or: [
          {
            deleted: false,
          },
          {
            deleted: { $exists: false },
          },
        ],
      },
    ];

    const queryView =
      view === 'public' || view === 'list'
        ? { ...this.getView(view), password: 1 }
        : this.getView(view);
    const modelArticle = await this.articleModel
      .findOne(
        {
          id,
          $and,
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
      return this.projectArticleForView(privacyChecked, view);
    }
    return this.withNormalizedCategoryFields(modelArticle as any) as any;
  }
  async getByIdWithPassword(id: number | string, password: string): Promise<any> {
    const article: any = await this.getByIdOrPathname(id, 'admin');
    if (!password) {
      return null;
    }
    if (!article) {
      return null;
    }
    if (article.hidden) {
      const siteInfo = await this.metaProvider.getSiteInfo();
      if (!siteInfo?.allowOpenHiddenPostByUrl || siteInfo?.allowOpenHiddenPostByUrl == 'false') {
        return null;
      }
    }
    const categories = await this.structuredDataService.getCategoriesByNames(this.getArticleCategories(article));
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
    } else {
      if (await verifyProtectedContentPassword(targetPassword, password)) {
        return { ...(article?._doc || article), password: undefined };
      } else {
        return null;
      }
    }
  }
  async getByIdOrPathnameWithPreNext(id: string | number, view: ArticleView) {
    const curArticle = await this.getPublicArticleByIdOrPathname(id, view);
    const res: any = { article: curArticle };
    // 找它的前一个和后一个。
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

    // 检查分类是不是加密了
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

  async getArticleNavByIdOrPathname(id: string | number, view: ArticleView) {
    const curArticle = await this.getByIdOrPathname(id, view);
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
    const pgArticle = await this.structuredDataService.getAdjacentArticle(article, 'prev', Boolean(includeHidden));
    if (pgArticle || this.structuredDataService.isInitialized()) {
      return pgArticle ? (this.projectArticleForView(pgArticle, view) as any) : null;
    }
    const $and: any = [
      {
        $or: [
          {
            deleted: false,
          },
          {
            deleted: { $exists: false },
          },
        ],
      },
      { createdAt: { $lt: article.createdAt } },
    ];
    if (!includeHidden) {
      $and.push({
        $or: [
          {
            hidden: false,
          },
          {
            hidden: { $exists: false },
          },
        ],
      });
    }
    const queryView =
      view === 'public' || view === 'list'
        ? { ...this.getView(view), password: 1 }
        : this.getView(view);
    const result = await this.articleModel
      .find(
        {
          $and,
        },
        queryView,
      )
      .sort({ createdAt: -1 })
      .lean()
      .limit(1);
    if (result.length) {
      if (view === 'public' || view === 'list') {
        const [privacyChecked] = await this.applyPublicPrivacyToArticles([result[0]]);
        return this.projectArticleForView(privacyChecked, view);
      }
      return result[0];
    }
    return null;
  }
  async getNextArticleByArticle(article: Article, view: ArticleView, includeHidden?: boolean) {
    const pgArticle = await this.structuredDataService.getAdjacentArticle(article, 'next', Boolean(includeHidden));
    if (pgArticle || this.structuredDataService.isInitialized()) {
      return pgArticle ? (this.projectArticleForView(pgArticle, view) as any) : null;
    }
    const $and: any = [
      {
        $or: [
          {
            deleted: false,
          },
          {
            deleted: { $exists: false },
          },
        ],
      },
      { createdAt: { $gt: article.createdAt } },
    ];
    if (!includeHidden) {
      $and.push({
        $or: [
          {
            hidden: false,
          },
          {
            hidden: { $exists: false },
          },
        ],
      });
    }
    const nextQueryView =
      view === 'public' || view === 'list'
        ? { ...this.getView(view), password: 1 }
        : this.getView(view);
    const result = await this.articleModel
      .find(
        {
          $and,
        },
        nextQueryView,
      )
      .sort({ createdAt: 1 })
      .lean()
      .limit(1);
    if (result.length) {
      if (view === 'public' || view === 'list') {
        const [privacyChecked] = await this.applyPublicPrivacyToArticles([result[0]]);
        return this.projectArticleForView(privacyChecked, view);
      }
      return result[0];
    }
    return null;
  }

  async findOneByTitle(title: string): Promise<Article> {
    const article = await this.structuredDataService.getArticleByTitle(title);
    if (article) {
      return article as any;
    }
    return this.articleModel.findOne({ title }).exec();
  }

  toSearchResult(articles: Article[]) {
    return articles.map((each) => ({
      title: each.title,
      id: each.id,
      category: each.category,
      categories: this.getArticleCategories(each),
      tags: each.tags,
      updatedAt: each.updatedAt,
      createdAt: each.createdAt,
    }));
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
    const pgResults = await this.structuredDataService.searchArticles(str, includeHidden);
    let sortedData: any[];

    if (pgResults.length || this.structuredDataService.isInitialized()) {
      sortedData = pgResults as any;
    } else {
      const safePattern = escapeRegExp(normalizedSearch);
      const $and: any = [
        {
          $or: [
            { content: { $regex: safePattern, $options: 'i' } },
            { title: { $regex: safePattern, $options: 'i' } },
            { category: { $regex: safePattern, $options: 'i' } },
            { categories: { $regex: safePattern, $options: 'i' } },
            { tags: { $regex: safePattern, $options: 'i' } },
          ],
        },
        {
          $or: [
            {
              deleted: false,
            },
            {
              deleted: { $exists: false },
            },
          ],
        },
      ];
      if (!includeHidden) {
        $and.push({
          $or: [
            {
              hidden: false,
            },
            {
              hidden: { $exists: false },
            },
          ],
        });
      }
      const rawData = await this.articleModel
        .find({
          $and,
        })
        .exec();
      const titleData = rawData.filter((each) => each.title.toLocaleLowerCase().includes(normalizedSearch));
      const contentData = rawData.filter((each) =>
        extractSearchableMarkdownContent(each.content, each.contentFormat)
          .toLocaleLowerCase()
          .includes(normalizedSearch),
      );
      const categoryData = rawData.filter((each) =>
        this.getArticleCategories(each).some((category) =>
          category.toLocaleLowerCase().includes(normalizedSearch),
        ),
      );
      const tagData = rawData.filter((each) =>
        each.tags.map((t) => t.toLocaleLowerCase()).includes(normalizedSearch),
      );
      sortedData = [...titleData, ...contentData, ...tagData, ...categoryData];
    }

    if (!includeHidden) {
      sortedData = await this.applyPublicPrivacyToArticles(sortedData);
      const { maskText } = outputOptions;
      // Re-check hits against masked fields: a query that only matched masked text
      // (including a prefix of a masked term) must not count as a hit.
      sortedData = sortedData.filter((article) =>
        this.matchesSanitizedSearch(
          maskText ? this.maskArticleSearchFields(article, maskText) : article,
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
    const res = await this.articleModel.updateOne({ id }, { deleted: true });
    if (originalArticle) {
      await this.structuredDataService.upsertArticle({
        ...(originalArticle?._doc || originalArticle),
        deleted: true,
        updatedAt: new Date(),
      });
    }
    this.metaProvider.updateTotalWords('删除文章');
    return res;
  }

  private normalizeRevisionStringList(values?: string[]) {
    return Array.isArray(values)
      ? values.map((item) => String(item || '').trim()).filter(Boolean)
      : [];
  }

  private hasSubstantiveRevisionChange(before: any, after: any) {
    const beforeCategories = this.normalizeCategoryList(before);
    const afterCategories = this.normalizeCategoryList(after);
    const beforeTags = this.normalizeRevisionStringList(before?.tags);
    const afterTags = this.normalizeRevisionStringList(after?.tags);

    return (
      String(before?.title || '') !== String(after?.title || '') ||
      String(before?.content || '') !== String(after?.content || '') ||
      normalizeContentFormat(before?.contentFormat) !==
        normalizeContentFormat(after?.contentFormat) ||
      String(before?.category || beforeCategories[0] || '') !==
        String(after?.category || afterCategories[0] || '') ||
      JSON.stringify(beforeCategories) !== JSON.stringify(afterCategories) ||
      JSON.stringify([...beforeTags].sort()) !== JSON.stringify([...afterTags].sort()) ||
      String(before?.pathname || '') !== String(after?.pathname || '') ||
      String(before?.copyright || '') !== String(after?.copyright || '') ||
      String(before?.coverImage || '') !== String(after?.coverImage || '') ||
      String(before?.summary || '') !== String(after?.summary || '') ||
      Number(before?.top || 0) !== Number(after?.top || 0) ||
      Boolean(before?.hidden) !== Boolean(after?.hidden) ||
      Boolean(before?.private) !== Boolean(after?.private)
    );
  }

  async updateById(
    id: number,
    updateArticleDto: UpdateArticleDto,
    skipUpdateWordCount?: boolean,
    revisionOptions?: { source?: string; skipRevision?: boolean },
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
    return await this.withIdLock(async () => {
      // 获取原始文章以比较标签变化
      const originalArticle = await this.getById(id, 'admin');
      const originalSnapshot = originalArticle ? { ...(originalArticle?._doc || originalArticle) } : null;

      const normalizedUpdateDto: any = this.normalizeArticleCategoryPayload(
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
      const mergedAfter = originalSnapshot
        ? {
            ...originalSnapshot,
            ...updateData,
          }
        : null;

      if (
        originalSnapshot &&
        mergedAfter &&
        !revisionOptions?.skipRevision &&
        this.hasSubstantiveRevisionChange(originalSnapshot, mergedAfter) &&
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
          categories: this.normalizeCategoryList(originalSnapshot),
          tags: this.normalizeRevisionStringList(originalSnapshot.tags),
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

      const result = await this.articleModel.updateOne({ id }, updateData);
      if (originalSnapshot) {
        await this.structuredDataService.upsertArticle({
          ...originalSnapshot,
          ...updateData,
        });
      }

      // 如果标签发生变化，更新Tag表
      if (updateArticleDto.tags !== undefined && originalArticle) {
        const oldTags = originalArticle.tags || [];
        const newTags = updateArticleDto.tags || [];

        // 只有当标签真正发生变化时才更新
        const tagsChanged = JSON.stringify(oldTags.sort()) !== JSON.stringify(newTags.sort());
        if (tagsChanged) {
          // 注入TagProvider进行标签更新（需要在constructor中注入）
          // 这里先注释掉，避免循环依赖
          // await this.tagProvider.updateTagForArticle(id, oldTags, newTags);
        }
      }

      return result;
    });
  }

  async getNewId() {
    return await this.structuredDataService.nextArticleId();
  }

  private async refreshStructuredArticles(reason: string) {
    await this.structuredDataService.refreshArticlesFromRecordStore(reason);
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
      ) => {
        if (typeof this.structuredDataService?.remapArticleRevisionIds === 'function') {
          await this.structuredDataService.remapArticleRevisionIds(idMapping, deletedArticleIds);
        }
        if (typeof this.structuredDataService?.remapSeriesArticleIds === 'function') {
          await this.structuredDataService.remapSeriesArticleIds(idMapping, deletedArticleIds);
        }
        if (typeof this.structuredDataService?.remapReactionArticleIds === 'function') {
          await this.structuredDataService.remapReactionArticleIds(idMapping, deletedArticleIds);
        }
      },
      deleteArticleIds: async (articleIds: number[]) => {
        if (typeof this.structuredDataService?.deleteArticleRevisionsByArticleIds === 'function') {
          await this.structuredDataService.deleteArticleRevisionsByArticleIds(articleIds);
        }
        if (typeof this.structuredDataService?.deleteSeriesItemsByArticleIds === 'function') {
          await this.structuredDataService.deleteSeriesItemsByArticleIds(articleIds);
        }
        if (typeof this.structuredDataService?.deleteReactionsByArticleIds === 'function') {
          await this.structuredDataService.deleteReactionsByArticleIds(articleIds);
        }
      },
    };
  }

  async reorderArticleIds() {
    return await this.withIdLock(() =>
      reorderArticleIdsHelper(
        this.articleModel,
        (reason) => this.refreshStructuredArticles(reason),
        this.getRevisionMaintenanceHooks(),
      ),
    );
  }

  async fixNegativeIds() {
    return await this.withIdLock(() =>
      fixNegativeIdsHelper(
        this.articleModel,
        (reason) => this.refreshStructuredArticles(reason),
        this.getRevisionMaintenanceHooks(),
      ),
    );
  }

  async cleanupTempIds() {
    return await this.withIdLock(() =>
      cleanupTempIdsHelper(
        this.articleModel,
        (reason) => this.refreshStructuredArticles(reason),
        this.getRevisionMaintenanceHooks(),
      ),
    );
  }

  async cleanupDuplicatePathnames() {
    return await cleanupDuplicatePathnamesHelper(this.articleModel, (reason) =>
      this.refreshStructuredArticles(reason),
    );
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

      const categories = this.normalizeCategoryList(revision);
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
