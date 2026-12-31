import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import type { ContentFormat } from 'src/types/content-format';
import { PostgresStoreService } from './postgres-store.service';
import { SearchArticleOption } from 'src/types/article.dto';
import {
  NUMERIC_ID_SEQUENCES,
  ensureStructuredDataForeignKeys,
  ensureStructuredDataSchema,
  runInStoreTransaction,
  withSchemaAdvisoryLock,
  type QueryExecutor,
} from './structured-data.schema';
import { StructuredDataArticlesRepository } from './structured-data.articles';
import { StructuredDataCommentsRepository } from './structured-data.comments';
import { StructuredDataContentRepository } from './structured-data.content';
import {
  StructuredDataSearchChunksRepository,
  type SearchHybridQueryOptions,
} from './structured-data.search-chunks';
import { StructuredDataSiteRepository } from './structured-data.site';
import { StructuredDataSystemRepository } from './structured-data.system';
import { StructuredDataSeriesRepository } from './structured-data.series';
import { StructuredDataReactionsRepository } from './structured-data.reactions';
import type { SearchChunkInput, SearchSourceType, SearchVisibility } from 'src/types/search.dto';
import type { ReactionType } from 'src/types/reaction.dto';
import type { CreateSeriesDto, SeriesStatus, UpdateSeriesDto } from 'src/types/series.dto';
import { dedupeRecords, normalizeNumericId } from './structured-data.mappers';

export const STRUCTURED_DATA_COLD_INIT_MIGRATION = 'structured_data_cold_init_v1';
export const HIGH_FREQ_DUAL_WRITE_RETIRED_MIGRATION = 'structured_data_high_freq_ssot_v1';
export const FULL_SSOT_RETIRED_MIGRATION = 'structured_data_full_ssot_v2';
export const RETIRED_RECORD_STORE_COLLECTIONS = [
  'users',
  'settings',
  'meta',
  'viewers',
  'visits',
  'categories',
  'articles',
  'drafts',
  'customPages',
  'navCategories',
  'navTools',
  'icons',
  'pipelines',
  'tokens',
  'statics',
  'documents',
  'moments',
  'mindMaps',
  'comments',
  'commentLikes',
] as const;

export type RetiredRecordStoreCollection = (typeof RETIRED_RECORD_STORE_COLLECTIONS)[number];

const RETIRED_RECORD_STORE_COLLECTION_SET = new Set<string>(RETIRED_RECORD_STORE_COLLECTIONS);

const LEGACY_COLLECTION_TABLES: Record<RetiredRecordStoreCollection, string> = {
  users: 'vanblog_users',
  settings: 'vanblog_settings',
  meta: 'vanblog_meta',
  viewers: 'vanblog_viewers',
  visits: 'vanblog_visits',
  categories: 'vanblog_categories',
  articles: 'vanblog_articles',
  drafts: 'vanblog_drafts',
  customPages: 'vanblog_custom_pages',
  navCategories: 'vanblog_nav_categories',
  navTools: 'vanblog_nav_tools',
  icons: 'vanblog_icons',
  pipelines: 'vanblog_pipelines',
  tokens: 'vanblog_tokens',
  statics: 'vanblog_statics',
  documents: 'vanblog_documents',
  moments: 'vanblog_moments',
  mindMaps: 'vanblog_mindmaps',
  comments: 'vanblog_comments',
  commentLikes: 'vanblog_comment_likes',
};

@Injectable()
export class StructuredDataService implements OnModuleInit {
  private readonly logger = new Logger(StructuredDataService.name);
  private initialized = false;
  private articleRefreshQueue: Promise<void> = Promise.resolve();
  private tagAggregateQueue: Promise<void> = Promise.resolve();

  private readonly articlesRepo: StructuredDataArticlesRepository;
  private readonly commentsRepo: StructuredDataCommentsRepository;
  private readonly contentRepo: StructuredDataContentRepository;
  private readonly searchChunksRepo: StructuredDataSearchChunksRepository;
  private readonly siteRepo: StructuredDataSiteRepository;
  private readonly systemRepo: StructuredDataSystemRepository;
  private readonly seriesRepo: StructuredDataSeriesRepository;
  private readonly reactionsRepo: StructuredDataReactionsRepository;

  constructor(private readonly store: PostgresStoreService) {
    const dedupe = <T>(
      records: T[],
      label: string,
      getKey: (record: T) => string | null | undefined,
    ) => this.dedupeRecords(records, label, getKey);
    const ensureSeq = (sequenceName: string, id: any, query?: QueryExecutor) =>
      this.ensureSequenceAtLeast(sequenceName, id, query);

    this.articlesRepo = new StructuredDataArticlesRepository(
      this.store,
      dedupe,
      ensureSeq,
      () => this.nextArticleRevisionId(),
      (queueKey, task) => this.runExclusive(queueKey, task),
      (articleId, tags) => this.replaceArticleTags(articleId, tags),
      (query) => this.rebuildTagAggregates(query),
      (pathname) => this.safeDecodePathnameSegment(pathname),
    );
    this.commentsRepo = new StructuredDataCommentsRepository(this.store, dedupe, ensureSeq);
    this.contentRepo = new StructuredDataContentRepository(
      this.store,
      dedupe,
      ensureSeq,
      () => this.nextContentRevisionId(),
    );
    this.searchChunksRepo = new StructuredDataSearchChunksRepository(this.store);
    this.siteRepo = new StructuredDataSiteRepository(this.store, dedupe);
    this.systemRepo = new StructuredDataSystemRepository(this.store, dedupe, ensureSeq);
    this.seriesRepo = new StructuredDataSeriesRepository(
      this.store,
      () => this.nextSeriesId(),
      ensureSeq,
    );
    this.reactionsRepo = new StructuredDataReactionsRepository(this.store);
  }

  private async runExclusive<T>(
    queueKey: 'articleRefreshQueue' | 'tagAggregateQueue',
    task: () => Promise<T>,
  ): Promise<T> {
    const previous = this[queueKey];
    let release!: () => void;
    this[queueKey] = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous.catch(() => undefined);
    try {
      return await task();
    } finally {
      release();
    }
  }

  private async hasMigration(name: string): Promise<boolean> {
    const result = await this.store.query<{ name: string }>(
      'SELECT name FROM vanblog_schema_migrations WHERE name = $1 LIMIT 1',
      [name],
    );
    return Array.isArray(result?.rows) && result.rows.length > 0;
  }

  private async markMigrationApplied(name: string): Promise<void> {
    await this.store.query(
      'INSERT INTO vanblog_schema_migrations (name) VALUES ($1) ON CONFLICT (name) DO NOTHING',
      [name],
    );
  }

  private async hasColdInitMigration(): Promise<boolean> {
    return await this.hasMigration(STRUCTURED_DATA_COLD_INIT_MIGRATION);
  }

  private async markColdInitMigrationApplied(): Promise<void> {
    await this.markMigrationApplied(STRUCTURED_DATA_COLD_INIT_MIGRATION);
  }

  private async hasHighFreqSsotMigration(): Promise<boolean> {
    return await this.hasMigration(HIGH_FREQ_DUAL_WRITE_RETIRED_MIGRATION);
  }

  private async markHighFreqSsotMigrationApplied(): Promise<void> {
    await this.markMigrationApplied(HIGH_FREQ_DUAL_WRITE_RETIRED_MIGRATION);
  }

  private async hasFullSsotMigration(): Promise<boolean> {
    return await this.hasMigration(FULL_SSOT_RETIRED_MIGRATION);
  }

  private async markFullSsotMigrationApplied(): Promise<void> {
    await this.markMigrationApplied(FULL_SSOT_RETIRED_MIGRATION);
  }

  private async isTableEmpty(tableName: string): Promise<boolean> {
    const result = await this.store.query(`SELECT 1 FROM ${tableName} LIMIT 1`);
    return !Array.isArray(result?.rows) || result.rows.length === 0;
  }

  private async hasNonJwtSettings(): Promise<boolean> {
    const result = await this.store.query(
      `SELECT 1 FROM vanblog_settings WHERE setting_type <> 'jwt' LIMIT 1`,
    );
    return Array.isArray(result?.rows) && result.rows.length > 0;
  }

  isRetiredRecordStoreCollection(collection: string): boolean {
    return RETIRED_RECORD_STORE_COLLECTION_SET.has(collection);
  }

  private async migrateLegacyAiTaggingIfNewer(): Promise<void> {
    if (typeof (this.store as any).getLegacySettingRecord !== 'function') {
      return;
    }
    const legacy = await this.store.getLegacySettingRecord('aiTagging');
    if (!legacy || legacy.value === undefined) {
      return;
    }
    const existing = await this.systemRepo.getSetting('aiTagging');
    const legacyUpdatedMs = legacy.updatedAt ? new Date(legacy.updatedAt).getTime() : 0;
    const existingUpdatedMs = existing?.updatedAt ? new Date(existing.updatedAt).getTime() : -1;
    if (!existing || legacyUpdatedMs > existingUpdatedMs) {
      await this.systemRepo.upsertSetting(
        'aiTagging',
        legacy.value,
        existing ? undefined : legacy.recordId || null,
      );
      this.logger.log(
        'Migrated aiTagging setting from legacy vanblog_records to vanblog_settings',
      );
    }
  }

  async onModuleInit() {
    await withSchemaAdvisoryLock(this.store, async () => {
      await this.ensureSchema();
      const coldInitApplied = await this.hasColdInitMigration();
      const fullSsotApplied = await this.hasFullSsotMigration();
      const needsColdBackfill = !coldInitApplied && !fullSsotApplied;
      const hasLegacy = !fullSsotApplied
        ? typeof (this.store as any).hasLegacyRecordStore === 'function'
          ? await this.store.hasLegacyRecordStore()
          : true
        : false;

      if (needsColdBackfill) {
        if (hasLegacy) {
          await this.refreshAllFromRecordStore('startup');
          await this.migrateLegacyAiTaggingIfNewer();
        }
        // Add article_id FKs and prune true orphans only after cold backfill populates vanblog_articles.
        await this.ensureForeignKeys();
        // Record only after cold backfill succeeds so an interrupted upgrade retries on next boot.
        await this.markColdInitMigrationApplied();
        await this.markHighFreqSsotMigrationApplied();
        await this.markFullSsotMigrationApplied();
      } else {
        // Older installations past cold_init_v1 only wrote aiTagging to vanblog_records; migrate once before retiring it.
        if (!fullSsotApplied && hasLegacy) {
          await this.migrateLegacyAiTaggingIfNewer();
        }
        if (!(await this.hasHighFreqSsotMigration())) {
          await this.markHighFreqSsotMigrationApplied();
        }
        if (!fullSsotApplied) {
          await this.markFullSsotMigrationApplied();
        }
        await this.ensureForeignKeys();
        this.logger.log(
          'Skipping startup legacy record-store backfill; structured tables are already SSoT',
        );
      }
    });
    this.initialized = true;
  }

  async withTransaction<T>(callback: (query: QueryExecutor) => Promise<T>): Promise<T> {
    return await runInStoreTransaction(this.store, callback);
  }


  async ensureSchema() {
    await ensureStructuredDataSchema(this.store);
  }


  async ensureForeignKeys() {
    await ensureStructuredDataForeignKeys(this.store, (message) => {
      this.logger.log(message);
    });
  }


  private dedupeRecords<T>(
    records: T[],
    label: string,
    getKey: (record: T) => string | null | undefined,
  ): T[] {
    return dedupeRecords(records, label, getKey, (count) => {
      this.logger.warn(`Detected duplicate ${label}; overwriting older records with latest: ${count}`);
    });
  }


  async refreshUsersFromRecordStore() {
    const users = await this.store.getAll('users');
    await this.replaceUsers(users);
  }


  async refreshSettingsFromRecordStore() {
    const settings = await this.store.getAll('settings');
    // Preserve any jwt row inserted by initJwt() before onModuleInit() ran.
    await this.systemRepo.backfillSettingsFromLegacy(settings);
  }


  async refreshMetaFromRecordStore() {
    const metaRecords = await this.store.getAll('meta');
    await this.replaceMeta(metaRecords);
  }


  async refreshViewersFromRecordStore() {
    const viewers = await this.store.getAll('viewers');
    await this.replaceViewers(viewers);
  }


  async refreshVisitsFromRecordStore() {
    const visits = await this.store.getAll('visits');
    await this.replaceVisits(visits);
  }


  async refreshCategoriesFromRecordStore() {
    const categories = await this.store.getAll('categories');
    await this.replaceCategories(categories);
  }


  async refreshArticlesFromRecordStore(reason = 'manual') {
    await this.runExclusive('articleRefreshQueue', async () => {
      const articles = await this.store.getAll('articles');
      await this.replaceArticles(articles);
      this.logger.log(`Article structured table sync completed: ${reason}`);
    });
  }


  async refreshDraftsFromRecordStore() {
    const drafts = await this.store.getAll('drafts');
    await this.replaceDrafts(drafts);
  }


  async refreshCustomPagesFromRecordStore() {
    const customPages = await this.store.getAll('custompages');
    await this.replaceCustomPages(customPages);
  }


  async refreshNavCategoriesFromRecordStore() {
    const navCategories = await this.store.getAll('navcategories');
    await this.replaceNavCategories(navCategories);
  }


  async refreshNavToolsFromRecordStore() {
    const navTools = await this.store.getAll('navtools');
    await this.replaceNavTools(navTools);
  }


  async refreshIconsFromRecordStore() {
    const icons = await this.store.getAll('icons');
    await this.replaceIcons(icons);
  }


  async refreshPipelinesFromRecordStore() {
    const pipelines = await this.store.getAll('pipelines');
    await this.replacePipelines(pipelines);
  }


  async refreshTokensFromRecordStore() {
    const tokens = await this.store.getAll('tokens');
    await this.replaceTokens(tokens);
  }


  async refreshStaticsFromRecordStore() {
    const statics = await this.store.getAll('statics');
    await this.replaceStatics(statics);
  }


  async refreshDocumentsFromRecordStore() {
    const documents = await this.store.getAll('documents');
    await this.replaceDocuments(documents);
  }


  async refreshMomentsFromRecordStore() {
    const moments = await this.store.getAll('moments');
    await this.replaceMoments(moments);
  }


  async refreshMindMapsFromRecordStore() {
    const mindMaps = await this.store.getAll('mindmaps');
    await this.replaceMindMaps(mindMaps);
  }


  async refreshCommentsFromRecordStore() {
    const comments = await this.store.getAll('comments');
    await this.replaceComments(comments);
  }


  async refreshCommentLikesFromRecordStore() {
    const likes = await this.store.getAll('comment_likes');
    await this.replaceCommentLikes(likes);
  }


  async refreshCollectionsFromRecordStore(
    collections: Array<RetiredRecordStoreCollection>,
    reason = 'manual',
  ) {
    await this.ensureSchema();
    if (collections?.length) {
      this.logger.log(
        `Skipping legacy record-store replay for structured-SSoT collections (${reason}): ${Array.from(
          new Set(collections),
        ).join(', ')}`,
      );
    }
    await this.syncNumericIdSequences();
  }


  async refreshAllFromRecordStore(reason = 'manual') {
    await this.ensureSchema();
    // All collections are structured-table SSoT; allow one-shot cold-upgrade backfill strictly on
    // startup before any cold-init or full-SSoT migration has been recorded, and never overwrite non-empty tables.
    const alreadyRetired =
      reason !== 'startup' ||
      (await this.hasColdInitMigration()) ||
      (await this.hasFullSsotMigration());

    if (alreadyRetired) {
      this.logger.log(
        `Skipping legacy record-store replay (${reason}); all collections are structured-table SSoT`,
      );
      await this.syncNumericIdSequences();
      return;
    }

    const legacyRefreshers: Array<
      readonly [RetiredRecordStoreCollection, () => Promise<void>]
    > = [
      ['users', () => this.refreshUsersFromRecordStore()],
      ['settings', () => this.refreshSettingsFromRecordStore()],
      ['meta', () => this.refreshMetaFromRecordStore()],
      ['categories', () => this.refreshCategoriesFromRecordStore()],
      ['drafts', () => this.refreshDraftsFromRecordStore()],
      ['customPages', () => this.refreshCustomPagesFromRecordStore()],
      ['navCategories', () => this.refreshNavCategoriesFromRecordStore()],
      ['navTools', () => this.refreshNavToolsFromRecordStore()],
      ['icons', () => this.refreshIconsFromRecordStore()],
      ['pipelines', () => this.refreshPipelinesFromRecordStore()],
      ['tokens', () => this.refreshTokensFromRecordStore()],
      ['statics', () => this.refreshStaticsFromRecordStore()],
      ['documents', () => this.refreshDocumentsFromRecordStore()],
      ['moments', () => this.refreshMomentsFromRecordStore()],
      ['mindMaps', () => this.refreshMindMapsFromRecordStore()],
      ['viewers', () => this.refreshViewersFromRecordStore()],
      ['visits', () => this.refreshVisitsFromRecordStore()],
      ['articles', () => this.refreshArticlesFromRecordStore(reason)],
      ['comments', () => this.refreshCommentsFromRecordStore()],
      ['commentLikes', () => this.refreshCommentLikesFromRecordStore()],
    ];

    for (const [collection, refresh] of legacyRefreshers) {
      if (collection === 'settings') {
        if (!(await this.hasNonJwtSettings())) {
          await refresh();
        } else {
          this.logger.log(
            'Skipping cold backfill for settings: vanblog_settings already contains non-jwt data',
          );
        }
        continue;
      }

      const tableName = LEGACY_COLLECTION_TABLES[collection];
      if (await this.isTableEmpty(tableName)) {
        await refresh();
      } else {
        this.logger.log(
          `Skipping cold backfill for ${collection}: structured table ${tableName} already contains data`,
        );
      }
    }

    await this.syncNumericIdSequences();
    this.logger.log(`Cold legacy backfill to structured tables completed: ${reason}`);
  }


  async syncNumericIdSequences() {
    for (const sequence of NUMERIC_ID_SEQUENCES) {
      await this.syncSequence(sequence.name, sequence.table, sequence.column);
    }
  }


  private async syncSequence(sequenceName: string, tableName: string, columnName: string) {
    await this.store.query(
      `
        SELECT setval(
          $1::regclass,
          GREATEST(COALESCE((SELECT MAX(${columnName})::bigint FROM ${tableName}), 0), 1),
          COALESCE((SELECT MAX(${columnName}) IS NOT NULL FROM ${tableName}), false)
        )
      `,
      [sequenceName],
    );
  }


  private async reserveNextId(sequenceName: string) {
    const result = await this.store.query<{ next_id: string }>(
      `SELECT nextval($1::regclass)::text AS next_id`,
      [sequenceName],
    );
    return Number(result.rows[0]?.next_id || 1);
  }


  private async ensureSequenceAtLeast(
    sequenceName: string,
    numericId: number | string | null | undefined,
    query?: QueryExecutor,
  ) {
    const parsedId = Number(numericId);
    if (!Number.isFinite(parsedId)) {
      return;
    }
    const runQuery: QueryExecutor = query
      ? query
      : (sql, params = []) => this.store.query(sql, params);
    await runQuery(
      `
        SELECT setval(
          $1::regclass,
          GREATEST(
            COALESCE((SELECT last_value::bigint FROM pg_sequences WHERE schemaname = current_schema() AND sequencename = $2), 0),
            $3::bigint,
            $4::bigint
          ),
          true
        )
      `,
      [sequenceName, sequenceName, parsedId, 1],
    );
  }


  async nextUserId() {
    return await this.reserveNextId('vanblog_users_id_seq');
  }


  async nextArticleId() {
    return await this.reserveNextId('vanblog_articles_id_seq');
  }


  async nextDraftId() {
    return await this.reserveNextId('vanblog_drafts_id_seq');
  }


  async nextPipelineId() {
    return await this.reserveNextId('vanblog_pipelines_id_seq');
  }


  async nextCategoryId() {
    return await this.reserveNextId('vanblog_categories_id_seq');
  }


  async nextDocumentId() {
    return await this.reserveNextId('vanblog_documents_id_seq');
  }


  async nextMomentId() {
    return await this.reserveNextId('vanblog_moments_id_seq');
  }


  async nextCommentId() {
    return await this.reserveNextId('vanblog_comments_id_seq');
  }


  async nextArticleRevisionId() {
    return await this.reserveNextId('vanblog_article_revisions_id_seq');
  }

  async nextContentRevisionId() {
    return await this.reserveNextId('vanblog_content_revisions_id_seq');
  }

  async nextSeriesId() {
    return await this.reserveNextId('vanblog_series_id_seq');
  }


  async clearStructuredDataForRestore(keepUserIds: number[] = []) {
    const cleanupSql = [
      'TRUNCATE TABLE vanblog_meta CASCADE',
      'TRUNCATE TABLE vanblog_viewers CASCADE',
      'TRUNCATE TABLE vanblog_visits CASCADE',
      'TRUNCATE TABLE vanblog_categories CASCADE',
      'TRUNCATE TABLE vanblog_tags CASCADE',
      'TRUNCATE TABLE vanblog_articles CASCADE',
      'TRUNCATE TABLE vanblog_article_revisions CASCADE',
      'TRUNCATE TABLE vanblog_content_revisions CASCADE',
      'TRUNCATE TABLE vanblog_drafts CASCADE',
      'TRUNCATE TABLE vanblog_custom_pages CASCADE',
      'TRUNCATE TABLE vanblog_nav_categories CASCADE',
      'TRUNCATE TABLE vanblog_nav_tools CASCADE',
      'TRUNCATE TABLE vanblog_icons CASCADE',
      'TRUNCATE TABLE vanblog_pipelines CASCADE',
      'TRUNCATE TABLE vanblog_tokens CASCADE',
      'TRUNCATE TABLE vanblog_statics CASCADE',
      'TRUNCATE TABLE vanblog_documents CASCADE',
      'TRUNCATE TABLE vanblog_moments CASCADE',
      'TRUNCATE TABLE vanblog_mindmaps CASCADE',
      'TRUNCATE TABLE vanblog_comments CASCADE',
      'TRUNCATE TABLE vanblog_comment_likes CASCADE',
      'TRUNCATE TABLE vanblog_search_chunks CASCADE',
      'TRUNCATE TABLE vanblog_settings CASCADE',
      'TRUNCATE TABLE vanblog_series_items, vanblog_series CASCADE',
      'TRUNCATE TABLE vanblog_article_reactions',
    ];

    await runInStoreTransaction(this.store, async (query) => {
      for (const sql of cleanupSql) {
        await query(sql);
      }

      await this.systemRepo.deleteUsersExcept(keepUserIds, query);
    });
  }


  isInitialized() {
    return this.initialized;
  }


  private async replaceComments(comments: any[]) {
    return await this.commentsRepo.replaceComments(comments);
  }


  private async replaceCommentLikes(likes: any[]) {
    return await this.commentsRepo.replaceCommentLikes(likes);
  }


  async upsertComment(comment: any) {
    return await this.commentsRepo.upsertComment(comment);
  }


  async updateCommentsStatus(ids: number[], status: string, updatedAt = new Date()) {
    return await this.commentsRepo.updateCommentsStatus(ids, status, updatedAt);
  }


  async setCommentLikes(commentId: number, likes: number) {
    return await this.commentsRepo.setCommentLikes(commentId, likes);
  }


  async deleteAllComments() {
    return await this.commentsRepo.deleteAllComments();
  }


  async exportAllCommentsForBackup() {
    return await this.commentsRepo.exportAllCommentsForBackup();
  }


  async deleteCommentsByIds(ids: number[]) {
    return await this.commentsRepo.deleteCommentsByIds(ids);
  }


  async upsertCommentLike(like: any) {
    return await this.commentsRepo.upsertCommentLike(like);
  }


  async deleteCommentLike(commentId: number, actorHash: string) {
    return await this.commentsRepo.deleteCommentLike(commentId, actorHash);
  }


  async incrementCommentLikes(deltas: Array<{ commentId: number; delta: number }>) {
    return await this.commentsRepo.incrementCommentLikes(deltas);
  }


  async deleteCommentLikesByCommentIds(ids: number[]) {
    return await this.commentsRepo.deleteCommentLikesByCommentIds(ids);
  }


  async getCommentById(id: number) {
    return await this.commentsRepo.getCommentById(id);
  }


  async getCommentsByIds(ids: number[]) {
    return await this.commentsRepo.getCommentsByIds(ids);
  }


  async queryPublicComments(option: Parameters<StructuredDataCommentsRepository['queryPublicComments']>[0]) {
    return await this.commentsRepo.queryPublicComments(option);
  }

  async queryPublicCommentReplies(
    option: Parameters<StructuredDataCommentsRepository['queryPublicCommentReplies']>[0],
  ) {
    return await this.commentsRepo.queryPublicCommentReplies(option);
  }


  async countPublicCommentThread(targetType: string, targetId: string) {
    return await this.commentsRepo.countPublicCommentThread(targetType, targetId);
  }


  async countVisibleCommentsByTargets(targets: Array<{ type: string; id: string }>) {
    return await this.commentsRepo.countVisibleCommentsByTargets(targets);
  }


  async countCommentLikes(commentId: number) {
    return await this.commentsRepo.countCommentLikes(commentId);
  }


  async getLikedCommentIds(actorHash: string, ids: number[]) {
    return await this.commentsRepo.getLikedCommentIds(actorHash, ids);
  }


  async queryAdminComments(option: Parameters<StructuredDataCommentsRepository['queryAdminComments']>[0]) {
    return await this.commentsRepo.queryAdminComments(option);
  }


  async getCommentStats(recentSize: number) {
    return await this.commentsRepo.getCommentStats(recentSize);
  }


  async countAllComments() {
    return await this.commentsRepo.countAllComments();
  }


  async getCommentDescendantIds(id: number) {
    return await this.commentsRepo.getCommentDescendantIds(id);
  }


  async getCommentTargetArticles(ids: number[]) {
    return await this.commentsRepo.getCommentTargetArticles(ids);
  }


  async getReferencedCommentImages(names: string[]) {
    return await this.commentsRepo.getReferencedCommentImages(names);
  }


  async isPgvectorAvailable() {
    return await this.searchChunksRepo.isPgvectorAvailable();
  }


  async syncSearchVectorDimensions(dimensions: number) {
    return await this.searchChunksRepo.syncVectorDimensions(dimensions);
  }


  async invalidateSearchChunkEmbeddings() {
    return await this.searchChunksRepo.invalidateAllEmbeddings();
  }


  async replaceSearchChunks(
    visibility: SearchVisibility,
    sourceType: SearchSourceType,
    sourceId: string,
    chunks: SearchChunkInput[],
    embeddingProfile?: string | null,
  ) {
    return await this.searchChunksRepo.replaceSourceChunks(
      visibility,
      sourceType,
      sourceId,
      chunks,
      embeddingProfile,
    );
  }


  async deleteSearchChunks(
    sourceType: SearchSourceType,
    sourceId: string,
    visibility?: SearchVisibility,
  ) {
    return await this.searchChunksRepo.deleteSourceChunks(sourceType, sourceId, visibility);
  }


  async deleteStaleSearchChunkSources(
    visibility: SearchVisibility,
    sourceType: SearchSourceType,
    activeSourceIds: string[],
  ) {
    return await this.searchChunksRepo.deleteStaleSourcesForVisibility(
      visibility,
      sourceType,
      activeSourceIds,
    );
  }


  async listPendingSearchEmbeddingChunks(limit = 32) {
    return await this.searchChunksRepo.listPendingEmbeddingChunks(limit);
  }


  async findReusableSearchEmbeddingByHash(contentHash: string, embeddingProfile?: string | null) {
    return await this.searchChunksRepo.findReusableEmbeddingByContentHash(
      contentHash,
      embeddingProfile,
    );
  }


  async updateSearchChunkEmbeddings(
    updates: Array<{ id: number; contentHash: string; vector: number[] | string; profile?: string }>,
  ) {
    return await this.searchChunksRepo.updateChunkEmbeddings(updates);
  }


  async getSearchChunkStats() {
    return await this.searchChunksRepo.getChunkStats();
  }


  async getArticlesByIds(
    ids: number[],
    options: { includeHidden?: boolean; includeContent?: boolean; excludePrivate?: boolean } = {},
  ) {
    return await this.articlesRepo.getArticlesByIds(ids, options);
  }

  async findRelatedPublicArticleIdsByVector(
    articleId: number,
    options?: {
      limit?: number;
      embeddingProfile?: string | null;
      minSimilarity?: number;
      sourceChunkLimit?: number;
    },
  ) {
    return await this.searchChunksRepo.findRelatedPublicArticleIdsByVector(articleId, options);
  }

  async searchHybridChunks(options: SearchHybridQueryOptions) {
    return await this.searchChunksRepo.searchHybridChunks(options);
  }

  private async replaceArticleTags(articleId: number, tags: string[] = []) {
    return await this.articlesRepo.replaceArticleTags(articleId, tags);
  }

  private async rebuildTagAggregates(query?: QueryExecutor) {
    return await this.articlesRepo.rebuildTagAggregates(query);
  }

  private async replaceCategories(categories: any[]) {
    return await this.articlesRepo.replaceCategories(categories);
  }

  private async replaceArticles(articles: any[]) {
    return await this.articlesRepo.replaceArticles(articles);
  }

  async rebuildArticleTagAggregates() {
    return await this.articlesRepo.rebuildArticleTagAggregates();
  }

  async upsertArticle(
    article: any,
    options?: { skipTagRebuild?: boolean; expectedUpdatedAt?: Date | string },
  ) {
    return await this.articlesRepo.upsertArticle(article, options);
  }

  async deleteAllArticles() {
    return await this.articlesRepo.deleteAllArticles();
  }

  async getArticleById(id: number, options?: { includeContent?: boolean }) {
    return await this.articlesRepo.getArticleById(id, options);
  }

  async getArticleByPathname(pathname: string, options?: { includeContent?: boolean }) {
    return await this.articlesRepo.getArticleByPathname(pathname, options);
  }

  async getArticleByTitle(title: string) {
    return await this.articlesRepo.getArticleByTitle(title);
  }

  async incrementArticleViewer(id: number, isNewVisitor: boolean, viewerDelta = 1, visitedDelta?: number) {
    return await this.articlesRepo.incrementArticleViewer(id, isNewVisitor, viewerDelta, visitedDelta);
  }

  private safeDecodePathnameSegment(pathname: string): string {
    return this.articlesRepo.safeDecodePathnameSegment(pathname);
  }

  async incrementArticleViewerByPathname(
    pathname: string,
    isNewVisitor: boolean,
    viewerDelta = 1,
    visitedDelta?: number,
    lastVisitedTime?: Date | string,
    alreadyDecoded = false,
  ) {
    return await this.articlesRepo.incrementArticleViewerByPathname(pathname, isNewVisitor, viewerDelta, visitedDelta, lastVisitedTime, alreadyDecoded);
  }

  async getAdjacentArticle(
    article: { id: number; createdAt: Date | string },
    direction: 'prev' | 'next',
    includeHidden = false,
  ) {
    return await this.articlesRepo.getAdjacentArticle(article, direction, includeHidden);
  }

  async getMaxArticleId(maxExclusive = 50000) {
    return await this.articlesRepo.getMaxArticleId(maxExclusive);
  }

  async listArticles(
    options: {
      includeHidden?: boolean;
      includeDelete?: boolean;
      limit?: number;
      orderBy?: string;
      includeContent?: boolean;
    } = {},
  ) {
    return await this.articlesRepo.listArticles(options);
  }

  async getRecentVisitedArticles(limit: number) {
    return await this.articlesRepo.getRecentVisitedArticles(limit);
  }

  async getTopViewerArticles(limit: number) {
    return await this.articlesRepo.getTopViewerArticles(limit);
  }

  async getTopVisitedArticles(limit: number) {
    return await this.articlesRepo.getTopVisitedArticles(limit);
  }

  async getRelatedPublicArticles(id: number, limit = 5) {
    return await this.articlesRepo.getRelatedPublicArticles(id, limit);
  }

  async getAnalysisViewerSnapshot(limit: number) {
    return await this.articlesRepo.getAnalysisViewerSnapshot(limit);
  }

  async getAnalysisArticleSnapshot(limit: number) {
    return await this.articlesRepo.getAnalysisArticleSnapshot(limit);
  }

  async getTotalArticles(includeHidden: boolean) {
    return await this.articlesRepo.getTotalArticles(includeHidden);
  }

  async getTimelineSummaryPayload(includeHidden: boolean) {
    return await this.articlesRepo.getTimelineSummaryPayload(includeHidden);
  }

  async getTimelineSummary(includeHidden: boolean) {
    return await this.articlesRepo.getTimelineSummary(includeHidden);
  }

  async getArchiveSummary(
    includeHidden: boolean,
    filter?: {
      category?: string;
      tag?: string;
    },
  ) {
    return await this.articlesRepo.getArchiveSummary(includeHidden, filter);
  }

  async getArchiveMonthArticles(
    year: string,
    month: string,
    includeHidden: boolean,
    filter?: {
      category?: string;
      tag?: string;
    },
  ) {
    return await this.articlesRepo.getArchiveMonthArticles(year, month, includeHidden, filter);
  }

  async getTimelineArticlesGrouped(includeHidden: boolean) {
    return await this.articlesRepo.getTimelineArticlesGrouped(includeHidden);
  }

  async queryArticles(option: SearchArticleOption, isPublic: boolean) {
    return await this.articlesRepo.queryArticles(option, isPublic);
  }

  async getTagByName(name: string) {
    return await this.articlesRepo.getTagByName(name);
  }

  async listTagNames(includeHidden = true) {
    return await this.articlesRepo.listTagNames(includeHidden);
  }

  async listTagRecords(includeHidden = true) {
    return await this.articlesRepo.listTagRecords(includeHidden);
  }

  private async refreshTagAggregates(tagNames: string[]) {
    return await this.articlesRepo.refreshTagAggregates(tagNames);
  }

  async renameTagInArticles(oldName: string, newName: string) {
    return await this.articlesRepo.renameTagInArticles(oldName, newName);
  }

  async removeTagFromArticles(name: string) {
    return await this.articlesRepo.removeTagFromArticles(name);
  }

  async getTagPage(
    page: number,
    pageSize: number,
    sortBy: 'name' | 'articleCount' | 'createdAt' | 'updatedAt',
    sortOrder: 'asc' | 'desc',
    search?: string,
    includeHidden = true,
  ) {
    return await this.articlesRepo.getTagPage(page, pageSize, sortBy, sortOrder, search, includeHidden);
  }

  async getHotTags(limit: number, includeHidden = true) {
    return await this.articlesRepo.getHotTags(limit, includeHidden);
  }

  async searchTags(keyword: string, limit: number) {
    return await this.articlesRepo.searchTags(keyword, limit);
  }

  async searchArticles(
    keyword: string,
    includeHidden: boolean,
    limit = 200,
    options?: { excludePrivate?: boolean },
  ) {
    return await this.articlesRepo.searchArticles(keyword, includeHidden, limit, options);
  }

  async upsertCategory(category: any) {
    return await this.articlesRepo.upsertCategory(category);
  }

  async listCategories() {
    return await this.articlesRepo.listCategories();
  }

  async getCategoryByName(name: string) {
    return await this.articlesRepo.getCategoryByName(name);
  }

  async getCategoriesByNames(names: string[]) {
    return await this.articlesRepo.getCategoriesByNames(names);
  }

  async renameCategoryInArticles(oldName: string, newName: string) {
    return await this.articlesRepo.renameCategoryInArticles(oldName, newName);
  }

  async getMaxCategoryId() {
    return await this.articlesRepo.getMaxCategoryId();
  }

  async deleteCategoryByName(name: string) {
    return await this.articlesRepo.deleteCategoryByName(name);
  }

  async getCategoryArticleSummaries(includeHidden: boolean) {
    return await this.articlesRepo.getCategoryArticleSummaries(includeHidden);
  }

  async getCategoryDistribution(includeHidden: boolean) {
    return await this.articlesRepo.getCategoryDistribution(includeHidden);
  }

  async getArticlesByCategory(name: string, includeHidden: boolean) {
    return await this.articlesRepo.getArticlesByCategory(name, includeHidden);
  }

  async listPublicWorks(
    options: { page?: number; pageSize?: number; tag?: string; category?: string } = {},
  ) {
    return await this.articlesRepo.listPublicWorks(options);
  }

  async createArticleRevision(
    revision: {
      articleId: number;
      title: string;
      content?: string;
      contentFormat?: ContentFormat;
      category?: string;
      categories?: string[];
      tags?: string[];
      pathname?: string;
      author?: string;
      copyright?: string;
      top?: number;
      hidden?: boolean;
      private?: boolean;
      coverImage?: string | null;
      summary?: string | null;
      source?: string;
      wordCount?: number;
    },
    maxPerArticle = 30,
  ) {
    return await this.articlesRepo.createArticleRevision(revision, maxPerArticle);
  }

  async listArticleRevisions(articleId: number, limit = 30) {
    return await this.articlesRepo.listArticleRevisions(articleId, limit);
  }

  async getArticleRevision(articleId: number, revisionId: number) {
    return await this.articlesRepo.getArticleRevision(articleId, revisionId);
  }

  async deleteArticleRevisionsByArticleIds(articleIds: number[] = [], query?: QueryExecutor) {
    return await this.articlesRepo.deleteArticleRevisionsByArticleIds(articleIds, query);
  }

  async remapArticleRevisionIds(
    idMapping: Map<number, number>,
    deletedArticleIds: number[] = [],
    query?: QueryExecutor,
  ) {
    return await this.articlesRepo.remapArticleRevisionIds(idMapping, deletedArticleIds, query);
  }

  async reorderArticlesStructured(hooks?: {
    deleteArticleIds?: (articleIds: number[], query: QueryExecutor) => Promise<void>;
    remapArticleIds?: (
      idMapping: Map<number, number>,
      deletedArticleIds: number[],
      query: QueryExecutor,
    ) => Promise<void>;
  }) {
    return await this.articlesRepo.reorderArticlesStructured(hooks);
  }

  async fixNegativeArticleIdsStructured(hooks?: {
    remapArticleIds?: (
      idMapping: Map<number, number>,
      deletedArticleIds: number[],
      query: QueryExecutor,
    ) => Promise<void>;
  }) {
    return await this.articlesRepo.fixNegativeArticleIdsStructured(hooks);
  }

  async cleanupTempArticleIdsStructured(hooks?: {
    deleteArticleIds?: (articleIds: number[], query: QueryExecutor) => Promise<void>;
  }) {
    return await this.articlesRepo.cleanupTempArticleIdsStructured(hooks);
  }

  async cleanupDuplicateArticlePathnamesStructured() {
    return await this.articlesRepo.cleanupDuplicateArticlePathnamesStructured();
  }

  private async replaceDrafts(drafts: any[]) {
    return await this.contentRepo.replaceDrafts(drafts);
  }

  async upsertDraft(
    draft: any,
    options?: { expectedUpdatedAt?: Date | string; query?: QueryExecutor },
  ) {
    return await this.contentRepo.upsertDraft(draft, options);
  }

  async getDraftById(id: number, includeDeleted = false) {
    return await this.contentRepo.getDraftById(id, includeDeleted);
  }

  async findDraftByTitle(title: string) {
    return await this.contentRepo.findDraftByTitle(title);
  }

  async getMaxDraftId() {
    return await this.contentRepo.getMaxDraftId();
  }

  async listDrafts(includeDeleted = false) {
    return await this.contentRepo.listDrafts(includeDeleted);
  }

  async listDueScheduledDrafts(now: Date = new Date(), limit = 20) {
    return await this.contentRepo.listDueScheduledDrafts(now, limit);
  }

  async queryDrafts(option: {
    page?: number;
    pageSize?: number;
    category?: string;
    tags?: string;
    title?: string;
    toListView?: boolean;
    sortCreatedAt?: 'asc' | 'desc';
    startTime?: string;
    endTime?: string;
    contentFormat?: 'markdown' | 'html';
    scheduled?: boolean;
  }) {
    return await this.contentRepo.queryDrafts(option);
  }

  async searchDrafts(keyword: string, limit = 200) {
    return await this.contentRepo.searchDrafts(keyword, limit);
  }

  private async replaceDocuments(documents: any[]) {
    return await this.contentRepo.replaceDocuments(documents);
  }

  async upsertDocument(
    document: any,
    options?: { expectedUpdatedAt?: Date | string; query?: QueryExecutor },
  ) {
    return await this.contentRepo.upsertDocument(document, options);
  }

  async createContentRevision(
    revision: Parameters<StructuredDataContentRepository['createContentRevision']>[0],
    maxPerEntity = 30,
  ) {
    return await this.contentRepo.createContentRevision(revision, maxPerEntity);
  }

  async listContentRevisions(entityType: 'draft' | 'document', entityId: number, limit = 30) {
    return await this.contentRepo.listContentRevisions(entityType, entityId, limit);
  }

  async getContentRevision(
    entityType: 'draft' | 'document',
    entityId: number,
    revisionId: number,
  ) {
    return await this.contentRepo.getContentRevision(entityType, entityId, revisionId);
  }

  async getDocumentById(id: number) {
    return await this.contentRepo.getDocumentById(id);
  }

  async getDocumentsByIds(ids: number[]) {
    return await this.contentRepo.getDocumentsByIds(ids);
  }

  async getDocumentSubtree(rootId: number, includeDeleted = false) {
    return await this.contentRepo.getDocumentSubtree(rootId, includeDeleted);
  }

  async markDocumentsDeleted(ids: number[], updatedAt = new Date()) {
    return await this.contentRepo.markDocumentsDeleted(ids, updatedAt);
  }

  async getMaxDocumentId() {
    return await this.contentRepo.getMaxDocumentId();
  }

  async queryDocuments(option: {
    page?: number;
    pageSize?: number;
    title?: string;
    library_id?: number;
    parent_id?: number;
    type?: 'library' | 'document';
    author?: string;
    toListView?: boolean;
    sortCreatedAt?: 'asc' | 'desc';
    startTime?: string;
    endTime?: string;
  }) {
    return await this.contentRepo.queryDocuments(option);
  }

  async listDocuments(
    options: {
      includeDelete?: boolean;
      libraryId?: number;
      type?: 'library' | 'document';
      includeContent?: boolean;
    } = {},
  ) {
    return await this.contentRepo.listDocuments(options);
  }

  async searchDocuments(keyword: string, limit = 200) {
    return await this.contentRepo.searchDocuments(keyword, limit);
  }

  private async replaceMoments(moments: any[]) {
    return await this.contentRepo.replaceMoments(moments);
  }

  async upsertMoment(moment: any) {
    return await this.contentRepo.upsertMoment(moment);
  }

  async getMaxMomentId() {
    return await this.contentRepo.getMaxMomentId();
  }

  async queryMoments(option: {
    page?: number;
    pageSize?: number;
    sortCreatedAt?: 'asc' | 'desc';
    startTime?: string;
    endTime?: string;
    search?: string;
  }) {
    return await this.contentRepo.queryMoments(option);
  }

  async getMomentById(id: number) {
    return await this.contentRepo.getMomentById(id);
  }

  async getTotalMoments() {
    return await this.contentRepo.getTotalMoments();
  }

  async searchMoments(keyword: string, limit = 50) {
    return await this.contentRepo.searchMoments(keyword, limit);
  }

  private async replaceMindMaps(mindMaps: any[]) {
    return await this.contentRepo.replaceMindMaps(mindMaps);
  }

  async upsertMindMap(mindMap: any) {
    return await this.contentRepo.upsertMindMap(mindMap);
  }

  async queryMindMaps(option: {
    page?: number;
    pageSize?: number;
    title?: string;
    author?: string;
    sortCreatedAt?: 'asc' | 'desc';
    startTime?: string;
    endTime?: string;
  }) {
    return await this.contentRepo.queryMindMaps(option);
  }

  async getMindMapById(id: string, includeDeleted = false) {
    return await this.contentRepo.getMindMapById(id, includeDeleted);
  }

  async searchMindMaps(keyword: string, limit = 50) {
    return await this.contentRepo.searchMindMaps(keyword, limit);
  }

  async listMindMaps(includeDelete = false) {
    return await this.contentRepo.listMindMaps(includeDelete);
  }

  private async replaceCustomPages(customPages: any[]) {
    return await this.siteRepo.replaceCustomPages(customPages);
  }

  async upsertCustomPage(page: any) {
    return await this.siteRepo.upsertCustomPage(page);
  }

  async getCustomPageByPath(path: string) {
    return await this.siteRepo.getCustomPageByPath(path);
  }

  async listCustomPages(includeHtml = false) {
    return await this.siteRepo.listCustomPages(includeHtml);
  }

  async deleteCustomPageByPath(path: string) {
    return await this.siteRepo.deleteCustomPageByPath(path);
  }

  private async replaceNavCategories(categories: any[]) {
    return await this.siteRepo.replaceNavCategories(categories);
  }

  async upsertNavCategory(category: any) {
    return await this.siteRepo.upsertNavCategory(category);
  }

  async getNavCategoryById(id: string) {
    return await this.siteRepo.getNavCategoryById(id);
  }

  async getNavCategoryByName(name: string) {
    return await this.siteRepo.getNavCategoryByName(name);
  }

  async listNavCategories() {
    return await this.siteRepo.listNavCategories();
  }

  async getNavCategoriesPaginated(page: number, pageSize: number) {
    return await this.siteRepo.getNavCategoriesPaginated(page, pageSize);
  }

  async deleteNavCategoryById(id: string) {
    return await this.siteRepo.deleteNavCategoryById(id);
  }

  async updateNavCategorySorts(
    categories: Array<{ id: string; sort: number }>,
    updatedAt = new Date(),
  ) {
    return await this.siteRepo.updateNavCategorySorts(categories, updatedAt);
  }

  async countNavToolsByCategory(categoryId: string) {
    return await this.siteRepo.countNavToolsByCategory(categoryId);
  }

  private async replaceNavTools(tools: any[]) {
    return await this.siteRepo.replaceNavTools(tools);
  }

  async upsertNavTool(tool: any) {
    return await this.siteRepo.upsertNavTool(tool);
  }

  async getNavToolById(id: string) {
    return await this.siteRepo.getNavToolById(id);
  }

  async listNavTools() {
    return await this.siteRepo.listNavTools();
  }

  async getNavToolsPaginated(page: number, pageSize: number) {
    return await this.siteRepo.getNavToolsPaginated(page, pageSize);
  }

  async getNavToolsByCategory(categoryId: string) {
    return await this.siteRepo.getNavToolsByCategory(categoryId);
  }

  async deleteNavToolById(id: string) {
    return await this.siteRepo.deleteNavToolById(id);
  }

  async updateNavToolSorts(tools: Array<{ id: string; sort: number }>, updatedAt = new Date()) {
    return await this.siteRepo.updateNavToolSorts(tools, updatedAt);
  }

  private async replaceIcons(icons: any[]) {
    return await this.siteRepo.replaceIcons(icons);
  }

  async upsertIcon(icon: any) {
    return await this.siteRepo.upsertIcon(icon);
  }

  async getIconByName(name: string) {
    return await this.siteRepo.getIconByName(name);
  }

  async listIcons(usage?: 'nav' | 'social') {
    return await this.siteRepo.listIcons(usage);
  }

  async getIconsPaginated(page: number, pageSize: number, usage?: 'nav' | 'social') {
    return await this.siteRepo.getIconsPaginated(page, pageSize, usage);
  }

  async deleteIconByName(name: string) {
    return await this.siteRepo.deleteIconByName(name);
  }

  async deleteAllIcons() {
    return await this.siteRepo.deleteAllIcons();
  }

  private async replaceStatics(items: any[]) {
    return await this.siteRepo.replaceStatics(items);
  }

  async upsertStatic(item: any) {
    return await this.siteRepo.upsertStatic(item);
  }

  async getStaticBySign(sign: string) {
    return await this.siteRepo.getStaticBySign(sign);
  }

  async listStatics(staticType?: string) {
    return await this.siteRepo.listStatics(staticType);
  }

  async exportStatics() {
    return await this.siteRepo.exportStatics();
  }

  async queryStatics(option: {
    staticType?: string;
    page?: number;
    pageSize?: number;
    search?: string;
    storageType?: string;
  }) {
    return await this.siteRepo.queryStatics(option);
  }

  async collectImageReferenceTexts() {
    return await this.siteRepo.collectImageReferenceTexts();
  }

  async deleteStaticBySign(sign: string) {
    return await this.siteRepo.deleteStaticBySign(sign);
  }

  async deleteAllStatics() {
    return await this.siteRepo.deleteAllStatics();
  }

  private async replaceUsers(users: any[]) {
    return await this.systemRepo.replaceUsers(users);
  }

  async upsertUser(user: any) {
    return await this.systemRepo.upsertUser(user);
  }

  async deleteUsersExcept(keepIds: number[] = []) {
    return await this.systemRepo.deleteUsersExcept(keepIds);
  }

  async deleteUserById(id: number) {
    return await this.systemRepo.deleteUserById(id);
  }

  async getUserById(id: number) {
    return await this.systemRepo.getUserById(id);
  }

  async getUserByName(name: string) {
    return await this.systemRepo.getUserByName(name);
  }

  async getUsersByType(type: string) {
    return await this.systemRepo.getUsersByType(type);
  }

  async listUsers() {
    return await this.systemRepo.listUsers();
  }

  async getMaxUserId() {
    return await this.systemRepo.getMaxUserId();
  }

  private async replaceSettings(settings: any[]) {
    return await this.systemRepo.replaceSettings(settings);
  }

  async upsertSetting(type: string, value: any, sourceRecordId?: string | null) {
    return await this.systemRepo.upsertSetting(type, value, sourceRecordId);
  }

  async deleteAllSettings() {
    return await this.systemRepo.deleteAllSettings();
  }

  async getSetting(type: string) {
    return await this.systemRepo.getSetting(type);
  }

  async listSettings() {
    return await this.systemRepo.listSettings();
  }

  private async replaceMeta(metaRecords: any[]) {
    return await this.systemRepo.replaceMeta(metaRecords);
  }

  async upsertMeta(meta: any) {
    return await this.systemRepo.upsertMeta(meta);
  }

  async getMeta() {
    return await this.systemRepo.getMeta();
  }

  async incrementMetaViewer(isNewVisitor: boolean, viewerDelta = 1, visitedDelta?: number) {
    return await this.systemRepo.incrementMetaViewer(isNewVisitor, viewerDelta, visitedDelta);
  }

  private async replaceViewers(viewers: any[]) {
    return await this.systemRepo.replaceViewers(viewers);
  }

  async upsertViewer(viewer: any) {
    return await this.systemRepo.upsertViewer(viewer);
  }

  async getViewerByDate(date: string) {
    return await this.systemRepo.getViewerByDate(date);
  }

  async listViewers() {
    return await this.systemRepo.listViewers();
  }

  async getViewerSeries(dateFrom: string, dateTo: string) {
    return await this.systemRepo.getViewerSeries(dateFrom, dateTo);
  }

  async deleteAllViewers() {
    return await this.systemRepo.deleteAllViewers();
  }

  private async replaceVisits(visits: any[]) {
    return await this.systemRepo.replaceVisits(visits);
  }

  async upsertVisit(visit: any) {
    return await this.systemRepo.upsertVisit(visit);
  }

  async getVisitByDateAndPath(date: string, pathname: string) {
    return await this.systemRepo.getVisitByDateAndPath(date, pathname);
  }

  async getLastVisitByPath(pathname: string) {
    return await this.systemRepo.getLastVisitByPath(pathname);
  }

  async getLastVisitItem() {
    return await this.systemRepo.getLastVisitItem();
  }

  async listVisits() {
    return await this.systemRepo.listVisits();
  }

  async deleteAllVisits() {
    return await this.systemRepo.deleteAllVisits();
  }

  private async replacePipelines(pipelines: any[]) {
    return await this.systemRepo.replacePipelines(pipelines);
  }

  async upsertPipeline(pipeline: any) {
    return await this.systemRepo.upsertPipeline(pipeline);
  }

  async getPipelineById(id: number, includeDeleted = true) {
    return await this.systemRepo.getPipelineById(id, includeDeleted);
  }

  async getMaxPipelineId() {
    return await this.systemRepo.getMaxPipelineId();
  }

  async listPipelines(includeDeleted = false) {
    return await this.systemRepo.listPipelines(includeDeleted);
  }

  async getPipelinesByEvent(eventName: string) {
    return await this.systemRepo.getPipelinesByEvent(eventName);
  }

  async deletePipelineById(id: number) {
    return await this.systemRepo.deletePipelineById(id);
  }

  private async replaceTokens(tokens: any[]) {
    return await this.systemRepo.replaceTokens(tokens);
  }

  async upsertToken(tokenItem: any) {
    return await this.systemRepo.upsertToken(tokenItem);
  }

  async listTokens(filters: { userId?: number; disabled?: boolean; name?: string } = {}) {
    return await this.systemRepo.listTokens(filters);
  }

  async getTokenByToken(token: string) {
    return await this.systemRepo.getTokenByToken(token);
  }

  async getTokenByRecordId(recordId: string) {
    return await this.systemRepo.getTokenByRecordId(recordId);
  }

  async updateTokenDisabledByToken(token: string, disabled: boolean) {
    return await this.systemRepo.updateTokenDisabledByToken(token, disabled);
  }

  async updateTokenLastUsedAt(storedToken: string, lastUsedAt: Date) {
    return await this.systemRepo.updateTokenLastUsedAt(storedToken, lastUsedAt);
  }

  async updateTokenDisabledByName(name: string, disabled: boolean) {
    return await this.systemRepo.updateTokenDisabledByName(name, disabled);
  }

  async updateTokenDisabledByRecordId(recordId: string, disabled: boolean) {
    return await this.systemRepo.updateTokenDisabledByRecordId(recordId, disabled);
  }

  async updateTokensDisabledByUserFilters(filters: {
    userId?: number;
    userIdNot?: number;
    disabled?: boolean;
  }) {
    return await this.systemRepo.updateTokensDisabledByUserFilters(filters);
  }

  async deleteAllTokens() {
    return await this.systemRepo.deleteAllTokens();
  }

  async deleteAllMeta() {
    return await this.systemRepo.deleteAllMeta();
  }

  async deleteAllTags() {
    await this.store.query('TRUNCATE TABLE vanblog_tags CASCADE');
  }

  async deleteAllDrafts() {
    return await this.contentRepo.deleteAllDrafts();
  }

  async deleteAllMoments() {
    return await this.contentRepo.deleteAllMoments();
  }

  async deleteAllDocuments() {
    return await this.contentRepo.deleteAllDocuments();
  }

  async deleteAllMindMaps() {
    return await this.contentRepo.deleteAllMindMaps();
  }

  async countAllSeries() {
    return await this.seriesRepo.countAllSeries();
  }

  async clearAllSeries() {
    return await this.seriesRepo.clearAllSeries();
  }

  async listSeriesAdmin(
    options: { page?: number; pageSize?: number; status?: SeriesStatus | 'all'; keyword?: string } = {},
  ) {
    return await this.seriesRepo.listSeriesAdmin(options);
  }

  async getSeriesByIdAdmin(id: number) {
    return await this.seriesRepo.getSeriesByIdAdmin(id);
  }

  async createSeries(dto: CreateSeriesDto) {
    return await this.seriesRepo.createSeries(dto);
  }

  async updateSeries(id: number, dto: UpdateSeriesDto) {
    return await this.seriesRepo.updateSeries(id, dto);
  }

  async deleteSeries(id: number) {
    return await this.seriesRepo.deleteSeries(id);
  }

  async replaceSeriesItems(
    id: number,
    expectedVersion: number | undefined,
    articleIds: number[],
  ) {
    return await this.seriesRepo.replaceSeriesItems(id, expectedVersion, articleIds);
  }

  async listSeriesSlugsForArticle(articleId: number) {
    return await this.seriesRepo.listSeriesSlugsForArticle(articleId);
  }

  async listPublicSeries() {
    return await this.seriesRepo.listPublicSeries();
  }

  async getPublicSeriesBySlug(slug: string) {
    return await this.seriesRepo.getPublicSeriesBySlug(slug);
  }

  async listPublicSeriesItems(
    seriesId: number,
    options: { page?: number; pageSize?: number } = {},
  ) {
    return await this.seriesRepo.listPublicSeriesItems(seriesId, options);
  }

  async getPublicArticleSeriesNav(articleId: number) {
    return await this.seriesRepo.getPublicArticleSeriesNav(articleId);
  }

  async deleteSeriesItemsByArticleIds(articleIds: number[] = [], query?: QueryExecutor) {
    return await this.seriesRepo.deleteSeriesItemsByArticleIds(articleIds, query);
  }

  async remapSeriesArticleIds(
    idMapping: Map<number, number>,
    deletedArticleIds: number[] = [],
    query?: QueryExecutor,
  ) {
    return await this.seriesRepo.remapSeriesArticleIds(idMapping, deletedArticleIds, query);
  }

  async exportAllSeriesForBackup() {
    return await this.seriesRepo.exportAllSeriesForBackup();
  }

  async restoreSeriesForBackup(
    seriesRows: any[],
    seriesItemRows: any[],
    options: {
      articleIdMap?: Map<number, number>;
      ambiguousOldIds?: Set<number>;
      replaceAll?: boolean;
    } = {},
  ) {
    return await this.seriesRepo.restoreSeriesForBackup(seriesRows, seriesItemRows, options);
  }

  async getArticleReactionSummary(articleId: number, voterHash: Buffer | null) {
    return await this.reactionsRepo.getArticleReactionSummary(articleId, voterHash);
  }

  async setArticleReaction(
    articleId: number,
    reaction: ReactionType,
    voterHash: Buffer,
    active: boolean,
  ) {
    return await this.reactionsRepo.setArticleReaction(articleId, reaction, voterHash, active);
  }

  async countAllReactions() {
    return await this.reactionsRepo.countAllReactions();
  }

  async clearAllReactions() {
    return await this.reactionsRepo.clearAllReactions();
  }

  async deleteReactionsByArticleIds(articleIds: number[] = []) {
    return await this.reactionsRepo.deleteReactionsByArticleIds(articleIds);
  }

  async remapReactionArticleIds(
    idMapping: Map<number, number>,
    deletedArticleIds: number[] = [],
  ) {
    return await this.reactionsRepo.remapReactionArticleIds(idMapping, deletedArticleIds);
  }

  async exportAllReactionsForBackup() {
    return await this.reactionsRepo.exportAllReactionsForBackup();
  }

  async restoreReactionsForBackup(
    reactionRows: any[],
    options: {
      articleIdMap?: Map<number, number>;
      ambiguousOldIds?: Set<number>;
      replaceAll?: boolean;
    } = {},
  ) {
    return await this.reactionsRepo.restoreReactionsForBackup(reactionRows, options);
  }

  async getWelcomeInsights(options: { days?: number; limit?: number } = {}) {
    return await this.reactionsRepo.getWelcomeInsights(options);
  }
}
