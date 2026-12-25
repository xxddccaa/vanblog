import { BadRequestException } from '@nestjs/common';
import { config } from 'src/config';
import { SearchController } from './search.controller';

describe('SearchController', () => {
  const originalDemo = config.demo;

  afterEach(() => {
    config.demo = originalDemo;
    jest.restoreAllMocks();
  });

  const createController = (overrides: Record<string, any> = {}) => {
    const searchIndexProvider = {
      searchAdmin: jest.fn().mockResolvedValue({
        total: 1,
        data: [
          {
            id: 42,
            type: 'article',
            title: 'Hybrid Search',
            snippet: 'Hybrid snippet',
            snippetSegments: [{ text: 'Hybrid', highlight: true }],
            matchType: 'hybrid',
            score: 0.03,
            createdAt: '2026-12-01T00:00:00.000Z',
            updatedAt: '2026-12-02T00:00:00.000Z',
          },
        ],
        mode: 'hybrid',
        semanticEnabled: true,
        pgvectorAvailable: true,
      }),
      getStatus: jest.fn().mockResolvedValue({
        running: false,
        phase: 'completed',
        totalSources: 10,
        processedSources: 10,
        totalChunks: 20,
        publicChunks: 10,
        adminChunks: 10,
        embeddedChunks: 20,
        pendingChunks: 0,
        dimensions: 1024,
        pgvectorAvailable: true,
        semanticEnabled: true,
        stats: {
          pgvectorAvailable: true,
          vectorDimensions: 1024,
          totalChunks: 20,
          publicChunks: 10,
          adminChunks: 10,
          embeddedChunks: 20,
          pendingEmbeddingChunks: 0,
        },
        reindex: {
          running: false,
          phase: 'completed',
          totalSources: 10,
          processedSources: 10,
          totalChunks: 20,
          publicChunks: 10,
          adminChunks: 10,
          embeddedChunks: 20,
          pendingChunks: 0,
          dimensions: 1024,
          pgvectorAvailable: true,
          semanticEnabled: true,
        },
      }),
      getReindexStatus: jest.fn().mockReturnValue({
        running: true,
        phase: 'embedding_backfill',
        totalSources: 10,
        processedSources: 10,
        totalChunks: 20,
        publicChunks: 10,
        adminChunks: 10,
        embeddedChunks: 12,
        pendingChunks: 8,
        dimensions: 1024,
        pgvectorAvailable: true,
        semanticEnabled: true,
      }),
      startReindexInBackground: jest.fn().mockReturnValue({
        running: true,
        phase: 'syncing_chunks',
        totalSources: 0,
        processedSources: 0,
        totalChunks: 0,
        publicChunks: 0,
        adminChunks: 0,
        embeddedChunks: 0,
        pendingChunks: 0,
        dimensions: 1024,
        pgvectorAvailable: true,
        semanticEnabled: true,
      }),
      ...overrides.searchIndexProvider,
    };

    const settingProvider = {
      getSearchSetting: jest.fn().mockResolvedValue({
        semanticEnabled: true,
        baseUrl: 'https://api.example.com/v1',
        apiKey: 'stored-secret-key',
        model: 'BAAI/bge-m3',
        dimensions: 1024,
      }),
      ...overrides.settingProvider,
    };

    const searchEmbeddingService = {
      testConnection: jest.fn().mockResolvedValue({
        ok: true,
        model: 'BAAI/bge-m3',
        dimensions: 1024,
        expectedDimensions: 1024,
        dimensionMismatch: false,
        latencyMs: 42,
        pgvectorAvailable: true,
        message: 'Embedding connection succeeded',
      }),
      ...overrides.searchEmbeddingService,
    };

    const structuredDataService = {
      isPgvectorAvailable: jest.fn().mockResolvedValue(true),
      ...overrides.structuredDataService,
    };

    return {
      controller: new SearchController(
        searchIndexProvider as any,
        settingProvider as any,
        searchEmbeddingService as any,
        structuredDataService as any,
      ),
      searchIndexProvider,
      settingProvider,
      searchEmbeddingService,
      structuredDataService,
    };
  };

  it('delegates admin search with clamped limit, mode, and optional type filter', async () => {
    const { controller, searchIndexProvider } = createController();

    const result = await controller.searchAllContent('pgvector', '999', 'hybrid', 'document');

    expect(searchIndexProvider.searchAdmin).toHaveBeenCalledWith({
      value: 'pgvector',
      limit: 100,
      mode: 'hybrid',
      type: 'document',
    });
    expect(result.statusCode).toBe(200);
    expect(result.data.total).toBe(1);
    expect(result.data.mode).toBe('hybrid');
  });

  it('rejects non-string, null-byte, and oversized admin search queries', async () => {
    const { controller, searchIndexProvider } = createController();

    await expect(controller.searchAllContent(['a', 'b'] as any)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(controller.searchAllContent('foo\0bar')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(controller.searchAllContent('x'.repeat(201))).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(searchIndexProvider.searchAdmin).not.toHaveBeenCalled();

    await controller.searchAllContent(undefined as any);
    expect(searchIndexProvider.searchAdmin).toHaveBeenCalledWith({
      value: '',
      limit: 20,
      mode: 'auto',
      type: undefined,
    });
  });

  it('restricts scoped content:read API tokens to non-mindmap sources on /api/admin/search/all', async () => {
    const { controller, searchIndexProvider } = createController();
    const scopedReq = {
      user: {
        id: 0,
        tokenType: 'api',
        scopes: ['content:read'],
      },
    } as any;

    await controller.searchAllContent('pgvector', '15', 'hybrid', undefined, scopedReq);
    expect(searchIndexProvider.searchAdmin).toHaveBeenLastCalledWith({
      value: 'pgvector',
      limit: 15,
      mode: 'hybrid',
      type: undefined,
      sourceTypes: ['article', 'moment', 'draft', 'document'],
    });

    await controller.searchAllContent('pgvector', '10', 'auto', 'document', scopedReq);
    expect(searchIndexProvider.searchAdmin).toHaveBeenLastCalledWith({
      value: 'pgvector',
      limit: 10,
      mode: 'auto',
      type: 'document',
    });

    await expect(
      controller.searchAllContent('pgvector', '10', 'auto', 'mindmap', scopedReq),
    ).rejects.toThrow('admin:full');

    const fullReq = {
      user: {
        id: 0,
        tokenType: 'api',
        scopes: ['content:read', 'admin:full'],
      },
    } as any;
    await controller.searchAllContent('pgvector', '10', 'auto', 'mindmap', fullReq);
    expect(searchIndexProvider.searchAdmin).toHaveBeenLastCalledWith({
      value: 'pgvector',
      limit: 10,
      mode: 'auto',
      type: 'mindmap',
    });
  });

  it('returns search index status and reindex progress', async () => {
    const { controller } = createController();

    const statusRes = await controller.getStatus();
    expect(statusRes.statusCode).toBe(200);
    expect(statusRes.data.embeddedChunks).toBe(20);
    expect(statusRes.data.stats.embeddedChunks).toBe(20);
    expect(statusRes.data.reindex.phase).toBe('completed');

    const reindexStatusRes = await controller.getReindexStatus();
    expect(reindexStatusRes.statusCode).toBe(200);
    expect(reindexStatusRes.data.phase).toBe('embedding_backfill');
  });

  it('triggers background reindex with missing-embedding option and blocks demo sites', async () => {
    const { controller, searchIndexProvider } = createController();
    config.demo = false;

    const okRes = await controller.startReindex({
      backfillEmbeddings: true,
      onlyMissingEmbeddings: true,
    });
    expect(okRes.statusCode).toBe(200);
    expect(searchIndexProvider.startReindexInBackground).toHaveBeenCalledWith({
      backfillEmbeddings: true,
      onlyMissingEmbeddings: true,
    });

    config.demo = true;
    const demoRes = await controller.startReindex({});
    expect(demoRes.statusCode).toBe(401);
  });

  it('reuses stored apiKey only for matching baseUrl, blocks key forwarding to changed baseUrl, and rejects private URLs', async () => {
    const { controller, searchEmbeddingService } = createController();
    config.demo = false;

    const sameHostRes = await controller.testEmbeddingConnection({
      baseUrl: 'https://api.example.com/v1/',
      apiKey: '',
      model: 'BAAI/bge-m3',
      dimensions: 1024,
    });

    expect(sameHostRes.statusCode).toBe(200);
    expect(searchEmbeddingService.testConnection).toHaveBeenCalledWith(
      {
        semanticEnabled: true,
        baseUrl: 'https://api.example.com/v1',
        apiKey: 'stored-secret-key',
        model: 'BAAI/bge-m3',
        dimensions: 1024,
      },
      true,
    );

    await expect(
      controller.testEmbeddingConnection({
        baseUrl: 'https://custom.example.com/v1/',
        apiKey: '',
        model: 'text-embedding-3-small',
        dimensions: 512,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    const explicitKeyRes = await controller.testEmbeddingConnection({
      baseUrl: 'https://custom.example.com/v1/',
      apiKey: 'new-explicit-key',
      model: 'text-embedding-3-small',
      dimensions: 512,
    });
    expect(explicitKeyRes.statusCode).toBe(200);
    expect(searchEmbeddingService.testConnection).toHaveBeenLastCalledWith(
      {
        semanticEnabled: true,
        baseUrl: 'https://custom.example.com/v1',
        apiKey: 'new-explicit-key',
        model: 'text-embedding-3-small',
        dimensions: 512,
      },
      true,
    );

    await expect(
      controller.testEmbeddingConnection({
        baseUrl: 'http://127.0.0.1:8080/v1',
        apiKey: 'new-explicit-key',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
