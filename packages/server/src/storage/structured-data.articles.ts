import { ConflictException } from '@nestjs/common';
import { PostgresStoreService } from './postgres-store.service';
import {
  asDate,
  normalizeNumericId,
  normalizeArticleCategories,
  mapArticleRow,
  mapTagRow,
  mapCategoryRow,
  mapArticleRevisionRow,
} from './structured-data.mappers';
import {
  getArticleSelectSql,
  getArticleSummarySelectSql,
  getArticleHasPasswordSql,
  getArticlePrivateCategorySql,
  getTsQuerySql,
  getArticleSearchVectorSql,
  getArticleSearchVectorValueSql,
  buildArticleWhere,
  buildArticleOrderSql,
  toLiteralLikePattern,
} from './structured-data.sql';
import { normalizeContentFormat, type ContentFormat } from 'src/types/content-format';
import { extractSearchableMarkdownContent } from 'src/utils/htmlPreviewMarkdown';
import {
  buildPublicDiscoverableArticleSql,
  sanitizeArticleSummary,
  sanitizePublicImageUrl,
} from 'src/utils/publicArticlePolicy';
import type { SearchArticleOption } from 'src/types/article.dto';
import type { RecordDeduper } from './structured-data.comments';
import {
  chunkArray,
  runInStoreTransaction,
  STRUCTURED_DATA_BATCH_SIZE,
  STRUCTURED_DATA_PAIR_BATCH_SIZE,
  type QueryExecutor,
} from './structured-data.schema';

export type QueueRunner = <T>(
  queueKey: 'articleRefreshQueue' | 'tagAggregateQueue',
  task: () => Promise<T>,
) => Promise<T>;

export class StructuredDataArticlesRepository {
  constructor(
    private readonly store: PostgresStoreService,
    private readonly dedupeRecords: RecordDeduper,
    private readonly ensureSequenceAtLeast: (sequenceName: string, id: any) => Promise<void>,
    private readonly nextArticleRevisionId: () => Promise<number>,
    private readonly runExclusive: QueueRunner,
    private readonly onReplaceArticleTags?: (articleId: number, tags?: string[]) => Promise<void>,
    private readonly onRebuildTagAggregates?: (query?: QueryExecutor) => Promise<void>,
    private readonly onSafeDecodePathnameSegment?: (pathname: string) => string,
  ) {}

  async replaceArticleTags(articleId: number, tags: string[] = []) {
    const uniqueTags = [...new Set((tags || []).map((item) => item?.trim()).filter(Boolean))];
    await runInStoreTransaction(this.store, async (query) => {
      await query('DELETE FROM vanblog_article_tags WHERE article_id = $1', [articleId]);
      if (uniqueTags.length) {
        await query(
          `
            INSERT INTO vanblog_article_tags (article_id, tag_name)
            SELECT $1::bigint, tag_name
            FROM unnest($2::text[]) AS t(tag_name)
            ON CONFLICT DO NOTHING
          `,
          [articleId, uniqueTags],
        );
      }
    });
  }


  async rebuildTagAggregates(query?: QueryExecutor) {
    const run = async (exec: QueryExecutor) => {
      await exec('TRUNCATE TABLE vanblog_tags');
      await exec(`
        INSERT INTO vanblog_tags (name, article_count, public_article_count, created_at, updated_at)
        SELECT t.tag_name, COUNT(*), COUNT(*) FILTER (WHERE a.hidden = FALSE), NOW(), NOW()
        FROM vanblog_article_tags t
        INNER JOIN vanblog_articles a ON a.id = t.article_id
        WHERE a.deleted = FALSE
        GROUP BY t.tag_name
      `);
    };

    if (query) {
      await run(query);
      return;
    }
    await runInStoreTransaction(this.store, run);
  }


  async replaceCategories(categories: any[]) {
    const prepared = this.dedupeRecords(categories, '分类 ID', (category) =>
      String(normalizeNumericId(category?.id) ?? ''),
    )
      .map((category) => {
        if (category?.id === undefined || !category?.name) {
          return null;
        }
        const categoryId = normalizeNumericId(category.id);
        if (categoryId === null) {
          return null;
        }
        return {
          id: categoryId,
          name: category.name,
          categoryType: category.type || 'category',
          privateFlag: Boolean(category.private),
          password: category.password || null,
          sortOrder: category.sort || 0,
          metaJson: JSON.stringify(category.meta || null),
          createdAt: asDate(category.createdAt),
          updatedAt: asDate(category.updatedAt),
          sourceRecordId: category._id || null,
        };
      })
      .filter((row): row is NonNullable<typeof row> => row !== null);

    await runInStoreTransaction(this.store, async (query) => {
      await query('TRUNCATE TABLE vanblog_categories CASCADE');
      for (const batch of chunkArray(prepared, STRUCTURED_DATA_BATCH_SIZE)) {
        await query(
          `
            INSERT INTO vanblog_categories (
              id, name, category_type, private_flag, password, sort_order, meta,
              created_at, updated_at, source_record_id
            )
            SELECT
              u.id, u.name, u.category_type, u.private_flag, u.password, u.sort_order,
              u.meta_json::jsonb, u.created_at, u.updated_at, u.source_record_id
            FROM unnest(
              $1::bigint[], $2::text[], $3::text[], $4::boolean[], $5::text[],
              $6::integer[], $7::text[], $8::timestamptz[], $9::timestamptz[], $10::text[]
            ) AS u(
              id, name, category_type, private_flag, password, sort_order,
              meta_json, created_at, updated_at, source_record_id
            )
          `,
          [
            batch.map((row) => row.id),
            batch.map((row) => row.name),
            batch.map((row) => row.categoryType),
            batch.map((row) => row.privateFlag),
            batch.map((row) => row.password),
            batch.map((row) => row.sortOrder),
            batch.map((row) => row.metaJson),
            batch.map((row) => row.createdAt),
            batch.map((row) => row.updatedAt),
            batch.map((row) => row.sourceRecordId),
          ],
        );
      }
    });
  }


  async replaceArticles(articles: any[]) {
    const preparedArticles: Array<{
      id: number;
      title: string;
      content: string;
      category: string | null;
      categoriesJson: string;
      topValue: number;
      hidden: boolean;
      privateFlag: boolean;
      deleted: boolean;
      viewer: number;
      visited: number;
      author: string | null;
      password: string | null;
      pathname: string | null;
      copyright: string | null;
      lastVisitedTime: string | null;
      createdAt: string;
      updatedAt: string;
      sourceRecordId: string | null;
      contentFormat: ContentFormat;
      searchContent: string;
      coverImage: string | null;
      summary: string | null;
    }> = [];
    const tagPairs: Array<{ articleId: number; tagName: string }> = [];

    for (const article of this.dedupeRecords(articles, '文章 ID', (article) =>
      String(normalizeNumericId(article?.id) ?? ''),
    )) {
      if (article?.id === undefined || !article?.title) {
        continue;
      }
      const articleId = normalizeNumericId(article.id);
      if (articleId === null) {
        continue;
      }
      const categories = normalizeArticleCategories(article.categories, article.category);
      const category = categories[0] || article.category || null;
      const contentFormat = normalizeContentFormat(article.contentFormat);
      const searchContent = extractSearchableMarkdownContent(article.content, contentFormat);
      const coverImage = sanitizePublicImageUrl(article.coverImage);
      const summary = sanitizeArticleSummary(article.summary);
      preparedArticles.push({
        id: articleId,
        title: article.title,
        content: article.content || '',
        category,
        categoriesJson: JSON.stringify(categories),
        topValue: article.top || 0,
        hidden: Boolean(article.hidden),
        privateFlag: Boolean(article.private),
        deleted: Boolean(article.deleted),
        viewer: article.viewer || 0,
        visited: article.visited || 0,
        author: article.author || null,
        password: article.password || null,
        pathname: article.pathname || null,
        copyright: article.copyright || null,
        lastVisitedTime: article.lastVisitedTime ? asDate(article.lastVisitedTime) : null,
        createdAt: asDate(article.createdAt),
        updatedAt: asDate(article.updatedAt),
        sourceRecordId: article._id || null,
        contentFormat,
        searchContent,
        coverImage,
        summary,
      });
      for (const tag of article.tags || []) {
        if (tag === undefined || tag === null) {
          continue;
        }
        tagPairs.push({ articleId, tagName: String(tag) });
      }
    }

    await runInStoreTransaction(this.store, async (query) => {
      await query('TRUNCATE TABLE vanblog_article_tags');
      await query('TRUNCATE TABLE vanblog_articles CASCADE');

      for (const batch of chunkArray(preparedArticles, STRUCTURED_DATA_BATCH_SIZE)) {
        await query(
          `
            WITH input_rows AS (
              SELECT
                u.id,
                u.title,
                u.content,
                u.category,
                COALESCE(
                  (
                    SELECT array_agg(elem ORDER BY ord)
                    FROM jsonb_array_elements_text(u.categories_json::jsonb) WITH ORDINALITY AS cat(elem, ord)
                  ),
                  ARRAY[]::text[]
                ) AS categories,
                u.top_value,
                u.hidden,
                u.private_flag,
                u.deleted,
                u.viewer,
                u.visited,
                u.author,
                u.password,
                u.pathname,
                u.copyright,
                u.last_visited_time,
                u.created_at,
                u.updated_at,
                u.source_record_id,
                u.content_format,
                u.search_content,
                u.cover_image,
                u.summary
              FROM unnest(
                $1::bigint[], $2::text[], $3::text[], $4::text[], $5::text[],
                $6::integer[], $7::boolean[], $8::boolean[], $9::boolean[],
                $10::integer[], $11::integer[], $12::text[], $13::text[], $14::text[], $15::text[],
                $16::timestamptz[], $17::timestamptz[], $18::timestamptz[], $19::text[],
                $20::text[], $21::text[], $22::text[], $23::text[]
              ) AS u(
                id, title, content, category, categories_json,
                top_value, hidden, private_flag, deleted,
                viewer, visited, author, password, pathname, copyright,
                last_visited_time, created_at, updated_at, source_record_id,
                content_format, search_content, cover_image, summary
              )
            )
            INSERT INTO vanblog_articles (
              id, title, content, category, categories, categories_text, search_vector,
              top_value, hidden, private_flag, deleted,
              viewer, visited, author, password, pathname, copyright,
              last_visited_time, created_at, updated_at, source_record_id, content_format, search_content,
              cover_image, summary
            )
            SELECT
              id, title, content, category, categories, array_to_string(categories, ' '),
              ${getArticleSearchVectorValueSql({
                title: 'title',
                categories: 'categories',
                category: 'category',
                author: 'author',
                content: "CASE WHEN content_format = 'html' THEN '' ELSE search_content END",
              })},
              top_value, hidden, private_flag, deleted,
              viewer, visited, author, password, pathname, copyright,
              last_visited_time, created_at, updated_at, source_record_id, content_format, search_content,
              cover_image, summary
            FROM input_rows
          `,
          [
            batch.map((row) => row.id),
            batch.map((row) => row.title),
            batch.map((row) => row.content),
            batch.map((row) => row.category),
            batch.map((row) => row.categoriesJson),
            batch.map((row) => row.topValue),
            batch.map((row) => row.hidden),
            batch.map((row) => row.privateFlag),
            batch.map((row) => row.deleted),
            batch.map((row) => row.viewer),
            batch.map((row) => row.visited),
            batch.map((row) => row.author),
            batch.map((row) => row.password),
            batch.map((row) => row.pathname),
            batch.map((row) => row.copyright),
            batch.map((row) => row.lastVisitedTime),
            batch.map((row) => row.createdAt),
            batch.map((row) => row.updatedAt),
            batch.map((row) => row.sourceRecordId),
            batch.map((row) => row.contentFormat),
            batch.map((row) => row.searchContent),
            batch.map((row) => row.coverImage),
            batch.map((row) => row.summary),
          ],
        );
      }

      for (const batch of chunkArray(tagPairs, STRUCTURED_DATA_PAIR_BATCH_SIZE)) {
        await query(
          `
            INSERT INTO vanblog_article_tags (article_id, tag_name)
            SELECT article_id, tag_name
            FROM unnest($1::bigint[], $2::text[]) AS t(article_id, tag_name)
            ON CONFLICT DO NOTHING
          `,
          [batch.map((pair) => pair.articleId), batch.map((pair) => pair.tagName)],
        );
      }

      // Reuse the active transaction connection so TRUNCATE locks cannot deadlock tag rebuilds.
      await (this.onRebuildTagAggregates
        ? this.onRebuildTagAggregates(query)
        : this.rebuildTagAggregates(query));
    });
  }


  async rebuildArticleTagAggregates() {
    await this.runExclusive('tagAggregateQueue', async () => {
      await (this.onRebuildTagAggregates ? this.onRebuildTagAggregates() : this.rebuildTagAggregates());
    });
  }


  async upsertArticle(
    article: any,
    options: { skipTagRebuild?: boolean; expectedUpdatedAt?: Date | string } = {},
  ) {
    if (article?.id === undefined || !article?.title) {
      return;
    }
    await this.ensureSequenceAtLeast('vanblog_articles_id_seq', article.id);
    const categories = normalizeArticleCategories(article.categories, article.category);
    const category = categories[0] || article.category || null;
    const contentFormat = normalizeContentFormat(article.contentFormat);
    const searchContent = extractSearchableMarkdownContent(article.content, contentFormat);
    const coverImage = sanitizePublicImageUrl(article.coverImage);
    const summary = sanitizeArticleSummary(article.summary);
    const baseParams = [
      article.id,
      article.title,
      article.content || '',
      category,
      categories,
      article.top || 0,
      Boolean(article.hidden),
      Boolean(article.private),
      Boolean(article.deleted),
      article.viewer || 0,
      article.visited || 0,
      article.author || null,
      article.password || null,
      article.pathname || null,
      article.copyright || null,
      article.lastVisitedTime ? asDate(article.lastVisitedTime) : null,
      asDate(article.createdAt),
      asDate(article.updatedAt),
      article._id || null,
      contentFormat,
      searchContent,
      coverImage,
      summary,
    ];
    if (options.expectedUpdatedAt !== undefined && options.expectedUpdatedAt !== null) {
      const expectedIso = asDate(options.expectedUpdatedAt);
      await runInStoreTransaction(this.store, async (query) => {
        // Compare at millisecond precision because JS Date truncates PostgreSQL microseconds.
        const updated = await query(
          `
            UPDATE vanblog_articles SET
              title = $2,
              content = $3,
              category = $4,
              categories = $5::text[],
              categories_text = array_to_string($5::text[], ' '),
              search_vector = ${getArticleSearchVectorValueSql({
                title: '$2',
                categories: '$5::text[]',
                category: '$4',
                author: '$12',
                content: "CASE WHEN $20::text = 'html' THEN '' ELSE $21 END",
              })},
              top_value = $6,
              hidden = $7,
              private_flag = $8,
              deleted = $9,
              viewer = $10,
              visited = $11,
              author = $12,
              password = $13,
              pathname = $14,
              copyright = $15,
              last_visited_time = $16,
              created_at = $17,
              updated_at = $18,
              source_record_id = $19,
              content_format = $20,
              search_content = $21,
              cover_image = $22,
              summary = $23
            WHERE id = $1
              AND deleted = FALSE
              AND date_trunc('milliseconds', updated_at) = date_trunc('milliseconds', $24::timestamptz)
            RETURNING id
          `,
          [...baseParams, expectedIso],
        );
        if (!updated?.rowCount && !updated?.rows?.length) {
          const current = await query<{ updated_at: Date | string }>(
            'SELECT updated_at FROM vanblog_articles WHERE id = $1 LIMIT 1',
            [article.id],
          );
          throw new ConflictException({
            statusCode: 409,
            message: 'Article was modified by another session',
            data: {
              updatedAt: current?.rows?.[0]?.updated_at ?? null,
            },
          });
        }
      });
    } else {
      await this.store.query(
        `
          INSERT INTO vanblog_articles (
            id, title, content, category, categories, categories_text, search_vector,
            top_value, hidden, private_flag, deleted,
            viewer, visited, author, password, pathname, copyright,
            last_visited_time, created_at, updated_at, source_record_id, content_format, search_content,
            cover_image, summary
          ) VALUES (
            $1,$2,$3,$4,$5::text[],array_to_string($5::text[], ' '),
            ${getArticleSearchVectorValueSql({
              title: '$2',
              categories: '$5::text[]',
              category: '$4',
              author: '$12',
              content: "CASE WHEN $20::text = 'html' THEN '' ELSE $21 END",
            })},
            $6,$7,$8,$9,
            $10,$11,$12,$13,$14,$15,
            $16,$17,$18,$19,$20,$21,
            $22,$23
          )
          ON CONFLICT (id) DO UPDATE SET
            title = EXCLUDED.title,
            content = EXCLUDED.content,
            category = EXCLUDED.category,
            categories = EXCLUDED.categories,
            categories_text = EXCLUDED.categories_text,
            search_vector = EXCLUDED.search_vector,
            top_value = EXCLUDED.top_value,
            hidden = EXCLUDED.hidden,
            private_flag = EXCLUDED.private_flag,
            deleted = EXCLUDED.deleted,
            viewer = EXCLUDED.viewer,
            visited = EXCLUDED.visited,
            author = EXCLUDED.author,
            password = EXCLUDED.password,
            pathname = EXCLUDED.pathname,
            copyright = EXCLUDED.copyright,
            last_visited_time = EXCLUDED.last_visited_time,
            created_at = EXCLUDED.created_at,
            updated_at = EXCLUDED.updated_at,
            source_record_id = EXCLUDED.source_record_id,
            content_format = EXCLUDED.content_format,
            search_content = EXCLUDED.search_content,
            cover_image = EXCLUDED.cover_image,
            summary = EXCLUDED.summary
        `,
        baseParams,
      );
    }
    await this.runExclusive('tagAggregateQueue', async () => {
      await (this.onReplaceArticleTags
        ? this.onReplaceArticleTags(article.id, article.tags || [])
        : this.replaceArticleTags(article.id, article.tags || []));
      if (!options.skipTagRebuild) {
        await (this.onRebuildTagAggregates ? this.onRebuildTagAggregates() : this.rebuildTagAggregates());
      }
    });
  }

  async deleteAllArticles() {
    await runInStoreTransaction(this.store, async (query) => {
      await query('TRUNCATE TABLE vanblog_article_tags');
      await query('TRUNCATE TABLE vanblog_article_revisions CASCADE');
      await query('TRUNCATE TABLE vanblog_articles CASCADE');
      await query('TRUNCATE TABLE vanblog_tags');
    });
  }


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


  async incrementArticleViewer(id: number, isNewVisitor: boolean, viewerDelta = 1, visitedDelta?: number) {
    const safeViewerDelta = Math.max(0, Math.trunc(viewerDelta));
    const safeVisitedDelta =
      visitedDelta !== undefined ? Math.max(0, Math.trunc(visitedDelta)) : isNewVisitor ? 1 : 0;
    const result = await this.store.query(
      `
        UPDATE vanblog_articles
        SET
          viewer = COALESCE(viewer, 0) + $2,
          visited = COALESCE(visited, 0) + $3,
          last_visited_time = NOW()
        WHERE id = $1 AND deleted = FALSE
        RETURNING id
      `,
      [id, safeViewerDelta, safeVisitedDelta],
    );
    return (result.rowCount || 0) > 0;
  }


  safeDecodePathnameSegment(pathname: string): string {
    const raw = String(pathname || '');
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }


  async incrementArticleViewerByPathname(
    pathname: string,
    isNewVisitor: boolean,
    viewerDelta = 1,
    visitedDelta?: number,
    lastVisitedTime?: Date | string,
    alreadyDecoded = false,
  ) {
    const safeViewerDelta = Math.max(0, Math.trunc(viewerDelta));
    const safeVisitedDelta =
      visitedDelta !== undefined ? Math.max(0, Math.trunc(visitedDelta)) : isNewVisitor ? 1 : 0;
    const timestamp = lastVisitedTime ? asDate(lastVisitedTime) : null;
    const resolvedPathname = alreadyDecoded
      ? String(pathname || '')
      : this.onSafeDecodePathnameSegment
        ? this.onSafeDecodePathnameSegment(pathname)
        : this.safeDecodePathnameSegment(pathname);
    if (viewerDelta === 1 && visitedDelta === undefined && !timestamp && !alreadyDecoded) {
      const result = await this.store.query(
        `
          WITH input AS (
            SELECT CASE
              WHEN $1 ~ '^[0-9]+$'
                THEN COALESCE(NULLIF(ltrim($1, '0'), ''), '0')
              ELSE NULL
            END AS numeric_pathname
          ),
          target AS (
            SELECT id
            FROM vanblog_articles
            WHERE pathname = $1 AND deleted = FALSE
            LIMIT 1
          ),
          resolved AS (
            SELECT id FROM target
            UNION ALL
            SELECT a.id
            FROM vanblog_articles a
            CROSS JOIN input
            WHERE a.deleted = FALSE
              AND a.id = CASE
                WHEN input.numeric_pathname IS NOT NULL
                  AND length(input.numeric_pathname) <= 19
                  AND (
                    length(input.numeric_pathname) < 19
                    OR input.numeric_pathname <= '9223372036854775807'
                  )
                  THEN input.numeric_pathname::bigint
                ELSE NULL
              END
              AND NOT EXISTS (SELECT 1 FROM target)
            LIMIT 1
          )
          UPDATE vanblog_articles a
          SET
            viewer = COALESCE(a.viewer, 0) + 1,
            visited = COALESCE(a.visited, 0) + $2,
            last_visited_time = NOW()
          WHERE a.id = (SELECT id FROM resolved LIMIT 1)
            AND a.deleted = FALSE
          RETURNING a.id
        `,
        [resolvedPathname, safeVisitedDelta],
      );
      return (result.rowCount || 0) > 0;
    }

    const result = await this.store.query(
      `
        WITH input AS (
          SELECT CASE
            WHEN $1 ~ '^[0-9]+$'
              THEN COALESCE(NULLIF(ltrim($1, '0'), ''), '0')
            ELSE NULL
          END AS numeric_pathname
        ),
        target AS (
          SELECT id
          FROM vanblog_articles
          WHERE pathname = $1 AND deleted = FALSE
          LIMIT 1
        ),
        resolved AS (
          SELECT id FROM target
          UNION ALL
          SELECT a.id
          FROM vanblog_articles a
          CROSS JOIN input
          WHERE a.deleted = FALSE
            AND a.id = CASE
              WHEN input.numeric_pathname IS NOT NULL
                AND length(input.numeric_pathname) <= 19
                AND (
                  length(input.numeric_pathname) < 19
                  OR input.numeric_pathname <= '9223372036854775807'
                )
                THEN input.numeric_pathname::bigint
              ELSE NULL
            END
            AND NOT EXISTS (SELECT 1 FROM target)
          LIMIT 1
        )
        UPDATE vanblog_articles a
        SET
          viewer = COALESCE(a.viewer, 0) + $2,
          visited = COALESCE(a.visited, 0) + $3,
          last_visited_time = COALESCE($4::timestamptz, NOW())
        WHERE a.id = (SELECT id FROM resolved LIMIT 1)
          AND a.deleted = FALSE
        RETURNING a.id
      `,
      [
        resolvedPathname,
        safeViewerDelta,
        safeVisitedDelta,
        timestamp,
      ],
    );
    return (result.rowCount || 0) > 0;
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
      acc[String(row.year)] = (row.articles || []).map((article: any) =>
        mapArticleRow(article),
      );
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


  async getTagByName(name: string) {
    const result = await this.store.query(
      `
        SELECT name, article_count, created_at, updated_at
        FROM vanblog_tags
        WHERE name = $1
        LIMIT 1
      `,
      [name],
    );
    return mapTagRow(result.rows[0]);
  }


  async listTagNames(includeHidden = true) {
    const result = await this.store.query<{ name: string }>(
      `
        SELECT name
        FROM vanblog_tags
        ${includeHidden ? '' : 'WHERE public_article_count > 0'}
        ORDER BY name ASC
      `,
    );
    return result.rows.map((row) => row.name);
  }


  async listTagRecords(includeHidden = true) {
    const countColumn = includeHidden ? 'article_count' : 'public_article_count';
    const result = await this.store.query(
      `
        SELECT name, ${countColumn} AS article_count, created_at, updated_at
        FROM vanblog_tags
        ${includeHidden ? '' : 'WHERE public_article_count > 0'}
        ORDER BY name ASC
      `,
    );
    return result.rows.map((row) => mapTagRow(row)).filter(Boolean);
  }


  async refreshTagAggregates(tagNames: string[]) {
    const normalizedNames = [
      ...new Set((tagNames || []).map((item) => item?.trim()).filter(Boolean)),
    ];
    if (!normalizedNames.length) {
      return;
    }
    await this.store.query(`DELETE FROM vanblog_tags WHERE name = ANY($1::text[])`, [
      normalizedNames,
    ]);
    await this.store.query(
      `
        INSERT INTO vanblog_tags (name, article_count, public_article_count, created_at, updated_at)
        SELECT t.tag_name, COUNT(*), COUNT(*) FILTER (WHERE a.hidden = FALSE), NOW(), NOW()
        FROM vanblog_article_tags t
        INNER JOIN vanblog_articles a ON a.id = t.article_id
        WHERE a.deleted = FALSE
          AND t.tag_name = ANY($1::text[])
        GROUP BY t.tag_name
      `,
      [normalizedNames],
    );
  }


  async renameTagInArticles(oldName: string, newName: string) {
    if (!oldName || !newName || oldName === newName) {
      return;
    }
    await this.runExclusive('tagAggregateQueue', async () => {
      await this.store.query(
        `
          INSERT INTO vanblog_article_tags (article_id, tag_name)
          SELECT article_id, $2
          FROM vanblog_article_tags
          WHERE tag_name = $1
          ON CONFLICT DO NOTHING
        `,
        [oldName, newName],
      );
      await this.store.query('DELETE FROM vanblog_article_tags WHERE tag_name = $1', [oldName]);
      await this.refreshTagAggregates([oldName, newName]);
    });
  }


  async removeTagFromArticles(name: string) {
    if (!name) {
      return;
    }
    await this.runExclusive('tagAggregateQueue', async () => {
      await this.store.query('DELETE FROM vanblog_article_tags WHERE tag_name = $1', [name]);
      await this.store.query('DELETE FROM vanblog_tags WHERE name = $1', [name]);
    });
  }


  async getTagPage(
    page: number,
    pageSize: number,
    sortBy: 'name' | 'articleCount' | 'createdAt' | 'updatedAt',
    sortOrder: 'asc' | 'desc',
    search?: string,
    includeHidden = true,
  ) {
    const countColumn = includeHidden ? 'article_count' : 'public_article_count';
    const params: any[] = [];
    const clauses: string[] = [];
    if (!includeHidden) {
      clauses.push('public_article_count > 0');
    }
    if (search) {
      params.push(toLiteralLikePattern(search));
      clauses.push(`name ILIKE $${params.length} ESCAPE '\\'`);
    }
    const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const orderColumns: Record<string, string> = {
      name: 'name',
      articleCount: countColumn,
      createdAt: 'created_at',
      updatedAt: 'updated_at',
    };
    const orderColumn = orderColumns[sortBy] || countColumn;
    const direction = sortOrder === 'asc' ? 'ASC' : 'DESC';

    const countResult = await this.store.query<{ total: string }>(
      `
        SELECT COUNT(*)::text AS total
        FROM vanblog_tags
        ${whereSql}
      `,
      params,
    );

    const dataParams = [...params, pageSize, (page - 1) * pageSize];
    const result = await this.store.query(
      `
        SELECT name, ${countColumn} AS article_count, created_at, updated_at
        FROM vanblog_tags
        ${whereSql}
        ORDER BY ${orderColumn} ${direction}, name ASC
        LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}
      `,
      dataParams,
    );

    return {
      tags: result.rows.map((row) => mapTagRow(row)).filter(Boolean),
      total: Number(countResult.rows[0]?.total || 0),
    };
  }


  async getHotTags(limit: number, includeHidden = true) {
    const countColumn = includeHidden ? 'article_count' : 'public_article_count';
    const result = await this.store.query(
      `
        SELECT name, ${countColumn} AS article_count, created_at, updated_at
        FROM vanblog_tags
        ${includeHidden ? '' : 'WHERE public_article_count > 0'}
        ORDER BY ${countColumn} DESC, updated_at DESC, name ASC
        LIMIT $1
      `,
      [limit],
    );
    return result.rows.map((row) => mapTagRow(row)).filter(Boolean);
  }


  async searchTags(keyword: string, limit: number) {
    const result = await this.store.query(
      `
        SELECT name, article_count, created_at, updated_at
        FROM vanblog_tags
        WHERE name ILIKE $1 ESCAPE '\\'
        ORDER BY article_count DESC, name ASC
        LIMIT $2
      `,
      [toLiteralLikePattern(keyword), limit],
    );
    return result.rows.map((row) => mapTagRow(row)).filter(Boolean);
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


  async upsertCategory(category: any) {
    if (category?.id === undefined || !category?.name) {
      return;
    }
    await this.ensureSequenceAtLeast('vanblog_categories_id_seq', category.id);
    await this.store.query(
      `
        INSERT INTO vanblog_categories (
          id, name, category_type, private_flag, password, sort_order, meta,
          created_at, updated_at, source_record_id
        ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10)
        ON CONFLICT (id) DO UPDATE SET
          name = EXCLUDED.name,
          category_type = EXCLUDED.category_type,
          private_flag = EXCLUDED.private_flag,
          password = EXCLUDED.password,
          sort_order = EXCLUDED.sort_order,
          meta = EXCLUDED.meta,
          created_at = EXCLUDED.created_at,
          updated_at = EXCLUDED.updated_at,
          source_record_id = EXCLUDED.source_record_id
      `,
      [
        category.id,
        category.name,
        category.type || 'category',
        Boolean(category.private),
        category.password || null,
        category.sort || 0,
        JSON.stringify(category.meta || null),
        asDate(category.createdAt),
        asDate(category.updatedAt),
        category._id || null,
      ],
    );
  }


  async listCategories() {
    const result = await this.store.query(
      `
        SELECT *
        FROM vanblog_categories
        ORDER BY sort_order ASC, id ASC
      `,
    );
    return result.rows.map((row) => mapCategoryRow(row)).filter(Boolean);
  }


  async getCategoryByName(name: string) {
    const result = await this.store.query(
      `
        SELECT *
        FROM vanblog_categories
        WHERE name = $1
        LIMIT 1
      `,
      [name],
    );
    return mapCategoryRow(result.rows[0]);
  }


  async getCategoriesByNames(names: string[]) {
    const normalizedNames = [...new Set((names || []).map((item) => item?.trim()).filter(Boolean))];
    if (!normalizedNames.length) {
      return [];
    }
    const result = await this.store.query(
      `
        SELECT *
        FROM vanblog_categories
        WHERE name = ANY($1::text[])
        ORDER BY sort_order ASC, id ASC
      `,
      [normalizedNames],
    );
    return result.rows.map((row) => mapCategoryRow(row)).filter(Boolean);
  }


  async renameCategoryInArticles(oldName: string, newName: string) {
    if (!oldName || !newName || oldName === newName) {
      return;
    }
    await this.store.query(
      `
        UPDATE vanblog_articles
        SET
          categories = (
            SELECT COALESCE(array_agg(next_category ORDER BY first_ord), ARRAY[]::text[])
            FROM (
              SELECT next_category, MIN(ord) AS first_ord
              FROM unnest(
                CASE
                  WHEN cardinality(categories) = 0 AND category IS NOT NULL AND category <> ''
                    THEN ARRAY[category]::text[]
                  ELSE categories
                END
              ) WITH ORDINALITY AS source(current_category, ord)
              CROSS JOIN LATERAL (
                SELECT CASE WHEN current_category = $1 THEN $2 ELSE current_category END AS next_category
              ) AS mapped
              WHERE next_category <> ''
              GROUP BY next_category
            ) AS deduped_categories
          ),
          category = CASE WHEN category = $1 THEN $2 ELSE category END,
          updated_at = NOW()
        WHERE category = $1 OR $1 = ANY(categories)
      `,
      [oldName, newName],
    );
    await this.store.query(
      `
        UPDATE vanblog_articles
        SET category = categories[1]
        WHERE cardinality(categories) > 0
      `,
    );
  }


  async getMaxCategoryId() {
    const result = await this.store.query<{ max_id: number | null }>(
      `SELECT MAX(id) AS max_id FROM vanblog_categories`,
    );
    const value = result.rows[0]?.max_id;
    return value === null || value === undefined ? null : Number(value);
  }


  async deleteCategoryByName(name: string) {
    await this.store.query('DELETE FROM vanblog_categories WHERE name = $1', [name]);
  }


  async getCategoryArticleSummaries(includeHidden: boolean) {
    const result = await this.store.query(
      `
        SELECT
          c.name,
          COUNT(a.id)::int AS article_count
        FROM vanblog_categories c
        LEFT JOIN vanblog_articles a
          ON (a.category = c.name OR c.name = ANY(a.categories))
         AND a.deleted = FALSE
         AND ($1::boolean OR a.hidden = FALSE)
        GROUP BY c.id, c.name, c.sort_order
        ORDER BY c.sort_order ASC, c.id ASC
      `,
      [includeHidden],
    );
    return result.rows.map((row: any) => ({
      name: row.name,
      articleCount: Number(row.article_count || 0),
    }));
  }


  async getCategoryDistribution(includeHidden: boolean) {
    const result = await this.store.query(
      `
        SELECT
          c.name AS type,
          COUNT(a.id)::int AS value
        FROM vanblog_categories c
        LEFT JOIN vanblog_articles a
          ON (a.category = c.name OR c.name = ANY(a.categories))
         AND a.deleted = FALSE
         AND ($1::boolean OR a.hidden = FALSE)
        GROUP BY c.id, c.name, c.sort_order
        ORDER BY c.sort_order ASC, c.id ASC
      `,
      [includeHidden],
    );
    return result.rows.map((row: any) => ({
      type: row.type,
      value: Number(row.value || 0),
    }));
  }


  async getArticlesByCategory(name: string, includeHidden: boolean) {
    const { params, whereSql } = buildArticleWhere({
      includeHidden,
      includeDelete: false,
      category: name,
      regMatch: false,
    });
    const result = await this.store.query(
      `
        ${getArticleSelectSql()}
        ${whereSql}
        ORDER BY a.created_at DESC
      `,
      params,
    );
    return result.rows.map((row) => mapArticleRow(row)).filter(Boolean);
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
    const id = await this.nextArticleRevisionId();
    const categories = normalizeArticleCategories(revision.categories, revision.category);
    const primaryCategory = revision.category || categories[0] || null;
    const contentFormat = normalizeContentFormat(revision.contentFormat);
    const coverImage = sanitizePublicImageUrl(revision.coverImage);
    const summary = sanitizeArticleSummary(revision.summary);
    const safeLimit = Math.max(1, Math.min(100, Math.floor(maxPerArticle || 30)));
    const inserted = await this.store.query(
      `
        INSERT INTO vanblog_article_revisions (
          id, article_id, title, content, content_format, category, categories, tags,
          pathname, author, copyright, top_value, hidden, private_flag,
          cover_image, summary, metadata_version, source, word_count, created_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7::text[],$8::text[],$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
        RETURNING *
      `,
      [
        id,
        revision.articleId,
        revision.title || '',
        revision.content || '',
        contentFormat,
        primaryCategory,
        categories,
        Array.isArray(revision.tags) ? revision.tags.filter(Boolean) : [],
        revision.pathname || null,
        revision.author || null,
        revision.copyright || null,
        Number(revision.top || 0),
        Boolean(revision.hidden),
        Boolean(revision.private),
        coverImage,
        summary,
        2,
        revision.source || 'update',
        Number(revision.wordCount || 0),
        new Date().toISOString(),
      ],
    );

    await this.store.query(
      `
        DELETE FROM vanblog_article_revisions
        WHERE article_id = $1
          AND id NOT IN (
            SELECT id
            FROM vanblog_article_revisions
            WHERE article_id = $1
            ORDER BY created_at DESC, id DESC
            LIMIT $2
          )
      `,
      [revision.articleId, safeLimit],
    );

    return mapArticleRevisionRow(inserted.rows[0], true);
  }


  async listArticleRevisions(articleId: number, limit = 30) {
    const safeLimit = Math.max(1, Math.min(100, Math.floor(limit || 30)));
    const result = await this.store.query(
      `
        SELECT
          id, article_id, title, content_format, category, categories, tags,
          pathname, author, copyright, top_value, hidden, private_flag,
          cover_image, summary, metadata_version, source, word_count, created_at
        FROM vanblog_article_revisions
        WHERE article_id = $1
        ORDER BY created_at DESC, id DESC
        LIMIT $2
      `,
      [articleId, safeLimit],
    );
    return result.rows.map((row) => mapArticleRevisionRow(row, false)).filter(Boolean);
  }


  async getArticleRevision(articleId: number, revisionId: number) {
    const result = await this.store.query(
      `
        SELECT *
        FROM vanblog_article_revisions
        WHERE article_id = $1 AND id = $2
        LIMIT 1
      `,
      [articleId, revisionId],
    );
    return mapArticleRevisionRow(result.rows[0], true);
  }


  async deleteArticleRevisionsByArticleIds(
    articleIds: number[] = [],
    externalQuery?: QueryExecutor,
  ) {
    const normalizedIds = Array.from(
      new Set(
        (articleIds || [])
          .map((id) => normalizeNumericId(id))
          .filter((id): id is number => id !== null),
      ),
    );
    if (!normalizedIds.length) {
      return;
    }
    const exec: QueryExecutor = externalQuery ?? ((sql, params) => this.store.query(sql, params));
    await exec('DELETE FROM vanblog_article_revisions WHERE article_id = ANY($1::bigint[])', [
      normalizedIds,
    ]);
  }


  async remapArticleRevisionIds(
    idMapping: Map<number, number>,
    deletedArticleIds: number[] = [],
    externalQuery?: QueryExecutor,
  ) {
    await this.deleteArticleRevisionsByArticleIds(deletedArticleIds, externalQuery);
    const oldIds: number[] = [];
    const newIds: number[] = [];
    for (const [rawOldId, rawNewId] of idMapping.entries()) {
      const oldId = normalizeNumericId(rawOldId);
      const newId = normalizeNumericId(rawNewId);
      if (oldId === null || newId === null || oldId === newId) {
        continue;
      }
      oldIds.push(oldId);
      newIds.push(newId);
    }
    if (!oldIds.length) {
      return;
    }
    const exec: QueryExecutor = externalQuery ?? ((sql, params) => this.store.query(sql, params));
    await exec(
      `
        UPDATE vanblog_article_revisions AS r
        SET article_id = m.new_id
        FROM unnest($1::bigint[], $2::bigint[]) AS m(old_id, new_id)
        WHERE r.article_id = m.old_id
      `,
      [oldIds, newIds],
    );
  }

  async reorderArticlesStructured(hooks?: {
    deleteArticleIds?: (articleIds: number[], query: QueryExecutor) => Promise<void>;
    remapArticleIds?: (
      idMapping: Map<number, number>,
      deletedArticleIds: number[],
      query: QueryExecutor,
    ) => Promise<void>;
  }): Promise<{
    totalArticles: number;
    updatedReferences: number;
    customPathArticles: number;
    idMapping: Map<number, number>;
    deletedArticleIds: number[];
  }> {
    const result = await runInStoreTransaction(this.store, async (query) => {
      const activeRes = await query<{
        id: string;
        title: string;
        content: string;
        content_format: string;
        pathname: string | null;
      }>(
        `
          SELECT id::text AS id, title, content, content_format, pathname
          FROM vanblog_articles
          WHERE deleted = FALSE
          ORDER BY created_at ASC, id ASC
        `,
      );
      const articles = (activeRes.rows || []).map((row) => ({
        id: Number(row.id),
        title: String(row.title || ''),
        content: String(row.content || ''),
        contentFormat: normalizeContentFormat(row.content_format),
        pathname: row.pathname ? String(row.pathname) : '',
      }));

      const idMapping = new Map<number, number>();
      if (articles.length === 0) {
        return {
          totalArticles: 0,
          updatedReferences: 0,
          customPathArticles: 0,
          idMapping,
          deletedArticleIds: [] as number[],
        };
      }

      const reorderItems = articles.map((article, index) => {
        const newId = index + 1;
        idMapping.set(article.id, newId);
        return {
          oldId: article.id,
          newId,
          hasCustomPath: Boolean(article.pathname),
          article,
        };
      });
      const customPathArticles = reorderItems.filter((item) => item.hasCustomPath).length;
      const maxTargetId = articles.length;

      const conflictingRes = await query<{ id: string }>(
        `
          SELECT id::text AS id
          FROM vanblog_articles
          WHERE deleted = TRUE AND id <= $1
          ORDER BY id ASC
        `,
        [maxTargetId],
      );
      const deletedArticleIds = (conflictingRes.rows || []).map((row) => Number(row.id));

      if (deletedArticleIds.length > 0) {
        await hooks?.deleteArticleIds?.(deletedArticleIds, query);
        await query('DELETE FROM vanblog_articles WHERE id = ANY($1::bigint[])', [
          deletedArticleIds,
        ]);
      }

      let updatedReferences = 0;
      const linkRegex = /\/post\/(\d+)/g;
      for (const item of reorderItems) {
        let contentChanged = false;
        const newContent = item.article.content.replace(
          linkRegex,
          (match: string, oldIdStr: string) => {
            const oldReferencedId = parseInt(oldIdStr, 10);
            const newReferencedId = idMapping.get(oldReferencedId);
            if (newReferencedId && newReferencedId !== oldReferencedId) {
              contentChanged = true;
              updatedReferences += 1;
              return `/post/${newReferencedId}`;
            }
            return match;
          },
        );
        if (contentChanged) {
          const searchContent = extractSearchableMarkdownContent(
            newContent,
            item.article.contentFormat,
          );
          await query(
            `
              UPDATE vanblog_articles
              SET
                content = $2,
                search_content = $3,
                search_vector = ${getArticleSearchVectorValueSql({
                  title: 'title',
                  categories: 'categories',
                  category: 'category',
                  author: 'author',
                  content: "CASE WHEN content_format = 'html' THEN '' ELSE $3 END",
                })},
                updated_at = NOW()
              WHERE id = $1
            `,
            [item.oldId, newContent, searchContent],
          );
        }
      }

      const movingItems = reorderItems.filter((item) => item.oldId !== item.newId);
      if (movingItems.length > 0) {
        const movingOldIds = movingItems.map((item) => item.oldId);
        // Move tags out before mutating primary keys because vanblog_article_tags FK is non-deferrable.
        const tagRowsRes = await query<{ article_id: string; tag_name: string }>(
          'SELECT article_id::text AS article_id, tag_name FROM vanblog_article_tags WHERE article_id = ANY($1::bigint[])',
          [movingOldIds],
        );
        const remappedTagPairs = (tagRowsRes.rows || []).map((row) => ({
          articleId: idMapping.get(Number(row.article_id)) ?? Number(row.article_id),
          tagName: row.tag_name,
        }));
        await query('DELETE FROM vanblog_article_tags WHERE article_id = ANY($1::bigint[])', [
          movingOldIds,
        ]);

        const maxIdRes = await query<{ max_id: string | null }>(
          'SELECT MAX(id)::text AS max_id FROM vanblog_articles',
        );
        const currentMaxId = Number(maxIdRes.rows?.[0]?.max_id || 0);
        const tempIdOffset = Math.max(100000, currentMaxId + 100000);

        for (let i = 0; i < movingItems.length; i += 1) {
          await query('UPDATE vanblog_articles SET id = $2, updated_at = NOW() WHERE id = $1', [
            movingItems[i].oldId,
            tempIdOffset + i,
          ]);
        }
        for (let i = 0; i < movingItems.length; i += 1) {
          await query('UPDATE vanblog_articles SET id = $2, updated_at = NOW() WHERE id = $1', [
            tempIdOffset + i,
            movingItems[i].newId,
          ]);
        }

        for (const batch of chunkArray(remappedTagPairs, STRUCTURED_DATA_PAIR_BATCH_SIZE)) {
          await query(
            `
              INSERT INTO vanblog_article_tags (article_id, tag_name)
              SELECT article_id, tag_name
              FROM unnest($1::bigint[], $2::text[]) AS t(article_id, tag_name)
              ON CONFLICT DO NOTHING
            `,
            [batch.map((pair) => pair.articleId), batch.map((pair) => pair.tagName)],
          );
        }

        await hooks?.remapArticleIds?.(idMapping, [], query);
      }

      if (movingItems.length > 0 || deletedArticleIds.length > 0) {
        await (this.onRebuildTagAggregates
          ? this.onRebuildTagAggregates(query)
          : this.rebuildTagAggregates(query));
      }

      return {
        totalArticles: articles.length,
        updatedReferences,
        customPathArticles,
        idMapping,
        deletedArticleIds,
      };
    });

    if (result.totalArticles > 0) {
      await this.ensureSequenceAtLeast('vanblog_articles_id_seq', result.totalArticles);
    }
    return result;
  }

  async fixNegativeArticleIdsStructured(hooks?: {
    remapArticleIds?: (
      idMapping: Map<number, number>,
      deletedArticleIds: number[],
      query: QueryExecutor,
    ) => Promise<void>;
  }): Promise<{ fixedCount: number; idMapping: Map<number, number> }> {
    const result = await runInStoreTransaction(this.store, async (query) => {
      const negativeRes = await query<{ id: string }>(
        'SELECT id::text AS id FROM vanblog_articles WHERE id < 0 ORDER BY id ASC',
      );
      const negativeIds = (negativeRes.rows || []).map((row) => Number(row.id));
      const idMapping = new Map<number, number>();
      if (negativeIds.length === 0) {
        return { fixedCount: 0, idMapping, maxAssignedId: 0 };
      }

      const maxPositiveRes = await query<{ max_id: string | null }>(
        'SELECT MAX(id)::text AS max_id FROM vanblog_articles WHERE id > 0',
      );
      let nextId = Number(maxPositiveRes.rows?.[0]?.max_id || 0) + 1;
      for (const oldId of negativeIds) {
        idMapping.set(oldId, nextId);
        nextId += 1;
      }

      const tagRowsRes = await query<{ article_id: string; tag_name: string }>(
        'SELECT article_id::text AS article_id, tag_name FROM vanblog_article_tags WHERE article_id = ANY($1::bigint[])',
        [negativeIds],
      );
      const remappedTagPairs = (tagRowsRes.rows || []).map((row) => ({
        articleId: idMapping.get(Number(row.article_id)) ?? Number(row.article_id),
        tagName: row.tag_name,
      }));
      await query('DELETE FROM vanblog_article_tags WHERE article_id = ANY($1::bigint[])', [
        negativeIds,
      ]);

      for (const [oldId, newId] of idMapping.entries()) {
        await query('UPDATE vanblog_articles SET id = $2, updated_at = NOW() WHERE id = $1', [
          oldId,
          newId,
        ]);
      }

      for (const batch of chunkArray(remappedTagPairs, STRUCTURED_DATA_PAIR_BATCH_SIZE)) {
        await query(
          `
            INSERT INTO vanblog_article_tags (article_id, tag_name)
            SELECT article_id, tag_name
            FROM unnest($1::bigint[], $2::text[]) AS t(article_id, tag_name)
            ON CONFLICT DO NOTHING
          `,
          [batch.map((pair) => pair.articleId), batch.map((pair) => pair.tagName)],
        );
      }

      await hooks?.remapArticleIds?.(idMapping, [], query);
      await (this.onRebuildTagAggregates
        ? this.onRebuildTagAggregates(query)
        : this.rebuildTagAggregates(query));

      return { fixedCount: negativeIds.length, idMapping, maxAssignedId: nextId - 1 };
    });

    if (result.maxAssignedId > 0) {
      await this.ensureSequenceAtLeast('vanblog_articles_id_seq', result.maxAssignedId);
    }
    return { fixedCount: result.fixedCount, idMapping: result.idMapping };
  }

  async cleanupTempArticleIdsStructured(hooks?: {
    deleteArticleIds?: (articleIds: number[], query: QueryExecutor) => Promise<void>;
  }): Promise<{ cleanedCount: number; cleanedIds: number[] }> {
    return await runInStoreTransaction(this.store, async (query) => {
      const tempRes = await query<{ id: string }>(
        'SELECT id::text AS id FROM vanblog_articles WHERE id >= 50000 ORDER BY id ASC',
      );
      const cleanedIds = (tempRes.rows || []).map((row) => Number(row.id));
      if (cleanedIds.length === 0) {
        return { cleanedCount: 0, cleanedIds: [] };
      }

      await hooks?.deleteArticleIds?.(cleanedIds, query);
      await query('DELETE FROM vanblog_articles WHERE id = ANY($1::bigint[])', [cleanedIds]);
      await (this.onRebuildTagAggregates
        ? this.onRebuildTagAggregates(query)
        : this.rebuildTagAggregates(query));

      return { cleanedCount: cleanedIds.length, cleanedIds };
    });
  }

  async cleanupDuplicateArticlePathnamesStructured(): Promise<{ cleanedCount: number }> {
    const res = await this.store.query<{ id: string; pathname: string }>(
      `
        SELECT id::text AS id, pathname
        FROM vanblog_articles
        WHERE deleted = FALSE
          AND pathname IS NOT NULL
          AND btrim(pathname) <> ''
        ORDER BY created_at ASC, id ASC
      `,
    );
    const seen = new Set<string>();
    const duplicateIds: number[] = [];
    for (const row of res.rows || []) {
      const normalized = String(row.pathname || '').trim();
      if (!normalized) {
        continue;
      }
      if (seen.has(normalized)) {
        duplicateIds.push(Number(row.id));
      } else {
        seen.add(normalized);
      }
    }
    if (duplicateIds.length > 0) {
      await this.store.query(
        'UPDATE vanblog_articles SET pathname = NULL, updated_at = NOW() WHERE id = ANY($1::bigint[])',
        [duplicateIds],
      );
    }
    return { cleanedCount: duplicateIds.length };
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
