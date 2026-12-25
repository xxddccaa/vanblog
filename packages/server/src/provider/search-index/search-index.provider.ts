import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { createHash } from 'node:crypto';
import path from 'path';
import { config } from 'src/config';
import { StructuredDataService } from 'src/storage/structured-data.service';
import type { SearchHybridRow } from 'src/storage/structured-data.search-chunks';
import {
  defaultSearchSetting,
  SEARCH_DEFAULT_DIMENSIONS,
  SEARCH_DEFAULT_LIMIT,
  SEARCH_MAX_LIMIT,
  SearchChunkStats,
  SearchMatchType,
  SearchMode,
  SearchReindexStatus,
  SearchResponsePayload,
  SearchResultItem,
  SearchSetting,
  SearchSourceType,
  SearchVisibility,
} from 'src/types/search.dto';
import { buildArticlePreview } from 'src/utils/articlePreview';
import { HTML_ARTICLE_PREVIEW_TEXT, normalizeContentFormat } from 'src/types/content-format';
import { stripFencedBlocksWithMarkdownIt } from 'src/utils/htmlPreviewMarkdown';
import { INACTIVE_PUBLIC_MASKER, type PublicMasker } from 'src/utils/publicMask';
import { normalizeStoredSearchSetting } from 'src/utils/searchSetting';
import { ArticleProvider } from '../article/article.provider';
import { CacheProvider } from '../cache/cache.provider';
import { DocumentProvider } from '../document/document.provider';
import { DraftProvider } from '../draft/draft.provider';
import { MindMapProvider } from '../mindmap/mindmap.provider';
import { MomentProvider } from '../moment/moment.provider';
import { PublicMaskProvider } from '../public-mask/public-mask.provider';
import { recordPublicMaskArtifact, writeFileAtomic } from '../public-mask/public-mask-artifacts';
import { SettingProvider } from '../setting/setting.provider';
import { buildChunkSnippet, buildSearchChunksForSource, extractMindMapText } from './search-chunker';
import {
  buildEmbeddingProfile,
  buildQueryVectorCacheKey,
  QUERY_VECTOR_CACHE_PREFIX,
  SearchEmbeddingService,
} from './search-embedding.service';
import { normalizeQueryForTsQuery } from './search-tokenizer';

interface SearchIndexItem {
  id: number;
  pathname?: string;
  title: string;
  category: string;
  categories?: string[];
  tags: string[];
  createdAt: string;
  updatedAt: string;
  preview: string;
  searchText: string;
}

export interface UnifiedSearchResult {
  type: SearchSourceType;
  id: number | string;
  pathname?: string;
  title: string;
  preview: string;
  category?: string;
  categories?: string[];
  tags?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface SearchExecutionOptions {
  value: string;
  mode?: SearchMode;
  limit?: number;
  type?: SearchSourceType;
  sourceTypes?: SearchSourceType[];
  rateLimitKey?: string;
}

const EMBEDDING_BACKFILL_BATCH_SIZE = 16;
const EMBEDDING_QUEUE_DEBOUNCE_MS = 1200;
const EMBEDDING_MAX_ROUNDS_PER_PASS = 500;
const EMBEDDING_CONTINUATION_DELAY_MS = 500;
export const EMBEDDING_BACKFILL_RETRY_DELAYS_MS = [30_000, 60_000, 120_000, 300_000] as const;
export const EMBEDDING_BACKFILL_MAX_RETRIES = 5;
export const PUBLIC_SEARCH_RESULT_CACHE_TTL_SECONDS = 60;
export const PUBLIC_QUERY_VECTOR_CACHE_TTL_SECONDS = 300;
export const PUBLIC_SEMANTIC_EMBED_WINDOW_SECONDS = 60;
export const PUBLIC_SEMANTIC_EMBED_CLIENT_LIMIT = 6;
export const PUBLIC_SEMANTIC_EMBED_GLOBAL_LIMIT = 30;
export const SEARCH_CHUNKER_RULES_VERSION = 'v2-html-sandbox-ast';
const SEARCH_CHUNKER_RULES_SETTING_KEY = 'searchChunkerRulesVersion';

@Injectable()
export class SearchIndexProvider implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SearchIndexProvider.name);
  private timer: NodeJS.Timeout | null = null;
  private backfillTimer: NodeJS.Timeout | null = null;
  private backfillRunning = false;
  private backfillRetryCount = 0;
  private destroyed = false;
  private activeRebuildPromise: Promise<SearchReindexStatus> | null = null;
  private rebuildVersion = 0;
  private readonly sourceSyncChains = new Map<string, Promise<void>>();

  private reindexState: SearchReindexStatus = {
    running: false,
    phase: 'idle',
    totalSources: 0,
    processedSources: 0,
    totalChunks: 0,
    publicChunks: 0,
    adminChunks: 0,
    embeddedChunks: 0,
    pendingChunks: 0,
    dimensions: SEARCH_DEFAULT_DIMENSIONS,
    pgvectorAvailable: false,
    semanticEnabled: false,
  };

  constructor(
    private readonly articleProvider: ArticleProvider,
    private readonly momentProvider: MomentProvider,
    private readonly draftProvider: DraftProvider,
    private readonly documentProvider: DocumentProvider,
    private readonly mindMapProvider: MindMapProvider,
    @Optional() private readonly publicMaskProvider?: PublicMaskProvider,
    @Optional() private readonly structuredDataService?: StructuredDataService,
    @Optional() private readonly settingProvider?: SettingProvider,
    @Optional() private readonly cacheProvider?: CacheProvider,
    @Optional() private readonly searchEmbeddingService?: SearchEmbeddingService,
  ) {}

  async onModuleInit() {
    if (!this.structuredDataService?.getSearchChunkStats) {
      return;
    }
    try {
      await this.syncAllSourcesIfEmpty('startup');
    } catch (error: any) {
      this.logger.warn(`Startup search chunk check skipped: ${error?.message || error}`);
    }
  }

  private hasChunkStorage(): boolean {
    return (
      typeof this.structuredDataService?.replaceSearchChunks === 'function' &&
      typeof this.structuredDataService?.searchHybridChunks === 'function'
    );
  }

  private clampLimit(limit?: number): number {
    const parsed = Number(limit);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      return SEARCH_DEFAULT_LIMIT;
    }
    return Math.min(SEARCH_MAX_LIMIT, Math.trunc(parsed));
  }

  private normalizeSearchMode(mode?: string): SearchMode {
    if (mode === 'keyword' || mode === 'hybrid' || mode === 'auto') {
      return mode;
    }
    return 'auto';
  }

  private buildEmbeddingProfile(setting: SearchSetting): string | null {
    return buildEmbeddingProfile(setting);
  }

  async invalidateRelatedArticlesCache(): Promise<void> {
    if (typeof (this.cacheProvider as any)?.delPattern !== 'function') {
      return;
    }
    await Promise.all([
      this.cacheProvider!.delPattern('public:article:related:*'),
      this.cacheProvider!.delPattern('public:article:fragments:*'),
      this.cacheProvider!.delPattern('search:public:result:*'),
    ]).catch((error: any) => {
      this.logger.warn(`Failed to invalidate search caches: ${error?.message || error}`);
    });
  }

  private async invalidatePublicSearchResultCache(): Promise<void> {
    if (typeof (this.cacheProvider as any)?.delPattern !== 'function') {
      return;
    }
    await this.cacheProvider!.delPattern('search:public:result:*').catch((error: any) => {
      this.logger.warn(`Failed to invalidate public search result cache: ${error?.message || error}`);
    });
  }

  private normalizeCacheQuery(text: string): string {
    return String(text || '')
      .trim()
      .replace(/\s+/g, ' ');
  }

  private isValidEmbeddingVector(vector: unknown): vector is number[] {
    return (
      Array.isArray(vector) &&
      vector.length > 0 &&
      vector.every((item) => typeof item === 'number' && Number.isFinite(item))
    );
  }

  private buildPublicQueryVectorCacheKey(normalizedQuery: string, setting: SearchSetting): string {
    return buildQueryVectorCacheKey(normalizedQuery, setting);
  }

  private buildPublicSearchResultCacheKey(params: {
    query: string;
    mode: SearchMode;
    limit: number;
    sourceTypes?: SearchSourceType[];
    embeddingProfile: string | null;
    maskVersion: string;
  }): string {
    const types = Array.isArray(params.sourceTypes) ? [...params.sourceTypes].sort().join(',') : '';
    const digest = createHash('sha256')
      .update(
        `${params.embeddingProfile || ''}\0${params.maskVersion}\0${params.mode}\0${params.limit}\0${types}\0${params.query}`,
      )
      .digest('hex')
      .slice(0, 32);
    return `search:public:result:${digest}`;
  }

  private async readCachedPublicSearchPayload(key: string): Promise<SearchResponsePayload | null> {
    if (!this.cacheProvider) {
      return null;
    }
    try {
      const cached = await this.cacheProvider.get(key);
      if (
        cached &&
        typeof cached === 'object' &&
        Array.isArray((cached as SearchResponsePayload).data) &&
        typeof (cached as SearchResponsePayload).total === 'number' &&
        ((cached as SearchResponsePayload).mode === 'hybrid' ||
          (cached as SearchResponsePayload).mode === 'keyword')
      ) {
        return cached as SearchResponsePayload;
      }
    } catch (error: any) {
      this.logger.warn(`Failed to read cached public search payload: ${error?.message || error}`);
    }
    return null;
  }

  private async readCachedQueryVector(key: string): Promise<number[] | null> {
    if (!this.cacheProvider) {
      return null;
    }
    try {
      const cached = await this.cacheProvider.get(key);
      if (this.isValidEmbeddingVector(cached)) {
        return cached;
      }
    } catch (error: any) {
      this.logger.warn(`Failed to read cached public query vector: ${error?.message || error}`);
    }
    return null;
  }

  private async writeCacheSafely(key: string, value: unknown, ttlSeconds: number): Promise<void> {
    if (!this.cacheProvider) {
      return;
    }
    try {
      await this.cacheProvider.set(key, value, ttlSeconds);
    } catch (error: any) {
      this.logger.warn(`Failed to write search cache entry (${key}): ${error?.message || error}`);
    }
  }

  private async consumePublicSemanticEmbedBudget(rateLimitKey?: string): Promise<boolean> {
    if (typeof this.cacheProvider?.incrementWithTtl !== 'function') {
      return true;
    }
    try {
      const normalizedIdentity = String(rateLimitKey || 'anonymous').trim() || 'anonymous';
      const clientDigest = createHash('sha256')
        .update(normalizedIdentity)
        .digest('hex')
        .slice(0, 32);
      const clientCount = await this.cacheProvider.incrementWithTtl(
        `search:public:embed:client:${clientDigest}`,
        PUBLIC_SEMANTIC_EMBED_WINDOW_SECONDS,
      );
      if (clientCount > PUBLIC_SEMANTIC_EMBED_CLIENT_LIMIT) {
        this.logger.warn(
          `Public semantic embedding per-client limit exceeded: count=${clientCount} limit=${PUBLIC_SEMANTIC_EMBED_CLIENT_LIMIT}`,
        );
        return false;
      }

      const globalCount = await this.cacheProvider.incrementWithTtl(
        'search:public:embed:global',
        PUBLIC_SEMANTIC_EMBED_WINDOW_SECONDS,
      );
      if (globalCount > PUBLIC_SEMANTIC_EMBED_GLOBAL_LIMIT) {
        this.logger.warn(
          `Public semantic embedding global limit exceeded: count=${globalCount} limit=${PUBLIC_SEMANTIC_EMBED_GLOBAL_LIMIT}`,
        );
        return false;
      }

      return true;
    } catch (error: any) {
      // Fail closed on semantic budget errors so external paid calls cannot bypass throttling.
      this.logger.warn(
        `Public semantic embedding budget check failed; degrading to keyword search: ${error?.message || error}`,
      );
      return false;
    }
  }

  private async runPerSourceExclusive(sourceKey: string, task: () => Promise<void>): Promise<void> {
    const previous = this.sourceSyncChains.get(sourceKey) || Promise.resolve();
    const current = previous
      .catch(() => undefined)
      .then(task)
      .finally(() => {
        if (this.sourceSyncChains.get(sourceKey) === current) {
          this.sourceSyncChains.delete(sourceKey);
        }
      });
    this.sourceSyncChains.set(sourceKey, current);
    await current;
  }

  private async getSearchSetting(): Promise<SearchSetting> {
    if (typeof this.settingProvider?.getSearchSetting === 'function') {
      try {
        return await this.settingProvider.getSearchSetting();
      } catch (error: any) {
        this.logger.warn(`Failed to read search setting: ${error?.message || error}`);
      }
    }
    if (typeof this.structuredDataService?.getSetting === 'function') {
      try {
        const record = await this.structuredDataService.getSetting('search');
        return normalizeStoredSearchSetting(record?.value);
      } catch {
        // Fall through to default setting.
      }
    }
    return { ...defaultSearchSetting };
  }

  private async getPublicMaskerState(): Promise<
    { ok: true; masker: PublicMasker } | { ok: false }
  > {
    if (!this.publicMaskProvider) {
      return { ok: true, masker: INACTIVE_PUBLIC_MASKER };
    }
    try {
      const masker = await this.publicMaskProvider.getMasker();
      return { ok: true, masker };
    } catch (error: any) {
      this.logger.warn(`PublicMask unavailable during search sync: ${error?.message || error}`);
      return { ok: false };
    }
  }

  private getArticleCategories(article: any): string[] {
    const source =
      Array.isArray(article?.categories) && article.categories.length
        ? article.categories
        : article?.category
          ? [article.category]
          : [];
    return Array.from(new Set(source.map((item: any) => String(item || '').trim()).filter(Boolean)));
  }

  private normalizeArticleResult(article: any): UnifiedSearchResult {
    const isHtml = normalizeContentFormat(article?.contentFormat) === 'html';
    return {
      type: 'article',
      id: article.id,
      pathname: article.pathname,
      title: article.title,
      preview: isHtml ? HTML_ARTICLE_PREVIEW_TEXT : buildArticlePreview(article.content || '', 280),
      category: article.category,
      categories: this.getArticleCategories(article),
      tags: article.tags || [],
      createdAt: new Date(article.createdAt).toISOString(),
      updatedAt: new Date(article.updatedAt || article.createdAt).toISOString(),
    };
  }

  private normalizeMomentResult(moment: any): UnifiedSearchResult {
    const preview = buildArticlePreview(moment.content || '', 200);
    return {
      type: 'moment',
      id: moment.id,
      title: preview.slice(0, 48) || `Moment ${moment.id}`,
      preview,
      createdAt: new Date(moment.createdAt).toISOString(),
      updatedAt: new Date(moment.updatedAt || moment.createdAt).toISOString(),
    };
  }

  private normalizeDraftResult(draft: any): UnifiedSearchResult {
    const isHtml = normalizeContentFormat(draft?.contentFormat) === 'html';
    return {
      type: 'draft',
      id: draft.id,
      title: draft.title,
      preview: isHtml ? HTML_ARTICLE_PREVIEW_TEXT : buildArticlePreview(draft.content || '', 240),
      category: draft.category,
      tags: draft.tags || [],
      createdAt: new Date(draft.createdAt).toISOString(),
      updatedAt: new Date(draft.updatedAt || draft.createdAt).toISOString(),
    };
  }

  private normalizeDocumentResult(document: any): UnifiedSearchResult {
    return {
      type: 'document',
      id: document.id,
      title: document.title,
      preview: buildArticlePreview(document.content || '', 240),
      category: document.type || 'document',
      createdAt: new Date(document.createdAt).toISOString(),
      updatedAt: new Date(document.updatedAt || document.createdAt).toISOString(),
    };
  }

  private normalizeMindMapResult(mindMap: any): UnifiedSearchResult {
    return {
      type: 'mindmap',
      id: mindMap._id || mindMap.id,
      title: mindMap.title,
      preview: buildArticlePreview(mindMap.description || mindMap.content || '', 220),
      createdAt: new Date(mindMap.createdAt).toISOString(),
      updatedAt: new Date(mindMap.updatedAt || mindMap.createdAt).toISOString(),
    };
  }

  private buildMomentTitle(content: string, id: number | string): string {
    const plain = buildArticlePreview(content || '', 48)
      .replace(/\s+/g, ' ')
      .trim();
    return plain || `Moment ${id}`;
  }

  private async getPrivateCategorySet(
    categoryNames?: string[],
    options: { failClosed?: boolean } = {},
  ): Promise<{ set: Set<string>; ok: boolean }> {
    const set = new Set<string>();
    if (!this.structuredDataService) {
      return { set, ok: !options.failClosed };
    }
    try {
      let categories: any[] = [];
      if (categoryNames && categoryNames.length > 0 && typeof this.structuredDataService.getCategoriesByNames === 'function') {
        categories = await this.structuredDataService.getCategoriesByNames(categoryNames);
      } else if (typeof this.structuredDataService.listCategories === 'function') {
        categories = await this.structuredDataService.listCategories();
      }
      for (const cat of categories || []) {
        if (cat?.private && cat?.name) {
          set.add(String(cat.name));
        }
      }
      return { set, ok: true };
    } catch (error: any) {
      this.logger.warn(`Failed to load category privacy state: ${error?.message || error}`);
      return { set, ok: false };
    }
  }

  private isArticlePubliclyIndexable(article: any, privateCategorySet: Set<string>): boolean {
    if (!article || article.deleted || article.hidden || article.private) {
      return false;
    }
    const categories = this.getArticleCategories(article);
    return !categories.some((name) => privateCategorySet.has(name));
  }

  private buildMaskedPublicArticleChunks(article: any, masker: PublicMasker) {
    const maskText = (value: unknown) => (masker.active ? masker.mask(String(value ?? '')) : String(value ?? ''));
    const isHtml = normalizeContentFormat(article?.contentFormat) === 'html';
    const rawContent = String(article?.content || '');
    const sanitizedMarkdown = isHtml
      ? ''
      : stripFencedBlocksWithMarkdownIt(rawContent, {
          onlyHtmlPreview: true,
          keepPreviewTitle: true,
        });
    const maskedContent =
      isHtml
        ? ''
        : masker.active && this.publicMaskProvider
          ? this.publicMaskProvider.maskCached(
              masker,
              `article:${article.id}:${article.updatedAt || article.createdAt || ''}:search-sanitized`,
              sanitizedMarkdown,
            )
          : maskText(sanitizedMarkdown);
    const categories = this.getArticleCategories(article).map((item) => maskText(item));
    const category = article?.category ? maskText(article.category) : categories[0] || null;
    const tags = Array.isArray(article?.tags)
      ? article.tags.map((item: any) => maskText(item)).filter(Boolean)
      : [];
    const rawPathname = article?.pathname ? String(article.pathname) : undefined;
    const pathname =
      rawPathname && !masker.hasHit(rawPathname)
        ? this.publicMaskProvider?.toPublicArticlePath
          ? this.publicMaskProvider.toPublicArticlePath(article, masker)
          : rawPathname
        : undefined;

    return buildSearchChunksForSource({
      visibility: 'public',
      sourceType: 'article',
      sourceId: String(article.id),
      pathname,
      title: maskText(article.title || ''),
      category,
      categories,
      tags,
      author: article?.author ? maskText(article.author) : null,
      content: isHtml ? '' : maskedContent,
      createdAt: article.createdAt,
      updatedAt: article.updatedAt || article.createdAt,
    });
  }

  private buildAdminArticleChunks(article: any) {
    const categories = this.getArticleCategories(article);
    const isHtml = normalizeContentFormat(article?.contentFormat) === 'html';
    return buildSearchChunksForSource({
      visibility: 'admin',
      sourceType: 'article',
      sourceId: String(article.id),
      pathname: article?.pathname ? String(article.pathname) : undefined,
      title: String(article.title || ''),
      category: article?.category || categories[0] || null,
      categories,
      tags: Array.isArray(article?.tags) ? article.tags : [],
      author: article?.author || null,
      content: isHtml ? '' : String(article?.content || ''),
      createdAt: article.createdAt,
      updatedAt: article.updatedAt || article.createdAt,
    });
  }

  private buildMomentChunks(visibility: SearchVisibility, moment: any, masker: PublicMasker) {
    const rawContent = String(moment?.content || '');
    const content =
      visibility === 'public' && masker.active
        ? this.publicMaskProvider
          ? this.publicMaskProvider.maskCached(
              masker,
              `moment:${moment.id}:${moment.updatedAt || moment.createdAt || ''}`,
              rawContent,
            )
          : masker.mask(rawContent)
        : rawContent;

    return buildSearchChunksForSource({
      visibility,
      sourceType: 'moment',
      sourceId: String(moment.id),
      pathname: null,
      title: this.buildMomentTitle(content, moment.id),
      category: null,
      categories: [],
      tags: [],
      author: null,
      content,
      createdAt: moment.createdAt,
      updatedAt: moment.updatedAt || moment.createdAt,
    });
  }

  private buildDraftChunks(draft: any) {
    const isHtml = normalizeContentFormat(draft?.contentFormat) === 'html';
    return buildSearchChunksForSource({
      visibility: 'admin',
      sourceType: 'draft',
      sourceId: String(draft.id),
      pathname: null,
      title: String(draft.title || ''),
      category: draft.category || null,
      categories: draft.category ? [draft.category] : [],
      tags: Array.isArray(draft.tags) ? draft.tags : [],
      author: draft.author || null,
      content: isHtml ? '' : String(draft.content || ''),
      createdAt: draft.createdAt,
      updatedAt: draft.updatedAt || draft.createdAt,
    });
  }

  private buildDocumentChunks(document: any) {
    return buildSearchChunksForSource({
      visibility: 'admin',
      sourceType: 'document',
      sourceId: String(document.id),
      pathname: null,
      title: String(document.title || ''),
      category: document.type || 'document',
      categories: document.type ? [document.type] : [],
      tags: [],
      author: document.author || null,
      content: String(document.content || ''),
      createdAt: document.createdAt,
      updatedAt: document.updatedAt || document.createdAt,
    });
  }

  private buildMindMapChunks(mindMap: any) {
    const id = String(mindMap._id || mindMap.id);
    const extracted = extractMindMapText(mindMap.description || '', mindMap.content || '');
    return buildSearchChunksForSource({
      visibility: 'admin',
      sourceType: 'mindmap',
      sourceId: id,
      pathname: null,
      title: String(mindMap.title || ''),
      category: null,
      categories: [],
      tags: [],
      author: mindMap.author || null,
      content: extracted,
      createdAt: mindMap.createdAt,
      updatedAt: mindMap.updatedAt || mindMap.createdAt,
    });
  }

  async generateSearchIndex(info?: string, delay?: number) {
    if (this.timer) {
      clearTimeout(this.timer);
    }

    this.timer = setTimeout(() => {
      void this.generateSearchIndexFn(info);
    }, delay || 30 * 1000);
  }

  async generateSearchIndexFn(info?: string) {
    this.logger.log(`${info || ''}Regenerating static search index`);

    const masker = this.publicMaskProvider
      ? await this.publicMaskProvider.getMasker()
      : INACTIVE_PUBLIC_MASKER;
    const mask = (value: unknown) => masker.mask(String(value ?? ''));
    const articles = await this.articleProvider.getPublicSearchIndexArticles();
    const searchIndex: SearchIndexItem[] = articles.map((article) => {
      // Mask before building the preview and lower-casing: a preview cut or a
      // case change must never leave part of a masked term behind.
      const isHtml = normalizeContentFormat(article?.contentFormat) === 'html';
      const sanitizedMarkdown = isHtml
        ? ''
        : stripFencedBlocksWithMarkdownIt(article.content || '', {
            onlyHtmlPreview: true,
            keepPreviewTitle: true,
          });
      const content = isHtml
        ? ''
        : masker.active
          ? this.publicMaskProvider.maskCached(
              masker,
              `article:${article.id}:${article.updatedAt || article.createdAt || ''}:search-sanitized`,
              sanitizedMarkdown,
            )
          : sanitizedMarkdown;
      const preview = isHtml ? HTML_ARTICLE_PREVIEW_TEXT : buildArticlePreview(content, 280);
      const title = masker.active ? mask(article.title) : article.title;
      const category = masker.active && article.category ? mask(article.category) : article.category;
      const tags = (article.tags || []).map((tag: string) => (masker.active ? mask(tag) : tag));
      const categories = this.getArticleCategories(article).map((item) =>
        masker.active ? mask(item) : item,
      );
      const rawPathname = article?.pathname ? String(article.pathname) : undefined;
      const pathname =
        rawPathname && !masker.hasHit(rawPathname)
          ? rawPathname
          : undefined;

      return {
        id: article.id,
        pathname,
        title,
        category,
        categories,
        tags,
        createdAt: new Date(article.createdAt).toISOString(),
        updatedAt: new Date(article.updatedAt || article.createdAt).toISOString(),
        preview,
        searchText: Array.from(new Set([title, ...categories, category, ...tags, preview].filter(Boolean)))
          .join(' ')
          .toLowerCase(),
      };
    });

    writeFileAtomic(path.join(config.staticPath, 'search-index.json'), JSON.stringify(searchIndex));
    recordPublicMaskArtifact(config.staticPath, 'searchIndex', masker.version);

    if (this.hasChunkStorage() && !this.activeRebuildPromise) {
      try {
        await this.syncAllSourcesIfEmpty(info || 'generateSearchIndex');
      } catch (error: any) {
        this.logger.warn(
          `PG search chunk sync during static index generation failed: ${error?.message || error}`,
        );
      }
    }
  }

  private async fetchSourceForSync(sourceType: SearchSourceType, sourceId: number | string): Promise<any | null> {
    try {
      if (sourceType === 'article') {
        const numericId = Number(sourceId);
        if (!Number.isFinite(numericId)) return null;
        return await this.articleProvider.getById(numericId, 'admin');
      }
      if (sourceType === 'moment') {
        const numericId = Number(sourceId);
        if (!Number.isFinite(numericId)) return null;
        return await this.momentProvider.getById(numericId, 'admin');
      }
      if (sourceType === 'draft') {
        const numericId = Number(sourceId);
        if (!Number.isFinite(numericId)) return null;
        return await this.draftProvider.getById(numericId);
      }
      if (sourceType === 'document') {
        const numericId = Number(sourceId);
        if (!Number.isFinite(numericId)) return null;
        return await this.documentProvider.getById(numericId);
      }
      if (sourceType === 'mindmap') {
        return await this.mindMapProvider.findById(String(sourceId), 'admin');
      }
    } catch {
      return null;
    }
    return null;
  }

  async syncSource(
    sourceType: SearchSourceType,
    sourceId: number | string,
    reason?: string,
  ): Promise<void> {
    if (!this.hasChunkStorage()) {
      return;
    }
    const idStr = String(sourceId);
    await this.runPerSourceExclusive(`${sourceType}:${idStr}`, async () => {
      const setting = await this.getSearchSetting();
      const embeddingProfile = this.buildEmbeddingProfile(setting);
      const item = await this.fetchSourceForSync(sourceType, sourceId);

      if (!item || (item as any).deleted) {
        await this.structuredDataService!.deleteSearchChunks(sourceType, idStr);
        return;
      }

      if (sourceType === 'article') {
        const adminChunks = this.buildAdminArticleChunks(item);
        await this.structuredDataService!.replaceSearchChunks(
          'admin',
          'article',
          idStr,
          adminChunks,
          embeddingProfile,
        );

        const categories = this.getArticleCategories(item);
        const categoryState = await this.getPrivateCategorySet(categories, { failClosed: true });
        if (categoryState.ok && this.isArticlePubliclyIndexable(item, categoryState.set)) {
          const maskerState = await this.getPublicMaskerState();
          if (maskerState.ok) {
            const publicChunks = this.buildMaskedPublicArticleChunks(item, maskerState.masker);
            await this.structuredDataService!.replaceSearchChunks(
              'public',
              'article',
              idStr,
              publicChunks,
              embeddingProfile,
            );
          } else {
            await this.structuredDataService!.deleteSearchChunks('article', idStr, 'public');
          }
        } else {
          await this.structuredDataService!.deleteSearchChunks('article', idStr, 'public');
        }
        await this.invalidateRelatedArticlesCache();
        this.scheduleEmbeddingBackfill(reason || `sync article ${idStr}`);
        return;
      }

      if (sourceType === 'moment') {
        const maskerState = await this.getPublicMaskerState();
        await this.structuredDataService!.replaceSearchChunks(
          'admin',
          'moment',
          idStr,
          this.buildMomentChunks('admin', item, INACTIVE_PUBLIC_MASKER),
          embeddingProfile,
        );
        if (maskerState.ok) {
          await this.structuredDataService!.replaceSearchChunks(
            'public',
            'moment',
            idStr,
            this.buildMomentChunks('public', item, maskerState.masker),
            embeddingProfile,
          );
        } else {
          await this.structuredDataService!.deleteSearchChunks('moment', idStr, 'public');
        }
        await this.invalidatePublicSearchResultCache();
        this.scheduleEmbeddingBackfill(reason || `sync moment ${idStr}`);
        return;
      }

      if (sourceType === 'draft') {
        await this.structuredDataService!.replaceSearchChunks(
          'admin',
          'draft',
          idStr,
          this.buildDraftChunks(item),
          embeddingProfile,
        );
        this.scheduleEmbeddingBackfill(reason || `sync draft ${idStr}`);
        return;
      }

      if (sourceType === 'document') {
        if ((item as any).isSearchResult === false || (item as any).type === 'library') {
          await this.structuredDataService!.deleteSearchChunks('document', idStr, 'admin');
        } else {
          await this.structuredDataService!.replaceSearchChunks(
            'admin',
            'document',
            idStr,
            this.buildDocumentChunks(item),
            embeddingProfile,
          );
          this.scheduleEmbeddingBackfill(reason || `sync document ${idStr}`);
        }
        return;
      }

      if (sourceType === 'mindmap') {
        await this.structuredDataService!.replaceSearchChunks(
          'admin',
          'mindmap',
          idStr,
          this.buildMindMapChunks(item),
          embeddingProfile,
        );
        this.scheduleEmbeddingBackfill(reason || `sync mindmap ${idStr}`);
      }
    });
  }

  async deleteSource(sourceType: SearchSourceType, sourceId: number | string): Promise<void> {
    if (typeof this.structuredDataService?.deleteSearchChunks !== 'function') {
      return;
    }
    const idStr = String(sourceId);
    await this.runPerSourceExclusive(`${sourceType}:${idStr}`, async () => {
      await this.structuredDataService!.deleteSearchChunks(sourceType, idStr);
    });
    if (sourceType === 'article') {
      await this.invalidateRelatedArticlesCache();
    } else if (sourceType === 'moment') {
      await this.invalidatePublicSearchResultCache();
    }
  }

  async syncPublicArticlesForMaskOrCategoryChange(reason = 'visibility-change'): Promise<void> {
    if (!this.hasChunkStorage()) {
      return;
    }
    try {
      const [setting, articles, momentsResult, categoryState, maskerState] = await Promise.all([
        this.getSearchSetting(),
        this.articleProvider.getAll('admin', true, false),
        this.momentProvider.getByOption({ page: 1, pageSize: -1 }, false),
        this.getPrivateCategorySet(undefined, { failClosed: true }),
        this.getPublicMaskerState(),
      ]);
      const embeddingProfile = this.buildEmbeddingProfile(setting);

      const publicArticleIds: string[] = [];
      for (const article of articles || []) {
        if (!article || article.deleted) continue;
        const idStr = String(article.id);
        await this.runPerSourceExclusive(`article:${idStr}`, async () => {
          // Sync admin chunks too when category renames change article metadata.
          await this.structuredDataService!.replaceSearchChunks(
            'admin',
            'article',
            idStr,
            this.buildAdminArticleChunks(article),
            embeddingProfile,
          );
          if (
            maskerState.ok &&
            categoryState.ok &&
            this.isArticlePubliclyIndexable(article, categoryState.set)
          ) {
            publicArticleIds.push(idStr);
            await this.structuredDataService!.replaceSearchChunks(
              'public',
              'article',
              idStr,
              this.buildMaskedPublicArticleChunks(article, maskerState.masker),
              embeddingProfile,
            );
          } else {
            await this.structuredDataService!.deleteSearchChunks('article', idStr, 'public');
          }
        });
      }
      await this.structuredDataService!.deleteStaleSearchChunkSources('public', 'article', publicArticleIds);

      const publicMomentIds: string[] = [];
      for (const moment of momentsResult?.moments || []) {
        if (!moment || (moment as any).deleted) continue;
        const idStr = String(moment.id);
        await this.runPerSourceExclusive(`moment:${idStr}`, async () => {
          if (maskerState.ok) {
            publicMomentIds.push(idStr);
            await this.structuredDataService!.replaceSearchChunks(
              'public',
              'moment',
              idStr,
              this.buildMomentChunks('public', moment, maskerState.masker),
              embeddingProfile,
            );
          } else {
            await this.structuredDataService!.deleteSearchChunks('moment', idStr, 'public');
          }
        });
      }
      await this.structuredDataService!.deleteStaleSearchChunkSources('public', 'moment', publicMomentIds);

      await this.invalidateRelatedArticlesCache();
      this.scheduleEmbeddingBackfill(reason);
    } catch (error: any) {
      this.logger.warn(`Failed to refresh public search chunks (${reason}): ${error?.message || error}`);
    }
  }

  async syncAllSourcesIfEmpty(reason = 'startup'): Promise<boolean> {
    if (!this.hasChunkStorage() || typeof this.structuredDataService?.getSearchChunkStats !== 'function') {
      return false;
    }
    const stats = await this.structuredDataService.getSearchChunkStats();
    const canTrackRulesVersion =
      typeof this.structuredDataService?.getSetting === 'function' &&
      typeof this.structuredDataService?.upsertSetting === 'function';
    let rulesOutdated = false;
    if (canTrackRulesVersion) {
      const record = await this.structuredDataService
        .getSetting(SEARCH_CHUNKER_RULES_SETTING_KEY)
        .catch(() => null);
      const currentVersion =
        typeof record?.value?.version === 'string' ? record.value.version : null;
      rulesOutdated = currentVersion !== SEARCH_CHUNKER_RULES_VERSION;
    }

    if (stats.totalChunks > 0 && !rulesOutdated) {
      const setting = await this.getSearchSetting();
      if (setting.semanticEnabled && stats.pgvectorAvailable && stats.pendingEmbeddingChunks > 0) {
        this.scheduleEmbeddingBackfill(reason);
      }
      return false;
    }
    const sourceReads = await Promise.allSettled([
      this.articleProvider.getAll('admin', true, false),
      this.momentProvider.getByOption({ page: 1, pageSize: -1 }, false),
      this.draftProvider.getAll(),
      this.documentProvider.getByOption({ page: 1, pageSize: -1 }),
      this.mindMapProvider.getAllForBackup(),
    ]);
    if (sourceReads.some((entry) => entry.status === 'rejected')) {
      this.logger.warn(
        `Skipping initial search chunk sync (${reason}) because a source read failed`,
      );
      return false;
    }
    const articles = sourceReads[0].status === 'fulfilled' ? sourceReads[0].value : [];
    const momentsRes =
      sourceReads[1].status === 'fulfilled' ? sourceReads[1].value : { moments: [] };
    const drafts = sourceReads[2].status === 'fulfilled' ? sourceReads[2].value : [];
    const documentsRes =
      sourceReads[3].status === 'fulfilled' ? sourceReads[3].value : { documents: [] };
    const mindMaps = sourceReads[4].status === 'fulfilled' ? sourceReads[4].value : [];
    const hasAnySource =
      (articles?.length || 0) > 0 ||
      (momentsRes?.moments?.length || 0) > 0 ||
      (drafts?.length || 0) > 0 ||
      (documentsRes?.documents?.length || 0) > 0 ||
      (mindMaps?.length || 0) > 0;
    if (!hasAnySource) {
      if (stats.totalChunks > 0 && rulesOutdated) {
        const status = await this.rebuildAll({ backfillEmbeddings: true });
        return status.phase === 'completed';
      }
      if (canTrackRulesVersion && rulesOutdated && stats.totalChunks === 0) {
        await this.structuredDataService
          .upsertSetting(SEARCH_CHUNKER_RULES_SETTING_KEY, { version: SEARCH_CHUNKER_RULES_VERSION })
          .catch(() => undefined);
      }
      return false;
    }
    const status = await this.rebuildAll({ backfillEmbeddings: true });
    return status.phase === 'completed';
  }

  async syncVectorDimensions(dimensions?: number): Promise<{
    pgvectorAvailable: boolean;
    dimensionsChanged: boolean;
    dimensions: number;
  }> {
    const setting = await this.getSearchSetting();
    const targetDimensions = dimensions || setting.dimensions || SEARCH_DEFAULT_DIMENSIONS;
    if (typeof this.structuredDataService?.syncSearchVectorDimensions !== 'function') {
      return {
        pgvectorAvailable: false,
        dimensionsChanged: false,
        dimensions: targetDimensions,
      };
    }
    const res = await this.structuredDataService.syncSearchVectorDimensions(targetDimensions);
    if (res?.dimensionsChanged) {
      await this.invalidateRelatedArticlesCache();
    }
    return res;
  }

  scheduleEmbeddingBackfill(
    reason = 'incremental',
    delayMs = EMBEDDING_QUEUE_DEBOUNCE_MS,
    preserveRetryCount = false,
  ): void {
    if (this.destroyed || !this.structuredDataService || !this.searchEmbeddingService) {
      return;
    }
    if (!preserveRetryCount) {
      this.backfillRetryCount = 0;
    }
    if (this.backfillTimer) {
      clearTimeout(this.backfillTimer);
    }
    this.backfillTimer = setTimeout(() => {
      this.backfillTimer = null;
      void this.runEmbeddingBackfillPass(reason);
    }, delayMs);
    if (typeof this.backfillTimer.unref === 'function') {
      this.backfillTimer.unref();
    }
  }

  private buildEmbeddingInputText(row: {
    title: string;
    heading: string | null;
    category: string | null;
    tags: string[];
    content_plain: string;
  }): string {
    return [
      row.title,
      row.heading || '',
      row.category || '',
      Array.isArray(row.tags) ? row.tags.join(' ') : '',
      row.content_plain || '',
    ]
      .filter(Boolean)
      .join('\n');
  }

  async invalidateEmbeddingsForModelChange(): Promise<void> {
    if (typeof this.structuredDataService?.invalidateSearchChunkEmbeddings === 'function') {
      await this.structuredDataService.invalidateSearchChunkEmbeddings();
    }
    if (typeof (this.cacheProvider as any)?.delPattern === 'function') {
      await this.cacheProvider!.delPattern(`${QUERY_VECTOR_CACHE_PREFIX}*`).catch((error: any) => {
        this.logger.warn(`Failed to invalidate public query vector cache: ${error?.message || error}`);
      });
    }
    await this.invalidateRelatedArticlesCache();
  }

  async runEmbeddingBackfillPass(
    reason = 'background',
    options: { trackReindexProgress?: boolean } = {},
  ): Promise<{ updated: number; remaining: number }> {
    if (
      this.backfillRunning ||
      !this.searchEmbeddingService ||
      typeof this.structuredDataService?.listPendingSearchEmbeddingChunks !== 'function' ||
      typeof this.structuredDataService?.updateSearchChunkEmbeddings !== 'function'
    ) {
      return { updated: 0, remaining: 0 };
    }

    const setting = await this.getSearchSetting();
    if (!setting.semanticEnabled || !setting.baseUrl || !setting.apiKey) {
      return { updated: 0, remaining: 0 };
    }

    const pgvectorAvailable = await this.structuredDataService.isPgvectorAvailable();
    if (!pgvectorAvailable) {
      return { updated: 0, remaining: 0 };
    }

    const embeddingProfile = this.buildEmbeddingProfile(setting) || undefined;
    this.backfillRunning = true;
    let totalUpdated = 0;
    let hadError = false;

    try {
      for (let round = 0; round < EMBEDDING_MAX_ROUNDS_PER_PASS; round++) {
        const pending = await this.structuredDataService.listPendingSearchEmbeddingChunks(
          EMBEDDING_BACKFILL_BATCH_SIZE,
        );
        if (!pending.length) {
          break;
        }

        const updates: Array<{
          id: number;
          contentHash: string;
          vector: number[] | string;
          profile?: string;
        }> = [];
        const hashToRow = new Map<string, (typeof pending)[number]>();
        const rowsByHash = new Map<string, Array<(typeof pending)[number]>>();

        for (const row of pending) {
          const list = rowsByHash.get(row.content_hash) || [];
          list.push(row);
          rowsByHash.set(row.content_hash, list);
          if (!hashToRow.has(row.content_hash)) {
            hashToRow.set(row.content_hash, row);
          }
        }

        const toEmbedHashes: string[] = [];
        const reusableVectors = new Map<string, number[] | string>();

        for (const [hash] of hashToRow.entries()) {
          if (typeof this.structuredDataService.findReusableSearchEmbeddingByHash === 'function') {
            const reusable = await this.structuredDataService.findReusableSearchEmbeddingByHash(
              hash,
              embeddingProfile,
            );
            if (reusable) {
              reusableVectors.set(hash, reusable);
              continue;
            }
          }
          toEmbedHashes.push(hash);
        }

        if (toEmbedHashes.length > 0) {
          const texts = toEmbedHashes.map((hash) => this.buildEmbeddingInputText(hashToRow.get(hash)!));
          const vectors = await this.searchEmbeddingService.embedTexts(texts, setting);
          toEmbedHashes.forEach((hash, idx) => {
            reusableVectors.set(hash, vectors[idx]);
          });
        }

        for (const [hash, rows] of rowsByHash.entries()) {
          const vec = reusableVectors.get(hash);
          if (!vec) continue;
          for (const row of rows) {
            updates.push({
              id: row.id,
              contentHash: row.content_hash,
              vector: vec,
              profile: embeddingProfile,
            });
          }
        }

        if (!updates.length) {
          break;
        }

        await this.structuredDataService.updateSearchChunkEmbeddings(updates);
        totalUpdated += updates.length;
        if (options.trackReindexProgress) {
          await this.refreshReindexSnapshotFromStats(setting);
        }

        if (pending.length < EMBEDDING_BACKFILL_BATCH_SIZE) {
          break;
        }
      }
    } catch (error: any) {
      hadError = true;
      this.logger.warn(`Embedding backfill (${reason}) paused due to error: ${error?.message || error}`);
    } finally {
      this.backfillRunning = false;
    }

    let stats: SearchChunkStats | null = null;
    if (typeof this.structuredDataService.getSearchChunkStats === 'function') {
      try {
        stats = await this.structuredDataService.getSearchChunkStats();
      } catch (error: any) {
        this.logger.warn(`Failed to read search chunk stats after backfill: ${error?.message || error}`);
      }
    }
    const remaining = stats?.pendingEmbeddingChunks ?? 0;

    if (totalUpdated > 0) {
      this.backfillRetryCount = 0;
      await this.invalidateRelatedArticlesCache();
    } else if (remaining === 0 && !hadError) {
      this.backfillRetryCount = 0;
    }

    if (remaining > 0 && totalUpdated > 0 && !options.trackReindexProgress) {
      this.scheduleEmbeddingBackfill(`${reason}-continue`, EMBEDDING_CONTINUATION_DELAY_MS);
    } else if (
      hadError &&
      totalUpdated === 0 &&
      remaining > 0 &&
      !options.trackReindexProgress &&
      !this.destroyed
    ) {
      if (this.backfillRetryCount < EMBEDDING_BACKFILL_MAX_RETRIES) {
        const delayMs =
          EMBEDDING_BACKFILL_RETRY_DELAYS_MS[
            Math.min(this.backfillRetryCount, EMBEDDING_BACKFILL_RETRY_DELAYS_MS.length - 1)
          ];
        this.backfillRetryCount += 1;
        this.logger.warn(
          `Scheduling embedding backfill retry ${this.backfillRetryCount}/${EMBEDDING_BACKFILL_MAX_RETRIES} (${reason}) in ${delayMs}ms`,
        );
        this.scheduleEmbeddingBackfill(
          `${reason}-retry-${this.backfillRetryCount}`,
          delayMs,
          true,
        );
      } else {
        this.logger.warn(
          `Embedding backfill (${reason}) exhausted ${EMBEDDING_BACKFILL_MAX_RETRIES} retries with ${remaining} pending chunks`,
        );
      }
    }

    return {
      updated: totalUpdated,
      remaining,
    };
  }

  private async refreshReindexSnapshotFromStats(setting?: SearchSetting) {
    const resolvedSetting = setting || (await this.getSearchSetting());
    let stats: SearchChunkStats = {
      pgvectorAvailable: false,
      vectorDimensions: resolvedSetting.dimensions || SEARCH_DEFAULT_DIMENSIONS,
      totalChunks: 0,
      publicChunks: 0,
      adminChunks: 0,
      embeddedChunks: 0,
      pendingEmbeddingChunks: 0,
    };
    if (typeof this.structuredDataService?.getSearchChunkStats === 'function') {
      try {
        stats = await this.structuredDataService.getSearchChunkStats();
      } catch (error: any) {
        this.logger.warn(`Failed to read search chunk stats: ${error?.message || error}`);
      }
    }
    this.reindexState = {
      ...this.reindexState,
      totalChunks: stats.totalChunks,
      publicChunks: stats.publicChunks,
      adminChunks: stats.adminChunks,
      embeddedChunks: stats.embeddedChunks,
      pendingChunks: stats.pendingEmbeddingChunks,
      dimensions: stats.vectorDimensions || resolvedSetting.dimensions || SEARCH_DEFAULT_DIMENSIONS,
      pgvectorAvailable: stats.pgvectorAvailable,
      semanticEnabled: Boolean(resolvedSetting.semanticEnabled),
    };
    return this.reindexState;
  }

  onModuleDestroy() {
    this.destroyed = true;
    this.backfillRetryCount = 0;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.backfillTimer) {
      clearTimeout(this.backfillTimer);
      this.backfillTimer = null;
    }
  }

  async rebuildAll(
    options: { backfillEmbeddings?: boolean; onlyMissingEmbeddings?: boolean; forceRestart?: boolean } = {},
  ): Promise<SearchReindexStatus> {
    if (this.activeRebuildPromise) {
      if (options.forceRestart) {
        const previousPromise = this.activeRebuildPromise;
        this.rebuildVersion += 1;
        await previousPromise.catch(() => undefined);
      } else {
        return this.activeRebuildPromise;
      }
    }

    const runVersion = ++this.rebuildVersion;
    const onlyMissing = Boolean(options.onlyMissingEmbeddings);
    this.reindexState = {
      ...this.reindexState,
      running: true,
      phase: onlyMissing ? 'embedding_backfill' : 'syncing_chunks',
      startedAt: new Date().toISOString(),
      finishedAt: undefined,
      lastError: undefined,
    };

    const runPromise = onlyMissing
      ? this.executeMissingEmbeddingsBackfill(runVersion)
      : this.executeRebuildAll(options, runVersion);

    this.activeRebuildPromise = runPromise.finally(() => {
      if (this.activeRebuildPromise === trackedPromise) {
        this.activeRebuildPromise = null;
      }
    });
    const trackedPromise = this.activeRebuildPromise;
    return trackedPromise;
  }

  startReindexInBackground(
    options: { backfillEmbeddings?: boolean; onlyMissingEmbeddings?: boolean } = {},
  ): SearchReindexStatus {
    if (!this.activeRebuildPromise) {
      void this.rebuildAll(options).catch((error: any) => {
        this.logger.error(`Background search reindex failed: ${error?.message || error}`);
      });
    }
    return { ...this.reindexState };
  }

  private async executeMissingEmbeddingsBackfill(runVersion: number): Promise<SearchReindexStatus> {
    const setting = await this.getSearchSetting();
    try {
      await this.refreshReindexSnapshotFromStats(setting);
      if (this.hasChunkStorage() && setting.semanticEnabled) {
        const dimResult = await this.syncVectorDimensions(setting.dimensions);
        this.reindexState.pgvectorAvailable = dimResult.pgvectorAvailable;
        this.reindexState.dimensions = dimResult.dimensions;
        if (dimResult.pgvectorAvailable) {
          this.reindexState.phase = 'embedding_backfill';
          let guard = 0;
          while (guard < 100 && runVersion === this.rebuildVersion) {
            const pass = await this.runEmbeddingBackfillPass('manual-backfill-missing', {
              trackReindexProgress: true,
            });
            guard += 1;
            if (pass.remaining <= 0 || pass.updated <= 0) {
              break;
            }
          }
          await this.refreshReindexSnapshotFromStats(setting);
        }
      }
      await this.invalidateRelatedArticlesCache();

      this.reindexState = {
        ...this.reindexState,
        running: false,
        phase: 'completed',
        finishedAt: new Date().toISOString(),
      };
      return { ...this.reindexState };
    } catch (error: any) {
      this.logger.error(`Search missing-embedding backfill failed: ${error?.message || error}`);
      await this.refreshReindexSnapshotFromStats(setting);
      this.reindexState = {
        ...this.reindexState,
        running: false,
        phase: 'failed',
        finishedAt: new Date().toISOString(),
        lastError: error?.message || 'Search embedding backfill failed',
      };
      return { ...this.reindexState };
    }
  }

  private async executeRebuildAll(
    options: { backfillEmbeddings?: boolean },
    runVersion: number,
  ): Promise<SearchReindexStatus> {
    const setting = await this.getSearchSetting();
    const embeddingProfile = this.buildEmbeddingProfile(setting);

    this.reindexState = {
      ...this.reindexState,
      running: true,
      phase: 'syncing_chunks',
      totalSources: 0,
      processedSources: 0,
      dimensions: setting.dimensions || SEARCH_DEFAULT_DIMENSIONS,
      semanticEnabled: Boolean(setting.semanticEnabled),
      lastError: undefined,
    };

    try {
      if (!this.hasChunkStorage()) {
        await this.generateSearchIndexFn('search rebuild');
        this.reindexState = {
          ...this.reindexState,
          running: false,
          phase: 'completed',
          finishedAt: new Date().toISOString(),
        };
        return { ...this.reindexState };
      }

      const dimResult = await this.syncVectorDimensions(setting.dimensions);
      this.reindexState.pgvectorAvailable = dimResult.pgvectorAvailable;
      this.reindexState.dimensions = dimResult.dimensions;

      const [articles, momentsRes, drafts, documentsRes, mindMaps, categoryState, maskerState] =
        await Promise.all([
          this.articleProvider.getAll('admin', true, false),
          this.momentProvider.getByOption({ page: 1, pageSize: -1 }, false),
          this.draftProvider.getAll(),
          this.documentProvider.getByOption({ page: 1, pageSize: -1 }),
          this.mindMapProvider.getAllForBackup(),
          this.getPrivateCategorySet(undefined, { failClosed: true }),
          this.getPublicMaskerState(),
        ]);

      const activeArticles = (articles || []).filter((item: any) => item && !item.deleted);
      const activeMoments = (momentsRes?.moments || []).filter((item: any) => item && !item.deleted);
      const activeDrafts = (drafts || []).filter((item: any) => item && !item.deleted);
      const activeDocuments = (documentsRes?.documents || []).filter(
        (item: any) =>
          item && !item.deleted && item.isSearchResult !== false && item.type !== 'library',
      );
      const activeMindMaps = (mindMaps || []).filter((item: any) => item && !item.deleted);

      this.reindexState.totalSources =
        activeArticles.length +
        activeMoments.length +
        activeDrafts.length +
        activeDocuments.length +
        activeMindMaps.length;

      const adminArticleIds: string[] = [];
      const publicArticleIds: string[] = [];
      for (const article of activeArticles) {
        const idStr = String(article.id);
        adminArticleIds.push(idStr);
        await this.structuredDataService!.replaceSearchChunks(
          'admin',
          'article',
          idStr,
          this.buildAdminArticleChunks(article),
          embeddingProfile,
        );
        if (
          maskerState.ok &&
          categoryState.ok &&
          this.isArticlePubliclyIndexable(article, categoryState.set)
        ) {
          publicArticleIds.push(idStr);
          await this.structuredDataService!.replaceSearchChunks(
            'public',
            'article',
            idStr,
            this.buildMaskedPublicArticleChunks(article, maskerState.masker),
            embeddingProfile,
          );
        } else {
          await this.structuredDataService!.deleteSearchChunks('article', idStr, 'public');
        }
        this.reindexState.processedSources += 1;
      }
      await this.structuredDataService!.deleteStaleSearchChunkSources('admin', 'article', adminArticleIds);
      await this.structuredDataService!.deleteStaleSearchChunkSources('public', 'article', publicArticleIds);

      const momentIds: string[] = [];
      const publicMomentIds: string[] = [];
      for (const moment of activeMoments) {
        const idStr = String(moment.id);
        momentIds.push(idStr);
        await this.structuredDataService!.replaceSearchChunks(
          'admin',
          'moment',
          idStr,
          this.buildMomentChunks('admin', moment, INACTIVE_PUBLIC_MASKER),
          embeddingProfile,
        );
        if (maskerState.ok) {
          publicMomentIds.push(idStr);
          await this.structuredDataService!.replaceSearchChunks(
            'public',
            'moment',
            idStr,
            this.buildMomentChunks('public', moment, maskerState.masker),
            embeddingProfile,
          );
        } else {
          await this.structuredDataService!.deleteSearchChunks('moment', idStr, 'public');
        }
        this.reindexState.processedSources += 1;
      }
      await this.structuredDataService!.deleteStaleSearchChunkSources('admin', 'moment', momentIds);
      await this.structuredDataService!.deleteStaleSearchChunkSources('public', 'moment', publicMomentIds);

      const draftIds: string[] = [];
      for (const draft of activeDrafts) {
        const idStr = String(draft.id);
        draftIds.push(idStr);
        await this.structuredDataService!.replaceSearchChunks(
          'admin',
          'draft',
          idStr,
          this.buildDraftChunks(draft),
          embeddingProfile,
        );
        this.reindexState.processedSources += 1;
      }
      await this.structuredDataService!.deleteStaleSearchChunkSources('admin', 'draft', draftIds);

      const documentIds: string[] = [];
      for (const document of activeDocuments) {
        const idStr = String(document.id);
        documentIds.push(idStr);
        await this.structuredDataService!.replaceSearchChunks(
          'admin',
          'document',
          idStr,
          this.buildDocumentChunks(document),
          embeddingProfile,
        );
        this.reindexState.processedSources += 1;
      }
      await this.structuredDataService!.deleteStaleSearchChunkSources('admin', 'document', documentIds);

      const mindMapIds: string[] = [];
      for (const mindMap of activeMindMaps) {
        const idStr = String(mindMap._id || mindMap.id);
        mindMapIds.push(idStr);
        await this.structuredDataService!.replaceSearchChunks(
          'admin',
          'mindmap',
          idStr,
          this.buildMindMapChunks(mindMap),
          embeddingProfile,
        );
        this.reindexState.processedSources += 1;
      }
      await this.structuredDataService!.deleteStaleSearchChunkSources('admin', 'mindmap', mindMapIds);

      await this.refreshReindexSnapshotFromStats(setting);

      if (typeof this.structuredDataService?.upsertSetting === 'function') {
        await this.structuredDataService
          .upsertSetting(SEARCH_CHUNKER_RULES_SETTING_KEY, { version: SEARCH_CHUNKER_RULES_VERSION })
          .catch(() => undefined);
      }

      const shouldBackfill = options.backfillEmbeddings !== false;
      if (shouldBackfill && setting.semanticEnabled && dimResult.pgvectorAvailable) {
        this.reindexState.phase = 'embedding_backfill';
        let guard = 0;
        while (guard < 100 && runVersion === this.rebuildVersion) {
          const pass = await this.runEmbeddingBackfillPass('rebuildAll', {
            trackReindexProgress: true,
          });
          guard += 1;
          if (pass.remaining <= 0 || pass.updated <= 0) {
            break;
          }
        }
        await this.refreshReindexSnapshotFromStats(setting);
      }

      await this.invalidateRelatedArticlesCache();

      this.reindexState = {
        ...this.reindexState,
        running: false,
        phase: 'completed',
        finishedAt: new Date().toISOString(),
      };
      return { ...this.reindexState };
    } catch (error: any) {
      this.logger.error(`Search rebuild failed: ${error?.message || error}`);
      await this.refreshReindexSnapshotFromStats(setting);
      this.reindexState = {
        ...this.reindexState,
        running: false,
        phase: 'failed',
        finishedAt: new Date().toISOString(),
        lastError: error?.message || 'Search rebuild failed',
      };
      return { ...this.reindexState };
    }
  }

  async getStatus(): Promise<SearchReindexStatus & { stats: SearchChunkStats; reindex: SearchReindexStatus }> {
    const setting = await this.getSearchSetting();
    const reindex = { ...(await this.refreshReindexSnapshotFromStats(setting)) };
    return {
      ...reindex,
      stats: {
        pgvectorAvailable: reindex.pgvectorAvailable,
        vectorDimensions: reindex.dimensions,
        totalChunks: reindex.totalChunks,
        publicChunks: reindex.publicChunks,
        adminChunks: reindex.adminChunks,
        embeddedChunks: reindex.embeddedChunks,
        pendingEmbeddingChunks: reindex.pendingChunks,
      },
      reindex,
    };
  }

  getReindexStatus(): SearchReindexStatus {
    return { ...this.reindexState };
  }

  private resolveMatchType(row: SearchHybridRow): SearchMatchType {
    const hasKw = row.kw_rank !== null && row.kw_rank !== undefined;
    const hasSem = row.sem_rank !== null && row.sem_rank !== undefined;
    if (hasKw && hasSem) return 'hybrid';
    if (hasSem) return 'semantic';
    return 'keyword';
  }

  private mapHybridRowToResult(row: SearchHybridRow, rawQuery: string): SearchResultItem {
    const numericId = /^\d+$/.test(String(row.source_id)) ? Number(row.source_id) : row.source_id;
    const { snippet, snippetSegments } = buildChunkSnippet(row.content_plain || '', rawQuery);
    const createdAt = new Date(row.source_created_at).toISOString();
    const updatedAt = new Date(row.source_updated_at || row.source_created_at).toISOString();

    return {
      id: numericId,
      type: row.source_type,
      pathname: row.pathname || undefined,
      title: row.title,
      category: row.category || undefined,
      categories: Array.isArray(row.categories) ? row.categories : [],
      tags: Array.isArray(row.tags) ? row.tags : [],
      createdAt,
      updatedAt,
      preview: snippet,
      snippet,
      snippetSegments,
      heading: row.heading || undefined,
      headingAnchor: row.heading_anchor || undefined,
      matchType: this.resolveMatchType(row),
      score: Number(row.rrf_score || 0),
    };
  }

  private mapUnifiedToSearchResultItem(item: UnifiedSearchResult, rawQuery: string): SearchResultItem {
    const { snippet, snippetSegments } = buildChunkSnippet(item.preview || item.title || '', rawQuery);
    return {
      id: item.id,
      type: item.type,
      pathname: item.pathname,
      title: item.title,
      category: item.category,
      categories: item.categories || [],
      tags: item.tags || [],
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
      preview: snippet || item.preview,
      snippet,
      snippetSegments,
      matchType: 'keyword',
      score: 0,
    };
  }

  private async executeHybridSearch(
    visibility: SearchVisibility,
    options: SearchExecutionOptions,
  ): Promise<SearchResponsePayload> {
    const rawQuery = String(options.value || '').trim();
    const limit = this.clampLimit(options.limit);
    const requestedMode = this.normalizeSearchMode(options.mode);
    const setting = await this.getSearchSetting();
    const semanticConfigured = Boolean(
      setting.semanticEnabled && setting.baseUrl && setting.apiKey && this.searchEmbeddingService,
    );

    const masker =
      visibility === 'public' && this.publicMaskProvider
        ? await this.publicMaskProvider.getMasker()
        : INACTIVE_PUBLIC_MASKER;

    if (!rawQuery || (visibility === 'public' && masker.active && masker.hasHit(rawQuery))) {
      const pgvectorAvailable =
        typeof this.structuredDataService?.isPgvectorAvailable === 'function'
          ? await this.structuredDataService.isPgvectorAvailable()
          : false;
      return {
        total: 0,
        data: [],
        mode: requestedMode !== 'keyword' && semanticConfigured && pgvectorAvailable ? 'hybrid' : 'keyword',
        semanticEnabled: Boolean(setting.semanticEnabled),
        pgvectorAvailable,
      };
    }

    if (!this.hasChunkStorage()) {
      const allowedTypes = options.type
        ? new Set<SearchSourceType>([options.type])
        : Array.isArray(options.sourceTypes) && options.sourceTypes.length > 0
          ? new Set<SearchSourceType>(options.sourceTypes)
          : undefined;
      const legacy = await this.searchContent(rawQuery, limit, visibility, allowedTypes);
      const items = legacy.slice(0, limit).map((item) => {
        const mapped = this.mapUnifiedToSearchResultItem(item, rawQuery);
        if (visibility === 'public' && masker.active) {
          mapped.title = masker.mask(mapped.title);
          mapped.snippet = masker.mask(mapped.snippet);
          mapped.preview = masker.mask(mapped.preview || '');
          mapped.snippetSegments = buildChunkSnippet(mapped.snippet, rawQuery).snippetSegments;
        }
        return mapped;
      });
      return {
        total: items.length,
        data: items,
        mode: 'keyword',
        semanticEnabled: Boolean(setting.semanticEnabled),
        pgvectorAvailable: false,
      };
    }

    const pgvectorAvailable = await this.structuredDataService!.isPgvectorAvailable();
    const shouldAttemptSemantic =
      requestedMode !== 'keyword' && semanticConfigured && pgvectorAvailable;

    const normalizedQuery = this.normalizeCacheQuery(rawQuery);
    const embeddingProfile = this.buildEmbeddingProfile(setting);
    const resolvedSourceTypes = options.type
      ? [options.type]
      : Array.isArray(options.sourceTypes) && options.sourceTypes.length > 0
        ? options.sourceTypes
        : visibility === 'public'
          ? (['article', 'moment'] as SearchSourceType[])
          : undefined;

    let publicResultCacheKey: string | null = null;
    if (visibility === 'public' && shouldAttemptSemantic && this.cacheProvider) {
      publicResultCacheKey = this.buildPublicSearchResultCacheKey({
        query: normalizedQuery,
        mode: requestedMode,
        limit,
        sourceTypes: resolvedSourceTypes,
        embeddingProfile,
        maskVersion: masker.active ? String(masker.version || 'active') : 'nomask',
      });
      const cachedPayload = await this.readCachedPublicSearchPayload(publicResultCacheKey);
      if (cachedPayload) {
        return cachedPayload;
      }
    }

    let queryVector: number[] | null = null;
    let degraded = false;

    if (shouldAttemptSemantic) {
      const qvecCacheKey =
        visibility === 'public' && this.cacheProvider
          ? this.buildPublicQueryVectorCacheKey(normalizedQuery, setting)
          : null;

      if (qvecCacheKey) {
        queryVector = await this.readCachedQueryVector(qvecCacheKey);
      }

      if (!queryVector) {
        const allowExternalEmbed =
          visibility !== 'public' ||
          (await this.consumePublicSemanticEmbedBudget(options.rateLimitKey));
        if (!allowExternalEmbed) {
          degraded = true;
        } else {
          try {
            // Skip internal cache I/O when public search already checked and writes the shared key with its shorter TTL.
            const queryResult = await this.searchEmbeddingService!.embedQuery(
              rawQuery,
              setting,
              qvecCacheKey ? { useCache: false } : undefined,
            );
            queryVector = queryResult?.vector ?? null;
            degraded = Boolean(queryResult?.degraded);
          } catch (error: any) {
            this.logger.warn(
              `Query embedding failed unexpectedly; degrading to keyword search: ${error?.message || error}`,
            );
            queryVector = null;
            degraded = true;
          }

          if (qvecCacheKey && !degraded && this.isValidEmbeddingVector(queryVector)) {
            await this.writeCacheSafely(
              qvecCacheKey,
              queryVector,
              PUBLIC_QUERY_VECTOR_CACHE_TTL_SECONDS,
            );
          }
        }
      }
    }

    const effectiveMode: 'keyword' | 'hybrid' =
      shouldAttemptSemantic && Array.isArray(queryVector) && queryVector.length > 0
        ? 'hybrid'
        : 'keyword';

    const tsQueryInput = normalizeQueryForTsQuery(rawQuery);
    const searchOptions = {
      visibility,
      rawQuery,
      tsQueryInput,
      queryVector,
      dimensions: setting.dimensions,
      embeddingProfile,
      sourceTypes: resolvedSourceTypes,
      limit,
    };

    let rows: SearchHybridRow[] = [];
    try {
      rows = await this.structuredDataService!.searchHybridChunks(searchOptions);
    } catch (error: any) {
      if (queryVector) {
        this.logger.warn(
          `Hybrid vector search failed (${error?.message || error}); retrying keyword-only fallback`,
        );
        degraded = true;
        rows = await this.structuredDataService!.searchHybridChunks({
          ...searchOptions,
          queryVector: null,
        });
      } else {
        throw error;
      }
    }

    const activeEffectiveMode: 'keyword' | 'hybrid' =
      degraded && queryVector ? 'keyword' : effectiveMode;

    const data = rows.map((row) => {
      const result = this.mapHybridRowToResult(row, rawQuery);
      if (visibility === 'public' && masker.active) {
        result.title = masker.mask(result.title);
        if (result.category) {
          result.category = masker.mask(result.category);
        }
        if (Array.isArray(result.categories)) {
          result.categories = result.categories.map((cat) => masker.mask(cat));
        }
        if (Array.isArray(result.tags)) {
          result.tags = result.tags.map((tag) => masker.mask(tag));
        }
        if (result.heading) {
          result.heading = masker.mask(result.heading);
        }
        const maskedPlain = masker.mask(row.content_plain || '');
        const maskedSnippet = buildChunkSnippet(maskedPlain, rawQuery);
        result.snippet = maskedSnippet.snippet;
        result.preview = maskedSnippet.snippet;
        result.snippetSegments = maskedSnippet.snippetSegments;
      }
      return result;
    });
    const responsePayload: SearchResponsePayload = {
      total: data.length,
      data,
      mode: activeEffectiveMode,
      semanticEnabled: Boolean(setting.semanticEnabled),
      pgvectorAvailable,
      ...(degraded ? { degraded: true } : {}),
    };

    if (publicResultCacheKey && !degraded) {
      await this.writeCacheSafely(
        publicResultCacheKey,
        responsePayload,
        PUBLIC_SEARCH_RESULT_CACHE_TTL_SECONDS,
      );
    }

    return responsePayload;
  }

  async searchPublic(options: SearchExecutionOptions): Promise<SearchResponsePayload> {
    return await this.executeHybridSearch('public', options);
  }

  async searchAdmin(options: SearchExecutionOptions): Promise<SearchResponsePayload> {
    return await this.executeHybridSearch('admin', options);
  }

  async searchContent(
    keyword: string,
    limit = 20,
    scope: 'public' | 'admin' = 'public',
    allowedTypes?: ReadonlySet<SearchSourceType>,
  ) {
    if (!keyword?.trim()) {
      return [];
    }

    const canSearchType = (type: SearchSourceType) => !allowedTypes || allowedTypes.has(type);

    const [articles, moments, drafts, documents, mindMaps] = await Promise.all([
      canSearchType('article')
        ? this.articleProvider.searchByString(keyword, scope === 'admin')
        : Promise.resolve([]),
      canSearchType('moment') ? this.momentProvider.searchByString(keyword) : Promise.resolve([]),
      scope === 'admin' && canSearchType('draft')
        ? this.draftProvider.searchByString(keyword)
        : Promise.resolve([]),
      scope === 'admin' && canSearchType('document')
        ? this.documentProvider.searchByString(keyword)
        : Promise.resolve([]),
      scope === 'admin' && canSearchType('mindmap')
        ? this.mindMapProvider.searchByString(keyword)
        : Promise.resolve([]),
    ]);

    return [
      ...articles.slice(0, limit).map((article) => this.normalizeArticleResult(article)),
      ...moments.slice(0, limit).map((moment) => this.normalizeMomentResult(moment)),
      ...drafts.slice(0, limit).map((draft) => this.normalizeDraftResult(draft)),
      ...documents
        .filter((document: any) => document?.isSearchResult !== false)
        .slice(0, limit)
        .map((document) => this.normalizeDocumentResult(document)),
      ...mindMaps.slice(0, limit).map((mindMap) => this.normalizeMindMapResult(mindMap)),
    ]
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
      .slice(0, limit);
  }
}
