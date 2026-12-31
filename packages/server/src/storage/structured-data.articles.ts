import { PostgresStoreService } from './postgres-store.service';
import type { ContentFormat } from 'src/types/content-format';
import type { SearchArticleOption } from 'src/types/article.dto';
import type { RecordDeduper } from './structured-data.comments';
import type { QueryExecutor } from './structured-data.schema';
import { StructuredDataArticlesWritesRepository } from './structured-data.articles.writes';
import { StructuredDataArticlesQueriesRepository } from './structured-data.articles.queries';
import { StructuredDataArticlesTaxonomyRepository } from './structured-data.articles.taxonomy';
import { StructuredDataArticlesMaintenanceRepository } from './structured-data.articles.maintenance';

export type QueueRunner = <T>(
  queueKey: 'articleRefreshQueue' | 'tagAggregateQueue',
  task: () => Promise<T>,
) => Promise<T>;

/** Facade over structured article writes, queries, taxonomy, and revision/ID maintenance. */
export class StructuredDataArticlesRepository {
  private readonly writesRepo: StructuredDataArticlesWritesRepository;
  private readonly queriesRepo: StructuredDataArticlesQueriesRepository;
  private readonly taxonomyRepo: StructuredDataArticlesTaxonomyRepository;
  private readonly maintenanceRepo: StructuredDataArticlesMaintenanceRepository;

  constructor(
    store: PostgresStoreService,
    dedupeRecords: RecordDeduper,
    ensureSequenceAtLeast: (sequenceName: string, id: any) => Promise<void>,
    nextArticleRevisionId: () => Promise<number>,
    runExclusive: QueueRunner,
    onReplaceArticleTags?: (articleId: number, tags?: string[]) => Promise<void>,
    onRebuildTagAggregates?: (query?: QueryExecutor) => Promise<void>,
    onSafeDecodePathnameSegment?: (pathname: string) => string,
  ) {
    this.writesRepo = new StructuredDataArticlesWritesRepository(
      store,
      dedupeRecords,
      ensureSequenceAtLeast,
      runExclusive,
      onReplaceArticleTags,
      onRebuildTagAggregates,
      onSafeDecodePathnameSegment,
    );
    this.queriesRepo = new StructuredDataArticlesQueriesRepository(store);
    this.taxonomyRepo = new StructuredDataArticlesTaxonomyRepository(
      store,
      ensureSequenceAtLeast,
      runExclusive,
    );
    this.maintenanceRepo = new StructuredDataArticlesMaintenanceRepository(
      store,
      ensureSequenceAtLeast,
      nextArticleRevisionId,
      (query) =>
        onRebuildTagAggregates
          ? onRebuildTagAggregates(query)
          : this.writesRepo.rebuildTagAggregates(query),
    );
  }

  async replaceArticleTags(articleId: number, tags: string[] = []) {
    return await this.writesRepo.replaceArticleTags(articleId, tags);
  }

  async rebuildTagAggregates(query?: QueryExecutor) {
    return await this.writesRepo.rebuildTagAggregates(query);
  }

  async replaceCategories(categories: any[]) {
    return await this.writesRepo.replaceCategories(categories);
  }

  async replaceArticles(articles: any[]) {
    return await this.writesRepo.replaceArticles(articles);
  }

  async rebuildArticleTagAggregates() {
    return await this.writesRepo.rebuildArticleTagAggregates();
  }

  async upsertArticle(
    article: any,
    options: { skipTagRebuild?: boolean; expectedUpdatedAt?: Date | string } = {},
  ) {
    return await this.writesRepo.upsertArticle(article, options);
  }

  async deleteAllArticles() {
    return await this.writesRepo.deleteAllArticles();
  }

  async incrementArticleViewer(
    id: number,
    isNewVisitor: boolean,
    viewerDelta = 1,
    visitedDelta?: number,
  ) {
    return await this.writesRepo.incrementArticleViewer(id, isNewVisitor, viewerDelta, visitedDelta);
  }

  safeDecodePathnameSegment(pathname: string): string {
    return this.writesRepo.safeDecodePathnameSegment(pathname);
  }

  async incrementArticleViewerByPathname(
    pathname: string,
    isNewVisitor: boolean,
    viewerDelta = 1,
    visitedDelta?: number,
    lastVisitedTime?: Date | string,
    alreadyDecoded = false,
  ) {
    return await this.writesRepo.incrementArticleViewerByPathname(
      pathname,
      isNewVisitor,
      viewerDelta,
      visitedDelta,
      lastVisitedTime,
      alreadyDecoded,
    );
  }

  async getArticleById(id: number, options?: { includeContent?: boolean }) {
    return await this.queriesRepo.getArticleById(id, options);
  }

  async getArticleByPathname(pathname: string, options?: { includeContent?: boolean }) {
    return await this.queriesRepo.getArticleByPathname(pathname, options);
  }

  async getArticleByTitle(title: string) {
    return await this.queriesRepo.getArticleByTitle(title);
  }

  async getAdjacentArticle(
    article: { id: number; createdAt: Date | string },
    direction: 'prev' | 'next',
    includeHidden = false,
  ) {
    return await this.queriesRepo.getAdjacentArticle(article, direction, includeHidden);
  }

  async getMaxArticleId(maxExclusive = 50000) {
    return await this.queriesRepo.getMaxArticleId(maxExclusive);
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
    return await this.queriesRepo.listArticles(options);
  }

  async getRecentVisitedArticles(limit: number) {
    return await this.queriesRepo.getRecentVisitedArticles(limit);
  }

  async getTopViewerArticles(limit: number) {
    return await this.queriesRepo.getTopViewerArticles(limit);
  }

  async getTopVisitedArticles(limit: number) {
    return await this.queriesRepo.getTopVisitedArticles(limit);
  }

  async getRelatedPublicArticles(id: number, limit = 5) {
    return await this.queriesRepo.getRelatedPublicArticles(id, limit);
  }

  async getAnalysisViewerSnapshot(limit: number) {
    return await this.queriesRepo.getAnalysisViewerSnapshot(limit);
  }

  async getAnalysisArticleSnapshot(limit: number) {
    return await this.queriesRepo.getAnalysisArticleSnapshot(limit);
  }

  async getTotalArticles(includeHidden: boolean) {
    return await this.queriesRepo.getTotalArticles(includeHidden);
  }

  async getTimelineSummaryPayload(includeHidden: boolean) {
    return await this.queriesRepo.getTimelineSummaryPayload(includeHidden);
  }

  async getTimelineSummary(includeHidden: boolean) {
    return await this.queriesRepo.getTimelineSummary(includeHidden);
  }

  async getArchiveSummary(
    includeHidden: boolean,
    filter?: { category?: string; tag?: string },
  ) {
    return await this.queriesRepo.getArchiveSummary(includeHidden, filter);
  }

  async getArchiveMonthArticles(
    year: string,
    month: string,
    includeHidden: boolean,
    filter?: { category?: string; tag?: string },
  ) {
    return await this.queriesRepo.getArchiveMonthArticles(year, month, includeHidden, filter);
  }

  async getTimelineArticlesGrouped(includeHidden: boolean) {
    return await this.queriesRepo.getTimelineArticlesGrouped(includeHidden);
  }

  async queryArticles(option: SearchArticleOption, isPublic: boolean) {
    return await this.queriesRepo.queryArticles(option, isPublic);
  }

  async searchArticles(
    keyword: string,
    includeHidden: boolean,
    limit = 200,
    options: { excludePrivate?: boolean } = {},
  ) {
    return await this.queriesRepo.searchArticles(keyword, includeHidden, limit, options);
  }

  async getArticlesByIds(
    ids: number[],
    options: { includeHidden?: boolean; includeContent?: boolean; excludePrivate?: boolean } = {},
  ) {
    return await this.queriesRepo.getArticlesByIds(ids, options);
  }

  async listPublicWorks(
    options: { page?: number; pageSize?: number; tag?: string; category?: string } = {},
  ) {
    return await this.queriesRepo.listPublicWorks(options);
  }

  async getTagByName(name: string) {
    return await this.taxonomyRepo.getTagByName(name);
  }

  async listTagNames(includeHidden = true) {
    return await this.taxonomyRepo.listTagNames(includeHidden);
  }

  async listTagRecords(includeHidden = true) {
    return await this.taxonomyRepo.listTagRecords(includeHidden);
  }

  async refreshTagAggregates(tagNames: string[]) {
    return await this.taxonomyRepo.refreshTagAggregates(tagNames);
  }

  async renameTagInArticles(oldName: string, newName: string) {
    return await this.taxonomyRepo.renameTagInArticles(oldName, newName);
  }

  async removeTagFromArticles(name: string) {
    return await this.taxonomyRepo.removeTagFromArticles(name);
  }

  async getTagPage(
    page: number,
    pageSize: number,
    sortBy: 'name' | 'articleCount' | 'createdAt' | 'updatedAt',
    sortOrder: 'asc' | 'desc',
    search?: string,
    includeHidden = true,
  ) {
    return await this.taxonomyRepo.getTagPage(
      page,
      pageSize,
      sortBy,
      sortOrder,
      search,
      includeHidden,
    );
  }

  async getHotTags(limit: number, includeHidden = true) {
    return await this.taxonomyRepo.getHotTags(limit, includeHidden);
  }

  async searchTags(keyword: string, limit: number) {
    return await this.taxonomyRepo.searchTags(keyword, limit);
  }

  async upsertCategory(category: any) {
    return await this.taxonomyRepo.upsertCategory(category);
  }

  async listCategories() {
    return await this.taxonomyRepo.listCategories();
  }

  async getCategoryByName(name: string) {
    return await this.taxonomyRepo.getCategoryByName(name);
  }

  async getCategoriesByNames(names: string[]) {
    return await this.taxonomyRepo.getCategoriesByNames(names);
  }

  async renameCategoryInArticles(oldName: string, newName: string) {
    return await this.taxonomyRepo.renameCategoryInArticles(oldName, newName);
  }

  async getMaxCategoryId() {
    return await this.taxonomyRepo.getMaxCategoryId();
  }

  async deleteCategoryByName(name: string) {
    return await this.taxonomyRepo.deleteCategoryByName(name);
  }

  async getCategoryArticleSummaries(includeHidden: boolean) {
    return await this.taxonomyRepo.getCategoryArticleSummaries(includeHidden);
  }

  async getCategoryDistribution(includeHidden: boolean) {
    return await this.taxonomyRepo.getCategoryDistribution(includeHidden);
  }

  async getArticlesByCategory(name: string, includeHidden: boolean) {
    return await this.taxonomyRepo.getArticlesByCategory(name, includeHidden);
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
    return await this.maintenanceRepo.createArticleRevision(revision, maxPerArticle);
  }

  async listArticleRevisions(articleId: number, limit = 30) {
    return await this.maintenanceRepo.listArticleRevisions(articleId, limit);
  }

  async getArticleRevision(articleId: number, revisionId: number) {
    return await this.maintenanceRepo.getArticleRevision(articleId, revisionId);
  }

  async deleteArticleRevisionsByArticleIds(
    articleIds: number[] = [],
    externalQuery?: QueryExecutor,
  ) {
    return await this.maintenanceRepo.deleteArticleRevisionsByArticleIds(articleIds, externalQuery);
  }

  async remapArticleRevisionIds(
    idMapping: Map<number, number>,
    deletedArticleIds: number[] = [],
    externalQuery?: QueryExecutor,
  ) {
    return await this.maintenanceRepo.remapArticleRevisionIds(
      idMapping,
      deletedArticleIds,
      externalQuery,
    );
  }

  async reorderArticlesStructured(hooks?: {
    deleteArticleIds?: (articleIds: number[], query: QueryExecutor) => Promise<void>;
    remapArticleIds?: (
      idMapping: Map<number, number>,
      deletedArticleIds: number[],
      query: QueryExecutor,
    ) => Promise<void>;
  }) {
    return await this.maintenanceRepo.reorderArticlesStructured(hooks);
  }

  async fixNegativeArticleIdsStructured(hooks?: {
    remapArticleIds?: (
      idMapping: Map<number, number>,
      deletedArticleIds: number[],
      query: QueryExecutor,
    ) => Promise<void>;
  }) {
    return await this.maintenanceRepo.fixNegativeArticleIdsStructured(hooks);
  }

  async cleanupTempArticleIdsStructured(hooks?: {
    deleteArticleIds?: (articleIds: number[], query: QueryExecutor) => Promise<void>;
  }) {
    return await this.maintenanceRepo.cleanupTempArticleIdsStructured(hooks);
  }

  async cleanupDuplicateArticlePathnamesStructured() {
    return await this.maintenanceRepo.cleanupDuplicateArticlePathnamesStructured();
  }
}
