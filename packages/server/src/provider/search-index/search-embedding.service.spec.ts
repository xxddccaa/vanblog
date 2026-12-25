import axios from 'axios';
import { BadRequestException } from '@nestjs/common';
import {
  buildQueryVectorCacheKey,
  QUERY_VECTOR_CACHE_PREFIX,
  SearchEmbeddingService,
} from './search-embedding.service';
import { SearchSetting } from 'src/types/search.dto';

jest.mock('axios');

const mockedAxios = axios as jest.Mocked<typeof axios>;

describe('SearchEmbeddingService', () => {
  const baseSetting: SearchSetting = {
    semanticEnabled: true,
    baseUrl: 'https://api.example.com/v1/',
    apiKey: 'secret-key',
    model: 'BAAI/bge-m3',
    dimensions: 4,
  };

  beforeEach(() => {
    mockedAxios.post.mockReset();
  });

  it('batches embedding requests in groups of 16, truncates long inputs, and preserves index order', async () => {
    const vectors = Array.from({ length: 18 }, (_, i) => [i + 0.1, 0.2, 0.3, 0.4]);
    mockedAxios.post
      .mockResolvedValueOnce({
        data: {
          data: vectors
            .slice(0, 16)
            .reverse()
            .map((embedding, revIdx) => ({
              index: 15 - revIdx,
              embedding,
            })),
        },
      } as any)
      .mockResolvedValueOnce({
        data: {
          data: vectors.slice(16).map((embedding, idx) => ({
            index: idx,
            embedding,
          })),
        },
      } as any);

    const service = new SearchEmbeddingService();
    const longInput = 'a'.repeat(6500);
    const inputs = [longInput, ...Array.from({ length: 17 }, (_, idx) => `chunk-${idx}`)];

    const result = await service.embedTexts(inputs, baseSetting);

    expect(result).toEqual(vectors);
    expect(mockedAxios.post).toHaveBeenCalledTimes(2);
    expect(mockedAxios.post.mock.calls[0][0]).toBe('https://api.example.com/v1/embeddings');
    expect((mockedAxios.post.mock.calls[0][1] as any).input).toHaveLength(16);
    expect((mockedAxios.post.mock.calls[0][1] as any).input[0]).toHaveLength(6000);
    expect((mockedAxios.post.mock.calls[1][1] as any).input).toHaveLength(2);
    expect(mockedAxios.post.mock.calls[0][2]).toEqual(
      expect.objectContaining({
        maxRedirects: 0,
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer secret-key',
        },
      }),
    );
  });

  it('rejects private/localhost URLs via SSRF validation', async () => {
    const service = new SearchEmbeddingService();

    await expect(
      service.embedTexts(['hello'], {
        ...baseSetting,
        baseUrl: 'http://127.0.0.1:8080/v1',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(mockedAxios.post).not.toHaveBeenCalled();
  });

  it('rejects dimension mismatches and invalid vectors', async () => {
    mockedAxios.post.mockResolvedValueOnce({
      data: {
        data: [{ index: 0, embedding: [0.1, 0.2] }],
      },
    } as any);

    const service = new SearchEmbeddingService();

    await expect(service.embedTexts(['hello'], baseSetting)).rejects.toThrow(
      'Embedding dimension mismatch: expected 4, got 2',
    );
  });

  it('caches query embeddings for 24 hours and degrades silently on upstream timeout/failure', async () => {
    const store = new Map<string, any>();
    const cacheProvider = {
      get: jest.fn(async (key: string) => store.get(key) ?? null),
      set: jest.fn(async (key: string, val: any) => {
        store.set(key, val);
      }),
    };
    const service = new SearchEmbeddingService(cacheProvider as any);

    mockedAxios.post.mockResolvedValueOnce({
      data: { data: [{ index: 0, embedding: [0.1, 0.2, 0.3, 0.4] }] },
    } as any);

    const first = await service.embedQuery('  pgvector   search ', baseSetting);
    const second = await service.embedQuery('pgvector search', baseSetting);

    const expectedKey = buildQueryVectorCacheKey('pgvector search', baseSetting);

    expect(expectedKey.startsWith(QUERY_VECTOR_CACHE_PREFIX)).toBe(true);
    expect(expectedKey.startsWith('search:qvec:')).toBe(false);
    expect(first).toEqual({
      vector: [0.1, 0.2, 0.3, 0.4],
      cached: false,
      degraded: false,
    });
    expect(second).toEqual({
      vector: [0.1, 0.2, 0.3, 0.4],
      cached: true,
      degraded: false,
    });
    expect(cacheProvider.set).toHaveBeenCalledWith(expectedKey, [0.1, 0.2, 0.3, 0.4], 86400);
    expect(mockedAxios.post).toHaveBeenCalledTimes(1);

    mockedAxios.post.mockResolvedValueOnce({
      data: { data: [{ index: 0, embedding: [0.9, 0.8, 0.7, 0.6] }] },
    } as any);
    const otherEndpoint = await service.embedQuery('pgvector search', {
      ...baseSetting,
      baseUrl: 'https://other.example.com/v1',
    });
    expect(otherEndpoint).toEqual({
      vector: [0.9, 0.8, 0.7, 0.6],
      cached: false,
      degraded: false,
    });
    expect(mockedAxios.post).toHaveBeenCalledTimes(2);
    expect(mockedAxios.post.mock.calls[0][2]).toEqual(
      expect.objectContaining({
        timeout: 1500,
      }),
    );

    mockedAxios.post.mockRejectedValueOnce(new Error('timeout of 1500ms exceeded'));
    const degraded = await service.embedQuery('unseen query', baseSetting);
    expect(degraded).toEqual({
      vector: null,
      cached: false,
      degraded: true,
    });
  });

  it('skips internal cache reads and writes when useCache is false', async () => {
    const cacheProvider = {
      get: jest.fn(),
      set: jest.fn(),
    };
    const service = new SearchEmbeddingService(cacheProvider as any);
    mockedAxios.post.mockResolvedValueOnce({
      data: { data: [{ index: 0, embedding: [0.2, 0.3, 0.4, 0.5] }] },
    } as any);

    const res = await service.embedQuery('bypass cache', baseSetting, { useCache: false });

    expect(res).toEqual({
      vector: [0.2, 0.3, 0.4, 0.5],
      cached: false,
      degraded: false,
    });
    expect(cacheProvider.get).not.toHaveBeenCalled();
    expect(cacheProvider.set).not.toHaveBeenCalled();
  });

  it('tests connection and detects dimension mismatches cleanly', async () => {
    const service = new SearchEmbeddingService();

    mockedAxios.post.mockResolvedValueOnce({
      data: { data: [{ index: 0, embedding: [0.1, 0.2, 0.3, 0.4] }] },
    } as any);
    const okRes = await service.testConnection(baseSetting, true);
    expect(okRes).toEqual(
      expect.objectContaining({
        ok: true,
        model: 'BAAI/bge-m3',
        dimensions: 4,
        expectedDimensions: 4,
        dimensionMismatch: false,
        pgvectorAvailable: true,
      }),
    );
    expect(mockedAxios.post).toHaveBeenCalledWith(
      'https://api.example.com/v1/embeddings',
      expect.objectContaining({ input: ['vanblog search probe'] }),
      expect.any(Object),
    );

    mockedAxios.post.mockResolvedValueOnce({
      data: { data: [{ index: 0, embedding: [0.1, 0.2] }] },
    } as any);
    const mismatchRes = await service.testConnection(baseSetting, false);
    expect(mismatchRes).toEqual(
      expect.objectContaining({
        ok: false,
        dimensions: 2,
        expectedDimensions: 4,
        dimensionMismatch: true,
        pgvectorAvailable: false,
      }),
    );
  });

  it('opens a per-profile circuit breaker after 3 consecutive failures, isolates config changes, and resets on recovery', async () => {
    jest.useFakeTimers();
    try {
      jest.setSystemTime(new Date('2026-12-26T00:00:00.000Z'));
      const service = new SearchEmbeddingService();

      mockedAxios.post.mockRejectedValue(new Error('upstream timeout'));
      for (let i = 0; i < 3; i += 1) {
        await expect(service.embedQuery(`failing-${i}`, baseSetting)).resolves.toEqual({
          vector: null,
          cached: false,
          degraded: true,
        });
      }
      expect(mockedAxios.post).toHaveBeenCalledTimes(3);

      // Circuit is open for the failing profile so follow-up queries degrade without hitting axios.
      await expect(service.embedQuery('blocked-during-open', baseSetting)).resolves.toEqual({
        vector: null,
        cached: false,
        degraded: true,
      });
      expect(mockedAxios.post).toHaveBeenCalledTimes(3);

      // Different config (endpoint or API key) stays isolated and can succeed immediately.
      mockedAxios.post.mockResolvedValueOnce({
        data: { data: [{ index: 0, embedding: [0.5, 0.4, 0.3, 0.2] }] },
      } as any);
      await expect(
        service.embedQuery('rotated-key', { ...baseSetting, apiKey: 'rotated-key' }),
      ).resolves.toEqual({
        vector: [0.5, 0.4, 0.3, 0.2],
        cached: false,
        degraded: false,
      });
      expect(mockedAxios.post).toHaveBeenCalledTimes(4);

      // After the 30s cooldown, a successful probe closes and resets the breaker.
      jest.advanceTimersByTime(30_001);
      mockedAxios.post.mockResolvedValueOnce({
        data: { data: [{ index: 0, embedding: [0.1, 0.2, 0.3, 0.4] }] },
      } as any);
      await expect(service.embedQuery('recovered', baseSetting)).resolves.toEqual({
        vector: [0.1, 0.2, 0.3, 0.4],
        cached: false,
        degraded: false,
      });
      expect(mockedAxios.post).toHaveBeenCalledTimes(5);
    } finally {
      jest.useRealTimers();
    }
  });

  it('aborts testConnection via AbortController hard timeout when upstream stalls', async () => {
    jest.useFakeTimers();
    try {
      const service = new SearchEmbeddingService();
      mockedAxios.post.mockImplementationOnce((_url, _body, config: any) => {
        return new Promise((_resolve, reject) => {
          config.signal.addEventListener('abort', () => {
            reject(new Error('aborted by hard timeout'));
          });
        });
      });

      const promise = service.testConnection(baseSetting, true);
      jest.advanceTimersByTime(10_000);
      const res = await promise;

      expect(res.ok).toBe(false);
      expect(res.message).toContain('aborted by hard timeout');
      expect(mockedAxios.post.mock.calls[0][2]?.signal).toBeInstanceOf(AbortSignal);
    } finally {
      jest.useRealTimers();
    }
  });
});
