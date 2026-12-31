import { PostgresStoreService } from './postgres-store.service';
import {
  normalizeNumericId,
  normalizeArticleCategories,
  mapArticleRevisionRow,
} from './structured-data.mappers';
import { getArticleSearchVectorValueSql } from './structured-data.sql';
import { normalizeContentFormat, type ContentFormat } from 'src/types/content-format';
import { extractSearchableMarkdownContent } from 'src/utils/htmlPreviewMarkdown';
import { sanitizeArticleSummary, sanitizePublicImageUrl } from 'src/utils/publicArticlePolicy';
import {
  chunkArray,
  runInStoreTransaction,
  STRUCTURED_DATA_PAIR_BATCH_SIZE,
  type QueryExecutor,
} from './structured-data.schema';

/** Handles article revision snapshots and atomic ID/pathname maintenance operations. */
export class StructuredDataArticlesMaintenanceRepository {
  constructor(
    private readonly store: PostgresStoreService,
    private readonly ensureSequenceAtLeast: (sequenceName: string, id: any) => Promise<void>,
    private readonly nextArticleRevisionId: () => Promise<number>,
    private readonly rebuildTagAggregates: (query?: QueryExecutor) => Promise<void>,
  ) {}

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
        await this.rebuildTagAggregates(query);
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
      await this.rebuildTagAggregates(query);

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
      await this.rebuildTagAggregates(query);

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
}
