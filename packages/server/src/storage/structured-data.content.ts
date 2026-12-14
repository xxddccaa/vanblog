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
} from './structured-data.sql';
import type { RecordDeduper } from './structured-data.comments';

export class StructuredDataContentRepository {
  constructor(
    private readonly store: PostgresStoreService,
    private readonly dedupeRecords: RecordDeduper,
    private readonly ensureSequenceAtLeast: (sequenceName: string, id: any) => Promise<void>,
  ) {}

  async replaceDrafts(drafts: any[]) {
    await this.store.query('TRUNCATE TABLE vanblog_drafts CASCADE');
    for (const draft of this.dedupeRecords(drafts, '草稿 ID', (draft) =>
      String(normalizeNumericId(draft?.id) ?? ''),
    )) {
      if (draft?.id === undefined || !draft?.title) {
        continue;
      }
      const draftId = normalizeNumericId(draft.id);
      if (draftId === null) {
        continue;
      }
      const scheduledAtValue = draft.scheduledAt ? asDate(draft.scheduledAt) : null;
      const scheduledOptionsValue = draft.scheduledOptions
        ? JSON.stringify(draft.scheduledOptions)
        : null;
      const contentFormat = normalizeContentFormat(draft.contentFormat);
      const searchContent = extractSearchableMarkdownContent(draft.content, contentFormat);
      const coverImage = sanitizePublicImageUrl(draft.coverImage);
      const summary = sanitizeArticleSummary(draft.summary);
      await this.store.query(
        `
          INSERT INTO vanblog_drafts (
            id, title, content, content_format, search_content, tags, author, category, deleted,
            scheduled_at, scheduled_options, schedule_error,
            created_at, updated_at, source_record_id, cover_image, summary
          ) VALUES ($1,$2,$3,$4,$5,$6::text[],$7,$8,$9,$10,$11::jsonb,$12,$13,$14,$15,$16,$17)
        `,
        [
          draftId,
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
        ],
      );
    }
  }


  async upsertDraft(draft: any) {
    if (draft?.id === undefined || !draft?.title) {
      return;
    }
    await this.ensureSequenceAtLeast('vanblog_drafts_id_seq', draft.id);
    const scheduledAtValue = draft.scheduledAt ? asDate(draft.scheduledAt) : null;
    const scheduledOptionsValue = draft.scheduledOptions
      ? JSON.stringify(draft.scheduledOptions)
      : null;
    const contentFormat = normalizeContentFormat(draft.contentFormat);
    const searchContent = extractSearchableMarkdownContent(draft.content, contentFormat);
    const coverImage = sanitizePublicImageUrl(draft.coverImage);
    const summary = sanitizeArticleSummary(draft.summary);
    await this.store.query(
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
      [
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
      ],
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
          params.push(`%${tag}%`);
          return `tag ILIKE $${params.length}`;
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
      params.push(`%${option.category}%`);
      clauses.push(`COALESCE(category, '') ILIKE $${params.length}`);
    }

    if (option.title) {
      params.push(`%${option.title}%`);
      clauses.push(`title ILIKE $${params.length}`);
    }

    if (option.startTime) {
      params.push(new Date(option.startTime));
      clauses.push(`created_at >= $${params.length}`);
    }

    if (option.endTime) {
      params.push(new Date(option.endTime));
      clauses.push(`created_at <= $${params.length}`);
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
            OR title ILIKE '%' || $1 || '%'
            OR (content_format <> 'html' AND search_content ILIKE '%' || $1 || '%')
            OR COALESCE(category, '') ILIKE '%' || $1 || '%'
            OR COALESCE(author, '') ILIKE '%' || $1 || '%'
            OR EXISTS (
              SELECT 1
              FROM unnest(tags) AS tag
              WHERE tag ILIKE '%' || $1 || '%'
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
      [normalizedKeyword, limit],
    );
    return result.rows.map((row) => mapDraftRow(row)).filter(Boolean);
  }


  async replaceDocuments(documents: any[]) {
    await this.store.query('TRUNCATE TABLE vanblog_documents CASCADE');
    for (const document of this.dedupeRecords(documents, '文档 ID', (document) =>
      String(normalizeNumericId(document?.id) ?? ''),
    )) {
      if (document?.id === undefined || !document?.title) {
        continue;
      }
      const documentId = normalizeNumericId(document.id);
      if (documentId === null) {
        continue;
      }
      await this.store.query(
        `
          INSERT INTO vanblog_documents (
            id, title, content, author, parent_id, library_id, document_type,
            path, sort_order, deleted, created_at, updated_at, source_record_id
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12,$13)
        `,
        [
          documentId,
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
        ],
      );
    }
  }


  async upsertDocument(document: any) {
    if (document?.id === undefined || !document?.title) {
      return;
    }
    await this.ensureSequenceAtLeast('vanblog_documents_id_seq', document.id);
    await this.store.query(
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
      [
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
      ],
    );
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
      params.push(`%${option.title}%`);
      clauses.push(`title ILIKE $${params.length}`);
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
      params.push(`%${option.author}%`);
      clauses.push(`author ILIKE $${params.length}`);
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


  async searchDocuments(keyword: string) {
    const normalizedKeyword = keyword?.trim();
    if (!normalizedKeyword) {
      return [];
    }
    const searchVectorSql = getDocumentSearchVectorSql();
    const tsQuerySql = getTsQuerySql('$1');
    const result = await this.store.query(
      `
        SELECT *
        FROM vanblog_documents
        WHERE deleted = FALSE
          AND (
            ${searchVectorSql} @@ ${tsQuerySql}
            OR title ILIKE '%' || $1 || '%'
            OR content ILIKE '%' || $1 || '%'
            OR COALESCE(author, '') ILIKE '%' || $1 || '%'
          )
        ORDER BY
          ts_rank_cd(${searchVectorSql}, ${tsQuerySql}) DESC,
          GREATEST(
            similarity(COALESCE(title, ''), $1),
            similarity(COALESCE(content, ''), $1),
            similarity(COALESCE(author, ''), $1)
          ) DESC,
          created_at DESC
      `,
      [normalizedKeyword],
    );
    return result.rows.map((row) => mapDocumentRow(row)).filter(Boolean);
  }


  async replaceMoments(moments: any[]) {
    await this.store.query('TRUNCATE TABLE vanblog_moments CASCADE');
    for (const moment of this.dedupeRecords(moments, '动态 ID', (moment) =>
      String(normalizeNumericId(moment?.id) ?? ''),
    )) {
      if (moment?.id === undefined || !moment?.content) {
        continue;
      }
      const momentId = normalizeNumericId(moment.id);
      if (momentId === null) {
        continue;
      }
      await this.store.query(
        `
          INSERT INTO vanblog_moments (
            id, content, deleted, created_at, updated_at, source_record_id
          ) VALUES ($1,$2,$3,$4,$5,$6)
        `,
        [
          momentId,
          moment.content,
          Boolean(moment.deleted),
          asDate(moment.createdAt),
          asDate(moment.updatedAt),
          moment._id || null,
        ],
      );
    }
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
            OR content ILIKE '%' || $1 || '%'
          )
        ORDER BY
          ts_rank_cd(${searchVectorSql}, ${tsQuerySql}) DESC,
          similarity(COALESCE(content, ''), $1) DESC,
          created_at DESC
        LIMIT $2
      `,
      [normalizedKeyword, limit],
    );
    return result.rows.map((row) => mapMomentRow(row)).filter(Boolean);
  }


  async replaceMindMaps(mindMaps: any[]) {
    await this.store.query('TRUNCATE TABLE vanblog_mindmaps CASCADE');
    for (const mindMap of this.dedupeRecords(mindMaps, '脑图 ID', (mindMap) =>
      String(mindMap?._id || mindMap?.id || ''),
    )) {
      const id = String(mindMap?._id || mindMap?.id || '');
      if (!id || !mindMap?.title) {
        continue;
      }
      await this.store.query(
        `
          INSERT INTO vanblog_mindmaps (
            id, title, content, author, description, viewer, deleted,
            created_at, updated_at, source_record_id
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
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
      params.push(`%${option.title}%`);
      clauses.push(`title ILIKE $${params.length}`);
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
            OR title ILIKE '%' || $1 || '%'
            OR description ILIKE '%' || $1 || '%'
            OR content ILIKE '%' || $1 || '%'
            OR COALESCE(author, '') ILIKE '%' || $1 || '%'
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
      [normalizedKeyword, limit],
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

}
