import { ConflictException } from '@nestjs/common';
import {
  FORCE_STRUCTURED_REPLAY_ENV,
  HIGH_FREQ_DUAL_WRITE_RETIRED_MIGRATION,
  RETIRED_RECORD_STORE_COLLECTIONS,
  STRUCTURED_DATA_COLD_INIT_MIGRATION,
  StructuredDataService,
} from './structured-data.service';

describe('StructuredDataService', () => {
  const flushAsyncWork = () => new Promise((resolve) => setTimeout(resolve, 0));

  it('upgrades existing tag tables without requiring legacy writers to supply a count', async () => {
    const store = { query: jest.fn().mockResolvedValue({ rows: [] }) };
    await new StructuredDataService(store as any).ensureSchema();
    expect(store.query).toHaveBeenCalledWith(
      expect.stringMatching(/ALTER TABLE vanblog_tags\s+ADD COLUMN IF NOT EXISTS public_article_count INTEGER NOT NULL DEFAULT 0/i),
    );
  });

  it('persists both counts on rebuild and rename and reads pages from stored counts', async () => {
    const store = { query: jest.fn().mockResolvedValue({ rows: [] }) };
    const service = new StructuredDataService(store as any);
    await service.rebuildArticleTagAggregates();
    await service.renameTagInArticles('alpha', 'beta');
    const inserts = store.query.mock.calls.filter(([sql]) => sql.includes('INSERT INTO vanblog_tags'));
    expect(inserts).toHaveLength(2);
    for (const [sql] of inserts) {
      expect(sql).toContain('article_count, public_article_count');
      expect(sql).toContain('COUNT(*) FILTER (WHERE a.hidden = FALSE)');
      expect(sql).toContain('WHERE a.deleted = FALSE');
    }

    store.query.mockClear();
    store.query.mockResolvedValueOnce({ rows: [{ total: '1' }] }).mockResolvedValueOnce({
      rows: [{ name: 'alpha', article_count: 7 }],
    });
    const page = await service.getTagPage(1, 10, 'articleCount', 'desc', 'alpha', false);
    expect(page).toMatchObject({ tags: [{ name: 'alpha', articleCount: 7 }], total: 1 });
    expect(store.query).toHaveBeenCalledTimes(2);
    for (const [sql] of store.query.mock.calls) {
      expect(sql).toContain('FROM vanblog_tags');
      expect(sql).toContain('public_article_count > 0');
      expect(sql).toContain('name ILIKE $1');
      expect(sql).not.toMatch(/vanblog_article|GROUP BY/i);
    }
    expect(store.query.mock.calls[1][0]).toContain('public_article_count AS article_count');
    expect(store.query.mock.calls[1][0]).toContain('ORDER BY public_article_count DESC');
    store.query.mockClear();
    await service.getTagPage(1, 10, 'articleCount', 'desc');
    expect(store.query.mock.calls[0][0]).not.toContain('public_article_count');
    expect(store.query.mock.calls[1][0]).toContain('SELECT name, article_count');
  });

  it('matches public tag searches literally in both the count and page queries', async () => {
    const store = { query: jest.fn().mockResolvedValue({ rows: [] }) };
    const service = new StructuredDataService(store as any);
    await service.getTagPage(1, 100, 'name', 'asc', 'x_50%\\', false);
    expect(store.query).toHaveBeenCalledTimes(2);
    for (const [, params] of store.query.mock.calls) {
      expect(params[0]).toBe('%x\\_50\\%\\\\%');
    }
  });

  it('clamps user sequence updates to at least 1 when restoring admin id 0', async () => {
    const store = {
      query: jest.fn().mockResolvedValue({ rows: [] }),
    };
    const service = new StructuredDataService(store as any);

    await (service as any).ensureSequenceAtLeast('vanblog_users_id_seq', 0);

    expect(store.query).toHaveBeenCalledWith(
      expect.stringContaining('GREATEST('),
      ['vanblog_users_id_seq', 'vanblog_users_id_seq', 0, 1],
    );
  });

  it('persists admin user id 0 without attempting to move the sequence below 1', async () => {
    const store = {
      query: jest.fn().mockResolvedValue({ rows: [] }),
    };
    const service = new StructuredDataService(store as any);

    await service.upsertUser({
      id: 0,
      name: 'dong',
      password: 'hash',
      salt: 'salt',
      type: 'admin',
    });

    expect(store.query).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining('SELECT setval'),
      ['vanblog_users_id_seq', 'vanblog_users_id_seq', 0, 1],
    );
    expect(store.query).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining('INSERT INTO vanblog_users'),
      expect.arrayContaining([0, 'dong', 'hash']),
    );
  });

  it('serializes concurrent article table refreshes to avoid overlapping rebuilds', async () => {
    const store = {
      getAll: jest.fn().mockResolvedValue([]),
      query: jest.fn().mockResolvedValue({ rows: [] }),
    };
    const service = new StructuredDataService(store as any);

    let releaseFirst!: () => void;
    const firstReplace = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const replaceArticles = jest
      .spyOn(service as any, 'replaceArticles')
      .mockImplementationOnce(async () => await firstReplace)
      .mockResolvedValue(undefined);

    const first = service.refreshArticlesFromRecordStore('first');
    await flushAsyncWork();
    const second = service.refreshArticlesFromRecordStore('second');
    await flushAsyncWork();

    expect(replaceArticles).toHaveBeenCalledTimes(1);

    releaseFirst();
    await Promise.all([first, second]);

    expect(replaceArticles).toHaveBeenCalledTimes(2);
    expect(store.getAll).toHaveBeenCalledTimes(2);
    expect(store.getAll).toHaveBeenNthCalledWith(1, 'articles');
    expect(store.getAll).toHaveBeenNthCalledWith(2, 'articles');
  });

  it('serializes concurrent article tag rebuilds during upsertArticle', async () => {
    const store = {
      query: jest.fn().mockResolvedValue({ rows: [] }),
    };
    const service = new StructuredDataService(store as any);

    let releaseFirst!: () => void;
    const firstReplaceTags = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const replaceArticleTags = jest
      .spyOn(service as any, 'replaceArticleTags')
      .mockImplementationOnce(async () => await firstReplaceTags)
      .mockResolvedValue(undefined);
    const rebuildTagAggregates = jest
      .spyOn(service as any, 'rebuildTagAggregates')
      .mockResolvedValue(undefined);

    const first = service.upsertArticle({
      id: 1,
      title: 'first',
      createdAt: new Date('2024-01-01T00:00:00.000Z'),
      updatedAt: new Date('2024-01-01T00:00:00.000Z'),
      tags: ['alpha'],
    });
    await flushAsyncWork();
    const second = service.upsertArticle({
      id: 2,
      title: 'second',
      createdAt: new Date('2024-01-02T00:00:00.000Z'),
      updatedAt: new Date('2024-01-02T00:00:00.000Z'),
      tags: ['beta'],
    });
    await flushAsyncWork();

    expect(replaceArticleTags).toHaveBeenCalledTimes(1);
    expect(rebuildTagAggregates).not.toHaveBeenCalled();

    releaseFirst();
    await Promise.all([first, second]);

    expect(replaceArticleTags).toHaveBeenCalledTimes(2);
    expect(rebuildTagAggregates).toHaveBeenCalledTimes(2);
  });

  it('creates and backfills materialized article search columns with index coverage', async () => {
    const store = {
      query: jest.fn().mockResolvedValue({ rows: [] }),
    };
    const service = new StructuredDataService(store as any);

    await service.ensureSchema();

    const schemaSql = store.query.mock.calls.map(([sql]) => String(sql)).join('\n');
    expect(schemaSql).toContain(
      `ALTER TABLE vanblog_articles ADD COLUMN IF NOT EXISTS search_vector TSVECTOR`,
    );
    expect(schemaSql).toContain(
      `ALTER TABLE vanblog_articles ADD COLUMN IF NOT EXISTS search_content TEXT NOT NULL DEFAULT ''`,
    );
    expect(schemaSql).toContain(
      `ALTER TABLE vanblog_drafts ADD COLUMN IF NOT EXISTS search_content TEXT NOT NULL DEFAULT ''`,
    );
    expect(schemaSql).toContain(
      `ALTER TABLE vanblog_articles ADD COLUMN IF NOT EXISTS categories_text TEXT`,
    );
    expect(schemaSql).toContain('SET\n        categories_text = array_to_string(categories');
    expect(schemaSql).toContain(
      'categories_text IS DISTINCT FROM array_to_string(categories, \' \')',
    );
    expect(schemaSql).toContain('search_vector IS DISTINCT FROM');
    expect(schemaSql).toContain(
      'idx_vanblog_articles_search_vector ON vanblog_articles USING GIN (search_vector)',
    );
    expect(schemaSql).toContain('DROP INDEX IF EXISTS idx_vanblog_articles_content_trgm');
    expect(schemaSql).toContain('DROP INDEX IF EXISTS idx_vanblog_drafts_content_trgm');
    expect(schemaSql).not.toContain(
      'idx_vanblog_articles_content_trgm ON vanblog_articles USING GIN (content gin_trgm_ops)',
    );
    expect(schemaSql).not.toContain(
      'idx_vanblog_drafts_content_trgm ON vanblog_drafts USING GIN (content gin_trgm_ops)',
    );
    expect(schemaSql).toContain(
      'idx_vanblog_articles_search_content_trgm ON vanblog_articles USING GIN (search_content gin_trgm_ops)',
    );
    expect(schemaSql).toContain(
      'idx_vanblog_drafts_search_content_trgm ON vanblog_drafts USING GIN (search_content gin_trgm_ops)',
    );
    expect(schemaSql).toContain(
      'idx_vanblog_articles_category_trgm ON vanblog_articles USING GIN (category gin_trgm_ops)',
    );
    expect(schemaSql).toContain(
      'idx_vanblog_articles_categories_text_trgm ON vanblog_articles USING GIN (categories_text gin_trgm_ops)',
    );
    expect(schemaSql).toContain(
      'idx_vanblog_articles_author_trgm ON vanblog_articles USING GIN (author gin_trgm_ops)',
    );
    expect(schemaSql).toContain(
      'idx_vanblog_article_tags_name_trgm ON vanblog_article_tags USING GIN (tag_name gin_trgm_ops)',
    );
  });

  it('synchronizes article search columns during upsert and replacement', async () => {
    const store = {
      query: jest.fn().mockResolvedValue({ rows: [] }),
    };
    const service = new StructuredDataService(store as any);
    jest.spyOn(service as any, 'ensureSequenceAtLeast').mockResolvedValue(undefined);
    jest.spyOn(service as any, 'replaceArticleTags').mockResolvedValue(undefined);
    jest.spyOn(service as any, 'rebuildTagAggregates').mockResolvedValue(undefined);

    const article = {
      id: 7,
      title: 'Search title',
      content: 'Search content',
      category: 'Primary',
      categories: ['Primary', 'Secondary'],
      author: 'Author',
      tags: ['tag'],
      createdAt: '2026-08-01T00:00:00.000Z',
      updatedAt: '2026-08-02T00:00:00.000Z',
    };

    await service.upsertArticle(article);
    await (service as any).replaceArticles([article]);

    const articleWrites = store.query.mock.calls
      .map(([sql]) => String(sql))
      .filter((sql) => sql.includes('INSERT INTO vanblog_articles'));
    expect(articleWrites).toHaveLength(2);
    for (const sql of articleWrites) {
      expect(sql).toContain('categories_text, search_vector');
      expect(sql).toContain('search_content');
      expect(sql).toContain('content_format');
    }
    expect(articleWrites[0]).toContain(`array_to_string($5::text[], ' ')`);
    expect(articleWrites[0]).toContain(`setweight(to_tsvector('simple', COALESCE($2, '')), 'A')`);
    expect(articleWrites[0]).toContain(
      `setweight(to_tsvector('simple', COALESCE(CASE WHEN $20::text = 'html' THEN '' ELSE $21 END, '')), 'D')`,
    );
    expect(articleWrites[0]).toContain('categories_text = EXCLUDED.categories_text');
    expect(articleWrites[0]).toContain('search_vector = EXCLUDED.search_vector');
    expect(articleWrites[0]).toContain('search_content = EXCLUDED.search_content');

    expect(articleWrites[1]).toContain('FROM unnest(');
    expect(articleWrites[1]).toContain(`array_to_string(categories, ' ')`);
    expect(articleWrites[1]).toContain(`setweight(to_tsvector('simple', COALESCE(title, '')), 'A')`);
    expect(articleWrites[1]).toContain(
      `setweight(to_tsvector('simple', COALESCE(CASE WHEN content_format = 'html' THEN '' ELSE search_content END, '')), 'D')`,
    );
  });

  it('excludes blockquote html-preview source from search_content and search queries for articles and drafts', async () => {
    const store = {
      query: jest.fn().mockResolvedValue({ rows: [] }),
    };
    const service = new StructuredDataService(store as any);
    jest.spyOn(service as any, 'ensureSequenceAtLeast').mockResolvedValue(undefined);
    jest.spyOn(service as any, 'replaceArticleTags').mockResolvedValue(undefined);
    jest.spyOn(service as any, 'rebuildTagAggregates').mockResolvedValue(undefined);

    const content = [
      'Visible guide prose.',
      '> ```html-preview title="Safe Card Title"',
      '> <script>const secretPreviewOnlyToken = 1;</script>',
      '> ```',
    ].join('\n');

    await service.upsertArticle({
      id: 88,
      title: 'Markdown With Preview',
      content,
      contentFormat: 'markdown',
      category: 'Tech',
      categories: ['Tech'],
      createdAt: '2026-12-10T00:00:00.000Z',
      updatedAt: '2026-12-10T00:00:00.000Z',
    });

    await service.upsertDraft({
      id: 89,
      title: 'Draft With Preview',
      content,
      contentFormat: 'markdown',
      category: 'Tech',
      createdAt: '2026-12-10T00:00:00.000Z',
      updatedAt: '2026-12-10T00:00:00.000Z',
    });

    const articleCall = store.query.mock.calls.find(([sql]) =>
      String(sql).includes('INSERT INTO vanblog_articles'),
    );
    expect(articleCall).toBeDefined();
    expect(articleCall![1][2]).toBe(content);
    expect(articleCall![1][20]).toContain('Visible guide prose.');
    expect(articleCall![1][20]).toContain('Safe Card Title');
    expect(articleCall![1][20]).not.toContain('secretPreviewOnlyToken');

    const draftCall = store.query.mock.calls.find(([sql]) =>
      String(sql).includes('INSERT INTO vanblog_drafts'),
    );
    expect(draftCall).toBeDefined();
    expect(draftCall![1][2]).toBe(content);
    expect(draftCall![1][4]).toContain('Visible guide prose.');
    expect(draftCall![1][4]).not.toContain('secretPreviewOnlyToken');

    store.query.mockClear();
    await service.searchDrafts('rare draft query', 20);
    const [draftSearchSql] = store.query.mock.calls[0];
    expect(draftSearchSql).toContain('search_content ILIKE');
    expect(draftSearchSql).not.toContain('ELSE COALESCE(content');
  });

  it('builds indexed article candidate unions before ranking the joined rows', async () => {
    const store = {
      query: jest.fn().mockResolvedValue({ rows: [] }),
    };
    const service = new StructuredDataService(store as any);

    await service.searchArticles('rare phrase', false, 25);

    expect(store.query).toHaveBeenCalledTimes(1);
    const [sql, params] = store.query.mock.calls[0];
    expect(sql).toContain('candidate_ids AS MATERIALIZED');
    expect(String(sql).match(/\sUNION\s/g) || []).toHaveLength(6);
    expect(sql).toContain('a.search_vector @@ q.query');
    expect(sql).toContain(`a.title ILIKE $2 ESCAPE '\\'`);
    expect(sql).toContain(`a.search_content ILIKE $2 ESCAPE '\\'`);
    expect(sql).toContain(`a.category ILIKE $2 ESCAPE '\\'`);
    expect(sql).toContain(`a.categories_text ILIKE $2 ESCAPE '\\'`);
    expect(sql).toContain(`a.author ILIKE $2 ESCAPE '\\'`);
    expect(sql).toContain(`t.tag_name ILIKE $2 ESCAPE '\\'`);
    expect(sql).toContain('INNER JOIN candidate_ids c ON c.id = a.id');
    expect(sql).toContain('a.deleted = FALSE');
    expect(sql).toContain('a.hidden = FALSE');
    expect(sql).toContain('a.private_flag = FALSE');
    expect(sql).toContain('ts_rank_cd(a.search_vector, q.query) DESC');
    expect(sql).toContain('a.top_value DESC');
    expect(sql).toContain('a.created_at DESC');
    expect(sql).not.toContain(`to_tsvector('simple', COALESCE(a.title`);
    expect(params).toEqual(['rare phrase', '%rare phrase%', 25]);

    store.query.mockClear();
    await service.searchArticles('100%_raw\\term', true, 10);
    expect(store.query.mock.calls[0][1]).toEqual(['100%_raw\\term', '%100\\%\\_raw\\\\term%', 10]);
    expect(store.query.mock.calls[0][0]).not.toContain('a.private_flag = FALSE');

    store.query.mockClear();
    await service.searchDocuments('doc_%\\query');
    expect(store.query.mock.calls[0][0]).toContain("ESCAPE '\\'");
    expect(store.query.mock.calls[0][0]).toContain('LIMIT $2');
    expect(store.query.mock.calls[0][1]).toEqual(['doc_%\\query', 200, '%doc\\_\\%\\\\query%']);

    store.query.mockClear();
    await service.searchTags('t_1%\\', 15);
    expect(store.query.mock.calls[0][0]).toContain("ESCAPE '\\'");
    expect(store.query.mock.calls[0][1]).toEqual(['%t\\_1\\%\\\\%', 15]);

    store.query.mockClear();
    await service.getTagPage(1, 20, 'name', 'asc', 'a_b%\\', true);
    for (const [tagSql, tagParams] of store.query.mock.calls) {
      expect(tagSql).toContain("ESCAPE '\\'");
      expect(tagParams[0]).toBe('%a\\_b\\%\\\\%');
    }

    store.query.mockClear();
    await service.searchDrafts('draft_%\\', 30);
    expect(store.query.mock.calls[0][0]).toContain("ESCAPE '\\'");
    expect(store.query.mock.calls[0][1]).toEqual(['draft_%\\', 30, '%draft\\_\\%\\\\' + '%']);

    store.query.mockClear();
    await service.searchMoments('mom_%\\', 12);
    expect(store.query.mock.calls[0][0]).toContain("ESCAPE '\\'");
    expect(store.query.mock.calls[0][1]).toEqual(['mom_%\\', 12, '%mom\\_\\%\\\\%']);

    store.query.mockClear();
    await service.searchMindMaps('map_%\\', 18);
    expect(store.query.mock.calls[0][0]).toContain("ESCAPE '\\'");
    expect(store.query.mock.calls[0][1]).toEqual(['map_%\\', 18, '%map\\_\\%\\\\%']);
  });

  it('returns timeline years and the latest visible timestamp from one SQL snapshot', async () => {
    const store = {
      query: jest.fn().mockResolvedValue({
        rows: [
          {
            year: 2026,
            article_count: 2,
            latest_timestamp: '2026-04-12T00:00:00.000Z',
          },
          {
            year: 2025,
            article_count: 1,
            latest_timestamp: '2026-04-12T00:00:00.000Z',
          },
        ],
      }),
    };
    const service = new StructuredDataService(store as any);

    await expect(service.getTimelineSummaryPayload(false)).resolves.toEqual({
      summary: [
        { year: '2026', articleCount: 2 },
        { year: '2025', articleCount: 1 },
      ],
      latestTimestamp: '2026-04-12T00:00:00.000Z',
    });
    expect(store.query).toHaveBeenCalledTimes(1);
    expect(store.query.mock.calls[0][0]).toContain(
      'MAX(MAX(COALESCE(a.updated_at, a.created_at))) OVER () AS latest_timestamp',
    );
    expect(store.query.mock.calls[0][0]).toContain('a.deleted = FALSE');
    expect(store.query.mock.calls[0][0]).toContain('a.hidden = FALSE');
  });

  it('uses the summary article select for list views so admin/article does not fetch full content', async () => {
    const store = {
      query: jest
        .fn()
        .mockResolvedValueOnce({ rows: [{ total: '2394' }] })
        .mockResolvedValueOnce({ rows: [] }),
    };
    const service = new StructuredDataService(store as any);

    await service.queryArticles(
      {
        page: 1,
        pageSize: 20,
        regMatch: true,
        toListView: true,
      },
      false,
    );

    expect(store.query).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining(`''::text AS content`),
      [20, 0],
    );
  });

  it('keeps the full article select when preview content is requested', async () => {
    const store = {
      query: jest
        .fn()
        .mockResolvedValueOnce({ rows: [{ total: '10' }] })
        .mockResolvedValueOnce({ rows: [] }),
    };
    const service = new StructuredDataService(store as any);

    await service.queryArticles(
      {
        page: 1,
        pageSize: 20,
        regMatch: true,
        toListView: true,
        withPreviewContent: true,
      },
      false,
    );

    expect(store.query).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining('a.content'),
      [20, 0],
    );
  });

  it('uses the summary draft select for list views so draft management does not fetch full content', async () => {
    const store = {
      query: jest
        .fn()
        .mockResolvedValueOnce({ rows: [{ total: '88' }] })
        .mockResolvedValueOnce({ rows: [] }),
    };
    const service = new StructuredDataService(store as any);

    await service.queryDrafts({
      page: 1,
      pageSize: 20,
      toListView: true,
    });

    expect(store.query).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining(`''::text AS content`),
      [20, 0],
    );
  });

  it('uses the summary document select for list views so document trees stay lightweight', async () => {
    const store = {
      query: jest
        .fn()
        .mockResolvedValueOnce({ rows: [{ total: '12' }] })
        .mockResolvedValueOnce({ rows: [] }),
    };
    const service = new StructuredDataService(store as any);

    await service.queryDocuments({
      page: 1,
      pageSize: 20,
      toListView: true,
    });

    expect(store.query).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining(`''::text AS content`),
      [20, 0],
    );
  });

  it('lists documents without content by default so library trees do not fetch full bodies', async () => {
    const store = {
      query: jest.fn().mockResolvedValue({ rows: [] }),
    };
    const service = new StructuredDataService(store as any);

    await service.listDocuments({ type: 'library' });

    expect(store.query).toHaveBeenCalledWith(
      expect.stringContaining(`''::text AS content`),
      ['library'],
    );
  });

  it('increments article views by pathname in one SQL statement with pathname precedence', async () => {
    const store = {
      query: jest.fn().mockResolvedValue({ rowCount: 1, rows: [{ id: 12 }] }),
    };
    const service = new StructuredDataService(store as any);

    await expect(service.incrementArticleViewerByPathname('123', true)).resolves.toBe(true);

    expect(store.query).toHaveBeenCalledTimes(1);
    const [sql, params] = store.query.mock.calls[0];
    expect(sql).toContain('WITH input AS');
    expect(sql).toContain('target AS');
    expect(sql).toContain('UNION ALL');
    expect(sql).toContain("WHEN input.numeric_pathname IS NOT NULL");
    expect(sql).toContain("input.numeric_pathname <= '9223372036854775807'");
    expect(sql).toContain('NOT EXISTS (SELECT 1 FROM target)');
    expect(sql).toContain('RETURNING a.id');
    expect(params).toEqual(['123', 1]);
  });

  it('does not cast an out-of-range numeric pathname to bigint', async () => {
    const store = {
      query: jest.fn().mockResolvedValue({ rowCount: 0, rows: [] }),
    };
    const service = new StructuredDataService(store as any);

    await expect(
      service.incrementArticleViewerByPathname('9223372036854775808', true),
    ).resolves.toBe(false);

    const [sql, params] = store.query.mock.calls[0];
    expect(sql).toContain('length(input.numeric_pathname) <= 19');
    expect(params).toEqual(['9223372036854775808', 1]);
  });

  it('increments non-new pathname visits without increasing unique visitors', async () => {
    const store = {
      query: jest.fn().mockResolvedValue({ rowCount: 1, rows: [{ id: 12 }] }),
    };
    const service = new StructuredDataService(store as any);

    await expect(service.incrementArticleViewerByPathname('article-path', false)).resolves.toBe(true);

    expect(store.query.mock.calls[0][1]).toEqual(['article-path', 0]);
  });

  it('falls back to a numeric article id when no pathname matches', async () => {
    const store = {
      query: jest.fn().mockResolvedValue({ rowCount: 1, rows: [{ id: 42 }] }),
    };
    const service = new StructuredDataService(store as any);

    await expect(service.incrementArticleViewerByPathname('42', true)).resolves.toBe(true);

    const [sql, params] = store.query.mock.calls[0];
    expect(sql).toContain('a.id = CASE');
    expect(sql).toContain('NOT EXISTS (SELECT 1 FROM target)');
    expect(params).toEqual(['42', 1]);
  });

  it('returns false when neither pathname nor numeric id resolves', async () => {
    const store = {
      query: jest.fn().mockResolvedValue({ rowCount: 0, rows: [] }),
    };
    const service = new StructuredDataService(store as any);

    await expect(service.incrementArticleViewerByPathname('missing', true)).resolves.toBe(false);
  });

  it('builds one structured related-article query with score and fallback ordering', async () => {
    const store = {
      query: jest.fn().mockResolvedValue({
        rows: [
          {
            id: 2,
            title: 'Related',
            content: '',
            categories: ['Engineering'],
            tags: ['typescript'],
            created_at: new Date('2024-01-02T00:00:00.000Z'),
          },
        ],
      }),
    };
    const service = new StructuredDataService(store as any);

    await expect(service.getRelatedPublicArticles(1, 5)).resolves.toEqual([
      expect.objectContaining({ id: 2, title: 'Related' }),
    ]);

    expect(store.query).toHaveBeenCalledTimes(1);
    const [sql, params] = store.query.mock.calls[0];
    expect(sql).toContain('WITH current_article AS');
    expect(sql).toContain('matched_article_ids AS (');
    expect(sql).toContain('a.category = ANY(c.categories)');
    expect(sql).toContain('a.categories && c.categories');
    expect(sql).toContain('t.tag_name = ANY(c.tags)');
    expect(sql).toContain('AND a.hidden = FALSE');
    expect(sql).toContain('AND a.id <> c.id');
    expect(sql).toContain('category.private_flag = TRUE');
    expect(sql).toContain('THEN 3');
    expect(sql).toContain(') * 2');
    expect(sql).toContain('AS viewer_score');
    expect(sql).toContain('taxonomy_score > 0');
    expect(sql).toContain('FROM scored');
    expect(sql).not.toContain('GROUP BY');
    expect(sql).not.toContain('LEFT JOIN vanblog_article_tags');
    expect(sql).not.toContain('UNION ALL');
    expect(sql).not.toContain('bucket');
    expect(sql).not.toContain('top_value > 0');
    expect(sql).toContain('LIMIT $2');
    expect(params).toEqual([1, 5]);
  });

  it('does not query structured storage for a non-positive related limit', async () => {
    const store = {
      query: jest.fn(),
    };
    const service = new StructuredDataService(store as any);

    await expect(service.getRelatedPublicArticles(1, 0)).resolves.toEqual([]);
    expect(store.query).not.toHaveBeenCalled();
  });

  it('uses the summary article select only when explicitly requested', async () => {
    const store = {
      query: jest.fn().mockResolvedValue({ rows: [] }),
    };
    const service = new StructuredDataService(store as any);

    await service.listArticles({ includeContent: false });
    await service.listArticles();

    expect(store.query.mock.calls[0][0]).toContain(`''::text AS content`);
    expect(store.query.mock.calls[1][0]).toContain('a.content');
  });

  it('lists custom pages without html by default so custom page management stays lightweight', async () => {
    const store = {
      query: jest.fn().mockResolvedValue({ rows: [] }),
    };
    const service = new StructuredDataService(store as any);

    await service.listCustomPages();

    expect(store.query).toHaveBeenCalledWith(
      expect.stringContaining(`''::text AS html`),
    );
  });

  it('matches tags exactly (not substring) when regMatch is false so tag pages exclude Django/Google for Go', async () => {
    const store = {
      query: jest
        .fn()
        .mockResolvedValueOnce({ rows: [{ total: '1' }] })
        .mockResolvedValueOnce({ rows: [] }),
    };
    const service = new StructuredDataService(store as any);

    await service.queryArticles(
      { page: 1, pageSize: -1, regMatch: false, tags: 'Go', toListView: true },
      true,
    );

    const [countSql, countParams] = store.query.mock.calls[0];
    expect(countSql).toContain('t.tag_name = ANY(');
    expect(countSql).not.toContain('t.tag_name ILIKE');
    expect(countParams).toContainEqual(['Go']);
  });

  it('filters archive month via session-timezone EXTRACT so detail matches the archive summary buckets', async () => {
    const store = {
      query: jest
        .fn()
        .mockResolvedValueOnce({ rows: [{ total: '3' }] })
        .mockResolvedValueOnce({ rows: [] }),
    };
    const service = new StructuredDataService(store as any);

    await service.getArchiveMonthArticles('2024', '2', true);

    const [countSql, countParams] = store.query.mock.calls[0];
    // Must use the same EXTRACT(...) grouping basis as getArchiveSummary,
    // not absolute UTC created_at bounds (which drop month-boundary articles).
    expect(countSql).toContain('EXTRACT(YEAR FROM a.created_at)::int =');
    expect(countSql).toContain('EXTRACT(MONTH FROM a.created_at)::int =');
    expect(countSql).not.toContain('a.created_at >=');
    expect(countParams).toEqual([2024, 2]);
  });

  it('defers article_id foreign keys and orphan cleanup until ensureForeignKeys and guards DDL with an advisory lock', async () => {
    const withAdvisoryLock = jest.fn(async (_k1: number, _k2: number, fn: () => Promise<any>) => await fn());
    const store = {
      query: jest.fn(async (sql: string) => {
        if (String(sql).includes('DELETE FROM vanblog_article_revisions')) {
          return { rows: [], rowCount: 3 };
        }
        return { rows: [], rowCount: 0 };
      }),
      withAdvisoryLock,
    };
    const service = new StructuredDataService(store as any);

    await expect(service.ensureSchema()).resolves.toBeUndefined();
    const schemaOnlyJoined = store.query.mock.calls.map(([sql]) => String(sql)).join('\n');
    expect(withAdvisoryLock).toHaveBeenCalledWith(12686, 4, expect.any(Function));
    expect(schemaOnlyJoined).not.toContain('ADD CONSTRAINT vanblog_article_revisions_article_id_fkey');
    expect(schemaOnlyJoined).not.toContain('ADD CONSTRAINT vanblog_series_items_article_id_fkey');

    await expect(service.ensureForeignKeys()).resolves.toBeUndefined();
    expect(withAdvisoryLock).toHaveBeenCalledTimes(2);

    const queries = store.query.mock.calls.map(([sql]) => String(sql));
    const joined = queries.join('\n');
    expect(joined).not.toContain('DROP CONSTRAINT IF EXISTS vanblog_article_revisions_article_id_fkey');
    expect(joined).toContain('DELETE FROM vanblog_article_revisions r');
    expect(joined).toContain('DELETE FROM vanblog_series_items si');

    const revisionsFkSql = queries.find(
      (sql) =>
        sql.includes('vanblog_article_revisions_article_id_fkey') &&
        sql.includes('ADD CONSTRAINT vanblog_article_revisions_article_id_fkey'),
    );
    expect(revisionsFkSql).toBeDefined();
    expect(revisionsFkSql).toContain('REFERENCES vanblog_articles(id)');
    expect(revisionsFkSql).toContain('ON DELETE CASCADE');
    expect(revisionsFkSql).toContain('DEFERRABLE INITIALLY DEFERRED');

    const seriesFkSql = queries.find(
      (sql) =>
        sql.includes('vanblog_series_items_article_id_fkey') &&
        sql.includes('ADD CONSTRAINT vanblog_series_items_article_id_fkey'),
    );
    expect(seriesFkSql).toBeDefined();
    expect(seriesFkSql).toContain('REFERENCES vanblog_articles(id)');
    expect(seriesFkSql).toContain('ON DELETE CASCADE');
    expect(seriesFkSql).toContain('DEFERRABLE INITIALLY DEFERRED');
  });

  it('runs schema DDL and foreign-key migrations through the advisory lock executor without borrowing a second client', async () => {
    const lockQuery = jest.fn(async (_sql: string, _params?: any[]) => ({ rows: [], rowCount: 0 }));
    const store = {
      query: jest.fn(async () => {
        throw new Error('Pool exhausted (poolMax=1)');
      }),
      withTransaction: jest.fn(async () => {
        throw new Error('Pool exhausted (poolMax=1)');
      }),
      withAdvisoryLock: jest.fn(
        async (_k1: number, _k2: number, fn: (q: typeof lockQuery) => Promise<any>) =>
          await fn(lockQuery),
      ),
    };
    const service = new StructuredDataService(store as any);

    await expect(service.ensureSchema()).resolves.toBeUndefined();
    await expect(service.ensureForeignKeys()).resolves.toBeUndefined();
    expect(store.query).not.toHaveBeenCalled();
    expect(store.withTransaction).not.toHaveBeenCalled();
    expect(lockQuery.mock.calls.some(([sql]) => String(sql) === 'BEGIN')).toBe(true);
    expect(lockQuery.mock.calls.some(([sql]) => String(sql) === 'COMMIT')).toBe(true);
  });

  it('preserves scheduled_at, scheduled_options, and schedule_error when rebuilding drafts', async () => {
    const store = {
      query: jest.fn().mockResolvedValue({ rows: [] }),
    };
    const service = new StructuredDataService(store as any);

    await (service as any).replaceDrafts([
      {
        id: 14,
        title: 'Scheduled rebuild draft',
        content: 'Body',
        tags: ['sched'],
        category: 'Engineering',
        deleted: false,
        scheduledAt: '2026-12-25T10:00:00.000Z',
        scheduledOptions: { pathname: 'christmas-post', hidden: true, private: false },
        scheduleError: 'previous collision',
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-02T00:00:00.000Z',
      },
    ]);

    const insertCall = store.query.mock.calls.find(([sql]) =>
      String(sql).includes('INSERT INTO vanblog_drafts'),
    );
    expect(insertCall).toBeDefined();
    expect(String(insertCall![0])).toContain('scheduled_at, scheduled_options, schedule_error');
    expect(String(insertCall![0])).toContain('FROM unnest(');
    expect(insertCall![1]).toEqual([
      [14],
      ['Scheduled rebuild draft'],
      ['Body'],
      ['markdown'],
      ['Body'],
      [JSON.stringify(['sched'])],
      [null],
      ['Engineering'],
      [false],
      ['2026-12-25T10:00:00.000Z'],
      [JSON.stringify({ pathname: 'christmas-post', hidden: true, private: false })],
      ['previous collision'],
      ['2026-12-01T00:00:00.000Z'],
      ['2026-12-02T00:00:00.000Z'],
      [null],
      [null],
      [null],
    ]);
  });

  it('truncates vanblog_article_revisions on full backup restore cleanup', async () => {
    const store = {
      query: jest.fn().mockResolvedValue({ rows: [] }),
    };
    const service = new StructuredDataService(store as any);

    await service.clearStructuredDataForRestore([0]);

    const queries = store.query.mock.calls.map(([sql]) => String(sql));
    expect(queries).toContain('TRUNCATE TABLE vanblog_article_revisions CASCADE');
  });

  it('remaps and deletes article revision article_id references atomically during ID maintenance', async () => {
    const store = {
      query: jest.fn().mockResolvedValue({ rows: [] }),
    };
    const service = new StructuredDataService(store as any);

    await service.remapArticleRevisionIds(
      new Map([
        [1, 2],
        [2, 1],
        [3, 3],
      ]),
      [99, 99],
    );

    expect(store.query).toHaveBeenNthCalledWith(
      1,
      'DELETE FROM vanblog_article_revisions WHERE article_id = ANY($1::bigint[])',
      [[99]],
    );
    expect(store.query).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining('FROM unnest($1::bigint[], $2::bigint[])'),
      [
        [1, 2],
        [2, 1],
      ],
    );

    await service.deleteArticleRevisionsByArticleIds([50001, 50002]);
    expect(store.query).toHaveBeenNthCalledWith(
      3,
      'DELETE FROM vanblog_article_revisions WHERE article_id = ANY($1::bigint[])',
      [[50001, 50002]],
    );
  });

  it('creates vanblog_search_chunks and safely probes pgvector during ensureSchema', async () => {
    const store = {
      query: jest.fn(async (sql: string) => {
        if (String(sql).includes('CREATE EXTENSION IF NOT EXISTS vector')) {
          throw new Error('extension "vector" is not available');
        }
        return { rows: [] };
      }),
    };
    const service = new StructuredDataService(store as any);

    await expect(service.ensureSchema()).resolves.toBeUndefined();
    const queries = store.query.mock.calls.map(([sql]) => String(sql)).join('\n');
    expect(queries).toContain('CREATE TABLE IF NOT EXISTS vanblog_search_chunks');
    expect(queries).toContain('uq_vanblog_search_chunks_source');
    expect(queries).toContain('idx_vanblog_search_chunks_content_hash ON vanblog_search_chunks (content_hash)');
    expect(queries).toContain('idx_vanblog_search_chunks_vector ON vanblog_search_chunks USING GIN (search_vector)');
    expect(queries).toContain('idx_vanblog_search_chunks_title_trgm ON vanblog_search_chunks USING GIN (title gin_trgm_ops)');
    expect(queries).not.toContain('idx_vanblog_search_chunks_pending_embedding');
    expect(queries).toContain(
      'CREATE INDEX IF NOT EXISTS idx_vanblog_comment_likes_actor_comment ON vanblog_comment_likes (actor_hash, comment_id)',
    );
    expect(queries).toContain(
      'CREATE INDEX IF NOT EXISTS idx_vanblog_articles_viewer_rank ON vanblog_articles (deleted, viewer DESC, created_at DESC)',
    );
    expect(queries).toContain(
      'CREATE INDEX IF NOT EXISTS idx_vanblog_articles_visited_rank ON vanblog_articles (deleted, visited DESC, created_at DESC)',
    );
  });

  it('creates the partial pending-embedding index when pgvector is available', async () => {
    const store = {
      query: jest.fn(async (sql: string) => {
        if (String(sql).includes("SELECT 1 FROM pg_type WHERE typname = 'halfvec'")) {
          return { rows: [{ '?column?': 1 }] };
        }
        return { rows: [] };
      }),
    };
    const service = new StructuredDataService(store as any);

    await service.ensureSchema();

    const queries = store.query.mock.calls.map(([sql]) => String(sql)).join('\n');
    expect(queries).toContain(
      'CREATE INDEX IF NOT EXISTS idx_vanblog_search_chunks_content_hash ON vanblog_search_chunks (content_hash)',
    );
    expect(queries).toContain(
      'CREATE INDEX IF NOT EXISTS idx_vanblog_search_chunks_pending_embedding ON vanblog_search_chunks (visibility, source_updated_at DESC, id ASC) WHERE embedding IS NULL',
    );
  });

  it('persists and updates vanblog_tokens last_used_at in schema, upsert, and touch queries', async () => {
    const store = { query: jest.fn().mockResolvedValue({ rows: [] }) };
    const service = new StructuredDataService(store as any);

    await service.ensureSchema();
    const schemaSql = store.query.mock.calls.map(([sql]) => String(sql)).join('\n');
    expect(schemaSql).toContain('last_used_at TIMESTAMPTZ');
    expect(schemaSql).toContain(
      'ALTER TABLE vanblog_tokens ADD COLUMN IF NOT EXISTS last_used_at TIMESTAMPTZ',
    );

    store.query.mockClear();
    const lastUsedAt = new Date('2026-12-14T04:00:00.000Z');
    await service.upsertToken({
      token: 'sha256:abc',
      userId: 666666,
      name: 'mcp-bot',
      expiresIn: 3600,
      createdAt: '2026-12-01T00:00:00.000Z',
      disabled: false,
      scopes: ['content:read'],
      lastUsedAt,
    });
    expect(store.query).toHaveBeenCalledWith(
      expect.stringContaining('last_used_at = EXCLUDED.last_used_at'),
      [
        'sha256:abc',
        666666,
        'mcp-bot',
        3600,
        '2026-12-01T00:00:00.000Z',
        false,
        JSON.stringify(['content:read']),
        '2026-12-14T04:00:00.000Z',
        null,
      ],
    );

    store.query.mockClear();
    await service.updateTokenLastUsedAt('sha256:abc', lastUsedAt);
    expect(store.query).toHaveBeenCalledWith(
      'UPDATE vanblog_tokens SET last_used_at = $2 WHERE token = $1',
      ['sha256:abc', '2026-12-14T04:00:00.000Z'],
    );
  });

  it('excludes private articles and private categories in getRelatedPublicArticles SQL and preserves safeDecodePathnameSegment on facade', async () => {
    const store = { query: jest.fn().mockResolvedValue({ rows: [] }) };
    const service = new StructuredDataService(store as any);

    expect(typeof (service as any).safeDecodePathnameSegment).toBe('function');
    const decodeSpy = jest.spyOn(service as any, 'safeDecodePathnameSegment');
    await service.incrementArticleViewerByPathname('%E4%B8%AD%E6%96%87', false);
    expect(decodeSpy).toHaveBeenCalledWith('%E4%B8%AD%E6%96%87');

    store.query.mockClear();
    await service.getRelatedPublicArticles(12, 5);
    const [sql] = store.query.mock.calls[0];
    expect(sql).toContain('AND a.private_flag = FALSE');
    expect(sql).toContain('WHERE category.private_flag = TRUE');
    expect(sql).toMatch(/SELECT[\s\S]*\bcontent_format\b[\s\S]*FROM scored/);

    store.query.mockClear();
    await service.getTimelineArticlesGrouped(false);
    const [timelineSql] = store.query.mock.calls[0];
    expect(timelineSql).toContain('has_password');
    expect(timelineSql).toContain('category_private');
    expect(timelineSql).toContain('a.cover_image');
    expect(timelineSql).toContain('a.summary');
    expect(timelineSql).toContain(`''::text AS content`);
    expect(timelineSql).toContain('NULL::text AS password');
    expect(timelineSql).not.toMatch(/\ba\.content\b/);
    expect(timelineSql).not.toMatch(/,\s*a\.password\b/);

    store.query.mockClear();
    await service.getArticleById(12, { includeContent: false });
    await service.getArticleByPathname('hello', { includeContent: false });
    await service.getAdjacentArticle(
      { id: 12, createdAt: '2026-12-01T00:00:00.000Z' },
      'prev',
      false,
    );
    await service.getRecentVisitedArticles(5);
    await service.getTopViewerArticles(5);
    await service.getTopVisitedArticles(5);
    for (const [summarySql] of store.query.mock.calls) {
      expect(summarySql).toContain(`''::text AS content`);
      expect(summarySql).toContain('NULL::text AS password');
    }
  });

  it('records one-time backfill migrations in vanblog_schema_migrations and skips them on second init', async () => {
    const appliedMigrations = new Set<string>();
    const executedSql: string[] = [];

    const executeQuery = async (sql: string, params: any[] = []) => {
      const normalizedSql = String(sql);
      executedSql.push(normalizedSql);
      if (normalizedSql.includes('SELECT name FROM vanblog_schema_migrations WHERE name = $1')) {
        return { rows: appliedMigrations.has(params[0]) ? [{ name: params[0] }] : [] };
      }
      if (normalizedSql.includes('SELECT name FROM vanblog_schema_migrations')) {
        return { rows: Array.from(appliedMigrations).map((name) => ({ name })) };
      }
      if (normalizedSql.includes('INSERT INTO vanblog_schema_migrations')) {
        appliedMigrations.add(String(params[0]));
        return { rows: [] };
      }
      return { rows: [] };
    };

    const store = {
      query: jest.fn(executeQuery),
      withTransaction: jest.fn(async (callback: any) => await callback(executeQuery)),
    };
    const service = new StructuredDataService(store as any);

    await service.ensureSchema();
    expect(appliedMigrations.size).toBe(4);
    expect(executedSql.some((sql) => sql.includes('CREATE TABLE IF NOT EXISTS vanblog_schema_migrations'))).toBe(
      true,
    );
    expect(executedSql.some((sql) => sql.includes("ILIKE '%html-preview%'"))).toBe(true);
    expect(executedSql.some((sql) => sql.includes('UPDATE vanblog_articles'))).toBe(true);
    expect(executedSql.some((sql) => sql.includes('UPDATE vanblog_drafts'))).toBe(true);

    executedSql.length = 0;
    store.query.mockClear();
    store.withTransaction.mockClear();

    await service.ensureSchema();
    expect(store.withTransaction).not.toHaveBeenCalled();
    expect(executedSql.some((sql) => sql.includes("ILIKE '%html-preview%'"))).toBe(false);
    expect(executedSql.some((sql) => sql.includes('UPDATE vanblog_articles'))).toBe(false);
    expect(executedSql.some((sql) => sql.includes('UPDATE vanblog_drafts'))).toBe(false);
    expect(executedSql.some((sql) => sql.includes('INSERT INTO vanblog_schema_migrations'))).toBe(
      false,
    );
  });

  it('batches replaceArticles inside a single transaction and rolls back old rows on mid-way failure', async () => {
    const committedState = {
      articles: [{ id: 1, title: 'Existing Article' }],
      articleTags: [{ articleId: 1, tagName: 'legacy' }],
      tags: [{ name: 'legacy', count: 1 }],
    };
    let txEvents: string[] = [];
    let failOnTagInsert = false;

    const createTransactionalStore = () => ({
      query: jest.fn(async () => {
        throw new Error('replaceArticles must not issue out-of-transaction queries');
      }),
      withTransaction: jest.fn(async (callback: any) => {
        txEvents.push('BEGIN');
        const workingState = {
          articles: [...committedState.articles],
          articleTags: [...committedState.articleTags],
          tags: [...committedState.tags],
        };
        const txQuery = jest.fn(async (sql: string, params: any[] = []) => {
          const text = String(sql);
          if (text.includes('TRUNCATE TABLE vanblog_article_tags')) {
            workingState.articleTags = [];
          } else if (text.includes('TRUNCATE TABLE vanblog_articles')) {
            workingState.articles = [];
          } else if (text.includes('INSERT INTO vanblog_articles')) {
            const ids: number[] = params[0];
            const titles: string[] = params[1];
            for (let index = 0; index < ids.length; index += 1) {
              workingState.articles.push({ id: ids[index], title: titles[index] });
            }
          } else if (text.includes('INSERT INTO vanblog_article_tags')) {
            if (failOnTagInsert) {
              throw new Error('simulated mid-refresh failure');
            }
            const articleIds: number[] = params[0];
            const tagNames: string[] = params[1];
            for (let index = 0; index < articleIds.length; index += 1) {
              workingState.articleTags.push({
                articleId: articleIds[index],
                tagName: tagNames[index],
              });
            }
          } else if (text.includes('TRUNCATE TABLE vanblog_tags')) {
            workingState.tags = [];
          } else if (text.includes('INSERT INTO vanblog_tags')) {
            const counts = new Map<string, number>();
            for (const pair of workingState.articleTags) {
              counts.set(pair.tagName, (counts.get(pair.tagName) || 0) + 1);
            }
            workingState.tags = Array.from(counts.entries()).map(([name, count]) => ({
              name,
              count,
            }));
          }
          return { rows: [] };
        });

        try {
          const result = await callback(txQuery);
          committedState.articles = workingState.articles;
          committedState.articleTags = workingState.articleTags;
          committedState.tags = workingState.tags;
          txEvents.push('COMMIT');
          return result;
        } catch (error) {
          txEvents.push('ROLLBACK');
          throw error;
        }
      }),
    });

    const store = createTransactionalStore();
    const service = new StructuredDataService(store as any);

    failOnTagInsert = true;
    await expect(
      (service as any).replaceArticles([
        { id: 10, title: 'New Post 1', categories: ['Tech'], tags: ['node'] },
        { id: 11, title: 'New Post 2', categories: ['Tech', 'DB'], tags: ['pg'] },
      ]),
    ).rejects.toThrow('simulated mid-refresh failure');

    expect(txEvents).toEqual(['BEGIN', 'ROLLBACK']);
    expect(committedState.articles).toEqual([{ id: 1, title: 'Existing Article' }]);
    expect(committedState.articleTags).toEqual([{ articleId: 1, tagName: 'legacy' }]);
    expect(committedState.tags).toEqual([{ name: 'legacy', count: 1 }]);
    expect(store.query).not.toHaveBeenCalled();

    txEvents = [];
    failOnTagInsert = false;
    await (service as any).replaceArticles([
      { id: 10, title: 'New Post 1', categories: ['Tech'], tags: ['node', 'ts'] },
      { id: 11, title: 'New Post 2', categories: ['Tech', 'DB'], tags: ['pg'] },
    ]);

    expect(txEvents).toEqual(['BEGIN', 'COMMIT']);
    expect(committedState.articles).toEqual([
      { id: 10, title: 'New Post 1' },
      { id: 11, title: 'New Post 2' },
    ]);
    expect(committedState.articleTags).toHaveLength(3);
    expect(committedState.tags).toEqual([
      { name: 'node', count: 1 },
      { name: 'ts', count: 1 },
      { name: 'pg', count: 1 },
    ]);
  });

  describe('onModuleInit cold-start replay guard', () => {
    let savedForceReplayEnv: string | undefined;

    beforeEach(() => {
      savedForceReplayEnv = process.env[FORCE_STRUCTURED_REPLAY_ENV];
      delete process.env[FORCE_STRUCTURED_REPLAY_ENV];
    });

    afterEach(() => {
      if (savedForceReplayEnv === undefined) {
        delete process.env[FORCE_STRUCTURED_REPLAY_ENV];
      } else {
        process.env[FORCE_STRUCTURED_REPLAY_ENV] = savedForceReplayEnv;
      }
    });

    const createMigrationStore = (initialMigrations: string[] = []) => {
      const appliedMigrations = new Set<string>(initialMigrations);
      const executeQuery = async (sql: string, params: any[] = []): Promise<{ rows: any[] }> => {
        const normalizedSql = String(sql);
        if (normalizedSql.includes('SELECT name FROM vanblog_schema_migrations WHERE name = $1')) {
          return { rows: appliedMigrations.has(params[0]) ? [{ name: params[0] }] : [] };
        }
        if (normalizedSql.includes('SELECT name FROM vanblog_schema_migrations')) {
          return { rows: Array.from(appliedMigrations).map((name) => ({ name })) };
        }
        if (normalizedSql.includes('INSERT INTO vanblog_schema_migrations')) {
          appliedMigrations.add(String(params[0]));
          return { rows: [] };
        }
        return { rows: [] };
      };
      return {
        appliedMigrations,
        store: {
          query: jest.fn(executeQuery),
          withTransaction: jest.fn(async (callback: any) => await callback(executeQuery)),
          getAll: jest.fn().mockResolvedValue([]),
        },
      };
    };

    it('replays once on cold start, adds FKs after replay, records cold-init migration, and skips replay on subsequent restarts', async () => {
      const { store, appliedMigrations } = createMigrationStore();
      const firstBoot = new StructuredDataService(store as any);
      const callOrder: string[] = [];
      const firstReplaySpy = jest
        .spyOn(firstBoot, 'refreshAllFromRecordStore')
        .mockImplementation(async () => {
          callOrder.push('replay');
        });
      const firstFkSpy = jest
        .spyOn(firstBoot, 'ensureForeignKeys')
        .mockImplementation(async () => {
          callOrder.push('fk');
        });

      await firstBoot.onModuleInit();

      expect(firstReplaySpy).toHaveBeenCalledTimes(1);
      expect(firstReplaySpy).toHaveBeenCalledWith('startup');
      expect(firstFkSpy).toHaveBeenCalledTimes(1);
      expect(callOrder).toEqual(['replay', 'fk']);
      expect(appliedMigrations.has(STRUCTURED_DATA_COLD_INIT_MIGRATION)).toBe(true);
      expect(firstBoot.isInitialized()).toBe(true);

      const secondBoot = new StructuredDataService(store as any);
      const secondReplaySpy = jest
        .spyOn(secondBoot, 'refreshAllFromRecordStore')
        .mockResolvedValue(undefined);

      await secondBoot.onModuleInit();

      expect(secondReplaySpy).not.toHaveBeenCalled();
      expect(secondBoot.isInitialized()).toBe(true);
    });

    it('forces replay on startup when VANBLOG_FORCE_STRUCTURED_REPLAY=true even after cold init completed', async () => {
      const { store, appliedMigrations } = createMigrationStore([
        STRUCTURED_DATA_COLD_INIT_MIGRATION,
      ]);
      process.env[FORCE_STRUCTURED_REPLAY_ENV] = 'true';

      const service = new StructuredDataService(store as any);
      const replaySpy = jest
        .spyOn(service, 'refreshAllFromRecordStore')
        .mockResolvedValue(undefined);

      await service.onModuleInit();

      expect(replaySpy).toHaveBeenCalledTimes(1);
      expect(replaySpy).toHaveBeenCalledWith('startup');
      expect(appliedMigrations.has(STRUCTURED_DATA_COLD_INIT_MIGRATION)).toBe(true);
      expect(service.isInitialized()).toBe(true);
    });

    it('does not record the cold-init marker if startup replay fails', async () => {
      const { store, appliedMigrations } = createMigrationStore();
      const service = new StructuredDataService(store as any);
      jest
        .spyOn(service, 'refreshAllFromRecordStore')
        .mockRejectedValueOnce(new Error('replay failed'));

      await expect(service.onModuleInit()).rejects.toThrow('replay failed');

      expect(appliedMigrations.has(STRUCTURED_DATA_COLD_INIT_MIGRATION)).toBe(false);
      expect(service.isInitialized()).toBe(false);
    });

    it('serializes cold-init check, replay, FK creation, and migration mark inside one advisory lock', async () => {
      const events: string[] = [];
      const { store } = createMigrationStore();
      (store as any).withAdvisoryLock = jest.fn(async (_k1: number, _k2: number, fn: any) => {
        events.push('lock:acquire');
        try {
          return await fn((sql: string, params?: any[]) => store.query(sql, params));
        } finally {
          events.push('lock:release');
        }
      });

      const service = new StructuredDataService(store as any);
      jest.spyOn(service, 'ensureSchema').mockImplementation(async () => {
        events.push('ensureSchema');
      });
      jest.spyOn(service, 'refreshAllFromRecordStore').mockImplementation(async () => {
        events.push('replay');
      });
      jest.spyOn(service, 'ensureForeignKeys').mockImplementation(async () => {
        events.push('ensureForeignKeys');
      });
      const origQuery = store.query.getMockImplementation()!;
      store.query.mockImplementation(async (sql: string, params?: any[]) => {
        if (String(sql).includes('SELECT name FROM vanblog_schema_migrations WHERE name = $1')) {
          events.push('checkMigration');
        }
        if (String(sql).includes('INSERT INTO vanblog_schema_migrations')) {
          events.push(`mark:${params?.[0]}`);
        }
        return await origQuery(sql, params);
      });

      await service.onModuleInit();

      expect((store as any).withAdvisoryLock).toHaveBeenCalledTimes(1);
      expect((store as any).withAdvisoryLock).toHaveBeenCalledWith(12686, 4, expect.any(Function));
      expect(events).toEqual([
        'lock:acquire',
        'ensureSchema',
        'checkMigration',
        'replay',
        'ensureForeignKeys',
        `mark:${STRUCTURED_DATA_COLD_INIT_MIGRATION}`,
        `mark:${HIGH_FREQ_DUAL_WRITE_RETIRED_MIGRATION}`,
        'lock:release',
      ]);
    });

    it('never overwrites retired high-frequency structured tables on VANBLOG_FORCE_STRUCTURED_REPLAY=true', async () => {
      const { store, appliedMigrations } = createMigrationStore([
        STRUCTURED_DATA_COLD_INIT_MIGRATION,
        HIGH_FREQ_DUAL_WRITE_RETIRED_MIGRATION,
      ]);
      process.env[FORCE_STRUCTURED_REPLAY_ENV] = 'true';

      const service = new StructuredDataService(store as any);
      jest.spyOn(service, 'ensureSchema').mockResolvedValue(undefined);
      const articlesSpy = jest.spyOn(service, 'refreshArticlesFromRecordStore');
      const visitsSpy = jest.spyOn(service, 'refreshVisitsFromRecordStore');
      const viewersSpy = jest.spyOn(service, 'refreshViewersFromRecordStore');
      const commentsSpy = jest.spyOn(service, 'refreshCommentsFromRecordStore');
      const commentLikesSpy = jest.spyOn(service, 'refreshCommentLikesFromRecordStore');
      const settingsSpy = jest
        .spyOn(service, 'refreshSettingsFromRecordStore')
        .mockResolvedValue(undefined);

      await service.onModuleInit();

      expect(settingsSpy).toHaveBeenCalledTimes(1);
      expect(articlesSpy).not.toHaveBeenCalled();
      expect(visitsSpy).not.toHaveBeenCalled();
      expect(viewersSpy).not.toHaveBeenCalled();
      expect(commentsSpy).not.toHaveBeenCalled();
      expect(commentLikesSpy).not.toHaveBeenCalled();
      const fetchedCollections = store.getAll.mock.calls.map(([name]) => name);
      expect(fetchedCollections).not.toContain('articles');
      expect(fetchedCollections).not.toContain('visits');
      expect(fetchedCollections).not.toContain('viewers');
      expect(fetchedCollections).not.toContain('comments');
      expect(fetchedCollections).not.toContain('comment_likes');
      expect(appliedMigrations.has(HIGH_FREQ_DUAL_WRITE_RETIRED_MIGRATION)).toBe(true);
    });

    it('skips retired high-frequency collections in refreshCollectionsFromRecordStore and protects non-empty tables on cold start', async () => {
      const { store } = createMigrationStore();
      store.query.mockImplementation(async (sql: string, params: any[] = []) => {
        const normalizedSql = String(sql);
        if (normalizedSql.includes('SELECT 1 FROM vanblog_articles LIMIT 1')) {
          return { rows: [{ '?column?': 1 }] };
        }
        if (normalizedSql.includes('SELECT name FROM vanblog_schema_migrations')) {
          return { rows: [] };
        }
        return { rows: [] };
      });
      const service = new StructuredDataService(store as any);
      jest.spyOn(service, 'ensureSchema').mockResolvedValue(undefined);
      const articlesSpy = jest
        .spyOn(service, 'refreshArticlesFromRecordStore')
        .mockResolvedValue(undefined);
      const visitsSpy = jest
        .spyOn(service, 'refreshVisitsFromRecordStore')
        .mockResolvedValue(undefined);
      const draftsSpy = jest
        .spyOn(service, 'refreshDraftsFromRecordStore')
        .mockResolvedValue(undefined);

      await service.refreshAllFromRecordStore('startup');
      // Non-empty vanblog_articles is protected while empty vanblog_visits can backfill once.
      expect(articlesSpy).not.toHaveBeenCalled();
      expect(visitsSpy).toHaveBeenCalledTimes(1);

      articlesSpy.mockClear();
      visitsSpy.mockClear();
      draftsSpy.mockClear();

      await service.refreshCollectionsFromRecordStore(
        [...RETIRED_RECORD_STORE_COLLECTIONS, 'drafts'],
        'backup-import',
      );
      expect(articlesSpy).not.toHaveBeenCalled();
      expect(visitsSpy).not.toHaveBeenCalled();
      expect(draftsSpy).toHaveBeenCalledTimes(1);
    });
  });

  it('exports comments and comment likes directly from structured tables for backup', async () => {
    const store = {
      query: jest
        .fn()
        .mockResolvedValueOnce({
          rows: [
            {
              id: '5',
              target_type: 'post',
              target_id: '12',
              parent_id: null,
              root_id: null,
              reply_to_nick: null,
              nick: 'Alice',
              mail: 'alice@example.com',
              link: '',
              content: 'Structured comment',
              status: 'approved',
              is_admin: false,
              pinned: false,
              likes: 1,
              ip: '127.0.0.1',
              ua: 'UA',
              location: '',
              browser: '',
              os: '',
              images: [],
              created_at: '2026-12-25T00:00:00.000Z',
              updated_at: '2026-12-25T00:00:00.000Z',
              source_record_id: 'rec-5',
            },
          ],
        })
        .mockResolvedValueOnce({
          rows: [
            {
              comment_id: '5',
              actor_hash: 'a'.repeat(64),
              created_at: '2026-12-25T00:01:00.000Z',
              source_record_id: `5:${'a'.repeat(64)}`,
            },
          ],
        }),
    };
    const service = new StructuredDataService(store as any);

    const exported = await service.exportAllCommentsForBackup();

    expect(exported.comments).toEqual([
      expect.objectContaining({
        id: 5,
        targetType: 'post',
        targetId: '12',
        content: 'Structured comment',
        status: 'approved',
      }),
    ]);
    expect(exported.commentLikes).toEqual([
      expect.objectContaining({
        commentId: 5,
        actorHash: 'a'.repeat(64),
      }),
    ]);
  });

  it('reorders articles atomically in structured storage while moving tags and running FK hooks inside the same transaction', async () => {
    const txQueries: Array<{ sql: string; params: any[] }> = [];
    const txQuery = jest.fn(async (sql: string, params: any[] = []) => {
      txQueries.push({ sql: String(sql), params });
      if (String(sql).includes('FROM vanblog_articles') && String(sql).includes('WHERE deleted = FALSE')) {
        return {
          rows: [
            { id: '10', title: 'First', content: 'See /post/20', content_format: 'markdown', pathname: '' },
            { id: '20', title: 'Second', content: 'Plain', content_format: 'markdown', pathname: 'second' },
          ],
        };
      }
      if (String(sql).includes('WHERE deleted = TRUE AND id <= $1')) {
        return { rows: [{ id: '1' }] };
      }
      if (String(sql).includes('FROM vanblog_article_tags')) {
        return { rows: [{ article_id: '10', tag_name: 'ts' }] };
      }
      if (String(sql).includes('SELECT MAX(id)::text AS max_id FROM vanblog_articles')) {
        return { rows: [{ max_id: '20' }] };
      }
      return { rows: [] };
    });
    const store = {
      query: jest.fn().mockResolvedValue({ rows: [] }),
      withTransaction: jest.fn(async (callback: any) => await callback(txQuery)),
    };
    const service = new StructuredDataService(store as any);
    const deleteArticleIds = jest.fn().mockResolvedValue(undefined);
    const remapArticleIds = jest.fn().mockResolvedValue(undefined);

    const result = await service.reorderArticlesStructured({
      deleteArticleIds,
      remapArticleIds,
    });

    expect(result.totalArticles).toBe(2);
    expect(result.updatedReferences).toBe(1);
    expect(result.customPathArticles).toBe(1);
    expect(result.deletedArticleIds).toEqual([1]);
    expect(result.idMapping).toEqual(
      new Map([
        [10, 1],
        [20, 2],
      ]),
    );
    expect(deleteArticleIds).toHaveBeenCalledWith([1], txQuery);
    expect(remapArticleIds).toHaveBeenCalledWith(result.idMapping, [], txQuery);
    expect(txQueries.some((q) => q.sql.includes('DELETE FROM vanblog_article_tags'))).toBe(true);
    expect(txQueries.some((q) => q.sql.includes('INSERT INTO vanblog_article_tags'))).toBe(true);
    expect(txQueries.some((q) => q.sql.includes('UPDATE vanblog_articles SET id = $2'))).toBe(true);
    expect(store.query).toHaveBeenCalledWith(
      expect.stringContaining('SELECT setval'),
      ['vanblog_articles_id_seq', 'vanblog_articles_id_seq', 2, 1],
    );
  });

  it('enforces atomic expectedUpdatedAt checks inside transactions for upsertArticle and upsertDraft', async () => {
    const serverTs = '2026-12-28T12:00:00.000Z';
    const txQuery = jest.fn(async (sql: string) => {
      if (sql.includes('UPDATE vanblog_articles')) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes('SELECT updated_at FROM vanblog_articles')) {
        return { rows: [{ updated_at: serverTs }] };
      }
      if (sql.includes('UPDATE vanblog_drafts')) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes('SELECT updated_at FROM vanblog_drafts')) {
        return { rows: [{ updated_at: serverTs }] };
      }
      return { rows: [], rowCount: 0 };
    });
    const store = {
      query: jest.fn().mockResolvedValue({ rows: [] }),
      withTransaction: jest.fn(async (cb: any) => await cb(txQuery)),
    };
    const service = new StructuredDataService(store as any);

    await expect(
      service.upsertArticle(
        { id: 7, title: 'stale', createdAt: serverTs, updatedAt: new Date().toISOString() },
        { expectedUpdatedAt: '2026-12-28T10:00:00.000Z' },
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(txQuery.mock.calls.some(([sql]) => String(sql).includes("date_trunc('milliseconds', updated_at)"))).toBe(true);

    await expect(
      service.upsertDraft(
        { id: 9, title: 'stale draft', createdAt: serverTs, updatedAt: new Date().toISOString() },
        { expectedUpdatedAt: '2026-12-28T10:00:00.000Z' },
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});
