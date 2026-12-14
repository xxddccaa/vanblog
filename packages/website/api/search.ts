import { getArticlePath } from '../utils/getArticlePath';

export type SearchMode = 'auto' | 'keyword' | 'hybrid';
export type SearchMatchType = 'keyword' | 'semantic' | 'hybrid';

export interface SearchSnippetSegment {
  text: string;
  highlight: boolean;
}

export interface SearchResultItem {
  id: number | string;
  type?: string;
  pathname?: string;
  title: string;
  category?: string;
  categories?: string[];
  tags?: string[];
  createdAt: string;
  updatedAt: string;
  preview?: string;
  snippet?: string;
  snippetSegments?: SearchSnippetSegment[];
  heading?: string;
  headingAnchor?: string;
  matchType?: SearchMatchType;
  score?: number;
}

export interface SearchApiResponse {
  total: number;
  data: SearchResultItem[];
  mode?: 'keyword' | 'hybrid';
  semanticEnabled?: boolean;
  pgvectorAvailable?: boolean;
  degraded?: boolean;
}

export interface SearchPublicArticlesOptions {
  mode?: SearchMode;
  limit?: number;
  signal?: AbortSignal;
}

export interface SearchIndexItem {
  title: string;
  id: number;
  pathname?: string;
  category: string;
  categories?: string[];
  tags: string[];
  updatedAt: string;
  createdAt: string;
  preview?: string;
  searchText?: string;
}

export function filterSearchIndex(index: SearchIndexItem[], keyword: string) {
  const normalized = keyword.trim().toLowerCase();
  if (!normalized) {
    return [];
  }

  return index
    .filter((item) => {
      const categories =
        Array.isArray(item.categories) && item.categories.length
          ? item.categories
          : item.category
            ? [item.category]
            : [];
      const haystack =
        item.searchText ||
        [item.title, categories.join(' '), item.category, (item.tags || []).join(' '), item.preview || '']
          .join(' ')
          .toLowerCase();
      return haystack.includes(normalized);
    })
    .sort((left, right) => {
      const leftText = left.searchText || left.title.toLowerCase();
      const rightText = right.searchText || right.title.toLowerCase();
      const leftStartsWithTitle = left.title.toLowerCase().startsWith(normalized);
      const rightStartsWithTitle = right.title.toLowerCase().startsWith(normalized);

      if (leftStartsWithTitle !== rightStartsWithTitle) {
        return leftStartsWithTitle ? -1 : 1;
      }

      const leftIncludesTitle = leftText.includes(normalized);
      const rightIncludesTitle = rightText.includes(normalized);
      if (leftIncludesTitle !== rightIncludesTitle) {
        return leftIncludesTitle ? -1 : 1;
      }

      return new Date(right.updatedAt || right.createdAt).getTime() - new Date(left.updatedAt || left.createdAt).getTime();
    });
}

function emptySearchResponse(mode?: SearchMode): SearchApiResponse {
  return {
    total: 0,
    data: [],
    mode: mode === 'hybrid' ? 'hybrid' : 'keyword',
    semanticEnabled: false,
    pgvectorAvailable: false,
  };
}

function normalizeSearchResponse(payload: any, requestedMode?: SearchMode): SearchApiResponse {
  const raw = payload && typeof payload === 'object' && 'data' in payload && typeof payload.statusCode === 'number'
    ? payload.data
    : payload?.data && !Array.isArray(payload.data)
      ? payload.data
      : payload;

  const items: SearchResultItem[] = Array.isArray(raw?.data) ? raw.data : [];
  const total = typeof raw?.total === 'number' ? raw.total : items.length;
  const responseMode =
    raw?.mode === 'hybrid' || raw?.mode === 'keyword'
      ? raw.mode
      : requestedMode === 'hybrid'
        ? 'hybrid'
        : 'keyword';

  const normalized: SearchApiResponse = {
    total,
    data: items,
    mode: responseMode,
  };

  if (typeof raw?.semanticEnabled === 'boolean') {
    normalized.semanticEnabled = raw.semanticEnabled;
  }
  if (typeof raw?.pgvectorAvailable === 'boolean') {
    normalized.pgvectorAvailable = raw.pgvectorAvailable;
  }
  if (typeof raw?.degraded === 'boolean') {
    normalized.degraded = raw.degraded;
  }

  return normalized;
}

export function getSearchResultHref(item: SearchResultItem): string {
  if (item.type === 'moment') {
    return '/moment';
  }

  const basePath = `/post/${getArticlePath({
    id: item.id as number,
    pathname: item.pathname,
  })}`;
  const anchor = typeof item.headingAnchor === 'string' ? item.headingAnchor.trim() : '';
  return anchor ? `${basePath}#${encodeURIComponent(anchor)}` : basePath;
}

export async function searchPublicArticles(
  query: string,
  options: SearchPublicArticlesOptions = {},
): Promise<SearchApiResponse> {
  const normalized = query.trim();
  if (!normalized) {
    return emptySearchResponse(options.mode);
  }

  const params = new URLSearchParams({ value: normalized });
  if (options.mode) {
    params.set('mode', options.mode);
  }
  if (typeof options.limit === 'number' && Number.isFinite(options.limit) && options.limit > 0) {
    params.set('limit', String(Math.floor(options.limit)));
  }

  const res = await fetch(`/api/public/search?${params.toString()}`, {
    signal: options.signal,
  });
  if (!res.ok) {
    throw new Error(`Search request failed with status ${res.status}`);
  }

  const json = await res.json();
  if (json && typeof json === 'object' && typeof json.statusCode === 'number' && json.statusCode >= 400) {
    throw new Error(typeof json.message === 'string' ? json.message : `Search request failed with status ${json.statusCode}`);
  }

  return normalizeSearchResponse(json, options.mode);
}

export async function searchArticles(str: string): Promise<SearchResultItem[]> {
  return (await searchPublicArticles(str)).data;
}
