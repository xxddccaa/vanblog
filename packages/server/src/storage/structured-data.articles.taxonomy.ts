import { PostgresStoreService } from './postgres-store.service';
import { asDate, mapArticleRow, mapCategoryRow, mapTagRow } from './structured-data.mappers';
import {
  buildArticleWhere,
  getArticleSelectSql,
  toLiteralLikePattern,
} from './structured-data.sql';
import type { QueueRunner } from './structured-data.articles';

/** Handles structured tag aggregates and category CRUD/distribution queries. */
export class StructuredDataArticlesTaxonomyRepository {
  constructor(
    private readonly store: PostgresStoreService,
    private readonly ensureSequenceAtLeast: (sequenceName: string, id: any) => Promise<void>,
    private readonly runExclusive: QueueRunner,
  ) {}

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
}
