import { ConflictException } from '@nestjs/common';
import { normalizeContentFormat } from 'src/types/content-format';
import { extractSearchableMarkdownContent } from 'src/utils/htmlPreviewMarkdown';
import { sanitizeArticleSummary, sanitizePublicImageUrl } from 'src/utils/publicArticlePolicy';
import { PostgresStoreService } from './postgres-store.service';
import {
  asDate,
  normalizeNumericId,
  mapDraftRow,
  mapDocumentRow,
  mapMomentRow,
  mapMindMapRow,
  mapContentRevisionRow,
} from './structured-data.mappers';
import {
  getDraftSelectSql,
  getDraftSummarySelectSql,
  getDocumentSelectSql,
  getDocumentSummarySelectSql,
  getTsQuerySql,
  getDraftSearchVectorSql,
  getDocumentSearchVectorSql,
  getMomentSearchVectorSql,
  getMindMapSearchVectorSql,
  toLiteralLikePattern,
} from './structured-data.sql';
import type { RecordDeduper } from './structured-data.comments';
import {
  chunkArray,
  runInStoreTransaction,
  STRUCTURED_DATA_BATCH_SIZE,
  type QueryExecutor,
} from './structured-data.schema';

export class StructuredDataContentRepository {
  constructor(
    private readonly store: PostgresStoreService,
    private readonly dedupeRecords: RecordDeduper,
    private readonly ensureSequenceAtLeast: (
      sequenceName: string,
      id: any,
      query?: QueryExecutor,
    ) => Promise<void>,
    private readonly nextContentRevisionId?: () => Promise<number>,
  ) {}

  async replaceDrafts(drafts: any[]) {
    const prepared = this.dedupeRecords(drafts, '草稿 ID', (draft) =>
      String(normalizeNumericId(draft?.id) ?? ''),
    )
      .map((draft) => {
        if (draft?.id === undefined || !draft?.title) {
          return null;
        }
        const draftId = normalizeNumericId(draft.id);
        if (draftId === null) {
          return null;
        }
        const contentFormat = normalizeContentFormat(draft.contentFormat);
        return {
          id: draftId,
          title: draft.title,
          content: draft.content || '',
          contentFormat,
          searchContent: extractSearchableMarkdownContent(draft.content, contentFormat),
          tagsJson: JSON.stringify((draft.tags || []).filter(Boolean)),
          author: draft.author || null,
          category: draft.category || null,
          deleted: Boolean(draft.deleted),
          scheduledAt: draft.scheduledAt ? asDate(draft.scheduledAt) : null,
          scheduledOptionsJson: draft.scheduledOptions
            ? JSON.stringify(draft.scheduledOptions)
            : null,
          scheduleError: draft.scheduleError || null,
          createdAt: asDate(draft.createdAt),
          updatedAt: asDate(draft.updatedAt),
          sourceRecordId: draft._id || null,
          coverImage: sanitizePublicImageUrl(draft.coverImage),
          summary: sanitizeArticleSummary(draft.summary),
        };
      })
      .filter((row): row is NonNullable<typeof row> => row !== null);

    await runInStoreTransaction(this.store, async (query) => {
      await query('TRUNCATE TABLE vanblog_drafts CASCADE');
      for (const batch of chunkArray(prepared, STRUCTURED_DATA_BATCH_SIZE)) {
        await query(
          `
            INSERT INTO vanblog_drafts (
              id, title, content, content_format, search_content, tags, author, category, deleted,
              scheduled_at, scheduled_options, schedule_error,
              created_at, updated_at, source_record_id, cover_image, summary
            )
            SELECT
              u.id,
              u.title,
              u.content,
              u.content_format,
              u.search_content,
              COALESCE(
                (
                  SELECT array_agg(elem ORDER BY ord)
                  FROM jsonb_array_elements_text(u.tags_json::jsonb) WITH ORDINALITY AS t(elem, ord)
                ),
                ARRAY[]::text[]
              ),
              u.author,
              u.category,
              u.deleted,
              u.scheduled_at,
              u.scheduled_options_json::jsonb,
              u.schedule_error,
              u.created_at,
              u.updated_at,
              u.source_record_id,
              u.cover_image,
              u.summary
            FROM unnest(
              $1::bigint[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[],
              $7::text[], $8::text[], $9::boolean[], $10::timestamptz[], $11::text[],
              $12::text[], $13::timestamptz[], $14::timestamptz[], $15::text[],
              $16::text[], $17::text[]
            ) AS u(
              id, title, content, content_format, search_content, tags_json,
              author, category, deleted, scheduled_at, scheduled_options_json,
              schedule_error, created_at, updated_at, source_record_id, cover_image, summary
            )
          `,
          [
            batch.map((row) => row.id),
            batch.map((row) => row.title),
            batch.map((row) => row.content),
            batch.map((row) => row.contentFormat),
            batch.map((row) => row.searchContent),
            batch.map((row) => row.tagsJson),
            batch.map((row) => row.author),
            batch.map((row) => row.category),
            batch.map((row) => row.deleted),
            batch.map((row) => row.scheduledAt),
            batch.map((row) => row.scheduledOptionsJson),
            batch.map((row) => row.scheduleError),
            batch.map((row) => row.createdAt),
            batch.map((row) => row.updatedAt),
            batch.map((row) => row.sourceRecordId),
            batch.map((row) => row.coverImage),
            batch.map((row) => row.summary),
          ],
        );
      }
    });
  }


  async upsertDraft(
    draft: any,
    options: { expectedUpdatedAt?: Date | string; query?: QueryExecutor } = {},
  ) {
    if (draft?.id === undefined || !draft?.title) {
      return;
    }
    const scheduledAtValue = draft.scheduledAt ? asDate(draft.scheduledAt) : null;
    const scheduledOptionsValue = draft.scheduledOptions
      ? JSON.stringify(draft.scheduledOptions)
      : null;
    const contentFormat = normalizeContentFormat(draft.contentFormat);
    const searchContent = extractSearchableMarkdownContent(draft.content, contentFormat);
    const coverImage = sanitizePublicImageUrl(draft.coverImage);
    const summary = sanitizeArticleSummary(draft.summary);
    const baseParams = [
      draft.id,
      draft.title,
      draft.content || '',
      contentFormat,
      searchContent,
      (draft.tags || []).filter(Boolean),
      draft.author || null,
      draft.category || null,
      Boolean(draft.deleted),
      scheduledAtValue,
      scheduledOptionsValue,
      draft.scheduleError || null,
      asDate(draft.createdAt),
      asDate(draft.updatedAt),
      draft._id || null,
      coverImage,
      summary,
    ];
    if (options.expectedUpdatedAt !== undefined && options.expectedUpdatedAt !== null) {
      const expectedIso = asDate(options.expectedUpdatedAt);
      const executeConditionalUpdate = async (query: QueryExecutor) => {
        await this.ensureSequenceAtLeast('vanblog_drafts_id_seq', draft.id, query);
        // Compare at millisecond precision because JS Date truncates PostgreSQL microseconds.
        const updated = await query(
          `
            UPDATE vanblog_drafts SET
              title = $2,
              content = $3,
              content_format = $4,
              search_content = $5,
              tags = $6::text[],
              author = $7,
              category = $8,
              deleted = $9,
              scheduled_at = $10,
              scheduled_options = $11::jsonb,
              schedule_error = $12,
              created_at = $13,
              updated_at = $14,
              source_record_id = $15,
              cover_image = $16,
              summary = $17
            WHERE id = $1
              AND date_trunc('milliseconds', updated_at) = date_trunc('milliseconds', $18::timestamptz)
            RETURNING id
          `,
          [...baseParams, expectedIso],
        );
        if (!updated?.rowCount && !updated?.rows?.length) {
          const current = await query<{ updated_at: Date | string }>(
            'SELECT updated_at FROM vanblog_drafts WHERE id = $1 LIMIT 1',
            [draft.id],
          );
          throw new ConflictException({
            statusCode: 409,
            message: 'Draft was modified by another session',
            data: {
              updatedAt: current?.rows?.[0]?.updated_at ?? null,
            },
          });
        }
      };
      if (options.query) {
        await executeConditionalUpdate(options.query);
      } else {
        await runInStoreTransaction(this.store, executeConditionalUpdate);
      }
      return;
    }
    await this.ensureSequenceAtLeast('vanblog_drafts_id_seq', draft.id, options.query);
    const runQuery: QueryExecutor = options.query
      ? options.query
      : (sql, params = []) => this.store.query(sql, params);
    await runQuery(
      `
        INSERT INTO vanblog_drafts (
          id, title, content, content_format, search_content, tags, author, category, deleted,
          scheduled_at, scheduled_options, schedule_error,
          created_at, updated_at, source_record_id, cover_image, summary
        ) VALUES ($1,$2,$3,$4,$5,$6::text[],$7,$8,$9,$10,$11::jsonb,$12,$13,$14,$15,$16,$17)
        ON CONFLICT (id) DO UPDATE SET
          title = EXCLUDED.title,
          content = EXCLUDED.content,
          content_format = EXCLUDED.content_format,
          search_content = EXCLUDED.search_content,
          tags = EXCLUDED.tags,
          author = EXCLUDED.author,
          category = EXCLUDED.category,
          deleted = EXCLUDED.deleted,
          scheduled_at = EXCLUDED.scheduled_at,
          scheduled_options = EXCLUDED.scheduled_options,
          schedule_error = EXCLUDED.schedule_error,
          created_at = EXCLUDED.created_at,
          updated_at = EXCLUDED.updated_at,
          source_record_id = EXCLUDED.source_record_id,
          cover_image = EXCLUDED.cover_image,
          summary = EXCLUDED.summary
      `,
      baseParams,
    );
  }


  async getDraftById(id: number, includeDeleted = false) {
    const params: any[] = [id];
    const clauses = ['id = $1'];
    if (!includeDeleted) {
      clauses.push('deleted = FALSE');
    }
    const result = await this.store.query(
      `
        SELECT *
        FROM vanblog_drafts
        WHERE ${clauses.join(' AND ')}
        LIMIT 1
      `,
      params,
    );
    return mapDraftRow(result.rows[0]);
  }


  async findDraftByTitle(title: string) {
    const result = await this.store.query(
      `
        SELECT *
        FROM vanblog_drafts
        WHERE title = $1
        ORDER BY updated_at DESC
        LIMIT 1
      `,
      [title],
    );
    return mapDraftRow(result.rows[0]);
  }


  async getMaxDraftId() {
    const result = await this.store.query<{ max_id: number | null }>(
      `
        SELECT MAX(id) AS max_id
        FROM vanblog_drafts
      `,
    );
    const value = result.rows[0]?.max_id;
    return value === null || value === undefined ? null : Number(value);
  }


  async listDrafts(includeDeleted = false) {
    const result = await this.store.query(
      `
        SELECT *
        FROM vanblog_drafts
        ${includeDeleted ? '' : 'WHERE deleted = FALSE'}
        ORDER BY created_at DESC, id DESC
      `,
    );
    return result.rows.map((row) => mapDraftRow(row)).filter(Boolean);
  }


  async listDueScheduledDrafts(now: Date = new Date(), limit = 20) {
    const safeLimit = Math.max(1, Math.min(100, Math.floor(limit || 20)));
    const result = await this.store.query(
      `
        SELECT *
        FROM vanblog_drafts
        WHERE deleted = FALSE
          AND scheduled_at IS NOT NULL
          AND scheduled_at <= $1
          AND (schedule_error IS NULL OR schedule_error = '')
        ORDER BY scheduled_at ASC, id ASC
        LIMIT $2
      `,
      [asDate(now), safeLimit],
    );
    return result.rows.map((row) => mapDraftRow(row)).filter(Boolean);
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
    const params: any[] = [];
    const clauses: string[] = ['deleted = FALSE'];

    if (option.tags) {
      const tags = option.tags
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
      if (tags.length) {
        const tagClauses = tags.map((tag) => {
          params.push(toLiteralLikePattern(tag));
          return `tag ILIKE $${params.length} ESCAPE '\\'`;
        });
        clauses.push(`
          EXISTS (
            SELECT 1
            FROM unnest(tags) AS tag
            WHERE ${tagClauses.join(' OR ')}
          )
        `);
      }
    }

    if (option.category) {
      params.push(toLiteralLikePattern(option.category));
      clauses.push(`COALESCE(category, '') ILIKE $${params.length} ESCAPE '\\'`);
    }

    if (option.title) {
      params.push(toLiteralLikePattern(option.title));
      clauses.push(`title ILIKE $${params.length} ESCAPE '\\'`);
    }

    if (option.startTime) {
      params.push(new Date(option.startTime));
      clauses.push(`created_at >= $${params.length}`);
    }

    if (option.endTime) {
      params.push(new Date(option.endTime));
      clauses.push(`created_at <= $${params.length}`);
    }

    if (option.contentFormat === 'markdown' || option.contentFormat === 'html') {
      params.push(option.contentFormat);
      clauses.push(`content_format = $${params.length}`);
    }

    if (option.scheduled !== undefined) {
      clauses.push(option.scheduled ? 'scheduled_at IS NOT NULL' : 'scheduled_at IS NULL');
    }

    const whereSql = `WHERE ${clauses.join(' AND ')}`;
    const countResult = await this.store.query<{ total: string }>(
      `
        SELECT COUNT(*)::text AS total
        FROM vanblog_drafts
        ${whereSql}
      `,
      params,
    );

    const dataParams = [...params];
    let limitSql = '';
    if ((option.pageSize ?? -1) > 0) {
      const safePage = option.page && option.page > 0 ? option.page : 1;
      dataParams.push(option.pageSize);
      dataParams.push((safePage - 1) * option.pageSize);
      limitSql = `LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`;
    }

    const selectSql = option.toListView
      ? getDraftSummarySelectSql()
      : getDraftSelectSql();

    const result = await this.store.query(
      `
        ${selectSql}
        ${whereSql}
        ORDER BY created_at ${option.sortCreatedAt === 'asc' ? 'ASC' : 'DESC'}, id DESC
        ${limitSql}
      `,
      dataParams,
    );

    return {
      total: Number(countResult.rows[0]?.total || 0),
      drafts: result.rows.map((row) => mapDraftRow(row)).filter(Boolean),
    };
  }


  async searchDrafts(keyword: string, limit = 200) {
    const normalizedKeyword = keyword?.trim();
    if (!normalizedKeyword) {
      return [];
    }
    const searchVectorSql = getDraftSearchVectorSql();
    const tsQuerySql = getTsQuerySql('$1');
    const result = await this.store.query(
      `
        SELECT *
        FROM vanblog_drafts
        WHERE deleted = FALSE
          AND (
            ${searchVectorSql} @@ ${tsQuerySql}
            OR title ILIKE $3 ESCAPE '\\'
            OR (content_format <> 'html' AND search_content ILIKE $3 ESCAPE '\\')
            OR COALESCE(category, '') ILIKE $3 ESCAPE '\\'
            OR COALESCE(author, '') ILIKE $3 ESCAPE '\\'
            OR EXISTS (
              SELECT 1
              FROM unnest(tags) AS tag
              WHERE tag ILIKE $3 ESCAPE '\\'
            )
          )
        ORDER BY
          ts_rank_cd(${searchVectorSql}, ${tsQuerySql}) DESC,
          GREATEST(
            similarity(COALESCE(title, ''), $1),
            similarity(CASE WHEN content_format = 'html' THEN '' ELSE COALESCE(search_content, '') END, $1),
            similarity(COALESCE(category, ''), $1),
            similarity(COALESCE(author, ''), $1)
          ) DESC,
          created_at DESC
        LIMIT $2
      `,
      [normalizedKeyword, limit, toLiteralLikePattern(normalizedKeyword)],
    );
    return result.rows.map((row) => mapDraftRow(row)).filter(Boolean);
  }


  async replaceDocuments(documents: any[]) {
    const prepared = this.dedupeRecords(documents, '文档 ID', (document) =>
      String(normalizeNumericId(document?.id) ?? ''),
    )
      .map((document) => {
        if (document?.id === undefined || !document?.title) {
          return null;
        }
        const documentId = normalizeNumericId(document.id);
        if (documentId === null) {
          return null;
        }
        return {
          id: documentId,
          title: document.title,
          content: document.content || '',
          author: document.author || null,
          parentId: document.parent_id ?? null,
          libraryId: document.library_id ?? null,
          documentType: document.type || 'document',
          pathJson: JSON.stringify(document.path || []),
          sortOrder: document.sort_order || 0,
          deleted: Boolean(document.deleted),
          createdAt: asDate(document.createdAt),
          updatedAt: asDate(document.updatedAt),
          sourceRecordId: document._id || null,
        };
      })
      .filter((row): row is NonNullable<typeof row> => row !== null);

    await runInStoreTransaction(this.store, async (query) => {
      await query('TRUNCATE TABLE vanblog_documents CASCADE');
      for (const batch of chunkArray(prepared, STRUCTURED_DATA_BATCH_SIZE)) {
        await query(
          `
            INSERT INTO vanblog_documents (
              id, title, content, author, parent_id, library_id, document_type,
              path, sort_order, deleted, created_at, updated_at, source_record_id
            )
            SELECT
              u.id, u.title, u.content, u.author, u.parent_id, u.library_id, u.document_type,
              u.path_json::jsonb, u.sort_order, u.deleted, u.created_at, u.updated_at, u.source_record_id
            FROM unnest(
              $1::bigint[], $2::text[], $3::text[], $4::text[], $5::bigint[], $6::bigint[],
              $7::text[], $8::text[], $9::integer[], $10::boolean[],
              $11::timestamptz[], $12::timestamptz[], $13::text[]
            ) AS u(
              id, title, content, author, parent_id, library_id, document_type,
              path_json, sort_order, deleted, created_at, updated_at, source_record_id
            )
          `,
          [
            batch.map((row) => row.id),
            batch.map((row) => row.title),
            batch.map((row) => row.content),
            batch.map((row) => row.author),
            batch.map((row) => row.parentId),
            batch.map((row) => row.libraryId),
            batch.map((row) => row.documentType),
            batch.map((row) => row.pathJson),
            batch.map((row) => row.sortOrder),
            batch.map((row) => row.deleted),
            batch.map((row) => row.createdAt),
            batch.map((row) => row.updatedAt),
            batch.map((row) => row.sourceRecordId),
          ],
        );
      }
    });
  }


  async upsertDocument(
    document: any,
    options: { expectedUpdatedAt?: Date | string; query?: QueryExecutor } = {},
  ) {
    if (document?.id === undefined || !document?.title) {
      return;
    }
    const baseParams = [
      document.id,
      document.title,
      document.content || '',
      document.author || null,
      document.parent_id ?? null,
      document.library_id ?? null,
      document.type || 'document',
      JSON.stringify(document.path || []),
      document.sort_order || 0,
      Boolean(document.deleted),
      asDate(document.createdAt),
      asDate(document.updatedAt),
      document._id || null,
    ];
    if (options.expectedUpdatedAt !== undefined && options.expectedUpdatedAt !== null) {
      const expectedIso = asDate(options.expectedUpdatedAt);
      const executeConditionalUpdate = async (query: QueryExecutor) => {
        await this.ensureSequenceAtLeast('vanblog_documents_id_seq', document.id, query);
        // Compare at millisecond precision because JS Date truncates PostgreSQL microseconds.
        const updated = await query(
          `
            UPDATE vanblog_documents SET
              title = $2,
              content = $3,
              author = $4,
              parent_id = $5,
              library_id = $6,
              document_type = $7,
              path = $8::jsonb,
              sort_order = $9,
              deleted = $10,
              created_at = $11,
              updated_at = $12,
              source_record_id = $13
            WHERE id = $1
              AND deleted = FALSE
              AND date_trunc('milliseconds', updated_at) = date_trunc('milliseconds', $14::timestamptz)
            RETURNING id
          `,
          [...baseParams, expectedIso],
        );
        if (!updated?.rowCount && !updated?.rows?.length) {
          const current = await query<{ updated_at: Date | string }>(
            'SELECT updated_at FROM vanblog_documents WHERE id = $1 AND deleted = FALSE LIMIT 1',
            [document.id],
          );
          throw new ConflictException({
            statusCode: 409,
            message: 'Document was modified by another session',
            data: {
              updatedAt: current?.rows?.[0]?.updated_at ?? null,
            },
          });
        }
      };
      if (options.query) {
        await executeConditionalUpdate(options.query);
      } else {
        await runInStoreTransaction(this.store, executeConditionalUpdate);
      }
      return;
    }
    await this.ensureSequenceAtLeast('vanblog_documents_id_seq', document.id, options.query);
    const runQuery: QueryExecutor = options.query
      ? options.query
      : (sql, params = []) => this.store.query(sql, params);
    await runQuery(
      `
        INSERT INTO vanblog_documents (
          id, title, content, author, parent_id, library_id, document_type,
          path, sort_order, deleted, created_at, updated_at, source_record_id
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12,$13)
        ON CONFLICT (id) DO UPDATE SET
          title = EXCLUDED.title,
          content = EXCLUDED.content,
          author = EXCLUDED.author,
          parent_id = EXCLUDED.parent_id,
          library_id = EXCLUDED.library_id,
          document_type = EXCLUDED.document_type,
          path = EXCLUDED.path,
          sort_order = EXCLUDED.sort_order,
          deleted = EXCLUDED.deleted,
          created_at = EXCLUDED.created_at,
          updated_at = EXCLUDED.updated_at,
          source_record_id = EXCLUDED.source_record_id
      `,
      baseParams,
    );
  }

  async createContentRevision(
    revision: {
      entityType: 'draft' | 'document';
      entityId: number;
      title: string;
      content?: string;
      contentFormat?: 'markdown' | 'html';
      category?: string;
      tags?: string[];
      author?: string;
      coverImage?: string | null;
      summary?: string | null;
      source?: string;
      wordCount?: number;
    },
    maxPerEntity = 30,
  ) {
    const id = this.nextContentRevisionId
      ? await this.nextContentRevisionId()
      : Number(
          (
            await this.store.query<{ next_id: string }>(
              `SELECT nextval('vanblog_content_revisions_id_seq'::regclass)::text AS next_id`,
            )
          ).rows[0]?.next_id || 1,
        );
    const contentFormat = normalizeContentFormat(revision.contentFormat);
    const coverImage = sanitizePublicImageUrl(revision.coverImage);
    const summary = sanitizeArticleSummary(revision.summary);
    const safeLimit = Math.max(1, Math.min(100, Math.floor(maxPerEntity || 30)));
    const inserted = await this.store.query(
      `
        INSERT INTO vanblog_content_revisions (
          id, entity_type, entity_id, title, content, content_format, category, tags,
          author, cover_image, summary, source, word_count, created_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::text[],$9,$10,$11,$12,$13,$14)
        RETURNING *
      `,
      [
        id,
        revision.entityType,
        revision.entityId,
        revision.title || '',
        revision.content || '',
        contentFormat,
        revision.category || null,
        Array.isArray(revision.tags) ? revision.tags.filter(Boolean) : [],
        revision.author || null,
        coverImage,
        summary,
        revision.source || 'update',
        Number(revision.wordCount || 0),
        new Date().toISOString(),
      ],
    );

    await this.store.query(
      `
        DELETE FROM vanblog_content_revisions
        WHERE entity_type = $1
          AND entity_id = $2
          AND id NOT IN (
            SELECT id
            FROM vanblog_content_revisions
            WHERE entity_type = $1
              AND entity_id = $2
            ORDER BY created_at DESC, id DESC
            LIMIT $3
          )
      `,
      [revision.entityType, revision.entityId, safeLimit],
    );

    return mapContentRevisionRow(inserted.rows[0], true);
  }

  async listContentRevisions(entityType: 'draft' | 'document', entityId: number, limit = 30) {
    const safeLimit = Math.max(1, Math.min(100, Math.floor(limit || 30)));
    const result = await this.store.query(
      `
        SELECT
          id, entity_type, entity_id, title, content_format, category, tags,
          author, cover_image, summary, source, word_count, created_at
        FROM vanblog_content_revisions
        WHERE entity_type = $1 AND entity_id = $2
        ORDER BY created_at DESC, id DESC
        LIMIT $3
      `,
      [entityType, entityId, safeLimit],
    );
    return result.rows.map((row) => mapContentRevisionRow(row, false)).filter(Boolean);
  }

  async getContentRevision(
    entityType: 'draft' | 'document',
    entityId: number,
    revisionId: number,
  ) {
    const result = await this.store.query(
      `
        SELECT *
        FROM vanblog_content_revisions
        WHERE entity_type = $1 AND entity_id = $2 AND id = $3
        LIMIT 1
      `,
      [entityType, entityId, revisionId],
    );
    return mapContentRevisionRow(result.rows[0], true);
  }


  async getDocumentById(id: number) {
    const result = await this.store.query(
      `
        SELECT *
        FROM vanblog_documents
        WHERE id = $1 AND deleted = FALSE
        LIMIT 1
      `,
      [id],
    );
    return mapDocumentRow(result.rows[0]);
  }


  async getDocumentsByIds(ids: number[]) {
    if (!ids.length) {
      return [];
    }
    const result = await this.store.query(
      `
        SELECT *
        FROM vanblog_documents
        WHERE id = ANY($1::bigint[]) AND deleted = FALSE
        ORDER BY sort_order ASC, created_at DESC
      `,
      [ids],
    );
    return result.rows.map((row) => mapDocumentRow(row)).filter(Boolean);
  }


  async getDocumentSubtree(rootId: number, includeDeleted = false) {
    const result = await this.store.query(
      `
        SELECT *
        FROM vanblog_documents
        WHERE (
          id = $1
          OR path @> to_jsonb(ARRAY[$1]::bigint[])
        )
        ${includeDeleted ? '' : 'AND deleted = FALSE'}
        ORDER BY jsonb_array_length(path) ASC, sort_order ASC, created_at DESC
      `,
      [rootId],
    );
    return result.rows.map((row) => mapDocumentRow(row)).filter(Boolean);
  }


  async markDocumentsDeleted(ids: number[], updatedAt = new Date()) {
    if (!ids.length) {
      return;
    }
    await this.store.query(
      `
        UPDATE vanblog_documents
        SET deleted = TRUE, updated_at = $2
        WHERE id = ANY($1::bigint[])
      `,
      [ids, asDate(updatedAt)],
    );
  }


  async getMaxDocumentId() {
    const result = await this.store.query<{ max_id: number | null }>(
      `
        SELECT MAX(id) AS max_id
        FROM vanblog_documents
      `,
    );
    const value = result.rows[0]?.max_id;
    return value === null || value === undefined ? null : Number(value);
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
    const params: any[] = [];
    const clauses: string[] = ['deleted = FALSE'];
    if (option.title) {
      params.push(toLiteralLikePattern(option.title));
      clauses.push(`title ILIKE $${params.length} ESCAPE '\\'`);
    }
    if (option.library_id !== undefined) {
      params.push(option.library_id);
      clauses.push(`library_id = $${params.length}`);
    }
    if (option.parent_id !== undefined) {
      params.push(option.parent_id);
      clauses.push(`parent_id = $${params.length}`);
    }
    if (option.type) {
      params.push(option.type);
      clauses.push(`document_type = $${params.length}`);
    }
    if (option.author) {
      params.push(toLiteralLikePattern(option.author));
      clauses.push(`author ILIKE $${params.length} ESCAPE '\\'`);
    }
    if (option.startTime) {
      params.push(new Date(option.startTime));
      clauses.push(`created_at >= $${params.length}`);
    }
    if (option.endTime) {
      params.push(new Date(option.endTime));
      clauses.push(`created_at <= $${params.length}`);
    }
    const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const countResult = await this.store.query<{ total: string }>(
      `SELECT COUNT(*)::text AS total FROM vanblog_documents ${whereSql}`,
      params,
    );
    const dataParams = [...params];
    let limitSql = '';
    if ((option.pageSize ?? -1) > 0) {
      const safePage = option.page && option.page > 0 ? option.page : 1;
      dataParams.push(option.pageSize);
      dataParams.push((safePage - 1) * option.pageSize);
      limitSql = `LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`;
    }
    const selectSql = option.toListView
      ? getDocumentSummarySelectSql()
      : getDocumentSelectSql();
    const result = await this.store.query(
      `
        ${selectSql}
        ${whereSql}
        ORDER BY sort_order ASC, created_at ${option.sortCreatedAt === 'asc' ? 'ASC' : 'DESC'}
        ${limitSql}
      `,
      dataParams,
    );
    return {
      total: Number(countResult.rows[0]?.total || 0),
      documents: result.rows.map((row) => mapDocumentRow(row)).filter(Boolean),
    };
  }


  async listDocuments(
    options: {
      includeDelete?: boolean;
      libraryId?: number;
      type?: 'library' | 'document';
      includeContent?: boolean;
    } = {},
  ) {
    const params: any[] = [];
    const clauses: string[] = [];
    if (!options.includeDelete) {
      clauses.push('deleted = FALSE');
    }
    if (options.libraryId !== undefined) {
      params.push(options.libraryId);
      clauses.push(`library_id = $${params.length}`);
    }
    if (options.type) {
      params.push(options.type);
      clauses.push(`document_type = $${params.length}`);
    }
    const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const selectSql = options.includeContent
      ? getDocumentSelectSql()
      : getDocumentSummarySelectSql();
    const result = await this.store.query(
      `
        ${selectSql}
        ${whereSql}
        ORDER BY sort_order ASC, created_at DESC
      `,
      params,
    );
    return result.rows.map((row) => mapDocumentRow(row)).filter(Boolean);
  }


  async searchDocuments(keyword: string, limit = 200) {
    const normalizedKeyword = keyword?.trim();
    if (!normalizedKeyword) {
      return [];
    }
    const safeLimit = Math.max(1, Math.min(Math.trunc(limit || 200), 1000));
    const searchVectorSql = getDocumentSearchVectorSql();
    const tsQuerySql = getTsQuerySql('$1');
    const result = await this.store.query(
      `
        SELECT *
        FROM vanblog_documents
        WHERE deleted = FALSE
          AND (
            ${searchVectorSql} @@ ${tsQuerySql}
            OR title ILIKE $3 ESCAPE '\\'
            OR content ILIKE $3 ESCAPE '\\'
            OR COALESCE(author, '') ILIKE $3 ESCAPE '\\'
          )
        ORDER BY
          ts_rank_cd(${searchVectorSql}, ${tsQuerySql}) DESC,
          GREATEST(
            similarity(COALESCE(title, ''), $1),
            similarity(COALESCE(content, ''), $1),
            similarity(COALESCE(author, ''), $1)
          ) DESC,
          created_at DESC
        LIMIT $2
      `,
      [normalizedKeyword, safeLimit, toLiteralLikePattern(normalizedKeyword)],
    );
    return result.rows.map((row) => mapDocumentRow(row)).filter(Boolean);
  }


  async replaceMoments(moments: any[]) {
    const prepared = this.dedupeRecords(moments, '动态 ID', (moment) =>
      String(normalizeNumericId(moment?.id) ?? ''),
    )
      .map((moment) => {
        if (moment?.id === undefined || !moment?.content) {
          return null;
        }
        const momentId = normalizeNumericId(moment.id);
        if (momentId === null) {
          return null;
        }
        return {
          id: momentId,
          content: moment.content,
          deleted: Boolean(moment.deleted),
          createdAt: asDate(moment.createdAt),
          updatedAt: asDate(moment.updatedAt),
          sourceRecordId: moment._id || null,
        };
      })
      .filter((row): row is NonNullable<typeof row> => row !== null);

    await runInStoreTransaction(this.store, async (query) => {
      await query('TRUNCATE TABLE vanblog_moments CASCADE');
      for (const batch of chunkArray(prepared, STRUCTURED_DATA_BATCH_SIZE)) {
        await query(
          `
            INSERT INTO vanblog_moments (
              id, content, deleted, created_at, updated_at, source_record_id
            )
            SELECT id, content, deleted, created_at, updated_at, source_record_id
            FROM unnest(
              $1::bigint[], $2::text[], $3::boolean[], $4::timestamptz[], $5::timestamptz[], $6::text[]
            ) AS u(id, content, deleted, created_at, updated_at, source_record_id)
          `,
          [
            batch.map((row) => row.id),
            batch.map((row) => row.content),
            batch.map((row) => row.deleted),
            batch.map((row) => row.createdAt),
            batch.map((row) => row.updatedAt),
            batch.map((row) => row.sourceRecordId),
          ],
        );
      }
    });
  }


  async upsertMoment(moment: any) {
    if (moment?.id === undefined || !moment?.content) {
      return;
    }
    await this.ensureSequenceAtLeast('vanblog_moments_id_seq', moment.id);
    await this.store.query(
      `
        INSERT INTO vanblog_moments (
          id, content, deleted, created_at, updated_at, source_record_id
        ) VALUES ($1,$2,$3,$4,$5,$6)
        ON CONFLICT (id) DO UPDATE SET
          content = EXCLUDED.content,
          deleted = EXCLUDED.deleted,
          created_at = EXCLUDED.created_at,
          updated_at = EXCLUDED.updated_at,
          source_record_id = EXCLUDED.source_record_id
      `,
      [
        moment.id,
        moment.content,
        Boolean(moment.deleted),
        asDate(moment.createdAt),
        asDate(moment.updatedAt),
        moment._id || null,
      ],
    );
  }


  async getMaxMomentId() {
    const result = await this.store.query<{ max_id: number | null }>(
      `SELECT MAX(id) AS max_id FROM vanblog_moments`,
    );
    const value = result.rows[0]?.max_id;
    return value === null || value === undefined ? null : Number(value);
  }


  async queryMoments(option: {
    page?: number;
    pageSize?: number;
    sortCreatedAt?: 'asc' | 'desc';
    startTime?: string;
    endTime?: string;
    search?: string;
  }) {
    const params: any[] = [];
    const clauses: string[] = ['deleted = FALSE'];
    if (option.startTime) {
      params.push(new Date(option.startTime));
      clauses.push(`created_at >= $${params.length}`);
    }
    if (option.endTime) {
      params.push(new Date(option.endTime));
      clauses.push(`created_at <= $${params.length}`);
    }
    const normalizedSearch = typeof option.search === 'string' ? option.search.trim() : '';
    if (normalizedSearch) {
      params.push(toLiteralLikePattern(normalizedSearch));
      clauses.push(`content ILIKE $${params.length} ESCAPE '\\'`);
    }
    const whereSql = `WHERE ${clauses.join(' AND ')}`;
    const countResult = await this.store.query<{ total: string }>(
      `SELECT COUNT(*)::text AS total FROM vanblog_moments ${whereSql}`,
      params,
    );
    const dataParams = [...params];
    let limitSql = '';
    if ((option.pageSize ?? -1) > 0) {
      const safePage = option.page && option.page > 0 ? option.page : 1;
      dataParams.push(option.pageSize);
      dataParams.push((safePage - 1) * option.pageSize);
      limitSql = `LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`;
    }
    const result = await this.store.query(
      `
        SELECT *
        FROM vanblog_moments
        ${whereSql}
        ORDER BY created_at ${option.sortCreatedAt === 'asc' ? 'ASC' : 'DESC'}
        ${limitSql}
      `,
      dataParams,
    );
    return {
      total: Number(countResult.rows[0]?.total || 0),
      moments: result.rows.map((row) => mapMomentRow(row)).filter(Boolean),
    };
  }


  async getMomentById(id: number) {
    const result = await this.store.query(
      `
        SELECT *
        FROM vanblog_moments
        WHERE id = $1 AND deleted = FALSE
        LIMIT 1
      `,
      [id],
    );
    return mapMomentRow(result.rows[0]);
  }


  async getTotalMoments() {
    const result = await this.store.query<{ total: string }>(
      `SELECT COUNT(*)::text AS total FROM vanblog_moments WHERE deleted = FALSE`,
    );
    return Number(result.rows[0]?.total || 0);
  }


  async searchMoments(keyword: string, limit = 50) {
    const normalizedKeyword = keyword?.trim();
    if (!normalizedKeyword) {
      return [];
    }
    const searchVectorSql = getMomentSearchVectorSql();
    const tsQuerySql = getTsQuerySql('$1');
    const result = await this.store.query(
      `
        SELECT *
        FROM vanblog_moments
        WHERE deleted = FALSE
          AND (
            ${searchVectorSql} @@ ${tsQuerySql}
            OR content ILIKE $3 ESCAPE '\\'
          )
        ORDER BY
          ts_rank_cd(${searchVectorSql}, ${tsQuerySql}) DESC,
          similarity(COALESCE(content, ''), $1) DESC,
          created_at DESC
        LIMIT $2
      `,
      [normalizedKeyword, limit, toLiteralLikePattern(normalizedKeyword)],
    );
    return result.rows.map((row) => mapMomentRow(row)).filter(Boolean);
  }


  async replaceMindMaps(mindMaps: any[]) {
    const prepared = this.dedupeRecords(mindMaps, '脑图 ID', (mindMap) =>
      String(mindMap?._id || mindMap?.id || ''),
    )
      .map((mindMap) => {
        const id = String(mindMap?._id || mindMap?.id || '');
        if (!id || !mindMap?.title) {
          return null;
        }
        return {
          id,
          title: mindMap.title,
          content: mindMap.content || '',
          author: mindMap.author || null,
          description: mindMap.description || '',
          viewer: mindMap.viewer || 0,
          deleted: Boolean(mindMap.deleted),
          createdAt: asDate(mindMap.createdAt),
          updatedAt: asDate(mindMap.updatedAt),
          sourceRecordId: mindMap._id || null,
        };
      })
      .filter((row): row is NonNullable<typeof row> => row !== null);

    await runInStoreTransaction(this.store, async (query) => {
      await query('TRUNCATE TABLE vanblog_mindmaps CASCADE');
      for (const batch of chunkArray(prepared, STRUCTURED_DATA_BATCH_SIZE)) {
        await query(
          `
            INSERT INTO vanblog_mindmaps (
              id, title, content, author, description, viewer, deleted,
              created_at, updated_at, source_record_id
            )
            SELECT
              id, title, content, author, description, viewer, deleted,
              created_at, updated_at, source_record_id
            FROM unnest(
              $1::text[], $2::text[], $3::text[], $4::text[], $5::text[],
              $6::integer[], $7::boolean[], $8::timestamptz[], $9::timestamptz[], $10::text[]
            ) AS u(
              id, title, content, author, description, viewer, deleted,
              created_at, updated_at, source_record_id
            )
          `,
          [
            batch.map((row) => row.id),
            batch.map((row) => row.title),
            batch.map((row) => row.content),
            batch.map((row) => row.author),
            batch.map((row) => row.description),
            batch.map((row) => row.viewer),
            batch.map((row) => row.deleted),
            batch.map((row) => row.createdAt),
            batch.map((row) => row.updatedAt),
            batch.map((row) => row.sourceRecordId),
          ],
        );
      }
    });
  }


  async upsertMindMap(mindMap: any) {
    const id = String(mindMap?._id || mindMap?.id || '');
    if (!id || !mindMap?.title) {
      return;
    }
    await this.store.query(
      `
        INSERT INTO vanblog_mindmaps (
          id, title, content, author, description, viewer, deleted,
          created_at, updated_at, source_record_id
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
        ON CONFLICT (id) DO UPDATE SET
          title = EXCLUDED.title,
          content = EXCLUDED.content,
          author = EXCLUDED.author,
          description = EXCLUDED.description,
          viewer = EXCLUDED.viewer,
          deleted = EXCLUDED.deleted,
          created_at = EXCLUDED.created_at,
          updated_at = EXCLUDED.updated_at,
          source_record_id = EXCLUDED.source_record_id
      `,
      [
        id,
        mindMap.title,
        mindMap.content || '',
        mindMap.author || null,
        mindMap.description || '',
        mindMap.viewer || 0,
        Boolean(mindMap.deleted),
        asDate(mindMap.createdAt),
        asDate(mindMap.updatedAt),
        mindMap._id || null,
      ],
    );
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
    const params: any[] = [];
    const clauses: string[] = ['deleted = FALSE'];
    if (option.title) {
      params.push(toLiteralLikePattern(option.title));
      clauses.push(`title ILIKE $${params.length} ESCAPE '\\'`);
    }
    if (option.author) {
      params.push(option.author);
      clauses.push(`author = $${params.length}`);
    }
    const timeColumn = option.sortCreatedAt ? 'created_at' : 'updated_at';
    if (option.startTime) {
      params.push(new Date(option.startTime));
      clauses.push(`${timeColumn} >= $${params.length}`);
    }
    if (option.endTime) {
      params.push(new Date(option.endTime));
      clauses.push(`${timeColumn} <= $${params.length}`);
    }
    const whereSql = `WHERE ${clauses.join(' AND ')}`;
    const countResult = await this.store.query<{ total: string }>(
      `SELECT COUNT(*)::text AS total FROM vanblog_mindmaps ${whereSql}`,
      params,
    );
    const dataParams = [...params];
    let limitSql = '';
    if ((option.pageSize ?? -1) > 0) {
      const safePage = option.page && option.page > 0 ? option.page : 1;
      dataParams.push(option.pageSize);
      dataParams.push((safePage - 1) * option.pageSize);
      limitSql = `LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`;
    }
    const result = await this.store.query(
      `
        SELECT *
        FROM vanblog_mindmaps
        ${whereSql}
        ORDER BY ${option.sortCreatedAt ? 'created_at' : 'updated_at'} ${
          option.sortCreatedAt === 'asc' ? 'ASC' : 'DESC'
        }
        ${limitSql}
      `,
      dataParams,
    );
    return {
      total: Number(countResult.rows[0]?.total || 0),
      mindMaps: result.rows.map((row) => mapMindMapRow(row)).filter(Boolean),
    };
  }


  async getMindMapById(id: string, includeDeleted = false) {
    const clauses = ['id = $1'];
    if (!includeDeleted) {
      clauses.push('deleted = FALSE');
    }
    const result = await this.store.query(
      `
        SELECT *
        FROM vanblog_mindmaps
        WHERE ${clauses.join(' AND ')}
        LIMIT 1
      `,
      [id],
    );
    return mapMindMapRow(result.rows[0]);
  }


  async searchMindMaps(keyword: string, limit = 50) {
    const normalizedKeyword = keyword?.trim();
    if (!normalizedKeyword) {
      return [];
    }
    const searchVectorSql = getMindMapSearchVectorSql();
    const tsQuerySql = getTsQuerySql('$1');
    const result = await this.store.query(
      `
        SELECT *
        FROM vanblog_mindmaps
        WHERE deleted = FALSE
          AND (
            ${searchVectorSql} @@ ${tsQuerySql}
            OR title ILIKE $3 ESCAPE '\\'
            OR description ILIKE $3 ESCAPE '\\'
            OR content ILIKE $3 ESCAPE '\\'
            OR COALESCE(author, '') ILIKE $3 ESCAPE '\\'
          )
        ORDER BY
          ts_rank_cd(${searchVectorSql}, ${tsQuerySql}) DESC,
          GREATEST(
            similarity(COALESCE(title, ''), $1),
            similarity(COALESCE(description, ''), $1),
            similarity(COALESCE(author, ''), $1)
          ) DESC,
          updated_at DESC
        LIMIT $2
      `,
      [normalizedKeyword, limit, toLiteralLikePattern(normalizedKeyword)],
    );
    return result.rows.map((row) => mapMindMapRow(row)).filter(Boolean);
  }


  async listMindMaps(includeDelete = false) {
    const result = await this.store.query(
      `
        SELECT *
        FROM vanblog_mindmaps
        ${includeDelete ? '' : 'WHERE deleted = FALSE'}
        ORDER BY updated_at DESC
      `,
    );
    return result.rows.map((row) => mapMindMapRow(row)).filter(Boolean);
  }

  async deleteAllDrafts() {
    await this.store.query('TRUNCATE TABLE vanblog_drafts CASCADE');
  }

  async deleteAllMoments() {
    await this.store.query('TRUNCATE TABLE vanblog_moments CASCADE');
  }

  async deleteAllDocuments() {
    await this.store.query('TRUNCATE TABLE vanblog_documents CASCADE');
  }

  async deleteAllMindMaps() {
    await this.store.query('TRUNCATE TABLE vanblog_mindmaps CASCADE');
  }

}
