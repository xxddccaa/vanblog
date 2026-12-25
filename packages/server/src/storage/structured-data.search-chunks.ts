import { PostgresStoreService } from './postgres-store.service';
import { ensureSearchChunkVectorColumn } from './structured-data.schema';
import {
  SearchChunkInput,
  SearchChunkStats,
  SearchSourceType,
  SearchVisibility,
} from 'src/types/search.dto';

export interface SearchHybridRow {
  source_type: SearchSourceType;
  source_id: string;
  pathname: string | null;
  title: string;
  heading: string | null;
  heading_anchor: string | null;
  category: string | null;
  categories: string[];
  tags: string[];
  content_plain: string;
  source_created_at: Date | string;
  source_updated_at: Date | string;
  kw_rank: number | null;
  sem_rank: number | null;
  rrf_score: number;
}

export interface PendingEmbeddingChunkRow {
  id: number;
  visibility: SearchVisibility;
  source_type: SearchSourceType;
  source_id: string;
  title: string;
  heading: string | null;
  category: string | null;
  tags: string[];
  content_plain: string;
  content_hash: string;
  embedding_profile?: string | null;
}

export interface SearchHybridQueryOptions {
  visibility: SearchVisibility;
  tsQueryInput: string;
  rawQuery: string;
  queryVector?: number[] | null;
  dimensions?: number;
  embeddingProfile?: string | null;
  sourceTypes?: SearchSourceType[];
  limit?: number;
  minSemanticSimilarity?: number;
  rrfK?: number;
}

export interface RelatedSemanticArticleCandidate {
  articleId: number;
  similarity: number;
  sourceCreatedAt: Date | string;
}

export function formatVectorLiteral(values: number[]): string {
  if (!Array.isArray(values) || values.length === 0) {
    throw new Error('Vector must not be empty');
  }
  const sanitized = values.map((val) => {
    const num = Number(val);
    return Number.isFinite(num) ? num : 0;
  });
  const normSq = sanitized.reduce((acc, val) => acc + val * val, 0);
  if (normSq <= 0) {
    throw new Error('Vector must have non-zero magnitude');
  }
  return `[${sanitized.join(',')}]`;
}

export function escapeSqlLikePattern(value: string): string {
  return String(value || '').replace(/[\\%_]/g, (match) => `\\${match}`);
}

export class StructuredDataSearchChunksRepository {
  private pgvectorAvailableCache: boolean | null = null;
  private vectorDimensionsCache = 1024;

  constructor(private readonly store: PostgresStoreService) {}

  private getQueryFn() {
    return (sql: string, params: any[] = []) => this.store.query(sql, params);
  }

  private async runTx<T>(
    callback: (query: <R = any>(sql: string, params?: any[]) => Promise<{ rows: R[]; rowCount?: number | null }>) => Promise<T>,
  ): Promise<T> {
    if (typeof (this.store as any).withTransaction === 'function') {
      return await (this.store as any).withTransaction(callback);
    }
    const queryFn = this.getQueryFn();
    return await callback((sql, params = []) => queryFn(sql, params));
  }

  async isPgvectorAvailable(): Promise<boolean> {
    if (this.pgvectorAvailableCache !== null) {
      return this.pgvectorAvailableCache;
    }
    try {
      const res = await this.store.query(
        `SELECT 1 FROM pg_type WHERE typname = 'halfvec' LIMIT 1`,
      );
      const available = Array.isArray(res?.rows) && res.rows.length > 0;
      this.pgvectorAvailableCache = available;
      return available;
    } catch {
      this.pgvectorAvailableCache = false;
      return false;
    }
  }

  async syncVectorDimensions(dimensions: number): Promise<{
    pgvectorAvailable: boolean;
    dimensionsChanged: boolean;
    dimensions: number;
  }> {
    const res = await ensureSearchChunkVectorColumn(this.store, dimensions);
    this.pgvectorAvailableCache = res.pgvectorAvailable;
    this.vectorDimensionsCache = res.dimensions;
    return res;
  }

  async invalidateAllEmbeddings(): Promise<void> {
    if (!(await this.isPgvectorAvailable())) {
      return;
    }
    await this.store.query(
      `UPDATE vanblog_search_chunks SET embedding = NULL, embedding_profile = NULL`,
    );
  }

  async replaceSourceChunks(
    visibility: SearchVisibility,
    sourceType: SearchSourceType,
    sourceId: string,
    chunks: SearchChunkInput[],
    embeddingProfile?: string | null,
  ): Promise<void> {
    const hasVector = await this.isPgvectorAvailable();
    const idStr = String(sourceId);
    const normalizedProfile = embeddingProfile ? String(embeddingProfile) : null;

    await this.runTx(async (query) => {
      const preservedVectors = new Map<string, { vec: string; profile: string | null }>();
      if (hasVector && chunks.length > 0) {
        const existingRes = await query<{
          content_hash: string;
          embedding_text: string;
          embedding_profile: string | null;
        }>(
          normalizedProfile
            ? `
                SELECT DISTINCT ON (content_hash)
                  content_hash,
                  embedding::text AS embedding_text,
                  embedding_profile
                FROM vanblog_search_chunks
                WHERE visibility = $1
                  AND source_type = $2
                  AND source_id = $3
                  AND embedding IS NOT NULL
                  AND (embedding_profile IS NULL OR embedding_profile = $4)
              `
            : `
                SELECT DISTINCT ON (content_hash)
                  content_hash,
                  embedding::text AS embedding_text,
                  embedding_profile
                FROM vanblog_search_chunks
                WHERE visibility = $1
                  AND source_type = $2
                  AND source_id = $3
                  AND embedding IS NOT NULL
              `,
          normalizedProfile
            ? [visibility, sourceType, idStr, normalizedProfile]
            : [visibility, sourceType, idStr],
        );
        for (const row of existingRes?.rows || []) {
          if (row?.content_hash && row?.embedding_text) {
            preservedVectors.set(row.content_hash, {
              vec: row.embedding_text,
              profile: row.embedding_profile || normalizedProfile,
            });
          }
        }
      }

      await query(
        `
          DELETE FROM vanblog_search_chunks
          WHERE visibility = $1
            AND source_type = $2
            AND source_id = $3
        `,
        [visibility, sourceType, idStr],
      );

      for (const chunk of chunks) {
        const preserved = hasVector ? preservedVectors.get(chunk.contentHash) ?? null : null;
        if (hasVector) {
          await query(
            `
              INSERT INTO vanblog_search_chunks (
                visibility, source_type, source_id, chunk_index, pathname, title,
                heading, heading_anchor, category, categories, tags, content_plain,
                search_vector, content_hash, embedding, embedding_profile, source_created_at, source_updated_at, updated_at
              ) VALUES (
                $1, $2, $3, $4, $5, $6,
                $7, $8, $9, $10::text[], $11::text[], $12,
                (
                  setweight(to_tsvector('simple', COALESCE($13, '')), 'A') ||
                  setweight(to_tsvector('simple', COALESCE($14, '')), 'B') ||
                  setweight(to_tsvector('simple', COALESCE($15, '')), 'B') ||
                  setweight(to_tsvector('simple', COALESCE($16, '')), 'D')
                ),
                $17,
                $18::halfvec,
                $19,
                $20, $21, NOW()
              )
            `,
            [
              chunk.visibility,
              chunk.sourceType,
              idStr,
              chunk.chunkIndex,
              chunk.pathname || null,
              chunk.title,
              chunk.heading || null,
              chunk.headingAnchor || null,
              chunk.category || null,
              chunk.categories || [],
              chunk.tags || [],
              chunk.contentPlain,
              chunk.tokenizedTitle,
              chunk.tokenizedMeta,
              chunk.tokenizedHeading,
              chunk.tokenizedContent,
              chunk.contentHash,
              preserved?.vec ?? null,
              preserved?.vec ? preserved.profile || normalizedProfile : null,
              chunk.sourceCreatedAt,
              chunk.sourceUpdatedAt,
            ],
          );
        } else {
          await query(
            `
              INSERT INTO vanblog_search_chunks (
                visibility, source_type, source_id, chunk_index, pathname, title,
                heading, heading_anchor, category, categories, tags, content_plain,
                search_vector, content_hash, source_created_at, source_updated_at, updated_at
              ) VALUES (
                $1, $2, $3, $4, $5, $6,
                $7, $8, $9, $10::text[], $11::text[], $12,
                (
                  setweight(to_tsvector('simple', COALESCE($13, '')), 'A') ||
                  setweight(to_tsvector('simple', COALESCE($14, '')), 'B') ||
                  setweight(to_tsvector('simple', COALESCE($15, '')), 'B') ||
                  setweight(to_tsvector('simple', COALESCE($16, '')), 'D')
                ),
                $17,
                $18, $19, NOW()
              )
            `,
            [
              chunk.visibility,
              chunk.sourceType,
              idStr,
              chunk.chunkIndex,
              chunk.pathname || null,
              chunk.title,
              chunk.heading || null,
              chunk.headingAnchor || null,
              chunk.category || null,
              chunk.categories || [],
              chunk.tags || [],
              chunk.contentPlain,
              chunk.tokenizedTitle,
              chunk.tokenizedMeta,
              chunk.tokenizedHeading,
              chunk.tokenizedContent,
              chunk.contentHash,
              chunk.sourceCreatedAt,
              chunk.sourceUpdatedAt,
            ],
          );
        }
      }
    });
  }

  async deleteSourceChunks(
    sourceType: SearchSourceType,
    sourceId: string,
    visibility?: SearchVisibility,
  ): Promise<void> {
    if (visibility) {
      await this.store.query(
        `DELETE FROM vanblog_search_chunks WHERE visibility = $1 AND source_type = $2 AND source_id = $3`,
        [visibility, sourceType, String(sourceId)],
      );
      return;
    }
    await this.store.query(
      `DELETE FROM vanblog_search_chunks WHERE source_type = $1 AND source_id = $2`,
      [sourceType, String(sourceId)],
    );
  }

  async deleteStaleSourcesForVisibility(
    visibility: SearchVisibility,
    sourceType: SearchSourceType,
    activeSourceIds: string[],
  ): Promise<void> {
    if (!activeSourceIds.length) {
      await this.store.query(
        `DELETE FROM vanblog_search_chunks WHERE visibility = $1 AND source_type = $2`,
        [visibility, sourceType],
      );
      return;
    }
    await this.store.query(
      `
        DELETE FROM vanblog_search_chunks
        WHERE visibility = $1
          AND source_type = $2
          AND NOT (source_id = ANY($3::text[]))
      `,
      [visibility, sourceType, activeSourceIds.map(String)],
    );
  }

  async clearVisibilityChunks(visibility: SearchVisibility): Promise<void> {
    await this.store.query(`DELETE FROM vanblog_search_chunks WHERE visibility = $1`, [visibility]);
  }

  async listPendingEmbeddingChunks(limit = 32): Promise<PendingEmbeddingChunkRow[]> {
    if (!(await this.isPgvectorAvailable())) {
      return [];
    }
    const safeLimit = Math.max(1, Math.min(200, Math.trunc(limit)));
    const result = await this.store.query<PendingEmbeddingChunkRow>(
      `
        SELECT
          id,
          visibility,
          source_type,
          source_id,
          title,
          heading,
          category,
          tags,
          content_plain,
          content_hash
        FROM vanblog_search_chunks
        WHERE embedding IS NULL
        ORDER BY
          CASE WHEN visibility = 'public' THEN 0 ELSE 1 END ASC,
          source_updated_at DESC,
          id ASC
        LIMIT $1
      `,
      [safeLimit],
    );
    return result.rows || [];
  }

  async findReusableEmbeddingByContentHash(
    contentHash: string,
    embeddingProfile?: string | null,
  ): Promise<string | null> {
    if (!contentHash || !(await this.isPgvectorAvailable())) {
      return null;
    }
    const normalizedProfile = embeddingProfile ? String(embeddingProfile) : null;
    const res = await this.store.query<{ embedding_text: string }>(
      normalizedProfile
        ? `
            SELECT embedding::text AS embedding_text
            FROM vanblog_search_chunks
            WHERE content_hash = $1
              AND embedding IS NOT NULL
              AND (embedding_profile IS NULL OR embedding_profile = $2)
            LIMIT 1
          `
        : `
            SELECT embedding::text AS embedding_text
            FROM vanblog_search_chunks
            WHERE content_hash = $1
              AND embedding IS NOT NULL
            LIMIT 1
          `,
      normalizedProfile ? [contentHash, normalizedProfile] : [contentHash],
    );
    return res.rows?.[0]?.embedding_text || null;
  }

  async updateChunkEmbeddings(
    updates: Array<{ id: number; contentHash: string; vector: number[] | string; profile?: string }>,
  ): Promise<void> {
    if (!updates.length || !(await this.isPgvectorAvailable())) {
      return;
    }
    const ids: number[] = [];
    const hashes: string[] = [];
    const vectors: string[] = [];
    const profiles: Array<string | null> = [];
    for (const item of updates) {
      const literal =
        typeof item.vector === 'string' ? item.vector : formatVectorLiteral(item.vector);
      ids.push(Number(item.id));
      hashes.push(String(item.contentHash));
      vectors.push(literal);
      profiles.push(item.profile ? String(item.profile) : null);
    }
    await this.store.query(
      `
        UPDATE vanblog_search_chunks AS c
        SET embedding = u.vec::halfvec,
            embedding_profile = COALESCE(u.profile, c.embedding_profile),
            updated_at = NOW()
        FROM unnest($1::bigint[], $2::text[], $3::text[], $4::text[]) AS u(id, content_hash, vec, profile)
        WHERE c.id = u.id
          AND c.content_hash = u.content_hash
      `,
      [ids, hashes, vectors, profiles],
    );
  }

  async getChunkStats(): Promise<SearchChunkStats> {
    const pgvectorAvailable = await this.isPgvectorAvailable();
    const res = await this.store.query<{
      total_chunks: string;
      public_chunks: string;
      admin_chunks: string;
      embedded_chunks: string;
    }>(
      pgvectorAvailable
        ? `
            SELECT
              COUNT(*)::text AS total_chunks,
              COUNT(*) FILTER (WHERE visibility = 'public')::text AS public_chunks,
              COUNT(*) FILTER (WHERE visibility = 'admin')::text AS admin_chunks,
              COUNT(*) FILTER (WHERE embedding IS NOT NULL)::text AS embedded_chunks
            FROM vanblog_search_chunks
          `
        : `
            SELECT
              COUNT(*)::text AS total_chunks,
              COUNT(*) FILTER (WHERE visibility = 'public')::text AS public_chunks,
              COUNT(*) FILTER (WHERE visibility = 'admin')::text AS admin_chunks,
              '0'::text AS embedded_chunks
            FROM vanblog_search_chunks
          `,
    );
    const row = res.rows?.[0];
    const totalChunks = Number(row?.total_chunks || 0);
    const embeddedChunks = pgvectorAvailable ? Number(row?.embedded_chunks || 0) : 0;
    return {
      pgvectorAvailable,
      vectorDimensions: this.vectorDimensionsCache,
      totalChunks,
      publicChunks: Number(row?.public_chunks || 0),
      adminChunks: Number(row?.admin_chunks || 0),
      embeddedChunks,
      pendingEmbeddingChunks: pgvectorAvailable ? Math.max(0, totalChunks - embeddedChunks) : 0,
    };
  }

  /**
   * Executes single-CTE hybrid keyword + semantic RRF retrieval, deduplicated at
   * `(source_type, source_id)` level keeping each item's highest-scoring chunk.
   * For `visibility = 'public'`, enforces live `vanblog_articles` / `vanblog_categories`
   * visibility checks at query time as defense-in-depth against stale index state.
   */
  async searchHybridChunks(options: SearchHybridQueryOptions): Promise<SearchHybridRow[]> {
    const visibility = options.visibility;
    const rawQuery = String(options.rawQuery || '').trim();
    const escapedLikeQuery = escapeSqlLikePattern(rawQuery);
    const tsQueryInput = String(options.tsQueryInput || '').trim();
    let vectorLiteral: string | null = null;
    if (Array.isArray(options.queryVector) && options.queryVector.length > 0) {
      try {
        vectorLiteral = formatVectorLiteral(options.queryVector);
      } catch {
        vectorLiteral = null;
      }
    }
    const hasVectorQuery = Boolean(vectorLiteral) && (await this.isPgvectorAvailable());

    if (!rawQuery && !hasVectorQuery) {
      return [];
    }

    const limit = Math.max(1, Math.min(100, Math.trunc(options.limit || 20)));
    const candidateLimit = Math.min(200, Math.max(40, limit * 4));
    const rrfK = Math.max(1, Math.trunc(options.rrfK || 60));
    const minSimilarity = Math.min(0.95, Math.max(0.05, options.minSemanticSimilarity ?? 0.28));
    const maxCosineDistance = 1 - minSimilarity;

    const params: any[] = [visibility];
    const addParam = (val: any) => {
      params.push(val);
      return `$${params.length}`;
    };

    const rawParam = addParam(escapedLikeQuery);
    const tsParam = addParam(tsQueryInput);
    const tsTokens = tsQueryInput ? tsQueryInput.split(/\s+/).filter(Boolean) : [];
    const relaxedTsInput = tsTokens.length >= 3 ? tsTokens.join(' OR ') : '';
    const relaxedTsParam = addParam(relaxedTsInput);
    const candidateLimitParam = addParam(candidateLimit);
    const limitParam = addParam(limit);
    const rrfKParam = addParam(rrfK);

    let typeFilterSql = '';
    if (Array.isArray(options.sourceTypes) && options.sourceTypes.length > 0) {
      const typesParam = addParam(options.sourceTypes);
      typeFilterSql = `AND c.source_type = ANY(${typesParam}::text[])`;
    }

    // Double-check live visibility so deleted/hidden/private/password-protected items
    // never leak even if incremental delete hooks are delayed.
    const visibilityJoinSql =
      visibility === 'public'
        ? `
          AND (
            c.source_type <> 'article'
            OR (
              c.source_id ~ '^[0-9]{1,18}$'
              AND EXISTS (
                SELECT 1
                FROM vanblog_articles a
                WHERE a.id = (CASE WHEN c.source_id ~ '^[0-9]{1,18}$' THEN c.source_id::bigint END)
                  AND a.deleted = FALSE
                  AND a.hidden = FALSE
                  AND a.private_flag = FALSE
                  AND NULLIF(BTRIM(COALESCE(a.password, '')), '') IS NULL
                  AND NOT EXISTS (
                    SELECT 1
                    FROM vanblog_categories cat
                    WHERE cat.private_flag = TRUE
                      AND (cat.name = a.category OR cat.name = ANY(a.categories))
                  )
              )
            )
          )
          AND (
            c.source_type <> 'moment'
            OR (
              c.source_id ~ '^[0-9]{1,18}$'
              AND EXISTS (
                SELECT 1
                FROM vanblog_moments m
                WHERE m.id = (CASE WHEN c.source_id ~ '^[0-9]{1,18}$' THEN c.source_id::bigint END)
                  AND m.deleted = FALSE
              )
            )
          )
        `
        : `
          AND (
            c.source_type <> 'document'
            OR (
              c.source_id ~ '^[0-9]{1,18}$'
              AND EXISTS (
                SELECT 1
                FROM vanblog_documents d
                WHERE d.id = (CASE WHEN c.source_id ~ '^[0-9]{1,18}$' THEN c.source_id::bigint END)
                  AND d.deleted = FALSE
              )
            )
          )
        `;

    const keywordEnabled = Boolean(rawQuery || tsQueryInput);
    const kwBranchSql = keywordEnabled
      ? `
        kw_query AS MATERIALIZED (
          SELECT
            CASE WHEN ${tsParam} <> '' THEN websearch_to_tsquery('simple', ${tsParam}) ELSE NULL::tsquery END AS strict_q,
            CASE WHEN ${relaxedTsParam} <> '' THEN websearch_to_tsquery('simple', ${relaxedTsParam}) ELSE NULL::tsquery END AS relaxed_q
        ),
        kw_candidates AS (
          (
            SELECT
              c.id AS chunk_id,
              (1.5 + ts_rank_cd(c.search_vector, q.strict_q))::double precision AS branch_score,
              c.source_updated_at
            FROM vanblog_search_chunks c
            CROSS JOIN kw_query q
            WHERE c.visibility = $1
              AND q.strict_q IS NOT NULL
              AND c.search_vector @@ q.strict_q
              ${typeFilterSql}
              ${visibilityJoinSql}
            ORDER BY branch_score DESC, c.source_updated_at DESC
            LIMIT ${candidateLimitParam}
          )
          UNION ALL
          (
            SELECT
              c.id AS chunk_id,
              (ts_rank_cd(c.search_vector, q.relaxed_q) * 0.5)::double precision AS branch_score,
              c.source_updated_at
            FROM vanblog_search_chunks c
            CROSS JOIN kw_query q
            WHERE c.visibility = $1
              AND q.relaxed_q IS NOT NULL
              AND c.search_vector @@ q.relaxed_q
              ${typeFilterSql}
              ${visibilityJoinSql}
            ORDER BY branch_score DESC, c.source_updated_at DESC
            LIMIT ${candidateLimitParam}
          )
          UNION ALL
          (
            SELECT
              c.id AS chunk_id,
              0.85::double precision AS branch_score,
              c.source_updated_at
            FROM vanblog_search_chunks c
            WHERE c.visibility = $1
              AND ${rawParam} <> ''
              AND c.title ILIKE '%' || ${rawParam} || '%' ESCAPE '\\'
              ${typeFilterSql}
              ${visibilityJoinSql}
            ORDER BY c.source_updated_at DESC
            LIMIT ${candidateLimitParam}
          )
          UNION ALL
          (
            SELECT
              c.id AS chunk_id,
              0.45::double precision AS branch_score,
              c.source_updated_at
            FROM vanblog_search_chunks c
            WHERE c.visibility = $1
              AND ${rawParam} <> ''
              AND c.heading IS NOT NULL
              AND c.heading ILIKE '%' || ${rawParam} || '%' ESCAPE '\\'
              ${typeFilterSql}
              ${visibilityJoinSql}
            ORDER BY c.source_updated_at DESC
            LIMIT ${candidateLimitParam}
          )
          UNION ALL
          (
            SELECT
              c.id AS chunk_id,
              0.2::double precision AS branch_score,
              c.source_updated_at
            FROM vanblog_search_chunks c
            WHERE c.visibility = $1
              AND ${rawParam} <> ''
              AND c.content_plain ILIKE '%' || ${rawParam} || '%' ESCAPE '\\'
              ${typeFilterSql}
              ${visibilityJoinSql}
            ORDER BY c.source_updated_at DESC
            LIMIT ${candidateLimitParam}
          )
        ),
        kw_raw AS (
          SELECT
            chunk_id,
            SUM(branch_score) AS kw_score,
            MAX(source_updated_at) AS source_updated_at
          FROM kw_candidates
          GROUP BY chunk_id
          ORDER BY kw_score DESC, source_updated_at DESC
          LIMIT ${candidateLimitParam}
        ),
        kw_ranked AS (
          SELECT
            chunk_id,
            kw_score,
            ROW_NUMBER() OVER (ORDER BY kw_score DESC, source_updated_at DESC) AS kw_rank
          FROM kw_raw
        )
      `
      : `
        kw_ranked AS (
          SELECT NULL::bigint AS chunk_id, 0::double precision AS kw_score, NULL::bigint AS kw_rank WHERE FALSE
        )
      `;

    let semBranchSql = `
      sem_ranked AS (
        SELECT NULL::bigint AS chunk_id, 0::double precision AS sem_score, NULL::bigint AS sem_rank WHERE FALSE
      )
    `;

    if (hasVectorQuery) {
      const vecParam = addParam(vectorLiteral);
      const maxDistParam = addParam(maxCosineDistance);
      const semOverfetchLimitParam = addParam(
        Array.isArray(options.sourceTypes) && options.sourceTypes.length > 0
          ? Math.min(800, candidateLimit * 4)
          : candidateLimit,
      );
      const profileFilterSql = options.embeddingProfile
        ? `AND (c.embedding_profile IS NULL OR c.embedding_profile = ${addParam(options.embeddingProfile)})`
        : '';
      semBranchSql = `
        sem_candidates AS (
          SELECT
            c.id AS chunk_id,
            c.source_type,
            c.source_id,
            (1.0 - (c.embedding <=> ${vecParam}::halfvec)) AS sem_score,
            (c.embedding <=> ${vecParam}::halfvec) AS vec_distance
          FROM vanblog_search_chunks c
          WHERE c.visibility = $1
            AND c.embedding IS NOT NULL
            ${profileFilterSql}
          ORDER BY c.embedding <=> ${vecParam}::halfvec ASC
          LIMIT ${semOverfetchLimitParam}
        ),
        sem_raw AS (
          SELECT
            c.id AS chunk_id,
            sc.sem_score,
            sc.vec_distance
          FROM sem_candidates sc
          JOIN vanblog_search_chunks c ON c.id = sc.chunk_id
          WHERE sc.vec_distance <= ${maxDistParam}
            ${typeFilterSql}
            ${visibilityJoinSql}
          ORDER BY sc.vec_distance ASC
          LIMIT ${candidateLimitParam}
        ),
        sem_ranked AS (
          SELECT
            chunk_id,
            sem_score,
            ROW_NUMBER() OVER (ORDER BY vec_distance ASC) AS sem_rank
          FROM sem_raw
        )
      `;
    }

    const sql = `
      WITH
      ${kwBranchSql},
      ${semBranchSql},
      fused_chunks AS (
        SELECT
          COALESCE(k.chunk_id, s.chunk_id) AS chunk_id,
          k.kw_rank,
          s.sem_rank,
          (
            COALESCE(1.0 / (${rrfKParam} + k.kw_rank), 0.0)
            + COALESCE(1.0 / (${rrfKParam} + s.sem_rank), 0.0)
          ) AS rrf_score
        FROM kw_ranked k
        FULL OUTER JOIN sem_ranked s ON k.chunk_id = s.chunk_id
      ),
      source_stats AS (
        SELECT
          c.source_type,
          c.source_id,
          MIN(f.kw_rank) AS best_kw_rank,
          MIN(f.sem_rank) AS best_sem_rank,
          (
            COALESCE(1.0 / (${rrfKParam} + MIN(f.kw_rank)), 0.0)
            + COALESCE(1.0 / (${rrfKParam} + MIN(f.sem_rank)), 0.0)
          ) AS source_rrf_score
        FROM fused_chunks f
        JOIN vanblog_search_chunks c ON c.id = f.chunk_id
        GROUP BY c.source_type, c.source_id
      ),
      best_chunks AS (
        SELECT DISTINCT ON (c.source_type, c.source_id)
          c.source_type,
          c.source_id,
          c.pathname,
          c.title,
          c.heading,
          c.heading_anchor,
          c.category,
          c.categories,
          c.tags,
          c.content_plain,
          c.source_created_at,
          c.source_updated_at
        FROM fused_chunks f
        JOIN vanblog_search_chunks c ON c.id = f.chunk_id
        ORDER BY c.source_type, c.source_id, f.rrf_score DESC, c.chunk_index ASC
      ),
      ranked_docs AS (
        SELECT
          b.source_type,
          b.source_id,
          b.pathname,
          b.title,
          b.heading,
          b.heading_anchor,
          b.category,
          b.categories,
          b.tags,
          b.content_plain,
          b.source_created_at,
          b.source_updated_at,
          st.best_kw_rank AS kw_rank,
          st.best_sem_rank AS sem_rank,
          st.source_rrf_score AS rrf_score
        FROM best_chunks b
        JOIN source_stats st
          ON st.source_type = b.source_type
         AND st.source_id = b.source_id
      )
      SELECT *
      FROM ranked_docs
      ORDER BY rrf_score DESC, source_updated_at DESC
      LIMIT ${limitParam}
    `;

    const result = await this.store.query<SearchHybridRow>(sql, params);
    return result.rows || [];
  }

  /**
   * Finds semantically similar public articles for a given article using its
   * stored public chunk embeddings in `vanblog_search_chunks` (halfvec HNSW).
   * Returns empty when pgvector is unavailable or the source article has no
   * indexed embeddings yet so callers can fall back to taxonomy scoring.
   */
  async findRelatedPublicArticleIdsByVector(
    articleId: number,
    options: {
      limit?: number;
      embeddingProfile?: string | null;
      minSimilarity?: number;
      sourceChunkLimit?: number;
    } = {},
  ): Promise<RelatedSemanticArticleCandidate[]> {
    const safeLimit = Math.max(0, Math.min(20, Math.trunc(options.limit ?? 5)));
    if (!Number.isFinite(articleId) || safeLimit === 0) {
      return [];
    }
    if (!(await this.isPgvectorAvailable())) {
      return [];
    }

    try {
      const idStr = String(articleId);
      const normalizedProfile = options.embeddingProfile ? String(options.embeddingProfile) : null;
      const sourceChunkLimit = Math.max(1, Math.min(8, Math.trunc(options.sourceChunkLimit ?? 4)));
      const minSimilarity = Math.min(0.95, Math.max(0.05, options.minSimilarity ?? 0.25));
      const maxCosineDistance = 1 - minSimilarity;
      // Overfetch at the chunk level so HNSW keeps enough unique articles after deduplication.
      const perChunkOverfetch = Math.min(80, Math.max(24, safeLimit * 8));

      const sourceParams: any[] = [idStr, sourceChunkLimit];
      const sourceProfileFilter = normalizedProfile
        ? `AND (embedding_profile IS NULL OR embedding_profile = $3)`
        : '';
      if (normalizedProfile) {
        sourceParams.push(normalizedProfile);
      }

      const sourceRes = await this.store.query<{
        embedding_text: string;
        embedding_profile?: string | null;
      }>(
        `
          SELECT
            embedding::text AS embedding_text,
            embedding_profile
          FROM vanblog_search_chunks
          WHERE visibility = 'public'
            AND source_type = 'article'
            AND source_id = $1
            AND embedding IS NOT NULL
            ${sourceProfileFilter}
          ORDER BY chunk_index ASC
          LIMIT $2
        `,
        sourceParams,
      );

      const sourceRows = (sourceRes?.rows || []).filter((row) =>
        Boolean(String(row?.embedding_text || '').trim()),
      );
      if (!sourceRows.length) {
        return [];
      }

      const effectiveProfile =
        normalizedProfile ||
        sourceRows.map((row) => row.embedding_profile).find((profile) => Boolean(profile)) ||
        null;
      const sourceVectors = sourceRows
        .filter(
          (row) =>
            !effectiveProfile ||
            !row.embedding_profile ||
            row.embedding_profile === effectiveProfile,
        )
        .map((row) => String(row.embedding_text).trim());

      if (!sourceVectors.length) {
        return [];
      }

      const runCandidateQuery = async (
        overfetch: number,
        bypassHnswTruncation: boolean,
      ): Promise<RelatedSemanticArticleCandidate[]> => {
        const queryParams: any[] = [idStr, maxCosineDistance, overfetch, safeLimit];
        let candidateProfileFilter = '';
        if (effectiveProfile) {
          queryParams.push(effectiveProfile);
          candidateProfileFilter = `AND (c.embedding_profile IS NULL OR c.embedding_profile = $${queryParams.length})`;
        }

        // Exclude self chunks and non-article chunks before per-branch LIMIT so they cannot exhaust HNSW slots.
        const branchCtes = sourceVectors.map((vecLiteral, idx) => {
          queryParams.push(vecLiteral);
          const vecParam = `$${queryParams.length}`;
          const distanceExpr = `c.embedding <=> ${vecParam}::halfvec`;
          const orderByExpr = bypassHnswTruncation
            ? `(${distanceExpr}) + 0.0`
            : distanceExpr;
          return `
            vec_branch_${idx} AS MATERIALIZED (
              SELECT
                c.source_type,
                c.source_id,
                c.source_created_at,
                (1.0 - (${distanceExpr})) AS similarity,
                (${distanceExpr}) AS vec_distance
              FROM vanblog_search_chunks c
              WHERE c.visibility = 'public'
                AND c.source_type = 'article'
                AND c.source_id <> $1
                AND c.embedding IS NOT NULL
                ${candidateProfileFilter}
              ORDER BY ${orderByExpr} ASC
              LIMIT $3
            )
          `;
        });

        const unionSql = branchCtes
          .map((_, idx) => `SELECT * FROM vec_branch_${idx}`)
          .join('\nUNION ALL\n');

        const result = await this.store.query<{
          article_id: string | number;
          similarity: number | string;
          source_created_at: Date | string;
        }>(
          `
            WITH
            ${branchCtes.join(',\n')},
            all_hits AS (
              ${unionSql}
            ),
            filtered_hits AS (
              SELECT
                h.source_id,
                h.similarity,
                h.source_created_at
              FROM all_hits h
              WHERE h.source_type = 'article'
                AND h.source_id ~ '^[0-9]+$'
                AND h.source_id <> $1
                AND h.vec_distance <= $2
                AND EXISTS (
                  SELECT 1
                  FROM vanblog_articles a
                  WHERE a.id = (CASE WHEN h.source_id ~ '^[0-9]{1,18}$' THEN h.source_id::bigint END)
                    AND a.deleted = FALSE
                    AND a.hidden = FALSE
                    AND a.private_flag = FALSE
                    AND NULLIF(BTRIM(COALESCE(a.password, '')), '') IS NULL
                    AND NOT EXISTS (
                      SELECT 1
                      FROM vanblog_categories cat
                      WHERE cat.private_flag = TRUE
                        AND (cat.name = a.category OR cat.name = ANY(a.categories))
                    )
                )
            ),
            deduped AS (
              SELECT
                source_id::bigint AS article_id,
                MAX(similarity)::double precision AS similarity,
                MAX(source_created_at) AS source_created_at
              FROM filtered_hits
              GROUP BY source_id
            )
            SELECT article_id, similarity, source_created_at
            FROM deduped
            ORDER BY similarity DESC, source_created_at DESC, article_id DESC
            LIMIT $4
          `,
          queryParams,
        );

        return (result.rows || [])
          .map((row) => ({
            articleId: Number(row.article_id),
            similarity: Number(row.similarity || 0),
            sourceCreatedAt: row.source_created_at,
          }))
          .filter((item) => Number.isFinite(item.articleId) && item.articleId > 0);
      };

      const primary = await runCandidateQuery(perChunkOverfetch, false);
      if (primary.length >= safeLimit) {
        return primary.slice(0, safeLimit);
      }

      // If HNSW ef_search truncated before returning enough external articles, retry once without index cutoff.
      const expandedOverfetch = Math.min(400, Math.max(160, safeLimit * 32));
      let expanded: RelatedSemanticArticleCandidate[] = [];
      try {
        expanded = await runCandidateQuery(expandedOverfetch, true);
      } catch {
        return primary;
      }
      if (!expanded.length) {
        return primary;
      }

      const mergedById = new Map<number, RelatedSemanticArticleCandidate>();
      for (const item of [...primary, ...expanded]) {
        const existing = mergedById.get(item.articleId);
        if (!existing || item.similarity > existing.similarity) {
          mergedById.set(item.articleId, item);
        }
      }
      return Array.from(mergedById.values())
        .sort((left, right) => {
          if (right.similarity !== left.similarity) {
            return right.similarity - left.similarity;
          }
          const rightTime = new Date(right.sourceCreatedAt || 0).getTime();
          const leftTime = new Date(left.sourceCreatedAt || 0).getTime();
          if (rightTime !== leftTime) {
            return rightTime - leftTime;
          }
          return right.articleId - left.articleId;
        })
        .slice(0, safeLimit);
    } catch {
      return [];
    }
  }
}
