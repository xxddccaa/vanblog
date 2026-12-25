import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { QueryResult } from 'pg';
import { normalizeContentFormat } from 'src/types/content-format';
import {
  type ArticleSeriesNavEntry,
  type BackupSeriesItemRow,
  type CreateSeriesDto,
  type SeriesItemAdmin,
  type SeriesPublicItem,
  type SeriesPublicSummary,
  type SeriesRecord,
  type SeriesStatus,
  type UpdateSeriesDto,
  normalizeSeriesDescription,
  normalizeSeriesSlug,
  normalizeSeriesStatus,
  normalizeSeriesTitle,
} from 'src/types/series.dto';
import {
  buildPublicDiscoverableArticleSql,
  sanitizePublicImageUrl,
} from 'src/utils/publicArticlePolicy';
import { PostgresStoreService } from './postgres-store.service';
import { asDate, normalizeNumericId } from './structured-data.mappers';

type QueryRunner = <T = any>(sql: string, params?: any[]) => Promise<QueryResult<T>>;

export class StructuredDataSeriesRepository {
  constructor(
    private readonly store: PostgresStoreService,
    private readonly nextSeriesId: () => Promise<number>,
    private readonly ensureSequenceAtLeast: (
      sequenceName: string,
      numericId: number | string | null | undefined,
    ) => Promise<void>,
  ) {}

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

  private mapSeriesRow(row: any): SeriesRecord {
    return {
      id: Number(row.id),
      slug: String(row.slug),
      title: String(row.title),
      description: String(row.description || ''),
      coverImage: row.cover_image ? String(row.cover_image) : null,
      status: normalizeSeriesStatus(row.status, 'draft'),
      sortOrder: Number(row.sort_order ?? 0),
      version: Number(row.version ?? 1),
      ...(row.item_count !== undefined ? { itemCount: Number(row.item_count) } : {}),
      ...(row.published_count !== undefined
        ? { publishedCount: Number(row.published_count) }
        : {}),
      createdAt: this.toDate(row.created_at),
      updatedAt: this.toDate(row.updated_at),
    };
  }

  private mapPublicSummaryRow(row: any): SeriesPublicSummary {
    return {
      id: Number(row.id),
      slug: String(row.slug),
      title: String(row.title),
      description: String(row.description || ''),
      coverImage: sanitizePublicImageUrl(row.cover_image),
      sortOrder: Number(row.sort_order ?? 0),
      publishedCount: Number(row.published_count ?? 0),
      createdAt: this.toDate(row.created_at),
      updatedAt: this.toDate(row.updated_at),
    };
  }

  private mapSeriesItemAdminRow(row: any): SeriesItemAdmin {
    const hidden = Boolean(row.hidden);
    const isPrivate = Boolean(row.private_flag);
    const hasPassword = Boolean(row.has_password);
    const deleted = Boolean(row.deleted);
    const privateCategory = Boolean(row.private_category);
    return {
      seriesId: Number(row.series_id),
      articleId: Number(row.article_id),
      position: Number(row.position),
      title: String(row.title || ''),
      pathname: row.pathname ? String(row.pathname) : '',
      contentFormat: normalizeContentFormat(row.content_format),
      hidden,
      private: isPrivate,
      hasPassword,
      deleted,
      privateCategory,
      publicDiscoverable: !deleted && !hidden && !isPrivate && !hasPassword && !privateCategory,
      createdAt: this.toDate(row.article_created_at),
      updatedAt: this.toDate(row.article_updated_at),
    };
  }

  async listSeriesAdmin(
    options: { page?: number; pageSize?: number; status?: SeriesStatus | 'all'; keyword?: string } = {},
  ): Promise<{ items: SeriesRecord[]; total: number }> {
    const page = Math.max(1, Number(options.page || 1));
    const pageSize = Number(options.pageSize ?? 20);
    const status = options.status && options.status !== 'all' ? normalizeSeriesStatus(options.status) : null;
    const keyword = String(options.keyword || '').trim().toLowerCase();

    const conditions: string[] = [];
    const params: any[] = [];
    if (status) {
      params.push(status);
      conditions.push(`s.status = $${params.length}`);
    }
    if (keyword) {
      params.push(`%${keyword}%`);
      conditions.push(`(LOWER(s.title) LIKE $${params.length} OR LOWER(s.slug) LIKE $${params.length})`);
    }
    const whereSql = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const publicPredicate = buildPublicDiscoverableArticleSql('a');

    const countResult = await this.store.query<{ total: string }>(
      `SELECT COUNT(*)::text AS total FROM vanblog_series s ${whereSql}`,
      params,
    );
    const total = Number(countResult.rows[0]?.total || 0);

    const limitSql =
      pageSize > 0 ? `LIMIT $${params.length + 1} OFFSET $${params.length + 2}` : '';
    const queryParams = pageSize > 0 ? [...params, pageSize, (page - 1) * pageSize] : params;

    const listResult = await this.store.query(
      `
        SELECT
          s.id,
          s.slug,
          s.title,
          s.description,
          s.cover_image,
          s.status,
          s.sort_order,
          s.version,
          s.created_at,
          s.updated_at,
          COUNT(DISTINCT CASE WHEN a.id IS NOT NULL AND a.deleted = FALSE THEN a.id END)::int AS item_count,
          COUNT(DISTINCT CASE WHEN a.id IS NOT NULL AND ${publicPredicate} THEN a.id END)::int AS published_count
        FROM vanblog_series s
        LEFT JOIN vanblog_series_items si ON si.series_id = s.id
        LEFT JOIN vanblog_articles a ON a.id = si.article_id
        ${whereSql}
        GROUP BY s.id
        ORDER BY s.sort_order ASC, s.id ASC
        ${limitSql}
      `,
      queryParams,
    );

    return {
      items: listResult.rows.map((row) => this.mapSeriesRow(row)),
      total,
    };
  }

  async getSeriesByIdAdmin(
    id: number,
  ): Promise<{ series: SeriesRecord; items: SeriesItemAdmin[] } | null> {
    const seriesId = normalizeNumericId(id);
    if (seriesId === null || seriesId <= 0) {
      return null;
    }

    const publicPredicate = buildPublicDiscoverableArticleSql('a');
    const seriesResult = await this.store.query(
      `
        SELECT
          s.id,
          s.slug,
          s.title,
          s.description,
          s.cover_image,
          s.status,
          s.sort_order,
          s.version,
          s.created_at,
          s.updated_at,
          COUNT(DISTINCT CASE WHEN a.id IS NOT NULL AND a.deleted = FALSE THEN a.id END)::int AS item_count,
          COUNT(DISTINCT CASE WHEN a.id IS NOT NULL AND ${publicPredicate} THEN a.id END)::int AS published_count
        FROM vanblog_series s
        LEFT JOIN vanblog_series_items si ON si.series_id = s.id
        LEFT JOIN vanblog_articles a ON a.id = si.article_id
        WHERE s.id = $1
        GROUP BY s.id
      `,
      [seriesId],
    );
    if (!seriesResult.rows.length) {
      return null;
    }

    const itemsResult = await this.store.query(
      `
        SELECT
          si.series_id,
          si.article_id,
          si.position,
          a.title,
          a.pathname,
          a.content_format,
          a.hidden,
          a.private_flag,
          (NULLIF(BTRIM(COALESCE(a.password, '')), '') IS NOT NULL) AS has_password,
          a.deleted,
          EXISTS (
            SELECT 1
            FROM vanblog_categories c
            WHERE c.private_flag = TRUE
              AND c.name = ANY(
                CASE
                  WHEN cardinality(a.categories) > 0 THEN a.categories
                  WHEN NULLIF(BTRIM(COALESCE(a.category, '')), '') IS NOT NULL
                    THEN ARRAY[a.category]::text[]
                  ELSE ARRAY[]::text[]
                END
              )
          ) AS private_category,
          a.created_at AS article_created_at,
          a.updated_at AS article_updated_at
        FROM vanblog_series_items si
        JOIN vanblog_articles a ON a.id = si.article_id
        WHERE si.series_id = $1
          AND a.deleted = FALSE
        ORDER BY si.position ASC, si.article_id ASC
      `,
      [seriesId],
    );

    return {
      series: this.mapSeriesRow(seriesResult.rows[0]),
      items: itemsResult.rows.map((row) => this.mapSeriesItemAdminRow(row)),
    };
  }

  async createSeries(dto: CreateSeriesDto): Promise<SeriesRecord> {
    const slug = normalizeSeriesSlug(dto.slug);
    const title = normalizeSeriesTitle(dto.title);
    const description = normalizeSeriesDescription(dto.description);
    const status = normalizeSeriesStatus(dto.status, 'draft');
    const sortOrder = Number.isFinite(Number(dto.sortOrder)) ? Math.trunc(Number(dto.sortOrder)) : 0;
    const coverImage =
      dto.coverImage === undefined || dto.coverImage === null || String(dto.coverImage).trim() === ''
        ? null
        : sanitizePublicImageUrl(dto.coverImage);
    if (
      dto.coverImage !== undefined &&
      dto.coverImage !== null &&
      String(dto.coverImage).trim() !== '' &&
      !coverImage
    ) {
      throw new BadRequestException('Invalid series coverImage URL');
    }

    const id = await this.nextSeriesId();
    try {
      const result = await this.store.query(
        `
          INSERT INTO vanblog_series (
            id, slug, title, description, cover_image, status, sort_order, version, created_at, updated_at
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, 1, NOW(), NOW())
          RETURNING *, 0::int AS item_count, 0::int AS published_count
        `,
        [id, slug, title, description, coverImage, status, sortOrder],
      );
      return this.mapSeriesRow(result.rows[0]);
    } catch (error: any) {
      if (error?.code === '23505') {
        throw new ConflictException(`Series slug "${slug}" already exists`);
      }
      throw error;
    }
  }

  async updateSeries(id: number, dto: UpdateSeriesDto): Promise<SeriesRecord | null> {
    const seriesId = normalizeNumericId(id);
    if (seriesId === null || seriesId <= 0) {
      return null;
    }

    const sets: string[] = [];
    const params: any[] = [seriesId];

    if (dto.slug !== undefined) {
      params.push(normalizeSeriesSlug(dto.slug));
      sets.push(`slug = $${params.length}`);
    }
    if (dto.title !== undefined) {
      params.push(normalizeSeriesTitle(dto.title));
      sets.push(`title = $${params.length}`);
    }
    if (dto.description !== undefined) {
      params.push(normalizeSeriesDescription(dto.description));
      sets.push(`description = $${params.length}`);
    }
    if (dto.status !== undefined) {
      params.push(normalizeSeriesStatus(dto.status));
      sets.push(`status = $${params.length}`);
    }
    if (dto.sortOrder !== undefined) {
      if (!Number.isFinite(Number(dto.sortOrder))) {
        throw new BadRequestException('Series sortOrder must be a finite number');
      }
      params.push(Math.trunc(Number(dto.sortOrder)));
      sets.push(`sort_order = $${params.length}`);
    }
    if (dto.coverImage !== undefined) {
      if (dto.coverImage === null || String(dto.coverImage).trim() === '') {
        sets.push('cover_image = NULL');
      } else {
        const sanitizedCover = sanitizePublicImageUrl(dto.coverImage);
        if (!sanitizedCover) {
          throw new BadRequestException('Invalid series coverImage URL');
        }
        params.push(sanitizedCover);
        sets.push(`cover_image = $${params.length}`);
      }
    }

    if (!sets.length) {
      const current = await this.getSeriesByIdAdmin(seriesId);
      return current?.series || null;
    }

    sets.push('version = version + 1', 'updated_at = NOW()');

    try {
      const result = await this.store.query(
        `
          UPDATE vanblog_series
          SET ${sets.join(', ')}
          WHERE id = $1
          RETURNING *
        `,
        params,
      );
      if (!result.rows.length) {
        return null;
      }
      const hydrated = await this.getSeriesByIdAdmin(seriesId);
      return hydrated?.series || this.mapSeriesRow(result.rows[0]);
    } catch (error: any) {
      if (error?.code === '23505') {
        throw new ConflictException(`Series slug "${dto.slug}" already exists`);
      }
      throw error;
    }
  }

  async deleteSeries(
    id: number,
  ): Promise<{ id: number; slug: string; affectedArticlePaths: string[] } | null> {
    const seriesId = normalizeNumericId(id);
    if (seriesId === null || seriesId <= 0) {
      return null;
    }

    return await this.runInTransaction(async (query) => {
      const affectedRes = await query<{ id: string; pathname: string | null }>(
        `
          SELECT a.id::text AS id, a.pathname
          FROM vanblog_series_items si
          JOIN vanblog_articles a ON a.id = si.article_id
          WHERE si.series_id = $1
        `,
        [seriesId],
      );
      const deletedRes = await query<{ id: string; slug: string }>(
        'DELETE FROM vanblog_series WHERE id = $1 RETURNING id::text AS id, slug',
        [seriesId],
      );
      if (!deletedRes.rows.length) {
        return null;
      }
      const affectedArticlePaths = affectedRes.rows.map((row) =>
        row.pathname ? String(row.pathname) : String(row.id),
      );
      return {
        id: Number(deletedRes.rows[0].id),
        slug: String(deletedRes.rows[0].slug),
        affectedArticlePaths,
      };
    });
  }

  async replaceSeriesItems(
    id: number,
    expectedVersion: number | undefined,
    rawArticleIds: number[],
  ): Promise<{
    series: SeriesRecord;
    items: SeriesItemAdmin[];
    affectedArticlePaths: string[];
  }> {
    const seriesId = normalizeNumericId(id);
    if (seriesId === null || seriesId <= 0) {
      throw new NotFoundException(`Series ${id} not found`);
    }
    if (!Array.isArray(rawArticleIds)) {
      throw new BadRequestException('articleIds must be an array of numeric article IDs');
    }

    const articleIds: number[] = [];
    const seen = new Set<number>();
    for (const rawId of rawArticleIds) {
      const parsedId = normalizeNumericId(rawId);
      if (parsedId === null || parsedId <= 0) {
        throw new BadRequestException(`Invalid article ID in series items: ${String(rawId)}`);
      }
      if (seen.has(parsedId)) {
        throw new BadRequestException(`Duplicate article ID in series items: ${parsedId}`);
      }
      seen.add(parsedId);
      articleIds.push(parsedId);
    }

    await this.runInTransaction(async (query) => {
      const lockedRes = await query<{ id: string; slug: string; version: string }>(
        'SELECT id::text AS id, slug, version::text AS version FROM vanblog_series WHERE id = $1 FOR UPDATE',
        [seriesId],
      );
      if (!lockedRes.rows.length) {
        throw new NotFoundException(`Series ${seriesId} not found`);
      }
      const currentVersion = Number(lockedRes.rows[0].version || 1);
      if (
        expectedVersion !== undefined &&
        expectedVersion !== null &&
        Number(expectedVersion) !== currentVersion
      ) {
        throw new ConflictException(
          `Series version conflict: expected ${expectedVersion}, actual ${currentVersion}`,
        );
      }

      if (articleIds.length > 0) {
        const validRes = await query<{ id: string }>(
          'SELECT id::text AS id FROM vanblog_articles WHERE id = ANY($1::bigint[]) AND deleted = FALSE',
          [articleIds],
        );
        const existingSet = new Set(validRes.rows.map((row) => Number(row.id)));
        const missingIds = articleIds.filter((articleId) => !existingSet.has(articleId));
        if (missingIds.length > 0) {
          throw new BadRequestException(
            `Missing or deleted articles in series items: ${missingIds.join(', ')}`,
          );
        }
      }

      await query('DELETE FROM vanblog_series_items WHERE series_id = $1', [seriesId]);
      if (articleIds.length > 0) {
        const seriesIdsParam = articleIds.map(() => seriesId);
        const positionsParam = articleIds.map((_, index) => index + 1);
        await query(
          `
            INSERT INTO vanblog_series_items (series_id, article_id, position, created_at)
            SELECT s_id, a_id, pos, NOW()
            FROM unnest($1::bigint[], $2::bigint[], $3::int[]) AS t(s_id, a_id, pos)
          `,
          [seriesIdsParam, articleIds, positionsParam],
        );
      }
      await query(
        'UPDATE vanblog_series SET version = version + 1, updated_at = NOW() WHERE id = $1',
        [seriesId],
      );
    });

    const updated = await this.getSeriesByIdAdmin(seriesId);
    if (!updated) {
      throw new NotFoundException(`Series ${seriesId} not found`);
    }
    const affectedArticlePaths = updated.items.map((item) =>
      item.pathname ? item.pathname : String(item.articleId),
    );
    return {
      series: updated.series,
      items: updated.items,
      affectedArticlePaths,
    };
  }

  async listSeriesSlugsForArticle(articleId: number): Promise<string[]> {
    const normalizedId = normalizeNumericId(articleId);
    if (normalizedId === null || normalizedId <= 0) {
      return [];
    }
    const res = await this.store.query<{ slug: string }>(
      `
        SELECT s.slug
        FROM vanblog_series s
        JOIN vanblog_series_items si ON si.series_id = s.id
        WHERE si.article_id = $1
          AND s.status = 'published'
      `,
      [normalizedId],
    );
    return res.rows.map((row) => String(row.slug));
  }

  async listPublicSeries(): Promise<SeriesPublicSummary[]> {
    const publicPredicate = buildPublicDiscoverableArticleSql('a');
    const result = await this.store.query(
      `
        SELECT
          s.id,
          s.slug,
          s.title,
          s.description,
          s.cover_image,
          s.sort_order,
          s.created_at,
          s.updated_at,
          COUNT(DISTINCT a.id)::int AS published_count
        FROM vanblog_series s
        JOIN vanblog_series_items si ON si.series_id = s.id
        JOIN vanblog_articles a ON a.id = si.article_id
        WHERE s.status = 'published'
          AND ${publicPredicate}
        GROUP BY s.id
        HAVING COUNT(DISTINCT a.id) > 0
        ORDER BY s.sort_order ASC, s.id ASC
      `,
    );
    return result.rows.map((row) => this.mapPublicSummaryRow(row));
  }

  async getPublicSeriesBySlug(slug: string): Promise<SeriesPublicSummary | null> {
    const normalizedSlug = String(slug || '').trim();
    if (!normalizedSlug) {
      return null;
    }
    const publicPredicate = buildPublicDiscoverableArticleSql('a');
    const result = await this.store.query(
      `
        SELECT
          s.id,
          s.slug,
          s.title,
          s.description,
          s.cover_image,
          s.sort_order,
          s.created_at,
          s.updated_at,
          COUNT(DISTINCT a.id)::int AS published_count
        FROM vanblog_series s
        JOIN vanblog_series_items si ON si.series_id = s.id
        JOIN vanblog_articles a ON a.id = si.article_id
        WHERE s.slug = $1
          AND s.status = 'published'
          AND ${publicPredicate}
        GROUP BY s.id
        HAVING COUNT(DISTINCT a.id) > 0
      `,
      [normalizedSlug],
    );
    if (!result.rows.length) {
      return null;
    }
    return this.mapPublicSummaryRow(result.rows[0]);
  }

  async listPublicSeriesItems(
    seriesId: number,
    options: { page?: number; pageSize?: number } = {},
  ): Promise<{ items: SeriesPublicItem[]; total: number }> {
    const normalizedSeriesId = normalizeNumericId(seriesId);
    if (normalizedSeriesId === null || normalizedSeriesId <= 0) {
      return { items: [], total: 0 };
    }
    const page = Math.max(1, Number(options.page || 1));
    const pageSize = Number(options.pageSize ?? 50);
    const publicPredicate = buildPublicDiscoverableArticleSql('a');

    const countRes = await this.store.query<{ total: string }>(
      `
        SELECT COUNT(*)::text AS total
        FROM vanblog_series s
        JOIN vanblog_series_items si ON si.series_id = s.id
        JOIN vanblog_articles a ON a.id = si.article_id
        WHERE s.id = $1
          AND s.status = 'published'
          AND ${publicPredicate}
      `,
      [normalizedSeriesId],
    );
    const total = Number(countRes.rows[0]?.total || 0);
    if (total === 0) {
      return { items: [], total: 0 };
    }

    const limitSql = pageSize > 0 ? 'LIMIT $2 OFFSET $3' : '';
    const params =
      pageSize > 0 ? [normalizedSeriesId, pageSize, (page - 1) * pageSize] : [normalizedSeriesId];

    const listRes = await this.store.query(
      `
        WITH paged_items AS (
          SELECT
            a.id,
            a.title,
            a.pathname,
            a.content_format,
            a.created_at,
            a.updated_at,
            ROW_NUMBER() OVER (ORDER BY si.position ASC, a.id ASC)::int AS position
          FROM vanblog_series s
          JOIN vanblog_series_items si ON si.series_id = s.id
          JOIN vanblog_articles a ON a.id = si.article_id
          WHERE s.id = $1
            AND s.status = 'published'
            AND ${publicPredicate}
          ORDER BY si.position ASC, a.id ASC
          ${limitSql}
        )
        SELECT
          p.id,
          p.title,
          p.pathname,
          p.content_format,
          COALESCE(
            (
              SELECT array_agg(t.tag_name ORDER BY t.tag_name)
              FROM vanblog_article_tags t
              WHERE t.article_id = p.id
            ),
            ARRAY[]::text[]
          ) AS tags,
          p.created_at,
          p.updated_at,
          p.position
        FROM paged_items p
        ORDER BY p.position ASC
      `,
      params,
    );

    return {
      items: listRes.rows.map((row) => ({
        id: Number(row.id),
        title: String(row.title || ''),
        ...(row.pathname ? { pathname: String(row.pathname) } : {}),
        contentFormat: normalizeContentFormat(row.content_format),
        tags: Array.isArray(row.tags)
          ? row.tags.map((item: unknown) => String(item)).filter(Boolean)
          : [],
        position: Number(row.position),
        createdAt: this.toDate(row.created_at),
        updatedAt: this.toDate(row.updated_at),
      })),
      total,
    };
  }

  async getPublicArticleSeriesNav(articleId: number): Promise<ArticleSeriesNavEntry[]> {
    const normalizedId = normalizeNumericId(articleId);
    if (normalizedId === null || normalizedId <= 0) {
      return [];
    }
    const publicPredicate = buildPublicDiscoverableArticleSql('a');
    const result = await this.store.query(
      `
        WITH visible_chapters AS (
          SELECT
            s.id AS series_id,
            s.slug AS series_slug,
            s.title AS series_title,
            s.sort_order AS series_sort_order,
            a.id AS article_id,
            a.title AS article_title,
            a.pathname AS article_pathname,
            ROW_NUMBER() OVER (PARTITION BY s.id ORDER BY si.position ASC, a.id ASC)::int AS chapter_num,
            COUNT(*) OVER (PARTITION BY s.id)::int AS total_chapters
          FROM vanblog_series s
          JOIN vanblog_series_items si ON si.series_id = s.id
          JOIN vanblog_articles a ON a.id = si.article_id
          WHERE s.status = 'published'
            AND EXISTS (
              SELECT 1
              FROM vanblog_series_items si0
              WHERE si0.series_id = s.id
                AND si0.article_id = $1
            )
            AND ${publicPredicate}
        ),
        windowed AS (
          SELECT
            series_id,
            series_slug,
            series_title,
            series_sort_order,
            article_id,
            chapter_num,
            total_chapters,
            LAG(article_id) OVER (PARTITION BY series_id ORDER BY chapter_num) AS prev_id,
            LAG(article_title) OVER (PARTITION BY series_id ORDER BY chapter_num) AS prev_title,
            LAG(article_pathname) OVER (PARTITION BY series_id ORDER BY chapter_num) AS prev_pathname,
            LEAD(article_id) OVER (PARTITION BY series_id ORDER BY chapter_num) AS next_id,
            LEAD(article_title) OVER (PARTITION BY series_id ORDER BY chapter_num) AS next_title,
            LEAD(article_pathname) OVER (PARTITION BY series_id ORDER BY chapter_num) AS next_pathname
          FROM visible_chapters
        )
        SELECT *
        FROM windowed
        WHERE article_id = $1
        ORDER BY series_sort_order ASC, series_id ASC
      `,
      [normalizedId],
    );

    return result.rows.map((row) => ({
      id: Number(row.series_id),
      slug: String(row.series_slug),
      title: String(row.series_title),
      chapter: Number(row.chapter_num),
      total: Number(row.total_chapters),
      previous: row.prev_id
        ? {
            id: Number(row.prev_id),
            title: String(row.prev_title || ''),
            ...(row.prev_pathname ? { pathname: String(row.prev_pathname) } : {}),
          }
        : null,
      next: row.next_id
        ? {
            id: Number(row.next_id),
            title: String(row.next_title || ''),
            ...(row.next_pathname ? { pathname: String(row.next_pathname) } : {}),
          }
        : null,
    }));
  }

  private async normalizePositionsForSeries(query: QueryRunner, seriesIds: number[]) {
    const uniqueSeriesIds = Array.from(new Set(seriesIds.filter((id) => id > 0)));
    if (!uniqueSeriesIds.length) {
      return;
    }
    await query(
      `
        WITH ranked AS (
          SELECT
            series_id,
            article_id,
            ROW_NUMBER() OVER (PARTITION BY series_id ORDER BY position ASC, article_id ASC)::int AS new_position,
            created_at
          FROM vanblog_series_items
          WHERE series_id = ANY($1::bigint[])
        ),
        cleared AS (
          DELETE FROM vanblog_series_items WHERE series_id = ANY($1::bigint[])
        )
        INSERT INTO vanblog_series_items (series_id, article_id, position, created_at)
        SELECT series_id, article_id, new_position, created_at
        FROM ranked
      `,
      [uniqueSeriesIds],
    );
  }

  async countAllSeries(): Promise<number> {
    const res = await this.store.query<{ total: string }>(
      'SELECT COUNT(*)::text AS total FROM vanblog_series',
    );
    return Number(res.rows[0]?.total || 0);
  }

  async clearAllSeries(): Promise<number> {
    return await this.runInTransaction(async (query) => {
      // Acquire parent series row locks in deterministic order before cascade delete.
      await query('SELECT id FROM vanblog_series ORDER BY id ASC FOR UPDATE');
      const deletedRes = await query<{ id: string }>(
        'DELETE FROM vanblog_series RETURNING id::text AS id',
      );
      return deletedRes.rows.length;
    });
  }

  async deleteSeriesItemsByArticleIds(
    articleIds: number[] = [],
    externalQuery?: QueryRunner,
  ): Promise<void> {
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
    const run = async (query: QueryRunner) => {
      await query(
        `
          SELECT id
          FROM vanblog_series
          WHERE id IN (
            SELECT DISTINCT series_id
            FROM vanblog_series_items
            WHERE article_id = ANY($1::bigint[])
          )
          ORDER BY id ASC
          FOR UPDATE
        `,
        [normalizedIds],
      );
      const removed = await query<{ series_id: string }>(
        'DELETE FROM vanblog_series_items WHERE article_id = ANY($1::bigint[]) RETURNING series_id::text AS series_id',
        [normalizedIds],
      );
      const affectedSeries = removed.rows.map((row) => Number(row.series_id));
      if (affectedSeries.length > 0) {
        await this.normalizePositionsForSeries(query, affectedSeries);
      }
    };
    if (externalQuery) {
      await run(externalQuery);
      return;
    }
    await this.runInTransaction(run);
  }

  async remapSeriesArticleIds(
    idMapping: Map<number, number>,
    deletedArticleIds: number[] = [],
    externalQuery?: QueryRunner,
  ): Promise<void> {
    await this.deleteSeriesItemsByArticleIds(deletedArticleIds, externalQuery);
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

    const oldIdMap = new Map(changes.map((c) => [c.oldId, c.newId]));
    const sourceOldIds = changes.map((c) => c.oldId);

    const run = async (query: QueryRunner) => {
      // Lock affected series before snapshotting items so concurrent admin reorders serialize cleanly.
      const lockedSeriesRes = await query<{ id: string }>(
        `
          SELECT id::text AS id
          FROM vanblog_series
          WHERE id IN (
            SELECT DISTINCT series_id
            FROM vanblog_series_items
            WHERE article_id = ANY($1::bigint[])
          )
          ORDER BY id ASC
          FOR UPDATE
        `,
        [sourceOldIds],
      );
      const lockedSeriesIds = lockedSeriesRes.rows.map((row) => Number(row.id));
      if (!lockedSeriesIds.length) {
        return;
      }

      const existingRowsRes = await query<{
        series_id: string;
        article_id: string;
        position: number;
        created_at: Date;
      }>(
        `
          SELECT DISTINCT ON (series_id, article_id)
            series_id::text AS series_id,
            article_id::text AS article_id,
            position,
            created_at
          FROM vanblog_series_items
          WHERE series_id = ANY($1::bigint[])
          ORDER BY series_id ASC, article_id ASC, position ASC
        `,
        [lockedSeriesIds],
      );
      if (!existingRowsRes.rows.length) {
        return;
      }

      const affectedSeriesIds = Array.from(
        new Set(existingRowsRes.rows.map((row) => Number(row.series_id))),
      );
      const bySeries = new Map<
        number,
        Array<{ articleId: number; position: number; createdAt: Date }>
      >();

      for (const row of existingRowsRes.rows) {
        const seriesId = Number(row.series_id);
        const oldArticleId = Number(row.article_id);
        const mappedId = oldIdMap.get(oldArticleId) ?? oldArticleId;
        const list = bySeries.get(seriesId) || [];
        list.push({
          articleId: mappedId,
          position: Number(row.position),
          createdAt: this.toDate(row.created_at),
        });
        bySeries.set(seriesId, list);
      }

      await query('DELETE FROM vanblog_series_items WHERE series_id = ANY($1::bigint[])', [
        affectedSeriesIds,
      ]);

      const insertSeriesIds: number[] = [];
      const insertArticleIds: number[] = [];
      const insertPositions: number[] = [];
      const insertCreatedAt: Date[] = [];

      for (const [seriesId, items] of bySeries.entries()) {
        items.sort((a, b) => a.position - b.position || a.articleId - b.articleId);
        const dedupedSeen = new Set<number>();
        let nextPos = 1;
        for (const item of items) {
          if (dedupedSeen.has(item.articleId)) {
            continue;
          }
          dedupedSeen.add(item.articleId);
          insertSeriesIds.push(seriesId);
          insertArticleIds.push(item.articleId);
          insertPositions.push(nextPos++);
          insertCreatedAt.push(item.createdAt);
        }
      }

      if (insertSeriesIds.length > 0) {
        await query(
          `
            INSERT INTO vanblog_series_items (series_id, article_id, position, created_at)
            SELECT s_id, a_id, pos, ts
            FROM unnest($1::bigint[], $2::bigint[], $3::int[], $4::timestamptz[]) AS t(s_id, a_id, pos, ts)
          `,
          [insertSeriesIds, insertArticleIds, insertPositions, insertCreatedAt],
        );
      }
    };

    if (externalQuery) {
      await run(externalQuery);
      return;
    }
    await this.runInTransaction(run);
  }

  async exportAllSeriesForBackup(): Promise<{
    series: SeriesRecord[];
    seriesItems: BackupSeriesItemRow[];
  }> {
    const [seriesRes, itemsRes] = await Promise.all([
      this.store.query(
        'SELECT id, slug, title, description, cover_image, status, sort_order, version, created_at, updated_at FROM vanblog_series ORDER BY id ASC',
      ),
      this.store.query(
        'SELECT series_id, article_id, position, created_at FROM vanblog_series_items ORDER BY series_id ASC, position ASC',
      ),
    ]);

    return {
      series: seriesRes.rows.map((row) => this.mapSeriesRow(row)),
      seriesItems: itemsRes.rows.map((row) => ({
        seriesId: Number(row.series_id),
        articleId: Number(row.article_id),
        position: Number(row.position),
        createdAt: this.toDate(row.created_at),
      })),
    };
  }

  async restoreSeriesForBackup(
    seriesRows: any[],
    seriesItemRows: any[],
    options: {
      articleIdMap?: Map<number, number>;
      ambiguousOldIds?: Set<number>;
      replaceAll?: boolean;
    } = {},
  ): Promise<{ seriesCount: number; itemCount: number; skippedItems: number }> {
    const normalizedSeries = Array.isArray(seriesRows) ? seriesRows : [];
    const normalizedItems = Array.isArray(seriesItemRows) ? seriesItemRows : [];
    const replaceAll = Boolean(options.replaceAll);
    if (!normalizedSeries.length && !normalizedItems.length) {
      if (replaceAll) {
        await this.clearAllSeries();
      }
      return { seriesCount: 0, itemCount: 0, skippedItems: 0 };
    }

    const articleIdMap = options.articleIdMap;
    const ambiguousOldIds = options.ambiguousOldIds || new Set<number>();

    const summary = await this.runInTransaction(async (query) => {
      if (replaceAll) {
        // Lock and delete parent series rows directly so ON DELETE CASCADE maintains the same
        // parent-then-child lock order as replaceSeriesItems().
        await query('SELECT id FROM vanblog_series ORDER BY id ASC FOR UPDATE');
        await query('DELETE FROM vanblog_series');
      }

      const seriesIdMap = new Map<number, number>();
      const restoredSeriesIds = new Set<number>();
      const usedSlugsRes = await query<{ id: string; slug: string }>(
        'SELECT id::text AS id, slug FROM vanblog_series',
      );
      const slugToId = new Map<string, number>(
        usedSlugsRes.rows.map((r) => [String(r.slug), Number(r.id)]),
      );
      const existingIds = new Set<number>(usedSlugsRes.rows.map((r) => Number(r.id)));
      let seriesCount = 0;

      for (const raw of normalizedSeries) {
        if (!raw || !raw.slug || !raw.title) {
          continue;
        }
        let slug: string;
        let title: string;
        try {
          slug = normalizeSeriesSlug(raw.slug);
          title = normalizeSeriesTitle(raw.title);
        } catch {
          continue;
        }
        const description = normalizeSeriesDescription(raw.description);
        const status = normalizeSeriesStatus(raw.status, 'draft');
        const sortOrder = Number.isFinite(Number(raw.sortOrder))
          ? Math.trunc(Number(raw.sortOrder))
          : 0;
        const coverImage = sanitizePublicImageUrl(raw.coverImage);
        const version = Math.max(1, Math.trunc(Number(raw.version || 1)));
        const createdAt = this.toDate(raw.createdAt);
        const updatedAt = raw.updatedAt ? this.toDate(raw.updatedAt) : createdAt;
        const oldSeriesId = normalizeNumericId(raw.id);

        let targetSeriesId: number | null = null;
        if (slugToId.has(slug)) {
          targetSeriesId = slugToId.get(slug)!;
          await query(
            `
              UPDATE vanblog_series
              SET title = $2, description = $3, cover_image = $4, status = $5,
                  sort_order = $6, version = GREATEST(version + 1, $7), updated_at = $8
              WHERE id = $1
            `,
            [targetSeriesId, title, description, coverImage, status, sortOrder, version, updatedAt],
          );
        } else {
          if (oldSeriesId && oldSeriesId > 0 && !existingIds.has(oldSeriesId)) {
            targetSeriesId = oldSeriesId;
          } else {
            do {
              targetSeriesId = await this.nextSeriesId();
            } while (existingIds.has(targetSeriesId));
          }
          existingIds.add(targetSeriesId);
          slugToId.set(slug, targetSeriesId);
          await query(
            `
              INSERT INTO vanblog_series (
                id, slug, title, description, cover_image, status, sort_order, version, created_at, updated_at
              )
              VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
            `,
            [
              targetSeriesId,
              slug,
              title,
              description,
              coverImage,
              status,
              sortOrder,
              version,
              createdAt,
              updatedAt,
            ],
          );
        }

        restoredSeriesIds.add(targetSeriesId);
        if (oldSeriesId !== null && oldSeriesId > 0) {
          seriesIdMap.set(oldSeriesId, targetSeriesId);
        }
        seriesCount += 1;
      }

      if (restoredSeriesIds.size > 0) {
        await query('DELETE FROM vanblog_series_items WHERE series_id = ANY($1::bigint[])', [
          Array.from(restoredSeriesIds),
        ]);
      }

      const validArticlesRes = await query<{ id: string }>(
        'SELECT id::text AS id FROM vanblog_articles WHERE deleted = FALSE',
      );
      const validArticleIds = new Set(validArticlesRes.rows.map((r) => Number(r.id)));

      const groupedBySeries = new Map<
        number,
        Array<{ articleId: number; position: number; createdAt: Date }>
      >();
      let skippedItems = 0;

      for (const rawItem of normalizedItems) {
        const rawSeriesId = normalizeNumericId(rawItem?.seriesId);
        const rawArticleId = normalizeNumericId(rawItem?.articleId);
        if (rawSeriesId === null || rawArticleId === null || rawSeriesId <= 0 || rawArticleId <= 0) {
          skippedItems += 1;
          continue;
        }
        const targetSeriesId = seriesIdMap.get(rawSeriesId);
        if (!targetSeriesId) {
          skippedItems += 1;
          continue;
        }
        if (ambiguousOldIds.has(rawArticleId)) {
          skippedItems += 1;
          continue;
        }
        const resolvedArticleId = articleIdMap?.has(rawArticleId)
          ? articleIdMap.get(rawArticleId)!
          : rawArticleId;
        if (!validArticleIds.has(resolvedArticleId)) {
          skippedItems += 1;
          continue;
        }
        const list = groupedBySeries.get(targetSeriesId) || [];
        list.push({
          articleId: resolvedArticleId,
          position: Math.max(1, Math.trunc(Number(rawItem?.position || list.length + 1))),
          createdAt: this.toDate(rawItem?.createdAt),
        });
        groupedBySeries.set(targetSeriesId, list);
      }

      let itemCount = 0;
      for (const [targetSeriesId, items] of groupedBySeries.entries()) {
        items.sort((a, b) => a.position - b.position || a.articleId - b.articleId);
        const seenArticles = new Set<number>();
        const sIds: number[] = [];
        const aIds: number[] = [];
        const positions: number[] = [];
        const createdDates: Date[] = [];
        let pos = 1;
        for (const item of items) {
          if (seenArticles.has(item.articleId)) {
            continue;
          }
          seenArticles.add(item.articleId);
          sIds.push(targetSeriesId);
          aIds.push(item.articleId);
          positions.push(pos++);
          createdDates.push(item.createdAt);
        }
        if (aIds.length > 0) {
          await query(
            `
              INSERT INTO vanblog_series_items (series_id, article_id, position, created_at)
              SELECT s_id, a_id, pos, ts
              FROM unnest($1::bigint[], $2::bigint[], $3::int[], $4::timestamptz[]) AS t(s_id, a_id, pos, ts)
            `,
            [sIds, aIds, positions, createdDates],
          );
          itemCount += aIds.length;
        }
      }

      return { seriesCount, itemCount, skippedItems, restoredIds: Array.from(restoredSeriesIds) };
    });

    const maxRestoredId = summary.restoredIds.length ? Math.max(...summary.restoredIds) : 0;
    if (maxRestoredId > 0) {
      await this.ensureSequenceAtLeast('vanblog_series_id_seq', maxRestoredId);
    }

    return {
      seriesCount: summary.seriesCount,
      itemCount: summary.itemCount,
      skippedItems: summary.skippedItems,
    };
  }
}
