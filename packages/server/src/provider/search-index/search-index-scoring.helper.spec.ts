import type { PublicMasker } from 'src/utils/publicMask';
import {
  SEARCH_CHUNKER_RULES_VERSION,
  buildPublicSearchResultCacheKey,
  buildSemanticEmbedClientCacheKey,
  clampSearchLimit,
  createInitialReindexState,
  isValidCachedSearchPayload,
  isValidEmbeddingVector,
  mapHybridRowToSearchResult,
  mapUnifiedToSearchResultItem,
  maskPublicHybridSearchResult,
  maskPublicLegacySearchResult,
  normalizeCacheQuery,
  normalizeSearchMode,
  resolveSearchMatchType,
  resolveSearchSourceTypes,
} from './search-index-scoring.helper';

const masker: PublicMasker = {
  active: true,
  version: 'v1',
  mask: (text: string) => text.replace(/secret/gi, '[MASK]'),
  hasHit: (text: string) => /secret/i.test(text),
  findHits: () => [],
};

describe('search-index-scoring.helper', () => {
  it('clamps limits, normalizes modes/queries, and validates vectors/payloads', () => {
    expect(clampSearchLimit(undefined)).toBeGreaterThan(0);
    expect(clampSearchLimit(999999)).toBeLessThan(999999);
    expect(normalizeSearchMode('hybrid')).toBe('hybrid');
    expect(normalizeSearchMode('bogus')).toBe('auto');
    expect(normalizeCacheQuery('  hello   world \n ')).toBe('hello world');
    expect(isValidEmbeddingVector([0.1, 0.2])).toBe(true);
    expect(isValidEmbeddingVector([0.1, Number.NaN])).toBe(false);
    expect(isValidEmbeddingVector([])).toBe(false);
    expect(isValidCachedSearchPayload({ data: [], total: 0, mode: 'hybrid' })).toBe(true);
    expect(isValidCachedSearchPayload({ data: [], total: 0, mode: 'other' })).toBe(false);
  });

  it('builds stable cache keys independent of sourceTypes order', () => {
    const keyA = buildPublicSearchResultCacheKey({
      query: 'nest',
      mode: 'auto',
      limit: 10,
      sourceTypes: ['moment', 'article'],
      embeddingProfile: 'p1',
      maskVersion: 'v1',
    });
    const keyB = buildPublicSearchResultCacheKey({
      query: 'nest',
      mode: 'auto',
      limit: 10,
      sourceTypes: ['article', 'moment'],
      embeddingProfile: 'p1',
      maskVersion: 'v1',
    });
    expect(keyA).toBe(keyB);
    expect(keyA).toMatch(/^search:public:result:[a-f0-9]{32}$/);
    expect(buildSemanticEmbedClientCacheKey('')).toBe(
      buildSemanticEmbedClientCacheKey('anonymous'),
    );
  });

  it('resolves source types, match types, maps rows, and masks public results', () => {
    expect(resolveSearchSourceTypes({}, 'public')).toEqual(['article', 'moment']);
    expect(resolveSearchSourceTypes({}, 'admin')).toBeUndefined();
    expect(resolveSearchSourceTypes({ type: 'draft' }, 'public')).toEqual(['draft']);

    const baseRow = {
      source_id: '42',
      source_type: 'article' as const,
      pathname: 'post-42',
      title: 'Secret title',
      category: 'Secret cat',
      categories: ['Secret cat'],
      tags: ['secret'],
      heading: 'Secret head',
      heading_anchor: 'secret-head',
      content_plain: 'A secret sentence',
      source_created_at: '2026-01-01T00:00:00.000Z',
      source_updated_at: '2026-01-02T00:00:00.000Z',
      kw_rank: 1,
      sem_rank: 2,
      rrf_score: 0.42,
    };
    expect(resolveSearchMatchType(baseRow)).toBe('hybrid');
    expect(resolveSearchMatchType({ ...baseRow, kw_rank: null })).toBe('semantic');
    expect(resolveSearchMatchType({ ...baseRow, sem_rank: null })).toBe('keyword');

    const mapped = mapHybridRowToSearchResult(baseRow, 'secret');
    expect(mapped.id).toBe(42);
    const masked = maskPublicHybridSearchResult(mapped, baseRow.content_plain, 'secret', masker);
    expect(masked.title).toBe('[MASK] title');
    expect(masked.category).toBe('[MASK] cat');
    expect(masked.heading).toBe('[MASK] head');
    expect(masked.snippet).not.toContain('secret');

    const legacy = mapUnifiedToSearchResultItem(
      {
        type: 'moment',
        id: 5,
        title: 'Secret moment',
        preview: 'secret text',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      'secret',
    );
    expect(maskPublicLegacySearchResult(legacy, 'secret', masker).title).toBe('[MASK] moment');
    expect(createInitialReindexState().phase).toBe('idle');
    expect(SEARCH_CHUNKER_RULES_VERSION).toBe('v3-exclude-password-articles');
  });
});
