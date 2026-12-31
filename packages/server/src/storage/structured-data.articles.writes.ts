import { ConflictException } from '@nestjs/common';
import { PostgresStoreService } from './postgres-store.service';
import {
  asDate,
  normalizeNumericId,
  normalizeArticleCategories,
} from './structured-data.mappers';
import { getArticleSearchVectorValueSql } from './structured-data.sql';
import { normalizeContentFormat, type ContentFormat } from 'src/types/content-format';
import { extractSearchableMarkdownContent } from 'src/utils/htmlPreviewMarkdown';
import { sanitizeArticleSummary, sanitizePublicImageUrl } from 'src/utils/publicArticlePolicy';
import type { RecordDeduper } from './structured-data.comments';
import {
  chunkArray,
  runInStoreTransaction,
  STRUCTURED_DATA_BATCH_SIZE,
  STRUCTURED_DATA_PAIR_BATCH_SIZE,
  type QueryExecutor,
} from './structured-data.schema';
import type { QueueRunner } from './structured-data.articles';

/** Handles article/category write mutations, tag sync, and view-counter updates. */
export class StructuredDataArticlesWritesRepository {
  constructor(
    private readonly store: PostgresStoreService,
    private readonly dedupeRecords: RecordDeduper,
    private readonly ensureSequenceAtLeast: (sequenceName: string, id: any) => Promise<void>,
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
    const prepared = this.dedupeRecords(categories, 'category ID', (category) =>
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

    for (const article of this.dedupeRecords(articles, 'article ID', (article) =>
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
      await (this.onRebuildTagAggregates
        ? this.onRebuildTagAggregates()
        : this.rebuildTagAggregates());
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
        await (this.onRebuildTagAggregates
          ? this.onRebuildTagAggregates()
          : this.rebuildTagAggregates());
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

  async incrementArticleViewer(
    id: number,
    isNewVisitor: boolean,
    viewerDelta = 1,
    visitedDelta?: number,
  ) {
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
      [resolvedPathname, safeViewerDelta, safeVisitedDelta, timestamp],
    );
    return (result.rowCount || 0) > 0;
  }
}
