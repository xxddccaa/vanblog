import { PostgresStoreService } from './postgres-store.service';
import { asDate, normalizeNumericId, mapArticleRow } from './structured-data.mappers';
import {
  getArticleSelectSql,
  getArticleSummarySelectSql,
  getArticleHasPasswordSql,
  getArticlePrivateCategorySql,
  getTsQuerySql,
  getArticleSearchVectorSql,
  buildArticleWhere,
  buildArticleOrderSql,
  toLiteralLikePattern,
} from './structured-data.sql';
import { buildPublicDiscoverableArticleSql } from 'src/utils/publicArticlePolicy';
import type { SearchArticleOption } from 'src/types/article.dto';

/** Handles read-only article queries, archive/timeline projections, search, and analytics snapshots. */
export class StructuredDataArticlesQueriesRepository {
  constructor(private readonly store: PostgresStoreService) {}

  async getArticleById(id: number, options?: { includeContent?: boolean }) {
    const selectSql =
      options?.includeContent === false ? getArticleSummarySelectSql() : getArticleSelectSql();
    const result = await this.store.query(
      `
        ${selectSql}
        WHERE a.id = $1 AND a.deleted = FALSE
        LIMIT 1
      `,
      [id],
    );
    return mapArticleRow(result.rows[0]);
  }

  async getArticleByPathname(pathname: string, options?: { includeContent?: boolean }) {
    const selectSql =
      options?.includeContent === false ? getArticleSummarySelectSql() : getArticleSelectSql();
    const result = await this.store.query(
      `
        ${selectSql}
        WHERE a.pathname = $1 AND a.deleted = FALSE
        LIMIT 1
      `,
      [decodeURIComponent(pathname)],
    );
    return mapArticleRow(result.rows[0]);
  }

  async getArticleByTitle(title: string) {
    const result = await this.store.query(
      `
        ${getArticleSelectSql()}
        WHERE a.title = $1
        ORDER BY a.updated_at DESC
        LIMIT 1
      `,
      [title],
    );
    return mapArticleRow(result.rows[0]);
  }

  async getAdjacentArticle(
    article: { id: number; createdAt: Date | string },
    direction: 'prev' | 'next',
    includeHidden = false,
  ) {
    if (!article?.id || !article?.createdAt) {
      return null;
    }
    const comparator = direction === 'prev' ? '<' : '>';
    const orderDirection = direction === 'prev' ? 'DESC' : 'ASC';
    const idComparator = direction === 'prev' ? '<' : '>';
    const result = await this.store.query(
      `
        ${getArticleSummarySelectSql()}
        WHERE a.deleted = FALSE
          AND ($3::boolean OR a.hidden = FALSE)
          AND (
            a.created_at ${comparator} $1
            OR (a.created_at = $1 AND a.id ${idComparator} $2)
          )
        ORDER BY a.created_at ${orderDirection}, a.id ${orderDirection}
        LIMIT 1
      `,
      [asDate(article.createdAt), article.id, includeHidden],
    );
    return mapArticleRow(result.rows[0]);
  }

  async getMaxArticleId(maxExclusive = 50000) {
    const result = await this.store.query<{ max_id: number | null }>(
      `
        SELECT MAX(id) AS max_id
        FROM vanblog_articles
        WHERE id < $1
      `,
      [maxExclusive],
    );
    const value = result.rows[0]?.max_id;
    return value === null || value === undefined ? null : Number(value);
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
    const { params, whereSql } = buildArticleWhere({
      includeHidden: options.includeHidden,
      includeDelete: options.includeDelete,
    });
    const orderSql = options.orderBy || 'a.created_at DESC';
    const limitSql = options.limit && options.limit > 0 ? `LIMIT ${Math.trunc(options.limit)}` : '';
    const selectSql =
      options.includeContent === false
        ? getArticleSummarySelectSql()
        : getArticleSelectSql();
    const result = await this.store.query(
      `
        ${selectSql}
        ${whereSql}
        ORDER BY ${orderSql}
        ${limitSql}
      `,
      params,
    );
    return result.rows.map((row) => mapArticleRow(row)).filter(Boolean);
  }

  async getRecentVisitedArticles(limit: number) {
    return await this.listArticles({
      includeHidden: true,
      includeDelete: false,
      limit,
      orderBy: 'a.last_visited_time DESC NULLS LAST',
      includeContent: false,
    });
  }

  async getTopViewerArticles(limit: number) {
    return await this.listArticles({
      includeHidden: true,
      includeDelete: false,
      limit,
      orderBy: 'a.viewer DESC, a.created_at DESC',
      includeContent: false,
    });
  }

  async getTopVisitedArticles(limit: number) {
    return await this.listArticles({
      includeHidden: true,
      includeDelete: false,
      limit,
      orderBy: 'a.visited DESC, a.created_at DESC',
      includeContent: false,
    });
  }

  async getRelatedPublicArticles(id: number, limit = 5) {
    const safeLimit = Math.max(0, Math.trunc(limit || 0));
    if (!Number.isFinite(id) || safeLimit === 0) {
      return [];
    }

    const result = await this.store.query(
      `
        WITH current_article AS (
          SELECT
            a.id,
            CASE
              WHEN cardinality(a.categories) > 0 THEN a.categories
              WHEN a.category IS NOT NULL AND a.category <> '' THEN ARRAY[a.category]::text[]
              ELSE ARRAY[]::text[]
            END AS categories,
            COALESCE(
              (
                SELECT array_agg(t.tag_name ORDER BY t.tag_name)
                FROM vanblog_article_tags t
                WHERE t.article_id = a.id
              ),
              ARRAY[]::text[]
            ) AS tags
          FROM vanblog_articles a
          WHERE a.id = $1 AND a.deleted = FALSE
        ),
        matched_article_ids AS (
          SELECT a.id
          FROM vanblog_articles a
          CROSS JOIN current_article c
          WHERE a.id <> c.id
            AND cardinality(c.categories) > 0
            AND a.category = ANY(c.categories)

          UNION

          SELECT a.id
          FROM vanblog_articles a
          CROSS JOIN current_article c
          WHERE a.id <> c.id
            AND cardinality(c.categories) > 0
            AND a.categories && c.categories

          UNION

          SELECT t.article_id AS id
          FROM vanblog_article_tags t
          CROSS JOIN current_article c
          WHERE t.article_id <> c.id
            AND cardinality(c.tags) > 0
            AND t.tag_name = ANY(c.tags)
        ),
        candidate_base AS (
          SELECT
            a.id,
            a.title,
            ''::text AS content,
            a.content_format,
            a.category,
            a.categories,
            a.top_value,
            a.hidden,
            (
              a.private_flag
              OR EXISTS (
                SELECT 1
                FROM vanblog_categories category
                WHERE category.private_flag = TRUE
                  AND category.name = ANY(
                    CASE
                      WHEN cardinality(a.categories) > 0 THEN a.categories
                      WHEN a.category IS NOT NULL AND a.category <> ''
                        THEN ARRAY[a.category]::text[]
                      ELSE ARRAY[]::text[]
                    END
                  )
              )
            ) AS private_flag,
            a.deleted,
            a.viewer,
            a.visited,
            a.author,
            NULL::text AS password,
            a.pathname,
            a.copyright,
            a.cover_image,
            a.summary,
            a.last_visited_time,
            a.created_at,
            a.updated_at,
            a.source_record_id,
            CASE
              WHEN cardinality(a.categories) > 0 THEN a.categories
              WHEN a.category IS NOT NULL AND a.category <> '' THEN ARRAY[a.category]::text[]
              ELSE ARRAY[]::text[]
            END AS article_categories,
            COALESCE(
              (
                SELECT array_agg(t.tag_name ORDER BY t.tag_name)
                FROM vanblog_article_tags t
                WHERE t.article_id = a.id
              ),
              ARRAY[]::text[]
            ) AS tags,
            c.categories AS current_categories,
            c.tags AS current_tags
          FROM matched_article_ids m
          INNER JOIN vanblog_articles a ON a.id = m.id
          CROSS JOIN current_article c
          WHERE a.deleted = FALSE
            AND a.hidden = FALSE
            AND a.private_flag = FALSE
            AND NULLIF(BTRIM(COALESCE(a.password, '')), '') IS NULL
            AND a.id <> c.id
            AND NOT EXISTS (
              SELECT 1
              FROM vanblog_categories category
              WHERE category.private_flag = TRUE
                AND category.name = ANY(
                  CASE
                    WHEN cardinality(a.categories) > 0 THEN a.categories
                    WHEN a.category IS NOT NULL AND a.category <> ''
                      THEN ARRAY[a.category]::text[]
                    ELSE ARRAY[]::text[]
                  END
                )
            )
        ),
        scored AS (
          SELECT
            candidate_base.*,
            (
              CASE
                WHEN EXISTS (
                  SELECT 1
                  FROM unnest(candidate_base.article_categories) AS category(name)
                  WHERE category.name = ANY(candidate_base.current_categories)
                ) THEN 3
                ELSE 0
              END
              + (
                SELECT COUNT(*)::numeric
                FROM unnest(candidate_base.tags) AS tag(name)
                WHERE tag.name = ANY(candidate_base.current_tags)
              ) * 2
            ) AS taxonomy_score,
            (LEAST(COALESCE(candidate_base.viewer, 0), 500)::numeric / 500) AS viewer_score
          FROM candidate_base
        )
        SELECT
          id,
          title,
          content,
          content_format,
          category,
          categories,
          top_value,
          hidden,
          private_flag,
          deleted,
          viewer,
          visited,
          author,
          password,
          pathname,
          copyright,
          cover_image,
          summary,
          last_visited_time,
          created_at,
          updated_at,
          source_record_id,
          tags
        FROM scored
        WHERE taxonomy_score > 0
        ORDER BY
          (taxonomy_score + viewer_score) DESC,
          created_at DESC,
          id DESC
        LIMIT $2
      `,
      [id, safeLimit],
    );
    return result.rows.map((row) => mapArticleRow(row)).filter(Boolean);
  }

  async getAnalysisViewerSnapshot(limit: number) {
    const safeLimit = Math.max(1, Math.trunc(limit || 1));
    const articleSummarySql = getArticleSummarySelectSql();
    const result = await this.store.query(
      `
        SELECT
          COALESCE(
            (
              SELECT json_agg(row_to_json(top_viewer_rows))
              FROM (
                ${articleSummarySql}
                WHERE a.deleted = FALSE
                ORDER BY a.viewer DESC, a.created_at DESC
                LIMIT $1
              ) AS top_viewer_rows
            ),
            '[]'::json
          ) AS top_viewer,
          COALESCE(
            (
              SELECT json_agg(row_to_json(top_visited_rows))
              FROM (
                ${articleSummarySql}
                WHERE a.deleted = FALSE
                ORDER BY a.visited DESC, a.created_at DESC
                LIMIT $1
              ) AS top_visited_rows
            ),
            '[]'::json
          ) AS top_visited,
          COALESCE(
            (
              SELECT json_agg(row_to_json(recent_visit_rows))
              FROM (
                ${articleSummarySql}
                WHERE a.deleted = FALSE
                ORDER BY a.last_visited_time DESC NULLS LAST, a.created_at DESC
                LIMIT $1
              ) AS recent_visit_rows
            ),
            '[]'::json
          ) AS recent_visit_articles,
          (
            SELECT row_to_json(last_visit_row)
            FROM (
              SELECT pathname, last_visited_time
              FROM vanblog_visits
              WHERE last_visited_time IS NOT NULL
              ORDER BY last_visited_time DESC
              LIMIT 1
            ) AS last_visit_row
          ) AS last_visit,
          COALESCE(
            (
              SELECT json_agg(row_to_json(top_path_rows))
              FROM (
                SELECT
                  latest_paths.pathname,
                  latest_paths.viewer,
                  latest_paths.visited,
                  latest_paths.last_visited_time
                FROM (
                  SELECT DISTINCT ON (pathname)
                    pathname,
                    viewer,
                    visited,
                    last_visited_time
                  FROM vanblog_visits
                  ORDER BY pathname, date DESC, last_visited_time DESC NULLS LAST
                ) AS latest_paths
                ORDER BY latest_paths.visited DESC, latest_paths.viewer DESC, latest_paths.pathname ASC
                LIMIT $1
              ) AS top_path_rows
            ),
            '[]'::json
          ) AS top_paths,
          COALESCE(
            (
              SELECT json_agg(row_to_json(recent_path_rows))
              FROM (
                SELECT
                  latest_paths.pathname,
                  latest_paths.viewer,
                  latest_paths.visited,
                  latest_paths.last_visited_time
                FROM (
                  SELECT DISTINCT ON (pathname)
                    pathname,
                    viewer,
                    visited,
                    last_visited_time
                  FROM vanblog_visits
                  WHERE last_visited_time IS NOT NULL
                  ORDER BY pathname, last_visited_time DESC NULLS LAST, date DESC
                ) AS latest_paths
                ORDER BY latest_paths.last_visited_time DESC NULLS LAST, latest_paths.pathname ASC
                LIMIT $1
              ) AS recent_path_rows
            ),
            '[]'::json
          ) AS recent_paths,
          (
            SELECT row_to_json(meta_row)
            FROM (
              SELECT viewer, visited
              FROM vanblog_meta
              WHERE singleton_key = 'default'
              LIMIT 1
            ) AS meta_row
          ) AS total_stats
      `,
      [safeLimit],
    );
    const row: any = result.rows[0] || {};
    const topViewer = Array.isArray(row.top_viewer)
      ? row.top_viewer.map((item: any) => mapArticleRow(item)).filter(Boolean)
      : [];
    const topVisited = Array.isArray(row.top_visited)
      ? row.top_visited.map((item: any) => mapArticleRow(item)).filter(Boolean)
      : [];
    const recentVisitArticles = Array.isArray(row.recent_visit_articles)
      ? row.recent_visit_articles.map((item: any) => mapArticleRow(item)).filter(Boolean)
      : [];
    const totalStats = row.total_stats || {};
    const lastVisit = row.last_visit || {};

    return {
      topViewer,
      topVisited,
      recentVisitArticles,
      topVisitedPaths: Array.isArray(row.top_paths)
        ? row.top_paths.map((item: any) => ({
            pathname: item.pathname,
            viewer: Number(item.viewer || 0),
            visited: Number(item.visited || 0),
            lastVisitedTime: item.last_visited_time || null,
          }))
        : [],
      recentVisitedPaths: Array.isArray(row.recent_paths)
        ? row.recent_paths.map((item: any) => ({
            pathname: item.pathname,
            viewer: Number(item.viewer || 0),
            visited: Number(item.visited || 0),
            lastVisitedTime: item.last_visited_time || null,
          }))
        : [],
      siteLastVisitedTime: lastVisit.last_visited_time || null,
      siteLastVisitedPathname: lastVisit.pathname || '',
      totalViewer: Number(totalStats.viewer || 0),
      totalVisited: Number(totalStats.visited || 0),
      maxArticleViewer: Number(topViewer[0]?.viewer || 0),
      maxArticleVisited: Number(topVisited[0]?.visited || 0),
    };
  }

  async getAnalysisArticleSnapshot(limit: number) {
    const safeLimit = Math.max(1, Math.trunc(limit || 1));
    const result = await this.store.query(
      `
        SELECT
          (
            SELECT COUNT(*)::int
            FROM vanblog_articles
            WHERE deleted = FALSE
          ) AS article_num,
          (
            SELECT COALESCE(total_word_count, 0)::int
            FROM vanblog_meta
            WHERE singleton_key = 'default'
            LIMIT 1
          ) AS word_num,
          (
            SELECT COUNT(*)::int
            FROM vanblog_tags
          ) AS tag_num,
          (
            SELECT COUNT(*)::int
            FROM vanblog_categories
          ) AS category_num,
          COALESCE(
            (
              SELECT json_agg(row_to_json(category_rows))
              FROM (
                SELECT
                  c.name AS type,
                  COUNT(a.id)::int AS value
                FROM vanblog_categories c
                LEFT JOIN vanblog_articles a
                  ON (a.category = c.name OR c.name = ANY(a.categories))
                 AND a.deleted = FALSE
                GROUP BY c.id, c.name, c.sort_order
                ORDER BY c.sort_order ASC, c.id ASC
              ) AS category_rows
            ),
            '[]'::json
          ) AS category_pie_data,
          COALESCE(
            (
              SELECT json_agg(row_to_json(tag_rows))
              FROM (
                SELECT
                  name AS type,
                  article_count AS value
                FROM vanblog_tags
                ORDER BY article_count DESC, updated_at DESC, name ASC
                LIMIT $1
              ) AS tag_rows
            ),
            '[]'::json
          ) AS column_data
      `,
      [safeLimit],
    );
    const row: any = result.rows[0] || {};
    return {
      articleNum: Number(row.article_num || 0),
      wordNum: Number(row.word_num || 0),
      tagNum: Number(row.tag_num || 0),
      categoryNum: Number(row.category_num || 0),
      categoryPieData: Array.isArray(row.category_pie_data) ? row.category_pie_data : [],
      columnData: Array.isArray(row.column_data) ? row.column_data : [],
    };
  }

  async getTotalArticles(includeHidden: boolean) {
    const { params, whereSql } = buildArticleWhere({
      includeHidden,
      includeDelete: false,
    });
    const result = await this.store.query<{ total: string }>(
      `
        SELECT COUNT(*)::text AS total
        FROM vanblog_articles a
        ${whereSql}
      `,
      params,
    );
    return Number(result.rows[0]?.total || 0);
  }

  async getTimelineSummaryPayload(includeHidden: boolean) {
    const { params, whereSql } = buildArticleWhere({
      includeHidden,
      includeDelete: false,
    });
    const result = await this.store.query(
      `
        SELECT
          EXTRACT(YEAR FROM a.created_at)::int AS year,
          COUNT(*)::int AS article_count,
          MAX(MAX(COALESCE(a.updated_at, a.created_at))) OVER () AS latest_timestamp
        FROM vanblog_articles a
        ${whereSql}
        GROUP BY EXTRACT(YEAR FROM a.created_at)
        ORDER BY year DESC
      `,
      params,
    );
    const latestTimestamp = result.rows[0]?.latest_timestamp
      ? new Date(result.rows[0].latest_timestamp).toISOString()
      : null;
    return {
      summary: result.rows.map((row: any) => ({
        year: String(row.year),
        articleCount: Number(row.article_count || 0),
      })),
      latestTimestamp,
    };
  }

  async getTimelineSummary(includeHidden: boolean) {
    const { summary } = await this.getTimelineSummaryPayload(includeHidden);
    return summary;
  }

  async getArchiveSummary(
    includeHidden: boolean,
    filter?: {
      category?: string;
      tag?: string;
    },
  ) {
    const { params, whereSql } = buildArticleWhere({
      includeHidden,
      includeDelete: false,
      category: filter?.category,
      tags: filter?.tag,
      regMatch: false,
    });
    const result = await this.store.query(
      `
        SELECT
          EXTRACT(YEAR FROM a.created_at)::int AS year,
          EXTRACT(MONTH FROM a.created_at)::int AS month,
          COUNT(*)::int AS article_count,
          MAX(COALESCE(a.updated_at, a.created_at)) AS last_modified
        FROM vanblog_articles a
        ${whereSql}
        GROUP BY EXTRACT(YEAR FROM a.created_at), EXTRACT(MONTH FROM a.created_at)
        ORDER BY year DESC, month DESC
      `,
      params,
    );

    const years: Array<{
      year: string;
      articleCount: number;
      months: Array<{
        month: string;
        articleCount: number;
      }>;
    }> = [];
    const yearMap = new Map<string, (typeof years)[number]>();
    let latestTimestamp: string | null = null;
    let totalArticles = 0;

    for (const row of result.rows as any[]) {
      const year = String(row.year);
      const month = String(row.month).padStart(2, '0');
      const articleCount = Number(row.article_count || 0);
      totalArticles += articleCount;

      if (!yearMap.has(year)) {
        const payload = {
          year,
          articleCount: 0,
          months: [],
        };
        yearMap.set(year, payload);
        years.push(payload);
      }

      const yearEntry = yearMap.get(year);
      yearEntry.articleCount += articleCount;
      yearEntry.months.push({
        month,
        articleCount,
      });

      const rowTimestamp = row.last_modified ? new Date(row.last_modified).getTime() : NaN;
      const currentLatest = latestTimestamp ? new Date(latestTimestamp).getTime() : NaN;
      if (
        !Number.isNaN(rowTimestamp) &&
        (Number.isNaN(currentLatest) || rowTimestamp > currentLatest)
      ) {
        latestTimestamp = new Date(rowTimestamp).toISOString();
      }
    }

    return {
      totalArticles,
      years,
      latestTimestamp,
    };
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
    const numericYear = parseInt(year, 10);
    const numericMonth = parseInt(month, 10);
    if (
      Number.isNaN(numericYear) ||
      Number.isNaN(numericMonth) ||
      numericMonth < 1 ||
      numericMonth > 12
    ) {
      return {
        articles: [],
        latestTimestamp: null,
      };
    }

    const result = await this.queryArticles(
      {
        page: 1,
        pageSize: -1,
        regMatch: false,
        archiveYear: numericYear,
        archiveMonth: numericMonth,
        category: filter?.category,
        tags: filter?.tag,
        toListView: true,
      },
      !includeHidden,
    );

    const latestTimestamp = result.articles
      .map((article: any) => new Date(article.updatedAt || article.createdAt).getTime())
      .filter((value) => !Number.isNaN(value))
      .sort((left, right) => right - left)[0];

    return {
      articles: result.articles,
      latestTimestamp: latestTimestamp ? new Date(latestTimestamp).toISOString() : null,
    };
  }

  async getTimelineArticlesGrouped(includeHidden: boolean) {
    const { params, whereSql } = buildArticleWhere({
      includeHidden,
      includeDelete: false,
    });
    const result = await this.store.query(
      `
        SELECT
          timeline_articles.year,
          json_agg(row_to_json(timeline_articles) ORDER BY timeline_articles.created_at DESC) AS articles
        FROM (
          SELECT
            EXTRACT(YEAR FROM a.created_at)::int AS year,
            a.id,
            a.title,
            ''::text AS content,
            a.content_format,
            a.category,
            a.categories,
            a.top_value,
            a.hidden,
            a.private_flag,
            a.deleted,
            a.viewer,
            a.visited,
            a.author,
            NULL::text AS password,
            ${getArticleHasPasswordSql('a')} AS has_password,
            ${getArticlePrivateCategorySql('a')} AS category_private,
            a.pathname,
            a.copyright,
            a.cover_image,
            a.summary,
            a.last_visited_time,
            a.created_at,
            a.updated_at,
            a.source_record_id,
            COALESCE(
              (
                SELECT array_agg(t.tag_name ORDER BY t.tag_name)
                FROM vanblog_article_tags t
                WHERE t.article_id = a.id
              ),
              ARRAY[]::text[]
            ) AS tags
          FROM vanblog_articles a
          ${whereSql}
        ) AS timeline_articles
        GROUP BY timeline_articles.year
        ORDER BY timeline_articles.year DESC
      `,
      params,
    );

    return result.rows.reduce<Record<string, any[]>>((acc, row: any) => {
      acc[String(row.year)] = (row.articles || []).map((article: any) => mapArticleRow(article));
      return acc;
    }, {});
  }

  async queryArticles(option: SearchArticleOption, isPublic: boolean) {
    const normalizedOption: SearchArticleOption = {
      ...option,
      page: option.page || 1,
      pageSize: option.pageSize ?? -1,
      regMatch: option.regMatch !== false,
    };
    const { params, whereSql } = buildArticleWhere({
      includeHidden: !isPublic,
      includeDelete: false,
      excludePrivate: normalizedOption.excludePrivate,
      category: normalizedOption.category,
      tags: normalizedOption.tags,
      title: normalizedOption.title,
      regMatch: normalizedOption.regMatch,
      startTime: normalizedOption.startTime,
      endTime: normalizedOption.endTime,
      archiveYear: normalizedOption.archiveYear,
      archiveMonth: normalizedOption.archiveMonth,
      author: normalizedOption.author,
      hidden: !isPublic ? normalizedOption.hidden : undefined,
      private: !isPublic ? normalizedOption.private : undefined,
      contentFormat: normalizedOption.contentFormat,
      hasTop: normalizedOption.hasTop,
      seriesId: normalizedOption.seriesId,
    });
    const countResult = await this.store.query<{ total: string }>(
      `
        SELECT COUNT(*)::text AS total
        FROM vanblog_articles a
        ${whereSql}
      `,
      params,
    );

    const queryParams = [...params];
    let limitSql = '';
    const selectSql =
      normalizedOption.toListView &&
      !normalizedOption.withPreviewContent &&
      !normalizedOption.withWordCount
        ? getArticleSummarySelectSql()
        : getArticleSelectSql();
    if (normalizedOption.pageSize !== -1) {
      queryParams.push(normalizedOption.pageSize);
      queryParams.push(normalizedOption.pageSize * (normalizedOption.page - 1));
      limitSql = `LIMIT $${queryParams.length - 1} OFFSET $${queryParams.length}`;
    }

    const result = await this.store.query(
      `
        ${selectSql}
        ${whereSql}
        ORDER BY ${buildArticleOrderSql(normalizedOption, isPublic)}
        ${limitSql}
      `,
      queryParams,
    );

    return {
      total: Number(countResult.rows[0]?.total || 0),
      articles: result.rows.map((row) => mapArticleRow(row)).filter(Boolean),
    };
  }

  async searchArticles(
    keyword: string,
    includeHidden: boolean,
    limit = 200,
    options: { excludePrivate?: boolean } = {},
  ) {
    const normalizedKeyword = keyword?.trim();
    if (!normalizedKeyword) {
      return [];
    }
    const { params, whereSql } = buildArticleWhere({
      includeHidden,
      includeDelete: false,
      excludePrivate: options.excludePrivate ?? !includeHidden,
    });
    const keywordParamIndex = params.length + 1;
    const likePatternParamIndex = params.length + 2;
    const limitParamIndex = params.length + 3;
    const tsQuerySql = getTsQuerySql(`$${keywordParamIndex}`);
    const searchVectorSql = getArticleSearchVectorSql('a');
    const fuzzyScoreSql = `
      GREATEST(
        similarity(COALESCE(a.title, ''), $${keywordParamIndex}),
        similarity(CASE WHEN a.content_format = 'html' THEN '' ELSE COALESCE(a.search_content, '') END, $${keywordParamIndex}),
        similarity(COALESCE(a.category, ''), $${keywordParamIndex}),
        similarity(COALESCE(a.categories_text, ''), $${keywordParamIndex}),
        similarity(COALESCE(a.author, ''), $${keywordParamIndex})
      )
    `;
    const queryParams = [
      ...params,
      normalizedKeyword,
      toLiteralLikePattern(normalizedKeyword),
      limit,
    ];
    const result = await this.store.query(
      `
        WITH search_query AS (
          SELECT ${tsQuerySql} AS query
        ),
        candidate_ids AS MATERIALIZED (
          SELECT a.id
          FROM vanblog_articles a
          CROSS JOIN search_query q
          WHERE a.search_vector @@ q.query

          UNION

          SELECT a.id
          FROM vanblog_articles a
          WHERE a.title ILIKE $${likePatternParamIndex} ESCAPE '\\'

          UNION

          SELECT a.id
          FROM vanblog_articles a
          WHERE a.content_format <> 'html'
            AND a.search_content ILIKE $${likePatternParamIndex} ESCAPE '\\'

          UNION

          SELECT a.id
          FROM vanblog_articles a
          WHERE a.category ILIKE $${likePatternParamIndex} ESCAPE '\\'

          UNION

          SELECT a.id
          FROM vanblog_articles a
          WHERE a.categories_text ILIKE $${likePatternParamIndex} ESCAPE '\\'

          UNION

          SELECT a.id
          FROM vanblog_articles a
          WHERE a.author ILIKE $${likePatternParamIndex} ESCAPE '\\'

          UNION

          SELECT t.article_id AS id
          FROM vanblog_article_tags t
          WHERE t.tag_name ILIKE $${likePatternParamIndex} ESCAPE '\\'
        )
        ${getArticleSelectSql()}
        INNER JOIN candidate_ids c ON c.id = a.id
        CROSS JOIN search_query q
        ${whereSql}
        ORDER BY
          ts_rank_cd(${searchVectorSql}, q.query) DESC,
          ${fuzzyScoreSql} DESC,
          a.top_value DESC,
          a.created_at DESC
        LIMIT $${limitParamIndex}
      `,
      queryParams,
    );
    return result.rows.map((row) => mapArticleRow(row)).filter(Boolean);
  }

  async getArticlesByIds(
    ids: number[],
    options: { includeHidden?: boolean; includeContent?: boolean; excludePrivate?: boolean } = {},
  ) {
    const normalizedIds = Array.from(
      new Set(
        (ids || [])
          .map((item) => normalizeNumericId(item))
          .filter((item): item is number => item !== null && item > 0),
      ),
    );
    if (!normalizedIds.length) {
      return [];
    }
    const selectSql =
      options.includeContent === false
        ? getArticleSummarySelectSql()
        : getArticleSelectSql();
    const hiddenClause = options.includeHidden ? '' : 'AND a.hidden = FALSE';
    const privateClause = options.excludePrivate
      ? `
          AND a.private_flag = FALSE
          AND NOT EXISTS (
            SELECT 1
            FROM vanblog_categories category
            WHERE category.private_flag = TRUE
              AND category.name = ANY(
                CASE
                  WHEN cardinality(a.categories) > 0 THEN a.categories
                  WHEN a.category IS NOT NULL AND a.category <> ''
                    THEN ARRAY[a.category]::text[]
                  ELSE ARRAY[]::text[]
                END
              )
          )
        `
      : '';
    const result = await this.store.query(
      `
        ${selectSql}
        WHERE a.deleted = FALSE
          ${hiddenClause}
          ${privateClause}
          AND a.id = ANY($1::bigint[])
      `,
      [normalizedIds],
    );
    const byId = new Map<number, any>();
    for (const row of result.rows || []) {
      const mapped = mapArticleRow(row);
      if (mapped) {
        byId.set(mapped.id, mapped);
      }
    }
    return normalizedIds.map((itemId) => byId.get(itemId)).filter(Boolean);
  }

  async listPublicWorks(
    options: { page?: number; pageSize?: number; tag?: string; category?: string } = {},
  ) {
    const page = Math.max(1, Math.floor(Number(options.page || 1) || 1));
    const pageSize = Math.max(1, Math.min(60, Math.floor(Number(options.pageSize || 18) || 18)));
    const offset = (page - 1) * pageSize;
    const tag = String(options.tag || '').trim();
    const category = String(options.category || '').trim();

    const params: any[] = [];
    const clauses: string[] = [
      "a.content_format = 'html'",
      buildPublicDiscoverableArticleSql('a'),
    ];
    if (tag) {
      params.push(tag);
      clauses.push(
        `EXISTS (SELECT 1 FROM vanblog_article_tags ft WHERE ft.article_id = a.id AND ft.tag_name = $${params.length})`,
      );
    }
    if (category) {
      params.push(category);
      clauses.push(
        `(a.category = $${params.length} OR $${params.length} = ANY(COALESCE(a.categories, ARRAY[]::text[])))`,
      );
    }
    const whereClause = clauses.join(' AND ');

    const countResult = await this.store.query(
      `SELECT COUNT(*)::int AS total FROM vanblog_articles a WHERE ${whereClause}`,
      params,
    );
    const total = Number(countResult.rows[0]?.total || 0);

    const limitIdx = params.length + 1;
    const offsetIdx = params.length + 2;
    const listResult = await this.store.query(
      `
        SELECT
          a.id,
          a.title,
          ''::text AS content,
          a.content_format,
          a.category,
          a.categories,
          a.top_value,
          a.hidden,
          a.private_flag,
          a.deleted,
          a.viewer,
          a.visited,
          a.author,
          NULL::text AS password,
          a.pathname,
          a.copyright,
          a.cover_image,
          a.summary,
          a.last_visited_time,
          a.created_at,
          a.updated_at,
          a.source_record_id,
          COALESCE(
            (
              SELECT array_agg(t.tag_name ORDER BY t.tag_name)
              FROM vanblog_article_tags t
              WHERE t.article_id = a.id
            ),
            ARRAY[]::text[]
          ) AS tags
        FROM vanblog_articles a
        WHERE ${whereClause}
        ORDER BY COALESCE(a.top_value, 0) DESC, a.created_at DESC, a.id DESC
        LIMIT $${limitIdx} OFFSET $${offsetIdx}
      `,
      [...params, pageSize, offset],
    );
    const items = listResult.rows.map((row) => mapArticleRow(row)).filter(Boolean);
    return { items, total, page, pageSize };
  }
}
