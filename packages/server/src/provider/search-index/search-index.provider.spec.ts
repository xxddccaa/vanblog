import fs from 'fs';
import {
  EMBEDDING_BACKFILL_MAX_RETRIES,
  EMBEDDING_BACKFILL_RETRY_DELAYS_MS,
  PUBLIC_QUERY_VECTOR_CACHE_TTL_SECONDS,
  PUBLIC_SEARCH_RESULT_CACHE_TTL_SECONDS,
  PUBLIC_SEMANTIC_EMBED_CLIENT_LIMIT,
  SearchIndexProvider,
} from './search-index.provider';
import { buildQueryVectorCacheKey } from './search-embedding.service';
import { PublicMaskProvider } from '../public-mask/public-mask.provider';
import { defaultPublicMaskSetting } from 'src/utils/publicMask';
import { HTML_ARTICLE_PREVIEW_TEXT } from 'src/types/content-format';

jest.mock('fs', () => ({
  existsSync: jest.fn().mockReturnValue(false),
  readFileSync: jest.fn(() => {
    throw new Error('missing');
  }),
  mkdirSync: jest.fn(),
  writeFileSync: jest.fn(),
  renameSync: jest.fn(),
}));

/** Returns the parsed search index from the atomic write of search-index.json. */
const readWrittenIndex = () => {
  const call = (fs.writeFileSync as jest.Mock).mock.calls.find(([filePath]) =>
    String(filePath).includes('.search-index.json.'),
  );
  return JSON.parse(call[1] as string);
};

describe('SearchIndexProvider', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  it('writes a static search index with normalized search text', async () => {
    const articleProvider = {
      getPublicSearchIndexArticles: jest.fn().mockResolvedValue([
        {
          id: 1,
          pathname: 'stable-html',
          title: 'Stable HTML',
          category: 'Architecture',
          tags: ['Cloudflare', 'Cache'],
          content: 'Keep HTML stable and move dynamic parts out.',
          createdAt: new Date('2024-01-01T00:00:00.000Z'),
          updatedAt: new Date('2024-01-02T00:00:00.000Z'),
        },
      ]),
    };
    const momentProvider = {
      getByOption: jest.fn().mockResolvedValue({ moments: [] }),
      searchByString: jest.fn().mockResolvedValue([]),
    };
    const draftProvider = {
      getByOption: jest.fn().mockResolvedValue({ drafts: [] }),
      searchByString: jest.fn().mockResolvedValue([]),
    };
    const documentProvider = {
      getByOption: jest.fn().mockResolvedValue({ documents: [] }),
      searchByString: jest.fn().mockResolvedValue([]),
    };
    const mindMapProvider = {
      getAllForBackup: jest.fn().mockResolvedValue([]),
      searchByString: jest.fn().mockResolvedValue([]),
    };

    const provider = new SearchIndexProvider(
      articleProvider as any,
      momentProvider as any,
      draftProvider as any,
      documentProvider as any,
      mindMapProvider as any,
    );
    await provider.generateSearchIndexFn('测试');

    expect(articleProvider.getPublicSearchIndexArticles).toHaveBeenCalledTimes(1);
    expect(fs.mkdirSync).toHaveBeenCalled();
    expect(fs.renameSync).toHaveBeenCalledWith(
      expect.stringContaining('.search-index.json.'),
      expect.stringMatching(/search-index\.json$/),
    );
    expect(momentProvider.getByOption).not.toHaveBeenCalled();
    expect(draftProvider.getByOption).not.toHaveBeenCalled();
    expect(documentProvider.getByOption).not.toHaveBeenCalled();
    expect(mindMapProvider.getAllForBackup).not.toHaveBeenCalled();

    const parsed = readWrittenIndex();
    expect(parsed).toEqual([
      expect.objectContaining({
        id: 1,
        pathname: 'stable-html',
        title: 'Stable HTML',
        category: 'Architecture',
        tags: ['Cloudflare', 'Cache'],
      }),
    ]);
    expect(parsed[0].searchText).toContain('stable html');
    expect(parsed[0].searchText).toContain('architecture');
    expect(parsed[0].searchText).toContain('cloudflare cache');
  });

  it('builds the public static index from sanitized public articles so private content never lands in the file', async () => {
    const articleProvider = {
      getPublicSearchIndexArticles: jest.fn().mockResolvedValue([
        {
          id: 2,
          pathname: 'locked-post',
          title: 'Locked Post',
          category: 'Members',
          tags: ['Secret'],
          content: undefined,
          private: true,
          createdAt: new Date('2024-01-03T00:00:00.000Z'),
          updatedAt: new Date('2024-01-04T00:00:00.000Z'),
        },
      ]),
    };

    const provider = new SearchIndexProvider(
      articleProvider as any,
      { searchByString: jest.fn().mockResolvedValue([]) } as any,
      { searchByString: jest.fn().mockResolvedValue([]) } as any,
      { searchByString: jest.fn().mockResolvedValue([]) } as any,
      { searchByString: jest.fn().mockResolvedValue([]) } as any,
    );

    await provider.generateSearchIndexFn('测试');

    const parsed = readWrittenIndex();

    expect(parsed).toEqual([
      expect.objectContaining({
        id: 2,
        title: 'Locked Post',
        preview: '',
        searchText: 'locked post members secret',
      }),
    ]);
    expect(parsed[0].searchText).not.toContain('private');
    expect(parsed[0].searchText).not.toContain('content');
  });

  it('masks titles, taxonomy, previews, and search text before writing the index', async () => {
    const publicMaskProvider = new PublicMaskProvider({
      getSetting: jest.fn().mockResolvedValue({
        value: {
          ...defaultPublicMaskSetting,
          enabled: true,
          replacements: {
            custom: 'X-CUSTOM-X',
            secret: 'X-SECRET-X',
            email: 'X-EMAIL-X',
            ip: 'X-IP-X',
          },
          rules: [{ id: 'kw', enabled: true, type: 'keyword', pattern: 'acmecore' }],
        },
      }),
    } as any);
    const provider = new SearchIndexProvider(
      {
        getPublicSearchIndexArticles: jest.fn().mockResolvedValue([
          {
            id: 4,
            pathname: 'acmecore-runbook',
            title: 'AcmeCore runbook',
            category: 'acmecore-lab',
            tags: ['ACMECORE'],
            // The masked term sits right at the preview cut-off.
            content: `${'x'.repeat(275)} acmecore tail`,
            createdAt: new Date('2024-01-03T00:00:00.000Z'),
          },
        ]),
      } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      publicMaskProvider,
    );

    await provider.generateSearchIndexFn('test');

    const parsed = readWrittenIndex();
    expect(JSON.stringify(parsed).toLowerCase()).not.toContain('acme');
    expect(parsed[0].pathname).toBeUndefined();
    expect(parsed[0].title).toBe('X-CUSTOM-X runbook');
  });

  it('falls back to provider search when elasticsearch has no hits', async () => {
    const articleProvider = {
      getPublicSearchIndexArticles: jest.fn(),
      searchByString: jest.fn().mockResolvedValue([
        {
          id: 1,
          pathname: 'stable-html',
          title: 'Stable HTML',
          category: 'Architecture',
          tags: ['Cloudflare'],
          content: 'Keep HTML stable and move dynamic parts out.',
          createdAt: new Date('2024-01-01T00:00:00.000Z'),
          updatedAt: new Date('2024-01-02T00:00:00.000Z'),
        },
      ]),
    };
    const momentProvider = {
      getByOption: jest.fn(),
      searchByString: jest.fn().mockResolvedValue([
        {
          id: 2,
          content: 'Ship a new search pipeline.',
          createdAt: new Date('2024-02-01T00:00:00.000Z'),
          updatedAt: new Date('2024-02-03T00:00:00.000Z'),
        },
      ]),
    };
    const draftProvider = {
      getByOption: jest.fn(),
      searchByString: jest.fn().mockResolvedValue([]),
    };
    const documentProvider = {
      getByOption: jest.fn(),
      searchByString: jest.fn().mockResolvedValue([]),
    };
    const mindMapProvider = {
      getAllForBackup: jest.fn(),
      searchByString: jest.fn().mockResolvedValue([]),
    };

    const provider = new SearchIndexProvider(
      articleProvider as any,
      momentProvider as any,
      draftProvider as any,
      documentProvider as any,
      mindMapProvider as any,
    );
    const result = await provider.searchContent('search');

    expect(result).toEqual([
      expect.objectContaining({ type: 'moment', id: 2 }),
      expect.objectContaining({ type: 'article', id: 1, pathname: 'stable-html' }),
    ]);
  });

  it('searches admin scope across drafts, documents and mind maps', async () => {
    const provider = new SearchIndexProvider(
      {
        searchByString: jest.fn().mockResolvedValue([]),
      } as any,
      {
        searchByString: jest.fn().mockResolvedValue([]),
      } as any,
      {
        searchByString: jest.fn().mockResolvedValue([
          {
            id: 9,
            title: 'Draft Search',
            content: 'draft body',
            category: 'Ops',
            tags: ['redis'],
            createdAt: new Date('2024-03-01T00:00:00.000Z'),
            updatedAt: new Date('2024-03-02T00:00:00.000Z'),
          },
        ]),
      } as any,
      {
        searchByString: jest.fn().mockResolvedValue([
          {
            id: 11,
            title: 'Private Doc',
            content: 'postgres index notes',
            type: 'document',
            isSearchResult: true,
            createdAt: new Date('2024-03-03T00:00:00.000Z'),
            updatedAt: new Date('2024-03-04T00:00:00.000Z'),
          },
        ]),
      } as any,
      {
        searchByString: jest.fn().mockResolvedValue([
          {
            _id: 'mind-1',
            title: 'Search Graph',
            description: 'elasticsearch flow',
            createdAt: new Date('2024-03-05T00:00:00.000Z'),
            updatedAt: new Date('2024-03-06T00:00:00.000Z'),
          },
        ]),
      } as any,
    );

    const result = await provider.searchContent('postgres', 20, 'admin');

    expect(result).toEqual([
      expect.objectContaining({ type: 'mindmap', id: 'mind-1' }),
      expect.objectContaining({ type: 'document', id: 11 }),
      expect.objectContaining({ type: 'draft', id: 9 }),
    ]);
  });

  describe('hybrid chunk indexing and search', () => {
    const createMockHarness = (overrides: Record<string, any> = {}) => {
      const articleProvider = {
        getPublicSearchIndexArticles: jest.fn().mockResolvedValue([]),
        getAll: jest.fn().mockResolvedValue([]),
        getById: jest.fn().mockResolvedValue(null),
        searchByString: jest.fn().mockResolvedValue([]),
        ...overrides.articleProvider,
      };
      const momentProvider = {
        getByOption: jest.fn().mockResolvedValue({ moments: [] }),
        getById: jest.fn().mockResolvedValue(null),
        searchByString: jest.fn().mockResolvedValue([]),
        ...overrides.momentProvider,
      };
      const draftProvider = {
        getAll: jest.fn().mockResolvedValue([]),
        getById: jest.fn().mockResolvedValue(null),
        searchByString: jest.fn().mockResolvedValue([]),
        ...overrides.draftProvider,
      };
      const documentProvider = {
        getByOption: jest.fn().mockResolvedValue({ documents: [] }),
        getById: jest.fn().mockResolvedValue(null),
        searchByString: jest.fn().mockResolvedValue([]),
        ...overrides.documentProvider,
      };
      const mindMapProvider = {
        getAllForBackup: jest.fn().mockResolvedValue([]),
        findById: jest.fn().mockResolvedValue(null),
        searchByString: jest.fn().mockResolvedValue([]),
        ...overrides.mindMapProvider,
      };
      const structuredDataService = {
        getCategoriesByNames: jest.fn().mockResolvedValue([]),
        listCategories: jest.fn().mockResolvedValue([]),
        isPgvectorAvailable: jest.fn().mockResolvedValue(true),
        syncSearchVectorDimensions: jest.fn().mockResolvedValue({
          pgvectorAvailable: true,
          dimensionsChanged: false,
          dimensions: 1024,
        }),
        replaceSearchChunks: jest.fn().mockResolvedValue(undefined),
        deleteSearchChunks: jest.fn().mockResolvedValue(undefined),
        deleteStaleSearchChunkSources: jest.fn().mockResolvedValue(undefined),
        listPendingSearchEmbeddingChunks: jest.fn().mockResolvedValue([]),
        findReusableSearchEmbeddingByHash: jest.fn().mockResolvedValue(null),
        updateSearchChunkEmbeddings: jest.fn().mockResolvedValue(undefined),
        getSearchChunkStats: jest.fn().mockResolvedValue({
          pgvectorAvailable: true,
          vectorDimensions: 1024,
          totalChunks: 2,
          publicChunks: 1,
          adminChunks: 1,
          embeddedChunks: 1,
          pendingEmbeddingChunks: 1,
        }),
        searchHybridChunks: jest.fn().mockResolvedValue([]),
        ...overrides.structuredDataService,
      };
      const settingProvider = {
        getSearchSetting: jest.fn().mockResolvedValue({
          semanticEnabled: true,
          baseUrl: 'https://api.example.com/v1',
          apiKey: 'secret',
          model: 'BAAI/bge-m3',
          dimensions: 1024,
        }),
        ...overrides.settingProvider,
      };
      const cacheProvider = {
        get: jest.fn().mockResolvedValue(null),
        set: jest.fn().mockResolvedValue(undefined),
        ...overrides.cacheProvider,
      };
      const searchEmbeddingService = {
        embedTexts: jest.fn().mockResolvedValue([]),
        embedQuery: jest.fn().mockResolvedValue({
          vector: [0.1, 0.2, 0.3],
          cached: false,
          degraded: false,
        }),
        ...overrides.searchEmbeddingService,
      };
      const publicMaskProvider = overrides.publicMaskProvider;

      const provider = new SearchIndexProvider(
        articleProvider as any,
        momentProvider as any,
        draftProvider as any,
        documentProvider as any,
        mindMapProvider as any,
        publicMaskProvider,
        structuredDataService as any,
        settingProvider as any,
        cacheProvider as any,
        searchEmbeddingService as any,
      );

      return {
        provider,
        articleProvider,
        momentProvider,
        draftProvider,
        documentProvider,
        mindMapProvider,
        structuredDataService,
        settingProvider,
        searchEmbeddingService,
      };
    };

    it('never writes hidden, private, or private-category articles to public chunks and masks public chunks before storage', async () => {
      const publicMaskProvider = new PublicMaskProvider({
        getSetting: jest.fn().mockResolvedValue({
          value: {
            ...defaultPublicMaskSetting,
            enabled: true,
            replacements: {
              custom: 'X-CUSTOM-X',
              secret: 'X-SECRET-X',
              email: 'X-EMAIL-X',
              ip: 'X-IP-X',
            },
            rules: [{ id: 'kw', enabled: true, type: 'keyword', pattern: 'acmecore' }],
          },
        }),
      } as any);

      const { provider, structuredDataService } = createMockHarness({
        publicMaskProvider,
        articleProvider: {
          getById: jest
            .fn()
            .mockResolvedValueOnce({
              id: 10,
              title: 'AcmeCore Public Post',
              pathname: 'acmecore-slug',
              category: 'acmecore-ops',
              categories: ['acmecore-ops'],
              tags: ['acmecore-tag'],
              content: '## AcmeCore Heading\nInternal acmecore details live here.',
              hidden: false,
              private: false,
              deleted: false,
              createdAt: '2026-12-01T00:00:00.000Z',
              updatedAt: '2026-12-02T00:00:00.000Z',
            })
            .mockResolvedValueOnce({
              id: 11,
              title: 'Secret Category Post',
              pathname: 'secret-cat-post',
              category: 'PrivateCat',
              categories: ['PrivateCat'],
              tags: [],
              content: 'Confidential private category body.',
              hidden: false,
              private: false,
              deleted: false,
              createdAt: '2026-12-01T00:00:00.000Z',
              updatedAt: '2026-12-02T00:00:00.000Z',
            }),
        },
        structuredDataService: {
          getCategoriesByNames: jest
            .fn()
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce([{ name: 'PrivateCat', private: true }]),
        },
      });

      await provider.syncSource('article', 10);
      await provider.syncSource('article', 11);

      const publicWrite = structuredDataService.replaceSearchChunks.mock.calls.find(
        ([vis, type, id]) => vis === 'public' && type === 'article' && id === '10',
      );
      expect(publicWrite).toBeDefined();
      const publicChunks = publicWrite![3];
      expect(publicChunks[0].pathname).toBeNull();
      expect(publicChunks[0].title).toBe('X-CUSTOM-X Public Post');
      expect(publicChunks[0].category).toBe('X-CUSTOM-X-ops');
      expect(publicChunks[0].tags).toEqual(['X-CUSTOM-X-tag']);
      expect(JSON.stringify(publicChunks).toLowerCase()).not.toContain('acmecore');

      expect(structuredDataService.deleteSearchChunks).toHaveBeenCalledWith(
        'article',
        '11',
        'public',
      );
      const adminSecretWrite = structuredDataService.replaceSearchChunks.mock.calls.find(
        ([vis, type, id]) => vis === 'admin' && type === 'article' && id === '11',
      );
      expect(adminSecretWrite).toBeDefined();
    });

    it('runs full rebuild across all 5 source types, deduplicates content hashes, and backfills embeddings', async () => {
      const { provider, structuredDataService, searchEmbeddingService } = createMockHarness({
        articleProvider: {
          getAll: jest.fn().mockResolvedValue([
            {
              id: 1,
              title: 'Public Post',
              category: 'Tech',
              tags: ['pg'],
              content: 'Public body',
              createdAt: '2026-12-01T00:00:00.000Z',
            },
          ]),
        },
        momentProvider: {
          getByOption: jest.fn().mockResolvedValue({
            moments: [
              { id: 2, content: 'Quick note', createdAt: '2026-12-01T00:00:00.000Z' },
            ],
          }),
        },
        draftProvider: {
          getAll: jest.fn().mockResolvedValue([
            { id: 3, title: 'Draft One', content: 'Draft body', createdAt: '2026-12-01T00:00:00.000Z' },
          ]),
        },
        documentProvider: {
          getByOption: jest.fn().mockResolvedValue({
            documents: [
              { id: 4, type: 'library', title: 'Lib', content: '', createdAt: '2026-12-01T00:00:00.000Z' },
              { id: 5, type: 'document', title: 'Private Doc', content: 'Doc body', createdAt: '2026-12-01T00:00:00.000Z' },
            ],
          }),
        },
        mindMapProvider: {
          getAllForBackup: jest.fn().mockResolvedValue([
            {
              _id: 'mm-1',
              title: 'Architecture Map',
              description: 'System diagram',
              content: JSON.stringify({ nodeData: { topic: 'Gateway', children: [{ topic: 'Postgres' }] } }),
              createdAt: '2026-12-01T00:00:00.000Z',
            },
          ]),
        },
        structuredDataService: {
          listPendingSearchEmbeddingChunks: jest
            .fn()
            .mockResolvedValueOnce([
              {
                id: 101,
                visibility: 'public',
                source_type: 'article',
                source_id: '1',
                title: 'Public Post',
                heading: null,
                category: 'Tech',
                tags: ['pg'],
                content_plain: 'Public body',
                content_hash: 'hash-shared',
              },
              {
                id: 102,
                visibility: 'admin',
                source_type: 'article',
                source_id: '1',
                title: 'Public Post',
                heading: null,
                category: 'Tech',
                tags: ['pg'],
                content_plain: 'Public body',
                content_hash: 'hash-shared',
              },
              {
                id: 103,
                visibility: 'admin',
                source_type: 'draft',
                source_id: '3',
                title: 'Draft One',
                heading: null,
                category: null,
                tags: [],
                content_plain: 'Draft body',
                content_hash: 'hash-reused',
              },
            ])
            .mockResolvedValueOnce([]),
          findReusableSearchEmbeddingByHash: jest.fn(async (hash: string) =>
            hash === 'hash-reused' ? '[0.9,0.8]' : null,
          ),
        },
        searchEmbeddingService: {
          embedTexts: jest.fn().mockResolvedValue([[0.1, 0.2]]),
        },
      });

      const status = await provider.rebuildAll({ backfillEmbeddings: true });

      expect(status.phase).toBe('completed');
      expect(status.running).toBe(false);
      expect(status.totalSources).toBe(5);
      expect(status.processedSources).toBe(5);
      // Library documents are excluded while actual documents are indexed.
      expect(structuredDataService.deleteStaleSearchChunkSources).toHaveBeenCalledWith(
        'admin',
        'document',
        ['5'],
      );
      expect(searchEmbeddingService.embedTexts).toHaveBeenCalledTimes(1);
      expect(searchEmbeddingService.embedTexts.mock.calls[0][0]).toHaveLength(1);
      expect(structuredDataService.updateSearchChunkEmbeddings).toHaveBeenCalledWith([
        {
          id: 101,
          contentHash: 'hash-shared',
          vector: [0.1, 0.2],
          profile: 'https://api.example.com/v1|BAAI/bge-m3|1024',
        },
        {
          id: 102,
          contentHash: 'hash-shared',
          vector: [0.1, 0.2],
          profile: 'https://api.example.com/v1|BAAI/bge-m3|1024',
        },
        {
          id: 103,
          contentHash: 'hash-reused',
          vector: '[0.9,0.8]',
          profile: 'https://api.example.com/v1|BAAI/bge-m3|1024',
        },
      ]);
    });

    it('reports running state synchronously, supports onlyMissingEmbeddings backfill, and preserves PublicMask on partial matches', async () => {
      const publicMaskProvider = new PublicMaskProvider({
        getSetting: jest.fn().mockResolvedValue({
          value: {
            ...defaultPublicMaskSetting,
            enabled: true,
            replacements: {
              custom: 'X-CUSTOM-X',
              secret: 'X-SECRET-X',
              email: 'X-EMAIL-X',
              ip: 'X-IP-X',
            },
            rules: [{ id: 'kw', enabled: true, type: 'keyword', pattern: 'acmecore' }],
          },
        }),
      } as any);

      const { provider, structuredDataService, searchEmbeddingService } = createMockHarness({
        publicMaskProvider,
        articleProvider: {
          getById: jest.fn().mockResolvedValue({
            id: 21,
            title: 'DB Error Article',
            category: 'Tech',
            categories: ['Tech'],
            content: 'should not become public when category check fails',
            hidden: false,
            private: false,
            deleted: false,
            createdAt: '2026-12-01T00:00:00.000Z',
          }),
        },
        structuredDataService: {
          getCategoriesByNames: jest.fn().mockRejectedValue(new Error('db unavailable')),
          listCategories: jest.fn().mockRejectedValue(new Error('db unavailable')),
          searchHybridChunks: jest
            .fn()
            .mockRejectedValueOnce(new Error('invalid input syntax for type halfvec'))
            .mockResolvedValueOnce([
              {
                source_type: 'article',
                source_id: '30',
                pathname: 'mask-check',
                title: 'acmecore runbook',
                heading: 'acmecore section',
                heading_anchor: 'section',
                category: 'acmecore-cat',
                categories: ['acmecore-cat'],
                tags: ['acmecore-tag'],
                content_plain: 'Legacy unmasked acmecore payload inside database row.',
                source_created_at: '2026-12-01T00:00:00.000Z',
                source_updated_at: '2026-12-02T00:00:00.000Z',
                kw_rank: 1,
                sem_rank: null,
                rrf_score: 0.016,
              },
            ]),
        },
      });

      // Category privacy lookup error fails closed and deletes any public chunks.
      await provider.syncSource('article', 21);
      expect(structuredDataService.deleteSearchChunks).toHaveBeenCalledWith(
        'article',
        '21',
        'public',
      );

      // Vector query error degrades cleanly to keyword-only AND masks row.content_plain before highlighting "acme".
      const fallbackRes = await provider.searchPublic({
        value: 'acme',
        mode: 'hybrid',
        limit: 5,
      });
      expect(fallbackRes.mode).toBe('keyword');
      expect(fallbackRes.degraded).toBe(true);
      expect(JSON.stringify(fallbackRes.data).toLowerCase()).not.toContain('acmecore');
      expect(fallbackRes.data[0].title).toBe('X-CUSTOM-X runbook');
      expect(fallbackRes.data[0].snippet).toContain('X-CUSTOM-X');

      // Synchronous status check on startReindexInBackground + onlyMissingEmbeddings path.
      structuredDataService.listPendingSearchEmbeddingChunks
        .mockResolvedValueOnce([
          {
            id: 201,
            visibility: 'public',
            source_type: 'article',
            source_id: '30',
            title: 'Public Post',
            heading: null,
            category: null,
            tags: [],
            content_plain: 'Body',
            content_hash: 'h-201',
          },
        ])
        .mockResolvedValueOnce([]);
      searchEmbeddingService.embedTexts.mockResolvedValueOnce([[0.5, 0.5]]);

      const immediateStatus = provider.startReindexInBackground({ onlyMissingEmbeddings: true });
      expect(immediateStatus.running).toBe(true);
      expect(immediateStatus.phase).toBe('embedding_backfill');

      await new Promise((resolve) => setTimeout(resolve, 20));
      const finalStatus = await provider.getStatus();
      expect(finalStatus.running).toBe(false);
      expect(finalStatus.phase).toBe('completed');
      expect(finalStatus.stats.totalChunks).toBe(2);
      expect(structuredDataService.replaceSearchChunks).toHaveBeenCalledTimes(1); // Only from syncSource(21), not rebuild.
    });

    it('executes hybrid search with snippet highlighting and degrades cleanly when embedding fails', async () => {
      const { provider, structuredDataService, searchEmbeddingService } = createMockHarness({
        structuredDataService: {
          searchHybridChunks: jest.fn().mockResolvedValue([
            {
              source_type: 'article',
              source_id: '42',
              pathname: 'hybrid-search',
              title: 'Hybrid Search Guide',
              heading: 'RRF Fusion',
              heading_anchor: 'RRF Fusion',
              category: 'Architecture',
              categories: ['Architecture'],
              tags: ['pgvector'],
              content_plain: 'Reciprocal rank fusion merges pgvector similarity with full-text ranking.',
              source_created_at: '2026-12-01T00:00:00.000Z',
              source_updated_at: '2026-12-02T00:00:00.000Z',
              kw_rank: 1,
              sem_rank: 2,
              rrf_score: 0.032,
            },
          ]),
        },
      });

      const hybridRes = await provider.searchPublic({ value: 'pgvector', mode: 'auto', limit: 10 });
      expect(hybridRes.mode).toBe('hybrid');
      expect(hybridRes.semanticEnabled).toBe(true);
      expect(hybridRes.pgvectorAvailable).toBe(true);
      expect(hybridRes.degraded).toBeUndefined();
      expect(hybridRes.data[0]).toEqual(
        expect.objectContaining({
          id: 42,
          type: 'article',
          pathname: 'hybrid-search',
          heading: 'RRF Fusion',
          headingAnchor: 'RRF Fusion',
          matchType: 'hybrid',
          score: 0.032,
        }),
      );
      expect((hybridRes.data[0] as any).content).toBeUndefined();
      expect(
        hybridRes.data[0].snippetSegments.some(
          (segment) => segment.highlight && segment.text.toLowerCase() === 'pgvector',
        ),
      ).toBe(true);

      searchEmbeddingService.embedQuery.mockResolvedValueOnce({
        vector: null,
        cached: false,
        degraded: true,
      });
      const degradedRes = await provider.searchAdmin({ value: 'pgvector', mode: 'hybrid', limit: 5 });
      expect(degradedRes.mode).toBe('keyword');
      expect(degradedRes.degraded).toBe(true);

      const kwOnlyRes = await provider.searchPublic({ value: 'pgvector', mode: 'keyword' });
      expect(kwOnlyRes.mode).toBe('keyword');
      expect(searchEmbeddingService.embedQuery).toHaveBeenCalledTimes(2);

      await provider.searchAdmin({
        value: 'pgvector',
        mode: 'keyword',
        sourceTypes: ['article', 'moment', 'draft', 'document'],
      });
      expect(structuredDataService.searchHybridChunks).toHaveBeenLastCalledWith(
        expect.objectContaining({
          visibility: 'admin',
          sourceTypes: ['article', 'moment', 'draft', 'document'],
        }),
      );
    });

    it('invalidates related-article vector caches after embedding backfill updates', async () => {
      const delPattern = jest.fn().mockResolvedValue(undefined);
      const { provider } = createMockHarness({
        cacheProvider: {
          get: jest.fn().mockResolvedValue(null),
          set: jest.fn().mockResolvedValue(undefined),
          delPattern,
        },
        structuredDataService: {
          listPendingSearchEmbeddingChunks: jest
            .fn()
            .mockResolvedValueOnce([
              {
                id: 301,
                visibility: 'public',
                source_type: 'article',
                source_id: '42',
                title: 'Vector Post',
                heading: null,
                category: 'AI',
                tags: [],
                content_plain: 'Body',
                content_hash: 'hash-301',
              },
            ])
            .mockResolvedValueOnce([]),
        },
        searchEmbeddingService: {
          embedTexts: jest.fn().mockResolvedValue([[0.25, 0.75]]),
        },
      });

      const res = await provider.runEmbeddingBackfillPass('test-backfill');
      expect(res.updated).toBe(1);
      expect(delPattern).toHaveBeenCalledWith('public:article:related:*');
      expect(delPattern).toHaveBeenCalledWith('public:article:fragments:*');
      expect(delPattern).toHaveBeenCalledWith('search:public:result:*');
    });

    it('retries failed embedding backfill passes with bounded exponential backoff and clears pending timers on destroy', async () => {
      jest.useFakeTimers();
      try {
        const { provider, structuredDataService, searchEmbeddingService } = createMockHarness({
          structuredDataService: {
            listPendingSearchEmbeddingChunks: jest.fn().mockResolvedValue([
              {
                id: 401,
                visibility: 'public',
                source_type: 'article',
                source_id: '88',
                title: 'Retry Post',
                heading: null,
                category: 'AI',
                tags: [],
                content_plain: 'Body',
                content_hash: 'hash-401',
              },
            ]),
            getSearchChunkStats: jest.fn().mockResolvedValue({
              pgvectorAvailable: true,
              vectorDimensions: 1024,
              totalChunks: 1,
              publicChunks: 1,
              adminChunks: 0,
              embeddedChunks: 0,
              pendingEmbeddingChunks: 1,
            }),
          },
          searchEmbeddingService: {
            embedTexts: jest.fn().mockRejectedValue(new Error('429 Too Many Requests')),
          },
        });
        const warnSpy = jest.spyOn((provider as any).logger, 'warn').mockImplementation(() => undefined);
        const expectedDelays = [
          ...EMBEDDING_BACKFILL_RETRY_DELAYS_MS,
          EMBEDDING_BACKFILL_RETRY_DELAYS_MS[EMBEDDING_BACKFILL_RETRY_DELAYS_MS.length - 1],
        ];
        expect(expectedDelays).toHaveLength(EMBEDDING_BACKFILL_MAX_RETRIES);

        const initial = await provider.runEmbeddingBackfillPass('retry-test');
        expect(initial).toEqual({ updated: 0, remaining: 1 });
        expect(jest.getTimerCount()).toBe(1);
        expect(warnSpy).toHaveBeenCalledWith(
          expect.stringContaining(`retry 1/${EMBEDDING_BACKFILL_MAX_RETRIES} (retry-test) in ${expectedDelays[0]}ms`),
        );

        const flushMicrotasks = async () => {
          for (let i = 0; i < 10; i++) {
            await Promise.resolve();
          }
        };

        for (let attempt = 1; attempt < EMBEDDING_BACKFILL_MAX_RETRIES; attempt++) {
          jest.advanceTimersByTime(expectedDelays[attempt - 1]);
          await flushMicrotasks();
          expect(jest.getTimerCount()).toBe(1);
          expect(warnSpy).toHaveBeenCalledWith(
            expect.stringContaining(`retry ${attempt + 1}/${EMBEDDING_BACKFILL_MAX_RETRIES}`),
          );
        }

        // The final retry fails and stops scheduling further timers after logging exhaustion.
        jest.advanceTimersByTime(expectedDelays[EMBEDDING_BACKFILL_MAX_RETRIES - 1]);
        await flushMicrotasks();
        expect(jest.getTimerCount()).toBe(0);
        expect(searchEmbeddingService.embedTexts).toHaveBeenCalledTimes(
          EMBEDDING_BACKFILL_MAX_RETRIES + 1,
        );
        expect(warnSpy).toHaveBeenCalledWith(
          expect.stringContaining(`exhausted ${EMBEDDING_BACKFILL_MAX_RETRIES} retries`),
        );

        // Module destruction clears any pending retry timer immediately.
        provider.scheduleEmbeddingBackfill('destroy-test');
        expect(jest.getTimerCount()).toBe(1);
        provider.onModuleDestroy();
        expect(jest.getTimerCount()).toBe(0);
        expect(structuredDataService.getSearchChunkStats).toHaveBeenCalled();
      } finally {
        jest.useRealTimers();
      }
    });

    it('shares the unified query vector cache prefix and skips duplicate writes inside SearchEmbeddingService', async () => {
      const store = new Map<string, any>();
      const setMock = jest.fn(async (key: string, value: any) => {
        store.set(key, value);
      });
      const getMock = jest.fn(async (key: string) => store.get(key) ?? null);
      const delPattern = jest.fn().mockResolvedValue(undefined);
      const setting = {
        semanticEnabled: true,
        baseUrl: 'https://api.example.com/v1',
        apiKey: 'secret',
        model: 'BAAI/bge-m3',
        dimensions: 1024,
      };
      const expectedKey = buildQueryVectorCacheKey('shared key query', setting);

      const { provider, searchEmbeddingService } = createMockHarness({
        settingProvider: {
          getSearchSetting: jest.fn().mockResolvedValue(setting),
        },
        cacheProvider: {
          get: getMock,
          set: setMock,
          delPattern,
        },
        structuredDataService: {
          searchHybridChunks: jest.fn().mockResolvedValue([]),
        },
      });

      await provider.searchPublic({
        value: '  shared   key query ',
        mode: 'hybrid',
        limit: 5,
      });

      expect(searchEmbeddingService.embedQuery).toHaveBeenCalledWith(
        'shared   key query',
        setting,
        { useCache: false },
      );
      expect(setMock).toHaveBeenCalledWith(
        expectedKey,
        [0.1, 0.2, 0.3],
        PUBLIC_QUERY_VECTOR_CACHE_TTL_SECONDS,
      );
      expect(Array.from(store.keys()).some((key) => key.startsWith('search:qvec:'))).toBe(false);

      await provider.invalidateEmbeddingsForModelChange();
      expect(delPattern).toHaveBeenCalledWith('search:public:qvec:*');
      expect(delPattern).toHaveBeenCalledWith('search:public:result:*');
    });

    it('caches public semantic search results and query vectors with short TTLs to avoid redundant embedQuery calls', async () => {
      const store = new Map<string, any>();
      const counters = new Map<string, number>();
      const setMock = jest.fn(async (key: string, value: any) => {
        store.set(key, value);
      });
      const getMock = jest.fn(async (key: string) => store.get(key) ?? null);
      const incrementWithTtl = jest.fn(async (key: string) => {
        const next = (counters.get(key) || 0) + 1;
        counters.set(key, next);
        return next;
      });
      const delPattern = jest.fn().mockResolvedValue(undefined);

      const { provider, structuredDataService, searchEmbeddingService } = createMockHarness({
        cacheProvider: {
          get: getMock,
          set: setMock,
          incrementWithTtl,
          delPattern,
        },
        structuredDataService: {
          searchHybridChunks: jest.fn().mockResolvedValue([
            {
              source_type: 'article',
              source_id: '55',
              pathname: 'semantic-cache',
              title: 'Semantic Cache Guide',
              heading: 'Overview',
              heading_anchor: 'overview',
              category: 'Backend',
              categories: ['Backend'],
              tags: ['redis'],
              content_plain: 'Short TTL caching protects paid embedding endpoints.',
              source_created_at: '2026-12-01T00:00:00.000Z',
              source_updated_at: '2026-12-02T00:00:00.000Z',
              kw_rank: 1,
              sem_rank: 1,
              rrf_score: 0.04,
            },
          ]),
        },
      });

      const first = await provider.searchPublic({
        value: '  semantic   cache ',
        mode: 'hybrid',
        limit: 10,
        rateLimitKey: '203.0.113.70',
      });
      expect(first.mode).toBe('hybrid');
      expect(searchEmbeddingService.embedQuery).toHaveBeenCalledTimes(1);
      expect(structuredDataService.searchHybridChunks).toHaveBeenCalledTimes(1);

      expect(setMock).toHaveBeenCalledWith(
        expect.stringMatching(/^search:public:qvec:/),
        [0.1, 0.2, 0.3],
        PUBLIC_QUERY_VECTOR_CACHE_TTL_SECONDS,
      );
      expect(setMock).toHaveBeenCalledWith(
        expect.stringMatching(/^search:public:result:/),
        expect.objectContaining({ mode: 'hybrid', total: 1 }),
        PUBLIC_SEARCH_RESULT_CACHE_TTL_SECONDS,
      );

      // Identical normalized query and limit hits the short-TTL result cache directly.
      const second = await provider.searchPublic({
        value: 'semantic cache',
        mode: 'hybrid',
        limit: 10,
        rateLimitKey: '203.0.113.70',
      });
      expect(second).toEqual(first);
      expect(searchEmbeddingService.embedQuery).toHaveBeenCalledTimes(1);
      expect(structuredDataService.searchHybridChunks).toHaveBeenCalledTimes(1);

      // Different limit misses the result cache but still reuses the cached query vector.
      const third = await provider.searchPublic({
        value: 'semantic cache',
        mode: 'hybrid',
        limit: 5,
        rateLimitKey: '203.0.113.70',
      });
      expect(third.mode).toBe('hybrid');
      expect(searchEmbeddingService.embedQuery).toHaveBeenCalledTimes(1);
      expect(structuredDataService.searchHybridChunks).toHaveBeenCalledTimes(2);

      await provider.invalidateEmbeddingsForModelChange();
      expect(delPattern).toHaveBeenCalledWith('search:public:qvec:*');
      expect(delPattern).toHaveBeenCalledWith('search:public:result:*');
    });

    it('throttles uncached public semantic embeddings and degrades cleanly to keyword search on limit or exception', async () => {
      const store = new Map<string, any>();
      const counters = new Map<string, number>();
      const cacheProvider = {
        get: jest.fn(async (key: string) => store.get(key) ?? null),
        set: jest.fn(async (key: string, value: any) => {
          store.set(key, value);
        }),
        incrementWithTtl: jest.fn(async (key: string) => {
          const next = (counters.get(key) || 0) + 1;
          counters.set(key, next);
          return next;
        }),
      };

      const { provider, structuredDataService, searchEmbeddingService } = createMockHarness({
        cacheProvider,
        structuredDataService: {
          searchHybridChunks: jest.fn().mockResolvedValue([]),
        },
      });

      for (let i = 0; i < PUBLIC_SEMANTIC_EMBED_CLIENT_LIMIT; i++) {
        const res = await provider.searchPublic({
          value: `unique-query-${i}`,
          mode: 'auto',
          limit: 10,
          rateLimitKey: '203.0.113.80',
        });
        expect(res.mode).toBe('hybrid');
        expect(res.degraded).toBeUndefined();
      }
      expect(searchEmbeddingService.embedQuery).toHaveBeenCalledTimes(
        PUBLIC_SEMANTIC_EMBED_CLIENT_LIMIT,
      );

      // Next distinct query exceeds the stricter semantic embed limit and degrades without calling embedQuery.
      const throttled = await provider.searchPublic({
        value: 'unique-query-over-limit',
        mode: 'auto',
        limit: 10,
        rateLimitKey: '203.0.113.80',
      });
      expect(throttled.mode).toBe('keyword');
      expect(throttled.degraded).toBe(true);
      expect(searchEmbeddingService.embedQuery).toHaveBeenCalledTimes(
        PUBLIC_SEMANTIC_EMBED_CLIENT_LIMIT,
      );
      expect(structuredDataService.searchHybridChunks).toHaveBeenLastCalledWith(
        expect.objectContaining({ queryVector: null }),
      );

      // Repeating an already-cached query still returns the cached hybrid payload without calling embedQuery.
      const cachedHit = await provider.searchPublic({
        value: 'unique-query-0',
        mode: 'auto',
        limit: 10,
        rateLimitKey: '203.0.113.80',
      });
      expect(cachedHit.mode).toBe('hybrid');
      expect(cachedHit.degraded).toBeUndefined();
      expect(searchEmbeddingService.embedQuery).toHaveBeenCalledTimes(
        PUBLIC_SEMANTIC_EMBED_CLIENT_LIMIT,
      );

      // Unexpected embedQuery throws degrade cleanly to keyword search without caching the degraded result.
      searchEmbeddingService.embedQuery.mockRejectedValueOnce(new Error('upstream 503'));
      const errored = await provider.searchPublic({
        value: 'throw-query',
        mode: 'hybrid',
        limit: 10,
        rateLimitKey: '203.0.113.81',
      });
      expect(errored.mode).toBe('keyword');
      expect(errored.degraded).toBe(true);
      expect(
        Array.from(store.keys()).some(
          (key) => key.startsWith('search:public:result:') && store.get(key)?.degraded,
        ),
      ).toBe(false);
    });

    describe('single-file HTML contentFormat exclusions', () => {
      it('omits raw HTML/script bodies from static search-index.json while keeping title, category, and tags searchable', async () => {
        const provider = new SearchIndexProvider(
          {
            getPublicSearchIndexArticles: jest.fn().mockResolvedValue([
              {
                id: 71,
                pathname: 'interactive-pendulum',
                title: 'Double Pendulum Lab',
                category: 'Physics',
                tags: ['Simulation', 'Canvas'],
                contentFormat: 'html',
                content:
                  '<!doctype html><html><body><div>SecretHtmlNodeToken</div><script>const hiddenVectorToken = "do_not_index";</script></body></html>',
                createdAt: new Date('2026-12-10T00:00:00.000Z'),
                updatedAt: new Date('2026-12-11T00:00:00.000Z'),
              },
            ]),
          } as any,
          { getByOption: jest.fn().mockResolvedValue({ moments: [] }) } as any,
          {} as any,
          {} as any,
          {} as any,
        );

        await provider.generateSearchIndexFn('test');

        const parsed = readWrittenIndex();
        expect(parsed).toHaveLength(1);
        expect(parsed[0].title).toBe('Double Pendulum Lab');
        expect(parsed[0].tags).toEqual(['Simulation', 'Canvas']);
        expect(parsed[0].preview).toBe(HTML_ARTICLE_PREVIEW_TEXT);
        expect(parsed[0].searchText).toContain('double pendulum lab');
        expect(parsed[0].searchText).not.toContain('secrethtmlnodetoken');
        expect(parsed[0].searchText).not.toContain('do_not_index');
        expect(parsed[0].searchText).not.toContain('<script');
      });

      it('excludes tilde and blockquote-nested html-preview scripts from static search-index.json', async () => {
        const provider = new SearchIndexProvider(
          {
            getPublicSearchIndexArticles: jest.fn().mockResolvedValue([
              {
                id: 74,
                pathname: 'tilde-preview-post',
                title: 'Tilde Preview Post',
                category: 'Visual',
                tags: ['Canvas'],
                contentFormat: 'markdown',
                content: [
                  'Safe article summary text.',
                  '',
                  '~~~html-preview title="Tilde Card"',
                  '<div>tildeLeakDomToken</div>',
                  '<script>const tildeLeakVar = "forbidden";</script>',
                  '~~~',
                  '',
                  '> ```html-preview title="Quoted Card"',
                  '> <script>const quotedLeakVar = "forbidden";</script>',
                  '> ```',
                ].join('\n'),
                createdAt: new Date('2026-12-10T00:00:00.000Z'),
                updatedAt: new Date('2026-12-11T00:00:00.000Z'),
              },
            ]),
          } as any,
          { getByOption: jest.fn().mockResolvedValue({ moments: [] }) } as any,
          {} as any,
          {} as any,
          {} as any,
        );

        await provider.generateSearchIndexFn('test');

        const parsed = readWrittenIndex();
        expect(parsed).toHaveLength(1);
        expect(parsed[0].preview).toContain('Safe article summary text.');
        expect(parsed[0].searchText).not.toContain('tildeleakdomtoken');
        expect(parsed[0].searchText).not.toContain('tildeleakvar');
        expect(parsed[0].searchText).not.toContain('quotedleakvar');
      });

      it('omits raw HTML/script bodies from public and admin search chunks for articles and drafts', async () => {
        const { provider, structuredDataService } = createMockHarness({
          articleProvider: {
            getById: jest.fn().mockResolvedValue({
              id: 72,
              title: 'Shader Sandbox',
              pathname: 'shader-sandbox',
              category: 'Graphics',
              categories: ['Graphics'],
              tags: ['WebGL'],
              contentFormat: 'html',
              content:
                '<!doctype html><style>.secretCssClass{}</style><script>window.__chunkLeak = 999;</script>',
              hidden: false,
              private: false,
              deleted: false,
              createdAt: '2026-12-10T00:00:00.000Z',
              updatedAt: '2026-12-11T00:00:00.000Z',
            }),
          },
          draftProvider: {
            getById: jest.fn().mockResolvedValue({
              id: 73,
              title: 'Unpublished Shader Draft',
              category: 'Graphics',
              tags: ['WIP'],
              contentFormat: 'html',
              content: '<div>DraftHtmlLeakMarker</div><script>const draftLeak = true;</script>',
              deleted: false,
              createdAt: '2026-12-10T00:00:00.000Z',
              updatedAt: '2026-12-11T00:00:00.000Z',
            }),
          },
        });

        await provider.syncSource('article', 72);
        await provider.syncSource('draft', 73);

        const publicArticleWrite = structuredDataService.replaceSearchChunks.mock.calls.find(
          ([vis, type, id]) => vis === 'public' && type === 'article' && id === '72',
        );
        const adminArticleWrite = structuredDataService.replaceSearchChunks.mock.calls.find(
          ([vis, type, id]) => vis === 'admin' && type === 'article' && id === '72',
        );
        const adminDraftWrite = structuredDataService.replaceSearchChunks.mock.calls.find(
          ([vis, type, id]) => vis === 'admin' && type === 'draft' && id === '73',
        );

        expect(publicArticleWrite).toBeDefined();
        expect(adminArticleWrite).toBeDefined();
        expect(adminDraftWrite).toBeDefined();

        const serialized = JSON.stringify([
          publicArticleWrite![3],
          adminArticleWrite![3],
          adminDraftWrite![3],
        ]);
        expect(serialized).toContain('Shader Sandbox');
        expect(serialized).toContain('Unpublished Shader Draft');
        expect(serialized).not.toContain('secretCssClass');
        expect(serialized).not.toContain('__chunkLeak');
        expect(serialized).not.toContain('DraftHtmlLeakMarker');
        expect(serialized).not.toContain('draftLeak');
      });

      it('strips html-preview fences before applying publicMask rules matching "html" in chunks and search-index.json', async () => {
        const publicMaskProvider = new PublicMaskProvider({
          getSetting: jest.fn().mockResolvedValue({
            value: {
              ...defaultPublicMaskSetting,
              enabled: true,
              replacements: {
                custom: 'MASKED_WORD',
                secret: 'X-S',
                email: 'X-E',
                ip: 'X-I',
              },
              rules: [{ id: 'kw-html', enabled: true, type: 'keyword', pattern: 'html' }],
            },
          }),
        } as any);
        const articleDoc = {
          id: 75,
          pathname: 'masked-html-preview',
          title: 'Markdown html Demo',
          category: 'Graphics',
          categories: ['Graphics'],
          tags: ['Web'],
          contentFormat: 'markdown',
          content: [
            'Visible html prose.',
            '',
            '```html-preview title="Safe Widget Title"',
            '<script>const maskOrderLeak = "secret_mask_order";</script>',
            '```',
          ].join('\n'),
          hidden: false,
          private: false,
          deleted: false,
          createdAt: '2026-12-10T00:00:00.000Z',
          updatedAt: '2026-12-11T00:00:00.000Z',
        };
        const { provider, structuredDataService } = createMockHarness({
          publicMaskProvider,
          articleProvider: {
            getById: jest.fn().mockResolvedValue(articleDoc),
            getPublicSearchIndexArticles: jest.fn().mockResolvedValue([articleDoc]),
          },
        });

        await provider.syncSource('article', 75);
        const publicWrite = structuredDataService.replaceSearchChunks.mock.calls.find(
          ([vis, type, id]) => vis === 'public' && type === 'article' && id === '75',
        );
        expect(JSON.stringify(publicWrite)).toContain('Safe Widget Title');
        expect(JSON.stringify(publicWrite)).toContain('Visible MASKED_WORD prose.');
        expect(JSON.stringify(publicWrite)).not.toContain('secret_mask_order');

        await provider.generateSearchIndexFn('test');
        const parsed = readWrittenIndex();
        expect(parsed[0].preview).toContain('Safe Widget Title');
        expect(parsed[0].searchText).not.toContain('secret_mask_order');
      });

      it('rebuilds non-empty legacy search chunks once when chunker rules version is missing or outdated', async () => {
        let storedVersion: any = null;
        const getSetting = jest.fn(async () => (storedVersion ? { value: storedVersion } : null));
        const upsertSetting = jest.fn(async (_type: string, val: any) => {
          storedVersion = val;
        });

        const { provider, articleProvider } = createMockHarness({
          articleProvider: {
            getAll: jest.fn().mockResolvedValue([
              {
                id: 90,
                title: 'Existing Post',
                contentFormat: 'markdown',
                content: 'Body',
                tags: [],
                categories: ['Tech'],
                createdAt: new Date('2026-01-01T00:00:00.000Z'),
              },
            ]),
          },
          structuredDataService: {
            getSearchChunkStats: jest.fn().mockResolvedValue({
              pgvectorAvailable: true,
              vectorDimensions: 1024,
              totalChunks: 12,
              publicChunks: 6,
              adminChunks: 6,
              embeddedChunks: 12,
              pendingEmbeddingChunks: 0,
            }),
            getSetting,
            upsertSetting,
          },
        });

        await expect(provider.syncAllSourcesIfEmpty('upgrade')).resolves.toBe(true);
        expect(articleProvider.getAll).toHaveBeenCalled();
        expect(upsertSetting).toHaveBeenCalledWith(
          'searchChunkerRulesVersion',
          expect.objectContaining({ version: expect.any(String) }),
        );

        articleProvider.getAll.mockClear();
        await expect(provider.syncAllSourcesIfEmpty('second-boot')).resolves.toBe(false);
        expect(articleProvider.getAll).not.toHaveBeenCalled();
      });

      it('does not advance chunker rules version when source reads fail so the next startup retries rebuild', async () => {
        let storedVersion: any = null;
        const getSetting = jest.fn(async () => (storedVersion ? { value: storedVersion } : null));
        const upsertSetting = jest.fn(async (_type: string, val: any) => {
          storedVersion = val;
        });
        const getArticlesAll = jest
          .fn()
          .mockRejectedValueOnce(new Error('temporary read failure'))
          .mockResolvedValueOnce([
            {
              id: 91,
              title: 'Recovered Post',
              contentFormat: 'markdown',
              content: 'Safe prose',
              tags: [],
              categories: ['Tech'],
              createdAt: new Date('2026-01-01T00:00:00.000Z'),
            },
          ]);

        const { provider } = createMockHarness({
          articleProvider: { getAll: getArticlesAll },
          structuredDataService: {
            getSearchChunkStats: jest.fn().mockResolvedValue({
              pgvectorAvailable: true,
              vectorDimensions: 1024,
              totalChunks: 8,
              publicChunks: 4,
              adminChunks: 4,
              embeddedChunks: 8,
              pendingEmbeddingChunks: 0,
            }),
            getSetting,
            upsertSetting,
          },
        });

        await expect(provider.syncAllSourcesIfEmpty('transient-failure')).resolves.toBe(false);
        expect(upsertSetting).not.toHaveBeenCalled();

        await expect(provider.syncAllSourcesIfEmpty('retry-boot')).resolves.toBe(true);
        expect(upsertSetting).toHaveBeenCalledWith(
          'searchChunkerRulesVersion',
          expect.objectContaining({ version: expect.any(String) }),
        );
      });
    });

    it('short-circuits pure punctuation queries without calling paid embedding or chunk search', async () => {
      const { provider, structuredDataService, searchEmbeddingService } = createMockHarness();

      const res = await provider.searchPublic({ value: ' ... ！？ --- ', mode: 'hybrid' });

      expect(res).toEqual({
        total: 0,
        data: [],
        mode: 'keyword',
        semanticEnabled: true,
        pgvectorAvailable: true,
      });
      expect(searchEmbeddingService.embedQuery).not.toHaveBeenCalled();
      expect(structuredDataService.searchHybridChunks).not.toHaveBeenCalled();
    });

    it('excludes password-protected articles from public chunks and prevents rebuild snapshots from overwriting concurrent mutations', async () => {
      let resolveSnapshot!: (value: any[]) => void;
      const snapshotPromise = new Promise<any[]>((resolve) => {
        resolveSnapshot = resolve;
      });
      const replaceSearchChunks = jest.fn().mockResolvedValue(undefined);
      const deleteSearchChunks = jest.fn().mockResolvedValue(undefined);
      const deleteStaleSearchChunkSources = jest.fn().mockResolvedValue(undefined);

      const { provider } = createMockHarness({
        articleProvider: {
          getAll: jest.fn().mockReturnValue(snapshotPromise),
          getById: jest.fn().mockImplementation(async (id: number) => {
            if (id === 1) {
              return {
                id: 1,
                title: 'Fresh Edited Title',
                category: 'Tech',
                categories: ['Tech'],
                content: 'Fresh body',
                hidden: false,
                private: false,
                deleted: false,
                createdAt: '2026-12-01T00:00:00.000Z',
              };
            }
            if (id === 2) {
              return {
                id: 2,
                title: 'Password Article',
                category: 'Tech',
                categories: ['Tech'],
                password: 'secret',
                content: 'Protected body',
                hidden: false,
                private: false,
                deleted: false,
                createdAt: '2026-12-01T00:00:00.000Z',
              };
            }
            return null;
          }),
        },
        structuredDataService: {
          replaceSearchChunks,
          deleteSearchChunks,
          deleteStaleSearchChunkSources,
        },
      });

      const rebuildPromise = provider.rebuildAll({ backfillEmbeddings: false });
      await Promise.resolve();

      // Mutate article 1 while rebuild is still waiting on its initial snapshot.
      await provider.syncSource('article', 1);
      await provider.syncSource('article', 2);

      resolveSnapshot([
        {
          id: 1,
          title: 'Stale Snapshot Title',
          category: 'Tech',
          categories: ['Tech'],
          content: 'Stale body',
          hidden: false,
          private: false,
          deleted: false,
          createdAt: '2026-12-01T00:00:00.000Z',
        },
        {
          id: 2,
          title: 'Password Article',
          category: 'Tech',
          categories: ['Tech'],
          password: 'secret',
          content: 'Protected body',
          hidden: false,
          private: false,
          deleted: false,
          createdAt: '2026-12-01T00:00:00.000Z',
        },
        {
          id: 3,
          title: 'Public Snapshot Article',
          category: 'Tech',
          categories: ['Tech'],
          content: 'Snapshot body',
          hidden: false,
          private: false,
          deleted: false,
          createdAt: '2026-12-01T00:00:00.000Z',
        },
      ]);

      const status = await rebuildPromise;
      expect(status.phase).toBe('completed');

      const article1Writes = replaceSearchChunks.mock.calls.filter(
        ([, type, id]) => type === 'article' && id === '1',
      );
      expect(article1Writes.every((call) => call[3][0].title === 'Fresh Edited Title')).toBe(true);

      const publicArticle2Writes = replaceSearchChunks.mock.calls.filter(
        ([vis, type, id]) => vis === 'public' && type === 'article' && id === '2',
      );
      expect(publicArticle2Writes).toHaveLength(0);
      expect(deleteSearchChunks).toHaveBeenCalledWith('article', '2', 'public');

      const publicArticle3Writes = replaceSearchChunks.mock.calls.filter(
        ([vis, type, id]) => vis === 'public' && type === 'article' && id === '3',
      );
      expect(publicArticle3Writes).toHaveLength(1);
    });
  });
});
