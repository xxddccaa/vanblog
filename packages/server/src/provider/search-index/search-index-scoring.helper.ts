import { createHash } from 'node:crypto';
import type { SearchHybridRow } from 'src/storage/structured-data.search-chunks';
import {
  SEARCH_DEFAULT_DIMENSIONS,
  SEARCH_DEFAULT_LIMIT,
  SEARCH_MAX_LIMIT,
  type SearchMatchType,
  type SearchMode,
  type SearchReindexStatus,
  type SearchResponsePayload,
  type SearchResultItem,
  type SearchSourceType,
  type SearchVisibility,
} from 'src/types/search.dto';
import type { PublicMasker } from 'src/utils/publicMask';
import { buildChunkSnippet } from './search-chunker';
import type { UnifiedSearchResult } from './search-index-chunks.helper';

export const PUBLIC_SEARCH_RESULT_CACHE_TTL_SECONDS = 60;
export const PUBLIC_QUERY_VECTOR_CACHE_TTL_SECONDS = 300;
export const PUBLIC_SEMANTIC_EMBED_WINDOW_SECONDS = 60;
export const PUBLIC_SEMANTIC_EMBED_CLIENT_LIMIT = 6;
export const PUBLIC_SEMANTIC_EMBED_GLOBAL_LIMIT = 30;
export const SEARCH_CHUNKER_RULES_VERSION = 'v3-exclude-password-articles';
export const SEARCH_CHUNKER_RULES_SETTING_KEY = 'searchChunkerRulesVersion';

export function createInitialReindexState(): SearchReindexStatus {
  return {
    running: false,
    phase: 'idle',
    totalSources: 0,
    processedSources: 0,
    totalChunks: 0,
    publicChunks: 0,
    adminChunks: 0,
    embeddedChunks: 0,
    pendingChunks: 0,
    dimensions: SEARCH_DEFAULT_DIMENSIONS,
    pgvectorAvailable: false,
    semanticEnabled: false,
  };
}

export function clampSearchLimit(limit?: number): number {
  const parsed = Number(limit);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return SEARCH_DEFAULT_LIMIT;
  }
  return Math.min(SEARCH_MAX_LIMIT, Math.trunc(parsed));
}

export function normalizeSearchMode(mode?: string): SearchMode {
  if (mode === 'keyword' || mode === 'hybrid' || mode === 'auto') {
    return mode;
  }
  return 'auto';
}

export function normalizeCacheQuery(text: string): string {
  return String(text || '')
    .trim()
    .replace(/\s+/g, ' ');
}

export function isValidEmbeddingVector(vector: unknown): vector is number[] {
  return (
    Array.isArray(vector) &&
    vector.length > 0 &&
    vector.every((item) => typeof item === 'number' && Number.isFinite(item))
  );
}

export function buildPublicSearchResultCacheKey(params: {
  query: string;
  mode: SearchMode;
  limit: number;
  sourceTypes?: SearchSourceType[];
  embeddingProfile: string | null;
  maskVersion: string;
}): string {
  const types = Array.isArray(params.sourceTypes) ? [...params.sourceTypes].sort().join(',') : '';
  const digest = createHash('sha256')
    .update(
      `${params.embeddingProfile || ''}\0${params.maskVersion}\0${params.mode}\0${params.limit}\0${types}\0${params.query}`,
    )
    .digest('hex')
    .slice(0, 32);
  return `search:public:result:${digest}`;
}

export function buildSemanticEmbedClientCacheKey(rateLimitKey?: string): string {
  const normalizedIdentity = String(rateLimitKey || 'anonymous').trim() || 'anonymous';
  const clientDigest = createHash('sha256')
    .update(normalizedIdentity)
    .digest('hex')
    .slice(0, 32);
  return `search:public:embed:client:${clientDigest}`;
}

export function isValidCachedSearchPayload(cached: unknown): cached is SearchResponsePayload {
  if (!cached || typeof cached !== 'object') {
    return false;
  }
  const candidate = cached as Partial<SearchResponsePayload>;
  return (
    Array.isArray(candidate.data) &&
    typeof candidate.total === 'number' &&
    (candidate.mode === 'hybrid' || candidate.mode === 'keyword')
  );
}

export function resolveSearchSourceTypes(
  options: { type?: SearchSourceType; sourceTypes?: SearchSourceType[] },
  visibility: SearchVisibility,
): SearchSourceType[] | undefined {
  if (options.type) {
    return [options.type];
  }
  if (Array.isArray(options.sourceTypes) && options.sourceTypes.length > 0) {
    return options.sourceTypes;
  }
  return visibility === 'public' ? ['article', 'moment'] : undefined;
}

export function resolveSearchMatchType(row: SearchHybridRow): SearchMatchType {
  const hasKw = row.kw_rank !== null && row.kw_rank !== undefined;
  const hasSem = row.sem_rank !== null && row.sem_rank !== undefined;
  if (hasKw && hasSem) return 'hybrid';
  if (hasSem) return 'semantic';
  return 'keyword';
}

export function mapHybridRowToSearchResult(
  row: SearchHybridRow,
  rawQuery: string,
): SearchResultItem {
  const numericId = /^\d+$/.test(String(row.source_id)) ? Number(row.source_id) : row.source_id;
  const { snippet, snippetSegments } = buildChunkSnippet(row.content_plain || '', rawQuery);
  const createdAt = new Date(row.source_created_at).toISOString();
  const updatedAt = new Date(row.source_updated_at || row.source_created_at).toISOString();

  return {
    id: numericId,
    type: row.source_type,
    pathname: row.pathname || undefined,
    title: row.title,
    category: row.category || undefined,
    categories: Array.isArray(row.categories) ? row.categories : [],
    tags: Array.isArray(row.tags) ? row.tags : [],
    createdAt,
    updatedAt,
    preview: snippet,
    snippet,
    snippetSegments,
    heading: row.heading || undefined,
    headingAnchor: row.heading_anchor || undefined,
    matchType: resolveSearchMatchType(row),
    score: Number(row.rrf_score || 0),
  };
}

export function mapUnifiedToSearchResultItem(
  item: UnifiedSearchResult,
  rawQuery: string,
): SearchResultItem {
  const { snippet, snippetSegments } = buildChunkSnippet(item.preview || item.title || '', rawQuery);
  return {
    id: item.id,
    type: item.type,
    pathname: item.pathname,
    title: item.title,
    category: item.category,
    categories: item.categories || [],
    tags: item.tags || [],
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    preview: snippet || item.preview,
    snippet,
    snippetSegments,
    matchType: 'keyword',
    score: 0,
  };
}

export function maskPublicHybridSearchResult(
  result: SearchResultItem,
  contentPlain: string,
  rawQuery: string,
  masker: PublicMasker,
): SearchResultItem {
  const masked: SearchResultItem = { ...result };
  masked.title = masker.mask(masked.title);
  if (masked.category) {
    masked.category = masker.mask(masked.category);
  }
  if (Array.isArray(masked.categories)) {
    masked.categories = masked.categories.map((cat) => masker.mask(cat));
  }
  if (Array.isArray(masked.tags)) {
    masked.tags = masked.tags.map((tag) => masker.mask(tag));
  }
  if (masked.heading) {
    masked.heading = masker.mask(masked.heading);
  }
  const maskedPlain = masker.mask(contentPlain || '');
  const maskedSnippet = buildChunkSnippet(maskedPlain, rawQuery);
  masked.snippet = maskedSnippet.snippet;
  masked.preview = maskedSnippet.snippet;
  masked.snippetSegments = maskedSnippet.snippetSegments;
  return masked;
}

export function maskPublicLegacySearchResult(
  mapped: SearchResultItem,
  rawQuery: string,
  masker: PublicMasker,
): SearchResultItem {
  const snippet = masker.mask(mapped.snippet);
  return {
    ...mapped,
    title: masker.mask(mapped.title),
    snippet,
    preview: masker.mask(mapped.preview || ''),
    snippetSegments: buildChunkSnippet(snippet, rawQuery).snippetSegments,
  };
}
