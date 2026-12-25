import { StructuredDataSearchChunksRepository } from './structured-data.search-chunks';

describe('StructuredDataSearchChunksRepository', () => {
  it('reuses existing content_hash embeddings across chunk replacements and skips embedding columns when pgvector is absent', async () => {
    const store = {
      query: jest
        .fn()
        // isPgvectorAvailable() -> true
        .mockResolvedValueOnce({ rows: [{ '?column?': 1 }] })
        // existing preservedVectors SELECT
        .mockResolvedValueOnce({
          rows: [{ content_hash: 'hash-1', embedding_text: '[0.1,0.2]' }],
        })
        // DELETE + INSERT
        .mockResolvedValue({ rows: [] }),
    };

    const repo = new StructuredDataSearchChunksRepository(store as any);
    await repo.replaceSourceChunks('public', 'article', '12', [
      {
        visibility: 'public',
        sourceType: 'article',
        sourceId: '12',
        chunkIndex: 0,
        pathname: 'hello',
        title: 'Hello World',
        heading: 'Intro',
        headingAnchor: 'Intro',
        category: 'Tech',
        categories: ['Tech'],
        tags: ['pg'],
        author: 'admin',
        contentPlain: 'Intro body',
        tokenizedTitle: 'hello world',
        tokenizedMeta: 'tech pg admin',
        tokenizedHeading: 'intro',
        tokenizedContent: 'intro body',
        contentHash: 'hash-1',
        sourceCreatedAt: new Date('2026-01-01T00:00:00.000Z'),
        sourceUpdatedAt: new Date('2026-01-02T00:00:00.000Z'),
      },
    ]);

    const insertCall = store.query.mock.calls.find(([sql]) =>
      String(sql).includes('INSERT INTO vanblog_search_chunks'),
    );
    expect(insertCall).toBeDefined();
    expect(String(insertCall![0])).toContain('$18::halfvec');
    expect(insertCall![1]).toContain('[0.1,0.2]');

    // When pgvector is absent, inserts omit the embedding column completely.
    const noVecStore = {
      query: jest.fn().mockResolvedValue({ rows: [] }),
    };
    const noVecRepo = new StructuredDataSearchChunksRepository(noVecStore as any);
    await noVecRepo.replaceSourceChunks('admin', 'draft', '5', [
      {
        visibility: 'admin',
        sourceType: 'draft',
        sourceId: '5',
        chunkIndex: 0,
        pathname: null,
        title: 'Draft Title',
        heading: null,
        headingAnchor: null,
        category: null,
        categories: [],
        tags: [],
        author: null,
        contentPlain: 'Draft body',
        tokenizedTitle: 'draft title',
        tokenizedMeta: '',
        tokenizedHeading: '',
        tokenizedContent: 'draft body',
        contentHash: 'hash-2',
        sourceCreatedAt: new Date('2026-01-01T00:00:00.000Z'),
        sourceUpdatedAt: new Date('2026-01-02T00:00:00.000Z'),
      },
    ]);
    const noVecInsert = noVecStore.query.mock.calls.find(([sql]) =>
      String(sql).includes('INSERT INTO vanblog_search_chunks'),
    );
    expect(String(noVecInsert![0])).not.toContain('halfvec');
  });

  it('builds single-CTE RRF query enforcing public visibility filters, LIKE escaping, and partial HNSW index compatibility', async () => {
    const store = {
      query: jest
        .fn()
        // isPgvectorAvailable() -> true
        .mockResolvedValueOnce({ rows: [{ '?column?': 1 }] })
        .mockResolvedValueOnce({ rows: [] }),
    };
    const repo = new StructuredDataSearchChunksRepository(store as any);

    await repo.searchHybridChunks({
      visibility: 'public',
      rawQuery: '100%_test\\',
      tsQueryInput: '100 test',
      queryVector: [0.1, 0.2, 0.3],
      embeddingProfile: 'https://api.example.com/v1|BAAI/bge-m3|1024',
      limit: 15,
      minSemanticSimilarity: 0.3,
    });

    const [sql, params] = store.query.mock.calls[1];
    expect(sql).toContain('c.visibility = $1');
    expect(sql).toContain('a.deleted = FALSE');
    expect(sql).toContain('a.hidden = FALSE');
    expect(sql).toContain('a.private_flag = FALSE');
    expect(sql).toContain("NULLIF(BTRIM(COALESCE(a.password, '')), '') IS NULL");
    expect(sql).toContain('cat.private_flag = TRUE');
    expect(sql).toContain('vanblog_moments');
    expect(sql).not.toContain('a.id::text = c.source_id');
    expect(sql).not.toContain('m.id::text = c.source_id');
    expect(sql).toContain("c.source_id ~ '^[0-9]{1,18}$'");
    expect(sql).toContain('UNION ALL');
    expect(sql).toContain('0.2::double precision AS branch_score');
    expect(sql).toContain("ESCAPE '\\'");
    expect(sql).toContain('FULL OUTER JOIN sem_ranked');
    expect(sql).toContain('sc.vec_distance <=');
    expect(sql).toContain('DISTINCT ON (c.source_type, c.source_id)');
    expect(params[0]).toBe('public');
    expect(params).toContain('100\\%\\_test\\\\');
    expect(params).toContain('[0.1,0.2,0.3]');
    expect(params).toContain('https://api.example.com/v1|BAAI/bge-m3|1024');
    expect(params).toContain(0.7);
  });

  it('skips invalid or zero-magnitude vectors instead of throwing on SQL cast', async () => {
    const store = {
      query: jest.fn().mockResolvedValueOnce({ rows: [] }),
    };
    const repo = new StructuredDataSearchChunksRepository(store as any);

    await repo.searchHybridChunks({
      visibility: 'admin',
      rawQuery: 'deploy',
      tsQueryInput: 'deploy',
      queryVector: [0, 0, 0],
      limit: 10,
    });

    const [sql] = store.query.mock.calls[0];
    expect(sql).toContain('SELECT NULL::bigint AS chunk_id, 0::double precision AS sem_score');
  });

  it('gracefully runs keyword-only CTE when queryVector is null or pgvector is unavailable', async () => {
    const store = {
      query: jest.fn().mockResolvedValue({ rows: [] }),
    };
    const repo = new StructuredDataSearchChunksRepository(store as any);

    await repo.searchHybridChunks({
      visibility: 'admin',
      rawQuery: 'deploy',
      tsQueryInput: 'deploy',
      queryVector: [0.1, 0.2],
      sourceTypes: ['article', 'document'],
      limit: 10,
    });

    const [sql, params] = store.query.mock.calls[1];
    expect(sql).toContain('SELECT NULL::bigint AS chunk_id, 0::double precision AS sem_score');
    expect(sql).toContain('c.source_type = ANY(');
    expect(sql).not.toContain('a.private_flag = FALSE');
    expect(sql).not.toContain('d.id::text = c.source_id');
    expect(sql).toContain('d.id = (CASE WHEN c.source_id ~');
    expect(params).toContainEqual(['article', 'document']);
  });

  it('finds semantically related public articles via HNSW branch queries while excluding private/hidden rows', async () => {
    const store = {
      query: jest
        .fn()
        // isPgvectorAvailable() -> true
        .mockResolvedValueOnce({ rows: [{ '?column?': 1 }] })
        // source article chunk embeddings
        .mockResolvedValueOnce({
          rows: [
            { embedding_text: '[0.1,0.2,0.3]', embedding_profile: 'https://api.example.com/v1|BAAI/bge-m3|1024' },
            { embedding_text: '[0.4,0.5,0.6]', embedding_profile: 'https://api.example.com/v1|BAAI/bge-m3|1024' },
          ],
        })
        // HNSW branch query (pass 1)
        .mockResolvedValueOnce({
          rows: [
            {
              article_id: '42',
              similarity: '0.87',
              source_created_at: new Date('2026-12-01T00:00:00.000Z'),
            },
          ],
        })
        // Expanded fallback pass (pass 2, triggered because pass 1 returned 1 < limit 5)
        .mockResolvedValueOnce({ rows: [] }),
    };
    const repo = new StructuredDataSearchChunksRepository(store as any);

    const hits = await repo.findRelatedPublicArticleIdsByVector(12, {
      limit: 5,
      embeddingProfile: 'https://api.example.com/v1|BAAI/bge-m3|1024',
    });

    expect(hits).toEqual([
      {
        articleId: 42,
        similarity: 0.87,
        sourceCreatedAt: new Date('2026-12-01T00:00:00.000Z'),
      },
    ]);

    const [sourceSql, sourceParams] = store.query.mock.calls[1];
    expect(sourceSql).toContain(`visibility = 'public'`);
    expect(sourceSql).toContain(`source_type = 'article'`);
    expect(sourceParams).toEqual(['12', 4, 'https://api.example.com/v1|BAAI/bge-m3|1024']);

    const [vectorSql, vectorParams] = store.query.mock.calls[2];
    expect(vectorSql).toContain('vec_branch_0 AS MATERIALIZED');
    expect(vectorSql).toContain('vec_branch_1 AS MATERIALIZED');
    expect(vectorSql).toContain(`AND c.source_type = 'article'\n                AND c.source_id <> $1`);
    expect(vectorSql).toContain('a.deleted = FALSE');
    expect(vectorSql).toContain('a.hidden = FALSE');
    expect(vectorSql).toContain('a.private_flag = FALSE');
    expect(vectorSql).toContain("NULLIF(BTRIM(COALESCE(a.password, '')), '') IS NULL");
    expect(vectorSql).toContain('cat.private_flag = TRUE');
    expect(vectorParams).toContain('[0.1,0.2,0.3]');
    expect(vectorParams).toContain('[0.4,0.5,0.6]');
  });

  it('recovers via expanded non-truncated pass when primary HNSW scan is saturated by self chunks', async () => {
    const store = {
      query: jest
        .fn()
        .mockResolvedValueOnce({ rows: [{ '?column?': 1 }] })
        .mockResolvedValueOnce({
          rows: [{ embedding_text: '[0.1,0.2,0.3]', embedding_profile: null }],
        })
        // Pass 1 (HNSW): returns empty due to self-chunk ef_search exhaustion
        .mockResolvedValueOnce({ rows: [] })
        // Pass 2 (expanded bypassHnswTruncation): finds external article 99
        .mockResolvedValueOnce({
          rows: [
            {
              article_id: '99',
              similarity: '0.995',
              source_created_at: new Date('2026-12-02T00:00:00.000Z'),
            },
          ],
        }),
    };
    const repo = new StructuredDataSearchChunksRepository(store as any);

    const hits = await repo.findRelatedPublicArticleIdsByVector(12, { limit: 3 });

    expect(hits).toEqual([
      {
        articleId: 99,
        similarity: 0.995,
        sourceCreatedAt: new Date('2026-12-02T00:00:00.000Z'),
      },
    ]);
    expect(store.query).toHaveBeenCalledTimes(4);
    const [primarySql, primaryParams] = store.query.mock.calls[2];
    expect(primarySql).toContain('AND c.source_id <> $1');
    expect(primarySql).not.toContain('::halfvec) + 0.0');
    expect(primaryParams[2]).toBe(24);

    const [fallbackSql, fallbackParams] = store.query.mock.calls[3];
    expect(fallbackSql).toContain('::halfvec) + 0.0 ASC');
    expect(fallbackParams[2]).toBe(160);
  });

  it('preserves primary semantic hits when the expanded fallback query fails or times out', async () => {
    const store = {
      query: jest
        .fn()
        .mockResolvedValueOnce({ rows: [{ '?column?': 1 }] })
        .mockResolvedValueOnce({
          rows: [{ embedding_text: '[0.1,0.2,0.3]', embedding_profile: null }],
        })
        // Pass 1 returns fewer than limit (1 < 5)
        .mockResolvedValueOnce({
          rows: [
            {
              article_id: '42',
              similarity: '0.88',
              source_created_at: new Date('2026-12-01T00:00:00.000Z'),
            },
          ],
        })
        // Pass 2 fails (e.g. statement_timeout 57014)
        .mockRejectedValueOnce(new Error('canceling statement due to statement timeout')),
    };
    const repo = new StructuredDataSearchChunksRepository(store as any);

    const hits = await repo.findRelatedPublicArticleIdsByVector(12, { limit: 5 });

    expect(hits).toEqual([
      {
        articleId: 42,
        similarity: 0.88,
        sourceCreatedAt: new Date('2026-12-01T00:00:00.000Z'),
      },
    ]);
  });
});
