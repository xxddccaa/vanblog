import { Client } from 'pg';
import { randomUUID } from 'node:crypto';
import { StructuredDataService } from './structured-data.service';

const databaseUrl = process.env.VANBLOG_TEST_DATABASE_URL;
const describeWithPostgres = databaseUrl ? describe : describe.skip;

const EXPECTED_CORE_TABLES = [
  'vanblog_schema_migrations',
  'vanblog_articles',
  'vanblog_article_tags',
  'vanblog_article_revisions',
  'vanblog_drafts',
  'vanblog_categories',
  'vanblog_tags',
  'vanblog_moments',
  'vanblog_documents',
  'vanblog_mindmaps',
  'vanblog_custom_pages',
  'vanblog_nav_categories',
  'vanblog_nav_tools',
  'vanblog_icons',
  'vanblog_statics',
  'vanblog_users',
  'vanblog_settings',
  'vanblog_meta',
  'vanblog_viewers',
  'vanblog_visits',
  'vanblog_pipelines',
  'vanblog_tokens',
  'vanblog_comments',
  'vanblog_comment_likes',
  'vanblog_series',
  'vanblog_series_items',
  'vanblog_article_reactions',
  'vanblog_search_chunks',
];

describeWithPostgres('StructuredDataService PostgreSQL schema and multi-domain CRUD safety net', () => {
  let client: Client;
  let service: StructuredDataService;
  let schema: string | null = null;
  let hasVectorExtension = false;

  beforeAll(async () => {
    client = new Client({ connectionString: databaseUrl });
    await client.connect();
    // Keep database-wide extensions in public so dropping the throwaway schema never removes them.
    await client.query('CREATE EXTENSION IF NOT EXISTS pg_trgm SCHEMA public');
    const extCheck = await client.query(
      `SELECT 1 FROM pg_available_extensions WHERE name = 'vector'`,
    );
    hasVectorExtension = extCheck.rows.length > 0;
    if (hasVectorExtension) {
      await client.query('CREATE EXTENSION IF NOT EXISTS vector SCHEMA public');
    }
    schema = `vanblog_schema_${randomUUID().replace(/-/g, '')}`;
    await client.query(`CREATE SCHEMA ${schema}`);
    await client.query(`SET search_path TO ${schema}, public`);
    const store = {
      query: async (sql: string, params: any[] = []) => await client.query(sql, params),
      withAdvisoryLock: async (_k1: number, _k2: number, cb: (q?: any) => Promise<any>) =>
        await cb(async (sql: string, params: any[] = []) => await client.query(sql, params)),
      withTransaction: async (cb: (q: any) => Promise<any>) => {
        await client.query('BEGIN');
        try {
          const result = await cb(
            async (sql: string, params: any[] = []) => await client.query(sql, params),
          );
          await client.query('COMMIT');
          return result;
        } catch (error) {
          await client.query('ROLLBACK');
          throw error;
        }
      },
    };
    service = new StructuredDataService(store as any);
    await service.ensureSchema();
  }, 120000);

  afterAll(async () => {
    if (!client) {
      return;
    }
    try {
      if (schema) {
        await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      }
    } finally {
      await client.end().catch(() => {});
    }
  });

  it('runs ensureSchema idempotently and provisions all 28 structured tables', async () => {
    await service.ensureSchema();
    await service.ensureSchema();

    const result = await client.query(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = $1`,
      [schema],
    );
    const existingTables = new Set(result.rows.map((row: any) => row.table_name));
    for (const table of EXPECTED_CORE_TABLES) {
      expect(existingTables.has(table)).toBe(true);
    }
  });

  it('persists and reads settings, users, tokens, meta, categories, drafts, moments, documents, and pipelines cleanly', async () => {
    await service.upsertSetting('aiTagging', {
      enabled: true,
      baseUrl: 'https://api.example.com/v1',
      model: 'gpt-test',
    });
    const savedSetting = await service.getSetting('aiTagging');
    expect(savedSetting?.value).toEqual(
      expect.objectContaining({ enabled: true, model: 'gpt-test' }),
    );

    await service.upsertUser({
      id: 1,
      name: 'admin',
      password: 'hashed-password',
      type: 'admin',
      permissions: ['all'],
    });
    const savedUser = await service.getUserByName('admin');
    expect(savedUser?.id).toBe(1);
    expect(savedUser?.name).toBe('admin');

    await service.upsertToken({
      _id: 'tok-1',
      token: 'sha256-digest-1',
      userId: 1,
      name: 'ci-token',
      disabled: false,
      scopes: ['content:read'],
    });
    const savedToken = await service.getTokenByToken('sha256-digest-1');
    expect(savedToken?.name).toBe('ci-token');
    expect(savedToken?.scopes).toEqual(['content:read']);

    await service.upsertMeta({
      siteInfo: { siteName: 'PG Safety Net' },
      socials: [],
      links: [],
      rewards: [],
      about: { content: 'About text', updatedAt: new Date().toISOString() },
    });
    const savedMeta = await service.getMeta();
    expect(savedMeta?.siteInfo?.siteName).toBe('PG Safety Net');

    await service.upsertCategory({
      id: 10,
      name: 'Engineering',
      type: 'category',
      private: false,
    });
    const categories = await service.listCategories();
    expect(categories.some((c: any) => c.name === 'Engineering')).toBe(true);

    await service.upsertDraft({
      id: 100,
      title: 'Draft PG Check',
      content: 'Draft body',
      category: 'Engineering',
      tags: ['postgresql'],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    const draft = await service.getDraftById(100);
    expect(draft?.title).toBe('Draft PG Check');

    await service.upsertMoment({
      id: 200,
      content: 'Moment PG check',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    const moment = await service.getMomentById(200);
    expect(moment?.content).toBe('Moment PG check');

    await service.upsertDocument({
      id: 250,
      title: 'Private Doc',
      content: 'Doc body',
      type: 'library',
      parent_id: null,
      library_id: 250,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    const doc = await service.getDocumentById(250);
    expect(doc?.title).toBe('Private Doc');

    await service.upsertPipeline({
      id: 300,
      name: 'Test Pipeline',
      eventName: 'afterUpdateArticle',
      enabled: false,
      passive: true,
      script: 'module.exports = async () => {};',
      deps: [],
    });
    const pipeline = await service.getPipelineById(300);
    expect(pipeline?.name).toBe('Test Pipeline');
  });

  it('supports pgvector halfvec storage and hybrid search chunks when vector extension is installed', async () => {
    if (!hasVectorExtension) {
      if (process.env.CI || process.env.VANBLOG_REQUIRE_PGVECTOR === '1') {
        throw new Error('pgvector extension is required in CI / VANBLOG_REQUIRE_PGVECTOR mode');
      }
      return;
    }

    const syncResult = await service.syncSearchVectorDimensions(64);
    expect(syncResult.pgvectorAvailable).toBe(true);

    const vector = Array.from({ length: 64 }, (_, i) => (i === 0 ? 1 : 0));
    const now = new Date();
    await service.upsertArticle({
      id: 1,
      title: 'PostgreSQL Vector Search',
      content: 'Hybrid search combines pgvector cosine similarity and trigram matching.',
      category: 'Engineering',
      categories: ['Engineering'],
      tags: ['postgresql'],
      pathname: 'pg-vector',
      private: false,
      hidden: false,
      deleted: false,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    });
    await service.replaceSearchChunks('public', 'article', '1', [
      {
        visibility: 'public',
        sourceType: 'article',
        sourceId: '1',
        chunkIndex: 0,
        pathname: 'pg-vector',
        title: 'PostgreSQL Vector Search',
        heading: 'Overview',
        headingAnchor: 'Overview',
        category: 'Engineering',
        categories: ['Engineering'],
        tags: ['postgresql'],
        contentPlain: 'Hybrid search combines pgvector cosine similarity and trigram matching.',
        tokenizedTitle: 'postgresql vector search',
        tokenizedMeta: 'engineering postgresql',
        tokenizedHeading: 'overview',
        tokenizedContent: 'hybrid search combines pgvector cosine similarity and trigram matching',
        contentHash: 'hash-pg-1',
        sourceCreatedAt: now,
        sourceUpdatedAt: now,
      },
    ]);

    const pending = await service.listPendingSearchEmbeddingChunks(10);
    expect(pending.length).toBeGreaterThan(0);

    await service.updateSearchChunkEmbeddings([
      {
        id: pending[0].id,
        contentHash: pending[0].content_hash,
        vector,
        profile: 'test-model:64',
      },
    ]);

    const hits = await service.searchHybridChunks({
      visibility: 'public',
      tsQueryInput: 'pgvector',
      rawQuery: 'pgvector',
      queryVector: vector,
      dimensions: 64,
      embeddingProfile: 'test-model:64',
      limit: 5,
    });
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0].source_id).toBe('1');
    expect(Number(hits[0].sem_rank)).toBe(1);

    // Also verify pure vector retrieval succeeds when keyword terms do not match at all.
    const semanticOnlyHits = await service.searchHybridChunks({
      visibility: 'public',
      tsQueryInput: 'nonexistentkeywordxyz',
      rawQuery: 'nonexistentkeywordxyz',
      queryVector: vector,
      dimensions: 64,
      embeddingProfile: 'test-model:64',
      limit: 5,
    });
    expect(semanticOnlyHits.length).toBeGreaterThan(0);
    expect(semanticOnlyHits[0].source_id).toBe('1');
    expect(semanticOnlyHits[0].kw_rank).toBeNull();
    expect(Number(semanticOnlyHits[0].sem_rank)).toBe(1);
  });
});
