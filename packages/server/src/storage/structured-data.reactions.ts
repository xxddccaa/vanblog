import type { QueryResult } from 'pg';
import { normalizeContentFormat } from 'src/types/content-format';
import {
  REACTION_TYPES,
  type ArticleReactionSummary,
  type ReactionType,
  type TopReactedArticleItem,
  type TopViewedArticleInsight,
  type WelcomeInsightsPayload,
  createEmptyReactionCounts,
} from 'src/types/reaction.dto';
import { buildPublicDiscoverableArticleSql } from 'src/utils/publicArticlePolicy';
import { PostgresStoreService } from './postgres-store.service';
import { asDate, normalizeNumericId } from './structured-data.mappers';

type QueryRunner = <T = any>(sql: string, params?: any[]) => Promise<QueryResult<T>>;

export interface BackupArticleReactionRow {
  articleId: number;
  reaction: ReactionType;
  voterHashHex: string;
  createdAt: Date;
}

const VOTER_HASH_HEX_PATTERN = /^[0-9a-f]{64}$/i;
const REACTION_SET = new Set<string>(REACTION_TYPES);

export class StructuredDataReactionsRepository {
  constructor(private readonly store: PostgresStoreService) {}

  private async runInTransaction<T>(task: (query: QueryRunner) => Promise<T>): Promise<T> {
    if (typeof (this.store as any).withTransaction === 'function') {
      return await this.store.withTransaction(task);
    }
    return await task((sql, params = []) => this.store.query(sql, params));
  }

  private toDate(value: unknown): Date {
    const dt = new Date(asDate(value as any));
    return Number.isNaN(dt.getTime()) ? new Date() : dt;
  }

  private assertValidVoterHash(voterHash: Buffer) {
    if (!Buffer.isBuffer(voterHash) || voterHash.length !== 32) {
      throw new Error('voterHash must be a 32-byte Buffer');
    }
  }

  async getArticleReactionSummary(
    articleId: number,
    voterHash: Buffer | null,
    queryFn?: QueryRunner,
  ): Promise<ArticleReactionSummary> {
    const normalizedArticleId = normalizeNumericId(articleId);
    if (normalizedArticleId === null || normalizedArticleId <= 0) {
      return { counts: createEmptyReactionCounts(), mine: [] };
    }
    if (voterHash !== null) {
      this.assertValidVoterHash(voterHash);
    }
    const query: QueryRunner =
      queryFn || ((sql, params = []) => this.store.query(sql, params));
    const result = await query<{
      reaction: string;
      total: number | string;
      mine: boolean | null;
    }>(
      `
        SELECT
          reaction,
          COUNT(*)::int AS total,
          CASE
            WHEN $2::bytea IS NOT NULL THEN BOOL_OR(voter_hash = $2::bytea)
            ELSE FALSE
          END AS mine
        FROM vanblog_article_reactions
        WHERE article_id = $1
        GROUP BY reaction
      `,
      [normalizedArticleId, voterHash],
    );

    const counts = createEmptyReactionCounts();
    const mineSet = new Set<ReactionType>();
    for (const row of result.rows || []) {
      const key = String(row.reaction || '') as ReactionType;
      if (!REACTION_SET.has(key)) {
        continue;
      }
      counts[key] = Math.max(0, Number(row.total || 0));
      if (row.mine) {
        mineSet.add(key);
      }
    }

    return {
      counts,
      mine: REACTION_TYPES.filter((type) => mineSet.has(type)),
    };
  }

  async setArticleReaction(
    articleId: number,
    reaction: ReactionType,
    voterHash: Buffer,
    active: boolean,
  ): Promise<ArticleReactionSummary> {
    const normalizedArticleId = normalizeNumericId(articleId);
    if (normalizedArticleId === null || normalizedArticleId <= 0) {
      throw new Error('Invalid article ID for reaction');
    }
    if (!REACTION_SET.has(reaction)) {
      throw new Error('Unsupported reaction type');
    }
    this.assertValidVoterHash(voterHash);

    return await this.runInTransaction(async (query) => {
      // Serialize concurrent active=true/false writes for the same visitor+article+reaction.
      await query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', [
        'vanblog_reaction',
        `${normalizedArticleId}:${reaction}:${voterHash.toString('hex')}`,
      ]);

      if (active) {
        await query(
          `
            INSERT INTO vanblog_article_reactions (article_id, reaction, voter_hash, created_at)
            VALUES ($1, $2, $3, NOW())
            ON CONFLICT (article_id, reaction, voter_hash) DO NOTHING
          `,
          [normalizedArticleId, reaction, voterHash],
        );
      } else {
        await query(
          `
            DELETE FROM vanblog_article_reactions
            WHERE article_id = $1
              AND reaction = $2
              AND voter_hash = $3
          `,
          [normalizedArticleId, reaction, voterHash],
        );
      }

      return await this.getArticleReactionSummary(normalizedArticleId, voterHash, query);
    });
  }

  async countAllReactions(): Promise<number> {
    const res = await this.store.query<{ total: string }>(
      'SELECT COUNT(*)::text AS total FROM vanblog_article_reactions',
    );
    return Number(res.rows[0]?.total || 0);
  }

  async clearAllReactions(): Promise<number> {
    const res = await this.store.query(
      'DELETE FROM vanblog_article_reactions',
    );
    return Number(res.rowCount || 0);
  }

  async deleteReactionsByArticleIds(articleIds: number[] = []): Promise<void> {
    const normalizedIds = Array.from(
      new Set(
        (articleIds || [])
          .map((id) => normalizeNumericId(id))
          .filter((id): id is number => id !== null && id > 0),
      ),
    );
    if (!normalizedIds.length) {
      return;
    }
    await this.store.query(
      'DELETE FROM vanblog_article_reactions WHERE article_id = ANY($1::bigint[])',
      [normalizedIds],
    );
  }

  async remapReactionArticleIds(
    idMapping: Map<number, number>,
    deletedArticleIds: number[] = [],
  ): Promise<void> {
    await this.deleteReactionsByArticleIds(deletedArticleIds);
    const changes: Array<{ oldId: number; newId: number }> = [];
    for (const [rawOldId, rawNewId] of idMapping.entries()) {
      const oldId = normalizeNumericId(rawOldId);
      const newId = normalizeNumericId(rawNewId);
      if (oldId === null || newId === null || oldId <= 0 || newId <= 0 || oldId === newId) {
        continue;
      }
      changes.push({ oldId, newId });
    }
    if (!changes.length) {
      return;
    }

    const oldToNew = new Map(changes.map((entry) => [entry.oldId, entry.newId]));
    const sourceOldIds = changes.map((entry) => entry.oldId);

    await this.runInTransaction(async (query) => {
      await query('SELECT pg_advisory_xact_lock(hashtext($1), 0)', ['vanblog_reaction_remap']);
      const existingRes = await query<{
        article_id: string;
        reaction: string;
        voter_hash: Buffer;
        created_at: Date;
      }>(
        `
          SELECT article_id::text AS article_id, reaction, voter_hash, created_at
          FROM vanblog_article_reactions
          WHERE article_id = ANY($1::bigint[])
        `,
        [sourceOldIds],
      );
      if (!existingRes.rows.length) {
        return;
      }

      await query('DELETE FROM vanblog_article_reactions WHERE article_id = ANY($1::bigint[])', [
        sourceOldIds,
      ]);

      const deduped = new Map<
        string,
        { articleId: number; reaction: ReactionType; voterHash: Buffer; createdAt: Date }
      >();
      for (const row of existingRes.rows) {
        const oldId = Number(row.article_id);
        const targetId = oldToNew.get(oldId) ?? oldId;
        const reaction = String(row.reaction || '') as ReactionType;
        if (!REACTION_SET.has(reaction) || !Buffer.isBuffer(row.voter_hash) || row.voter_hash.length !== 32) {
          continue;
        }
        const key = `${targetId}:${reaction}:${row.voter_hash.toString('hex')}`;
        const candidateDate = this.toDate(row.created_at);
        const existing = deduped.get(key);
        if (!existing || candidateDate.getTime() < existing.createdAt.getTime()) {
          deduped.set(key, {
            articleId: targetId,
            reaction,
            voterHash: row.voter_hash,
            createdAt: candidateDate,
          });
        }
      }

      if (deduped.size === 0) {
        return;
      }

      const entries = Array.from(deduped.values());
      const aIds = entries.map((e) => e.articleId);
      const reactions = entries.map((e) => e.reaction);
      const hashes = entries.map((e) => e.voterHash);
      const createdDates = entries.map((e) => e.createdAt);

      await query(
        `
          INSERT INTO vanblog_article_reactions (article_id, reaction, voter_hash, created_at)
          SELECT a_id, react, v_hash, ts
          FROM unnest($1::bigint[], $2::text[], $3::bytea[], $4::timestamptz[])
            AS t(a_id, react, v_hash, ts)
          ON CONFLICT (article_id, reaction, voter_hash) DO NOTHING
        `,
        [aIds, reactions, hashes, createdDates],
      );
    });
  }

  async exportAllReactionsForBackup(): Promise<BackupArticleReactionRow[]> {
    const res = await this.store.query<{
      article_id: string;
      reaction: string;
      voter_hash_hex: string;
      created_at: Date;
    }>(
      `
        SELECT
          article_id::text AS article_id,
          reaction,
          encode(voter_hash, 'hex') AS voter_hash_hex,
          created_at
        FROM vanblog_article_reactions
        ORDER BY created_at ASC, article_id ASC, reaction ASC
      `,
    );

    const rows: BackupArticleReactionRow[] = [];
    for (const row of res.rows || []) {
      const articleId = normalizeNumericId(row.article_id);
      const reaction = String(row.reaction || '') as ReactionType;
      const voterHashHex = String(row.voter_hash_hex || '').trim().toLowerCase();
      if (
        articleId === null ||
        articleId <= 0 ||
        !REACTION_SET.has(reaction) ||
        !VOTER_HASH_HEX_PATTERN.test(voterHashHex)
      ) {
        continue;
      }
      rows.push({
        articleId,
        reaction,
        voterHashHex,
        createdAt: this.toDate(row.created_at),
      });
    }
    return rows;
  }

  async restoreReactionsForBackup(
    reactionRows: any[],
    options: {
      articleIdMap?: Map<number, number>;
      ambiguousOldIds?: Set<number>;
      replaceAll?: boolean;
    } = {},
  ): Promise<{ restoredCount: number; skippedCount: number }> {
    const rawRows = Array.isArray(reactionRows) ? reactionRows : [];
    const replaceAll = Boolean(options.replaceAll);
    if (!rawRows.length) {
      if (replaceAll) {
        await this.clearAllReactions();
      }
      return { restoredCount: 0, skippedCount: 0 };
    }

    const articleIdMap = options.articleIdMap;
    const ambiguousOldIds = options.ambiguousOldIds || new Set<number>();

    return await this.runInTransaction(async (query) => {
      if (replaceAll) {
        await query('DELETE FROM vanblog_article_reactions');
      }

      const validArticlesRes = await query<{ id: string }>(
        'SELECT id::text AS id FROM vanblog_articles WHERE deleted = FALSE',
      );
      const validArticleIds = new Set(validArticlesRes.rows.map((row) => Number(row.id)));

      let skippedCount = 0;
      const deduped = new Map<
        string,
        { articleId: number; reaction: ReactionType; voterHash: Buffer; createdAt: Date }
      >();

      for (const rawRow of rawRows) {
        const rawArticleId = normalizeNumericId(rawRow?.articleId);
        const reaction = String(rawRow?.reaction || '') as ReactionType;
        const voterHashHex = String(rawRow?.voterHashHex || '').trim().toLowerCase();
        if (
          rawArticleId === null ||
          rawArticleId <= 0 ||
          !REACTION_SET.has(reaction) ||
          !VOTER_HASH_HEX_PATTERN.test(voterHashHex)
        ) {
          skippedCount += 1;
          continue;
        }
        if (ambiguousOldIds.has(rawArticleId)) {
          skippedCount += 1;
          continue;
        }
        const resolvedArticleId = articleIdMap?.has(rawArticleId)
          ? articleIdMap.get(rawArticleId)!
          : rawArticleId;
        if (!validArticleIds.has(resolvedArticleId)) {
          skippedCount += 1;
          continue;
        }
        const key = `${resolvedArticleId}:${reaction}:${voterHashHex}`;
        const candidateDate = this.toDate(rawRow?.createdAt);
        const existing = deduped.get(key);
        if (!existing || candidateDate.getTime() < existing.createdAt.getTime()) {
          deduped.set(key, {
            articleId: resolvedArticleId,
            reaction,
            voterHash: Buffer.from(voterHashHex, 'hex'),
            createdAt: candidateDate,
          });
        }
      }

      const entries = Array.from(deduped.values());
      const CHUNK_SIZE = 500;
      for (let i = 0; i < entries.length; i += CHUNK_SIZE) {
        const slice = entries.slice(i, i + CHUNK_SIZE);
        await query(
          `
            INSERT INTO vanblog_article_reactions (article_id, reaction, voter_hash, created_at)
            SELECT a_id, react, v_hash, ts
            FROM unnest($1::bigint[], $2::text[], $3::bytea[], $4::timestamptz[])
              AS t(a_id, react, v_hash, ts)
            ON CONFLICT (article_id, reaction, voter_hash) DO NOTHING
          `,
          [
            slice.map((item) => item.articleId),
            slice.map((item) => item.reaction),
            slice.map((item) => item.voterHash),
            slice.map((item) => item.createdAt),
          ],
        );
      }

      return {
        restoredCount: entries.length,
        skippedCount,
      };
    });
  }

  async getWelcomeInsights(options: { days?: number; limit?: number } = {}): Promise<WelcomeInsightsPayload> {
    const days = Math.min(Math.max(Math.trunc(Number(options.days || 7)), 1), 90);
    const limit = Math.min(Math.max(Math.trunc(Number(options.limit || 5)), 1), 20);
    const sinceDate = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const discoverableSql = buildPublicDiscoverableArticleSql('a');

    const [summaryRes, topReactedRes, topViewedRes] = await Promise.all([
      this.store.query<{
        total_published_series: number;
        published_series: number;
        published_works: number;
        active_reactions: number;
        period_reactions: number;
      }>(
        `
          SELECT
            (SELECT COUNT(*)::int FROM vanblog_series WHERE status = 'published') AS total_published_series,
            (
              SELECT COUNT(DISTINCT s.id)::int
              FROM vanblog_series s
              INNER JOIN vanblog_series_items si ON si.series_id = s.id
              INNER JOIN vanblog_articles a ON a.id = si.article_id
              WHERE s.status = 'published'
                AND ${discoverableSql}
            ) AS published_series,
            (
              SELECT COUNT(*)::int
              FROM vanblog_articles a
              WHERE a.content_format = 'html'
                AND ${discoverableSql}
            ) AS published_works,
            (
              SELECT COUNT(*)::int
              FROM vanblog_article_reactions r
              INNER JOIN vanblog_articles a ON a.id = r.article_id
              WHERE a.deleted = FALSE
            ) AS active_reactions,
            (
              SELECT COUNT(*)::int
              FROM vanblog_article_reactions r
              INNER JOIN vanblog_articles a ON a.id = r.article_id
              WHERE a.deleted = FALSE
                AND r.created_at >= $1
            ) AS period_reactions
        `,
        [sinceDate],
      ),
      this.store.query<{
        id: string;
        title: string;
        pathname: string | null;
        content_format: string;
        viewer: number;
        reaction_count: number;
        period_reaction_count: number;
        like_count: number;
        fire_count: number;
        idea_count: number;
        celebrate_count: number;
      }>(
        `
          SELECT
            a.id::text AS id,
            a.title,
            a.pathname,
            a.content_format,
            COALESCE(a.viewer, 0)::int AS viewer,
            COUNT(*)::int AS reaction_count,
            COUNT(*) FILTER (WHERE r.created_at >= $1)::int AS period_reaction_count,
            COUNT(*) FILTER (WHERE r.reaction = 'like')::int AS like_count,
            COUNT(*) FILTER (WHERE r.reaction = 'fire')::int AS fire_count,
            COUNT(*) FILTER (WHERE r.reaction = 'idea')::int AS idea_count,
            COUNT(*) FILTER (WHERE r.reaction = 'celebrate')::int AS celebrate_count
          FROM vanblog_article_reactions r
          INNER JOIN vanblog_articles a ON a.id = r.article_id
          WHERE a.deleted = FALSE
          GROUP BY a.id, a.title, a.pathname, a.content_format, a.viewer
          ORDER BY reaction_count DESC, period_reaction_count DESC, a.id DESC
          LIMIT $2
        `,
        [sinceDate, limit],
      ),
      this.store.query<{
        id: string;
        title: string;
        pathname: string | null;
        content_format: string;
        viewer: number;
        visited: number;
      }>(
        `
          SELECT
            a.id::text AS id,
            a.title,
            a.pathname,
            a.content_format,
            COALESCE(a.viewer, 0)::int AS viewer,
            COALESCE(a.visited, 0)::int AS visited
          FROM vanblog_articles a
          WHERE a.deleted = FALSE
          ORDER BY COALESCE(a.viewer, 0) DESC, a.id DESC
          LIMIT $1
        `,
        [limit],
      ),
    ]);

    const summary = summaryRes.rows[0] || ({} as any);
    const topReactedArticles: TopReactedArticleItem[] = (topReactedRes.rows || []).map((row) => ({
      id: Number(row.id),
      title: String(row.title || ''),
      pathname: row.pathname ? String(row.pathname) : null,
      contentFormat: normalizeContentFormat(row.content_format),
      reactionCount: Number(row.reaction_count || 0),
      periodReactionCount: Number(row.period_reaction_count || 0),
      breakdown: {
        like: Number(row.like_count || 0),
        fire: Number(row.fire_count || 0),
        idea: Number(row.idea_count || 0),
        celebrate: Number(row.celebrate_count || 0),
      },
      viewer: Number(row.viewer || 0),
    }));

    const topViewedArticles: TopViewedArticleInsight[] = (topViewedRes.rows || []).map((row) => ({
      id: Number(row.id),
      title: String(row.title || ''),
      pathname: row.pathname ? String(row.pathname) : null,
      contentFormat: normalizeContentFormat(row.content_format),
      viewer: Number(row.viewer || 0),
      visited: Number(row.visited || 0),
    }));

    return {
      days,
      publishedSeries: Number(summary.published_series || 0),
      totalPublishedSeries: Number(summary.total_published_series || 0),
      publishedWorks: Number(summary.published_works || 0),
      activeReactions: Number(summary.active_reactions || 0),
      periodReactions: Number(summary.period_reactions || 0),
      topReactedArticles,
      topViewedArticles,
    };
  }
}
