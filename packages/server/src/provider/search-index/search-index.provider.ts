import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import path from 'path';
import { config } from 'src/config';
import type { SearchHybridRow } from 'src/storage/structured-data.search-chunks';
import { StructuredDataService } from 'src/storage/structured-data.service';
import {
  defaultSearchSetting,
  SEARCH_DEFAULT_DIMENSIONS,
  SearchChunkStats,
  SearchMode,
  SearchReindexStatus,
  SearchResponsePayload,
  SearchSetting,
  SearchSourceType,
  SearchVisibility,
} from 'src/types/search.dto';
import { INACTIVE_PUBLIC_MASKER, type PublicMasker } from 'src/utils/publicMask';
import { normalizeStoredSearchSetting } from 'src/utils/searchSetting';
import { ArticleProvider } from '../article/article.provider';
import { CacheProvider } from '../cache/cache.provider';
import { DocumentProvider } from '../document/document.provider';
import { DraftProvider } from '../draft/draft.provider';
import { MindMapProvider } from '../mindmap/mindmap.provider';
import { MomentProvider } from '../moment/moment.provider';
import { recordPublicMaskArtifact, writeFileAtomic } from '../public-mask/public-mask-artifacts';
import { PublicMaskProvider } from '../public-mask/public-mask.provider';
import { SettingProvider } from '../setting/setting.provider';
import {
  buildEmbeddingProfile,
  buildQueryVectorCacheKey,
  QUERY_VECTOR_CACHE_PREFIX,
  SearchEmbeddingService,
} from './search-embedding.service';
import {
  EMBEDDING_BACKFILL_BATCH_SIZE,
  EMBEDDING_BACKFILL_MAX_RETRIES,
  EMBEDDING_BACKFILL_RETRY_DELAYS_MS,
  EMBEDDING_CONTINUATION_DELAY_MS,
  EMBEDDING_MAX_ROUNDS_PER_PASS,
  EMBEDDING_QUEUE_DEBOUNCE_MS,
  assembleEmbeddingChunkUpdates,
  buildEmbeddingInputText,
  buildReindexSnapshotFromStats,
  buildSearchStatusPayload,
  decideNextBackfillAction,
  groupPendingChunksByContentHash,
} from './search-index-backfill.helper';
import {
  UnifiedSearchResult,
  buildAdminArticleChunks,
  buildDocumentChunks,
  buildDraftChunks,
  buildMaskedPublicArticleChunks,
  buildMindMapChunks,
  buildMomentChunks,
  buildStaticSearchIndexItems,
  filterActiveSearchSources,
  getSearchArticleCategories,
  isArticlePubliclyIndexable,
  mergeLegacySearchResults,
} from './search-index-chunks.helper';
import {
  PUBLIC_QUERY_VECTOR_CACHE_TTL_SECONDS,
  PUBLIC_SEARCH_RESULT_CACHE_TTL_SECONDS,
  PUBLIC_SEMANTIC_EMBED_CLIENT_LIMIT,
  PUBLIC_SEMANTIC_EMBED_GLOBAL_LIMIT,
  PUBLIC_SEMANTIC_EMBED_WINDOW_SECONDS,
  SEARCH_CHUNKER_RULES_SETTING_KEY,
  SEARCH_CHUNKER_RULES_VERSION,
  buildPublicSearchResultCacheKey,
  buildSemanticEmbedClientCacheKey,
  clampSearchLimit,
  createInitialReindexState,
  isValidCachedSearchPayload,
  isValidEmbeddingVector,
  mapHybridRowToSearchResult,
  mapUnifiedToSearchResultItem,
  maskPublicHybridSearchResult,
  maskPublicLegacySearchResult,
  normalizeCacheQuery,
  normalizeSearchMode,
  resolveSearchSourceTypes,
} from './search-index-scoring.helper';
import { normalizeQueryForTsQuery } from './search-tokenizer';

export type { UnifiedSearchResult };
export {
  EMBEDDING_BACKFILL_MAX_RETRIES,
  EMBEDDING_BACKFILL_RETRY_DELAYS_MS,
  PUBLIC_QUERY_VECTOR_CACHE_TTL_SECONDS,
  PUBLIC_SEARCH_RESULT_CACHE_TTL_SECONDS,
  PUBLIC_SEMANTIC_EMBED_CLIENT_LIMIT,
  PUBLIC_SEMANTIC_EMBED_GLOBAL_LIMIT,
  PUBLIC_SEMANTIC_EMBED_WINDOW_SECONDS,
  SEARCH_CHUNKER_RULES_VERSION,
};

export interface SearchExecutionOptions {
  value: string;
  mode?: SearchMode;
  limit?: number;
  type?: SearchSourceType;
  sourceTypes?: SearchSourceType[];
  rateLimitKey?: string;
}

@Injectable()
export class SearchIndexProvider implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SearchIndexProvider.name);
  private timer: NodeJS.Timeout | null = null;
  private backfillTimer: NodeJS.Timeout | null = null;
  private backfillRunning = false;
  private backfillRetryCount = 0;
  private destroyed = false;
  private activeRebuildPromise: Promise<SearchReindexStatus> | null = null;
  private activeRebuildMutatedSources: Set<string> | null = null;
  private rebuildVersion = 0;
  private readonly sourceSyncChains = new Map<string, Promise<void>>();
  private reindexState: SearchReindexStatus = createInitialReindexState();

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

  private buildEmbeddingProfile(setting: SearchSetting): string | null {
    return buildEmbeddingProfile(setting);
  }

  private getMaskCachedCallback() {
    if (!this.publicMaskProvider) {
      return undefined;
    }
    return (masker: PublicMasker, key: string, text: string) =>
      this.publicMaskProvider!.maskCached(masker, key, text);
  }

  private getToPublicArticlePathCallback() {
    if (!this.publicMaskProvider?.toPublicArticlePath) {
      return undefined;
    }
    return (article: Record<string, unknown>, masker: PublicMasker) =>
      this.publicMaskProvider!.toPublicArticlePath(article, masker);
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

  private async readCachedPublicSearchPayload(key: string): Promise<SearchResponsePayload | null> {
    if (!this.cacheProvider) {
      return null;
    }
    try {
      const cached = await this.cacheProvider.get(key);
      return isValidCachedSearchPayload(cached) ? cached : null;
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
      if (isValidEmbeddingVector(cached)) {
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
      const clientCount = await this.cacheProvider.incrementWithTtl(
        buildSemanticEmbedClientCacheKey(rateLimitKey),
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

  private markSourceMutated(sourceKey: string): void {
    // Track concurrent mutations synchronously before awaiting locks so rebuild snapshots never overwrite or prune them.
    this.activeRebuildMutatedSources?.add(sourceKey);
  }

  private mergeMutatedSourceIds(
    baseIds: string[],
    mutatedSources: ReadonlySet<string>,
    sourceType: SearchSourceType,
  ): string[] {
    const prefix = `${sourceType}:`;
    const merged = new Set(baseIds);
    for (const key of mutatedSources) {
      if (key.startsWith(prefix)) {
        merged.add(key.slice(prefix.length));
      }
    }
    return Array.from(merged);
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
      if (
        categoryNames &&
        categoryNames.length > 0 &&
        typeof this.structuredDataService.getCategoriesByNames === 'function'
      ) {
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
    const articles = await this.articleProvider.getPublicSearchIndexArticles();
    const searchIndex = buildStaticSearchIndexItems(
      articles,
      masker,
      this.getMaskCachedCallback(),
    );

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

  private async fetchSourceForSync(
    sourceType: SearchSourceType,
    sourceId: number | string,
  ): Promise<any | null> {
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
    const sourceKey = `${sourceType}:${idStr}`;
    this.markSourceMutated(sourceKey);
    await this.runPerSourceExclusive(sourceKey, async () => {
      const setting = await this.getSearchSetting();
      const embeddingProfile = this.buildEmbeddingProfile(setting);
      const item = await this.fetchSourceForSync(sourceType, sourceId);

      if (!item || (item as any).deleted) {
        await this.structuredDataService!.deleteSearchChunks(sourceType, idStr);
        return;
      }

      if (sourceType === 'article') {
        await this.structuredDataService!.replaceSearchChunks(
          'admin',
          'article',
          idStr,
          buildAdminArticleChunks(item),
          embeddingProfile,
        );

        const categories = getSearchArticleCategories(item);
        const categoryState = await this.getPrivateCategorySet(categories, { failClosed: true });
        if (categoryState.ok && isArticlePubliclyIndexable(item, categoryState.set)) {
          const maskerState = await this.getPublicMaskerState();
          if (maskerState.ok) {
            await this.structuredDataService!.replaceSearchChunks(
              'public',
              'article',
              idStr,
              buildMaskedPublicArticleChunks(
                item,
                maskerState.masker,
                this.getMaskCachedCallback(),
                this.getToPublicArticlePathCallback(),
              ),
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
          buildMomentChunks('admin', item, INACTIVE_PUBLIC_MASKER, this.getMaskCachedCallback()),
          embeddingProfile,
        );
        if (maskerState.ok) {
          await this.structuredDataService!.replaceSearchChunks(
            'public',
            'moment',
            idStr,
            buildMomentChunks('public', item, maskerState.masker, this.getMaskCachedCallback()),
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
          buildDraftChunks(item),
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
            buildDocumentChunks(item),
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
          buildMindMapChunks(item),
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
    const sourceKey = `${sourceType}:${idStr}`;
    this.markSourceMutated(sourceKey);
    await this.runPerSourceExclusive(sourceKey, async () => {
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
        this.markSourceMutated(`article:${idStr}`);
        await this.runPerSourceExclusive(`article:${idStr}`, async () => {
          // Sync admin chunks too when category renames change article metadata.
          await this.structuredDataService!.replaceSearchChunks(
            'admin',
            'article',
            idStr,
            buildAdminArticleChunks(article),
            embeddingProfile,
          );
          if (
            maskerState.ok &&
            categoryState.ok &&
            isArticlePubliclyIndexable(article, categoryState.set)
          ) {
            publicArticleIds.push(idStr);
            await this.structuredDataService!.replaceSearchChunks(
              'public',
              'article',
              idStr,
              buildMaskedPublicArticleChunks(
                article,
                maskerState.masker,
                this.getMaskCachedCallback(),
                this.getToPublicArticlePathCallback(),
              ),
              embeddingProfile,
            );
          } else {
            await this.structuredDataService!.deleteSearchChunks('article', idStr, 'public');
          }
        });
      }
      await this.structuredDataService!.deleteStaleSearchChunkSources(
        'public',
        'article',
        publicArticleIds,
      );

      const publicMomentIds: string[] = [];
      for (const moment of momentsResult?.moments || []) {
        if (!moment || (moment as any).deleted) continue;
        const idStr = String(moment.id);
        this.markSourceMutated(`moment:${idStr}`);
        await this.runPerSourceExclusive(`moment:${idStr}`, async () => {
          if (maskerState.ok) {
            publicMomentIds.push(idStr);
            await this.structuredDataService!.replaceSearchChunks(
              'public',
              'moment',
              idStr,
              buildMomentChunks('public', moment, maskerState.masker, this.getMaskCachedCallback()),
              embeddingProfile,
            );
          } else {
            await this.structuredDataService!.deleteSearchChunks('moment', idStr, 'public');
          }
        });
      }
      await this.structuredDataService!.deleteStaleSearchChunkSources(
        'public',
        'moment',
        publicMomentIds,
      );

      await this.invalidateRelatedArticlesCache();
      this.scheduleEmbeddingBackfill(reason);
    } catch (error: any) {
      this.logger.warn(
        `Failed to refresh public search chunks (${reason}): ${error?.message || error}`,
      );
    }
  }

  async syncAllSourcesIfEmpty(reason = 'startup'): Promise<boolean> {
    if (
      !this.hasChunkStorage() ||
      typeof this.structuredDataService?.getSearchChunkStats !== 'function'
    ) {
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

        const { hashToRow, rowsByHash } = groupPendingChunksByContentHash(pending);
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
          const texts = toEmbedHashes.map((hash) => buildEmbeddingInputText(hashToRow.get(hash)!));
          const vectors = await this.searchEmbeddingService.embedTexts(texts, setting);
          toEmbedHashes.forEach((hash, idx) => {
            reusableVectors.set(hash, vectors[idx]);
          });
        }

        const updates = assembleEmbeddingChunkUpdates(
          rowsByHash,
          reusableVectors,
          embeddingProfile,
        );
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

    const decision = decideNextBackfillAction({
      totalUpdated,
      remaining,
      hadError,
      trackReindexProgress: options.trackReindexProgress,
      destroyed: this.destroyed,
      retryCount: this.backfillRetryCount,
    });
    this.backfillRetryCount = decision.nextRetryCount;

    if (decision.invalidateCache) {
      await this.invalidateRelatedArticlesCache();
    }
    if (decision.action === 'continue') {
      this.scheduleEmbeddingBackfill(`${reason}-continue`, EMBEDDING_CONTINUATION_DELAY_MS);
    } else if (decision.action === 'retry') {
      this.logger.warn(
        `Scheduling embedding backfill retry ${decision.nextRetryCount}/${EMBEDDING_BACKFILL_MAX_RETRIES} (${reason}) in ${decision.delayMs}ms`,
      );
      this.scheduleEmbeddingBackfill(
        `${reason}-retry-${decision.nextRetryCount}`,
        decision.delayMs,
        true,
      );
    } else if (decision.action === 'exhausted') {
      this.logger.warn(
        `Embedding backfill (${reason}) exhausted ${EMBEDDING_BACKFILL_MAX_RETRIES} retries with ${remaining} pending chunks`,
      );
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
    this.reindexState = buildReindexSnapshotFromStats(this.reindexState, stats, resolvedSetting);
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
    // Register before any await so mutations arriving while settings or snapshots load are tracked.
    const mutatedSources = new Set<string>();
    this.activeRebuildMutatedSources = mutatedSources;
    let setting: SearchSetting | undefined;

    try {
      setting = await this.getSearchSetting();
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

      const {
        activeArticles,
        activeMoments,
        activeDrafts,
        activeDocuments,
        activeMindMaps,
        totalSources,
      } = filterActiveSearchSources({
        articles,
        moments: momentsRes?.moments,
        drafts,
        documents: documentsRes?.documents,
        mindMaps,
      });

      this.reindexState.totalSources = totalSources;

      const adminArticleIds: string[] = [];
      const publicArticleIds: string[] = [];
      for (const article of activeArticles) {
        const idStr = String(article.id);
        const sourceKey = `article:${idStr}`;
        adminArticleIds.push(idStr);
        await this.runPerSourceExclusive(sourceKey, async () => {
          if (mutatedSources.has(sourceKey)) {
            return;
          }
          await this.structuredDataService!.replaceSearchChunks(
            'admin',
            'article',
            idStr,
            buildAdminArticleChunks(article),
            embeddingProfile,
          );
          if (
            maskerState.ok &&
            categoryState.ok &&
            isArticlePubliclyIndexable(article, categoryState.set)
          ) {
            publicArticleIds.push(idStr);
            await this.structuredDataService!.replaceSearchChunks(
              'public',
              'article',
              idStr,
              buildMaskedPublicArticleChunks(
                article,
                maskerState.masker,
                this.getMaskCachedCallback(),
                this.getToPublicArticlePathCallback(),
              ),
              embeddingProfile,
            );
          } else {
            await this.structuredDataService!.deleteSearchChunks('article', idStr, 'public');
          }
        });
        this.reindexState.processedSources += 1;
      }
      await this.structuredDataService!.deleteStaleSearchChunkSources(
        'admin',
        'article',
        this.mergeMutatedSourceIds(adminArticleIds, mutatedSources, 'article'),
      );
      await this.structuredDataService!.deleteStaleSearchChunkSources(
        'public',
        'article',
        this.mergeMutatedSourceIds(publicArticleIds, mutatedSources, 'article'),
      );

      const momentIds: string[] = [];
      const publicMomentIds: string[] = [];
      for (const moment of activeMoments) {
        const idStr = String(moment.id);
        const sourceKey = `moment:${idStr}`;
        momentIds.push(idStr);
        await this.runPerSourceExclusive(sourceKey, async () => {
          if (mutatedSources.has(sourceKey)) {
            return;
          }
          await this.structuredDataService!.replaceSearchChunks(
            'admin',
            'moment',
            idStr,
            buildMomentChunks('admin', moment, INACTIVE_PUBLIC_MASKER, this.getMaskCachedCallback()),
            embeddingProfile,
          );
          if (maskerState.ok) {
            publicMomentIds.push(idStr);
            await this.structuredDataService!.replaceSearchChunks(
              'public',
              'moment',
              idStr,
              buildMomentChunks('public', moment, maskerState.masker, this.getMaskCachedCallback()),
              embeddingProfile,
            );
          } else {
            await this.structuredDataService!.deleteSearchChunks('moment', idStr, 'public');
          }
        });
        this.reindexState.processedSources += 1;
      }
      await this.structuredDataService!.deleteStaleSearchChunkSources(
        'admin',
        'moment',
        this.mergeMutatedSourceIds(momentIds, mutatedSources, 'moment'),
      );
      await this.structuredDataService!.deleteStaleSearchChunkSources(
        'public',
        'moment',
        this.mergeMutatedSourceIds(publicMomentIds, mutatedSources, 'moment'),
      );

      const draftIds: string[] = [];
      for (const draft of activeDrafts) {
        const idStr = String(draft.id);
        const sourceKey = `draft:${idStr}`;
        draftIds.push(idStr);
        await this.runPerSourceExclusive(sourceKey, async () => {
          if (mutatedSources.has(sourceKey)) {
            return;
          }
          await this.structuredDataService!.replaceSearchChunks(
            'admin',
            'draft',
            idStr,
            buildDraftChunks(draft),
            embeddingProfile,
          );
        });
        this.reindexState.processedSources += 1;
      }
      await this.structuredDataService!.deleteStaleSearchChunkSources(
        'admin',
        'draft',
        this.mergeMutatedSourceIds(draftIds, mutatedSources, 'draft'),
      );

      const documentIds: string[] = [];
      for (const document of activeDocuments) {
        const idStr = String(document.id);
        const sourceKey = `document:${idStr}`;
        documentIds.push(idStr);
        await this.runPerSourceExclusive(sourceKey, async () => {
          if (mutatedSources.has(sourceKey)) {
            return;
          }
          await this.structuredDataService!.replaceSearchChunks(
            'admin',
            'document',
            idStr,
            buildDocumentChunks(document),
            embeddingProfile,
          );
        });
        this.reindexState.processedSources += 1;
      }
      await this.structuredDataService!.deleteStaleSearchChunkSources(
        'admin',
        'document',
        this.mergeMutatedSourceIds(documentIds, mutatedSources, 'document'),
      );

      const mindMapIds: string[] = [];
      for (const mindMap of activeMindMaps) {
        const idStr = String(mindMap._id || mindMap.id);
        const sourceKey = `mindmap:${idStr}`;
        mindMapIds.push(idStr);
        await this.runPerSourceExclusive(sourceKey, async () => {
          if (mutatedSources.has(sourceKey)) {
            return;
          }
          await this.structuredDataService!.replaceSearchChunks(
            'admin',
            'mindmap',
            idStr,
            buildMindMapChunks(mindMap),
            embeddingProfile,
          );
        });
        this.reindexState.processedSources += 1;
      }
      await this.structuredDataService!.deleteStaleSearchChunkSources(
        'admin',
        'mindmap',
        this.mergeMutatedSourceIds(mindMapIds, mutatedSources, 'mindmap'),
      );

      if (this.activeRebuildMutatedSources === mutatedSources) {
        this.activeRebuildMutatedSources = null;
      }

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
    } finally {
      if (this.activeRebuildMutatedSources === mutatedSources) {
        this.activeRebuildMutatedSources = null;
      }
    }
  }

  async getStatus(): Promise<SearchReindexStatus & { stats: SearchChunkStats; reindex: SearchReindexStatus }> {
    const setting = await this.getSearchSetting();
    const reindex = { ...(await this.refreshReindexSnapshotFromStats(setting)) };
    return buildSearchStatusPayload(reindex);
  }

  getReindexStatus(): SearchReindexStatus {
    return { ...this.reindexState };
  }

  private async executeHybridSearch(
    visibility: SearchVisibility,
    options: SearchExecutionOptions,
  ): Promise<SearchResponsePayload> {
    const rawQuery = String(options.value || '').trim();
    const tsQueryInput = normalizeQueryForTsQuery(rawQuery);
    const limit = clampSearchLimit(options.limit);
    const requestedMode = normalizeSearchMode(options.mode);
    const setting = await this.getSearchSetting();
    const semanticConfigured = Boolean(
      setting.semanticEnabled && setting.baseUrl && setting.apiKey && this.searchEmbeddingService,
    );

    const masker =
      visibility === 'public' && this.publicMaskProvider
        ? await this.publicMaskProvider.getMasker()
        : INACTIVE_PUBLIC_MASKER;

    if (
      !rawQuery ||
      !tsQueryInput ||
      (visibility === 'public' && masker.active && masker.hasHit(rawQuery))
    ) {
      const pgvectorAvailable =
        typeof this.structuredDataService?.isPgvectorAvailable === 'function'
          ? await this.structuredDataService.isPgvectorAvailable()
          : false;
      return {
        total: 0,
        data: [],
        mode:
          (!rawQuery || tsQueryInput) &&
          requestedMode !== 'keyword' &&
          semanticConfigured &&
          pgvectorAvailable
            ? 'hybrid'
            : 'keyword',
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
        const mapped = mapUnifiedToSearchResultItem(item, rawQuery);
        return visibility === 'public' && masker.active
          ? maskPublicLegacySearchResult(mapped, rawQuery, masker)
          : mapped;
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

    const normalizedQuery = normalizeCacheQuery(rawQuery);
    const embeddingProfile = this.buildEmbeddingProfile(setting);
    const resolvedSourceTypes = resolveSearchSourceTypes(options, visibility);

    let publicResultCacheKey: string | null = null;
    if (visibility === 'public' && shouldAttemptSemantic && this.cacheProvider) {
      publicResultCacheKey = buildPublicSearchResultCacheKey({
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
          ? buildQueryVectorCacheKey(normalizedQuery, setting)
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

          if (qvecCacheKey && !degraded && isValidEmbeddingVector(queryVector)) {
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
      const result = mapHybridRowToSearchResult(row, rawQuery);
      return visibility === 'public' && masker.active
        ? maskPublicHybridSearchResult(result, row.content_plain || '', rawQuery, masker)
        : result;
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

    return mergeLegacySearchResults({ articles, moments, drafts, documents, mindMaps }, limit);
  }
}
