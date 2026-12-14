export type SearchMode = 'auto' | 'keyword' | 'hybrid';

export type SearchVisibility = 'public' | 'admin';

export type SearchSourceType = 'article' | 'moment' | 'draft' | 'document' | 'mindmap';

export type SearchMatchType = 'keyword' | 'semantic' | 'hybrid';

export const SEARCH_DEFAULT_MODEL = 'BAAI/bge-m3';
export const SEARCH_DEFAULT_DIMENSIONS = 1024;
export const SEARCH_DIMENSION_MIN = 64;
export const SEARCH_DIMENSION_MAX = 4000;
export const SEARCH_DEFAULT_LIMIT = 20;
export const SEARCH_MAX_LIMIT = 100;

export interface SearchSetting {
  semanticEnabled: boolean;
  baseUrl: string;
  apiKey: string;
  model: string;
  dimensions: number;
}

export interface AdminSearchSetting {
  semanticEnabled: boolean;
  baseUrl: string;
  apiKey: string;
  apiKeySet: boolean;
  model: string;
  dimensions: number;
}

export const defaultSearchSetting: SearchSetting = {
  semanticEnabled: false,
  baseUrl: '',
  apiKey: '',
  model: SEARCH_DEFAULT_MODEL,
  dimensions: SEARCH_DEFAULT_DIMENSIONS,
};

export interface SearchSnippetSegment {
  text: string;
  highlight: boolean;
}

export interface SearchResultItem {
  id: number | string;
  type: SearchSourceType;
  pathname?: string;
  title: string;
  category?: string;
  categories?: string[];
  tags?: string[];
  createdAt: string;
  updatedAt: string;
  preview?: string;
  snippet: string;
  snippetSegments: SearchSnippetSegment[];
  heading?: string;
  headingAnchor?: string;
  matchType: SearchMatchType;
  score: number;
}

export interface SearchResponsePayload {
  total: number;
  data: SearchResultItem[];
  mode: 'keyword' | 'hybrid';
  semanticEnabled: boolean;
  pgvectorAvailable: boolean;
  degraded?: boolean;
}

export interface SearchChunkInput {
  visibility: SearchVisibility;
  sourceType: SearchSourceType;
  sourceId: string;
  chunkIndex: number;
  pathname?: string | null;
  title: string;
  heading?: string | null;
  headingAnchor?: string | null;
  category?: string | null;
  categories: string[];
  tags: string[];
  author?: string | null;
  contentPlain: string;
  tokenizedTitle: string;
  tokenizedMeta: string;
  tokenizedHeading: string;
  tokenizedContent: string;
  contentHash: string;
  sourceCreatedAt: Date;
  sourceUpdatedAt: Date;
}

export interface SearchChunkStats {
  pgvectorAvailable: boolean;
  vectorDimensions: number;
  totalChunks: number;
  publicChunks: number;
  adminChunks: number;
  embeddedChunks: number;
  pendingEmbeddingChunks: number;
}

export interface SearchReindexStatus {
  running: boolean;
  phase: 'idle' | 'syncing_chunks' | 'embedding_backfill' | 'completed' | 'failed';
  totalSources: number;
  processedSources: number;
  totalChunks: number;
  publicChunks: number;
  adminChunks: number;
  embeddedChunks: number;
  pendingChunks: number;
  dimensions: number;
  pgvectorAvailable: boolean;
  semanticEnabled: boolean;
  startedAt?: string;
  finishedAt?: string;
  lastError?: string;
}

export interface SearchEmbeddingTestResult {
  ok: boolean;
  model: string;
  dimensions: number;
  expectedDimensions: number;
  dimensionMismatch: boolean;
  latencyMs: number;
  pgvectorAvailable: boolean;
  message: string;
}
