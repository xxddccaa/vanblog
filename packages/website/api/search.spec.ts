import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  filterSearchIndex,
  getSearchResultHref,
  searchArticles,
  searchPublicArticles,
} from './search';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('filterSearchIndex', () => {
  const index = [
    {
      id: 1,
      title: 'Cloudflare Cache Strategy',
      category: 'Architecture',
      tags: ['cloudflare', 'cache'],
      createdAt: '2024-01-01T00:00:00.000Z',
      updatedAt: '2024-01-02T00:00:00.000Z',
      preview: 'Move dynamic fragments out of stable HTML.',
      searchText:
        'cloudflare cache strategy architecture cloudflare cache move dynamic fragments out of stable html',
    },
    {
      id: 2,
      title: 'Edge Friendly Search',
      category: 'Search',
      tags: ['index'],
      createdAt: '2024-01-01T00:00:00.000Z',
      updatedAt: '2024-01-03T00:00:00.000Z',
      preview: 'Serve a static search index from the edge.',
      searchText: 'edge friendly search search index serve a static search index from the edge',
    },
  ];

  it('matches against the normalized search text', () => {
    const result = filterSearchIndex(index, 'stable html');
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe(1);
  });

  it('prefers title prefix matches over generic content matches', () => {
    const result = filterSearchIndex(index, 'edge');
    expect(result[0].id).toBe(2);
  });

  it('matches categories arrays when normalized search text is absent', () => {
    const result = filterSearchIndex(
      [
        {
          id: 3,
          title: 'Multi Column Post',
          category: 'Architecture',
          categories: ['Architecture', 'Frontend'],
          tags: [],
          createdAt: '2024-01-01T00:00:00.000Z',
          updatedAt: '2024-01-04T00:00:00.000Z',
          preview: 'A post in multiple categories.',
        },
      ],
      'frontend',
    );

    expect(result).toHaveLength(1);
    expect(result[0].id).toBe(3);
  });
});

describe('getSearchResultHref', () => {
  it('routes articles without headingAnchor to /post/:path', () => {
    expect(
      getSearchResultHref({
        id: 42,
        pathname: 'hybrid-search',
        title: 'Hybrid Search',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      }),
    ).toBe('/post/hybrid-search');
  });

  it('appends encoded headingAnchor for article deep links', () => {
    expect(
      getSearchResultHref({
        id: 42,
        type: 'article',
        title: 'Hybrid Search',
        heading: 'Vector & BM25',
        headingAnchor: 'Vector & BM25',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      }),
    ).toBe('/post/42#Vector%20%26%20BM25');
  });

  it('routes moment hits to /moment without a heading anchor', () => {
    expect(
      getSearchResultHref({
        id: 7,
        type: 'moment',
        title: 'Quick note',
        headingAnchor: 'ignored',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      }),
    ).toBe('/moment');
  });
});

describe('searchPublicArticles', () => {
  it('returns an empty payload without calling fetch when query is blank', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const res = await searchPublicArticles('   ');

    expect(fetchMock).not.toHaveBeenCalled();
    expect(res).toEqual({
      total: 0,
      data: [],
      mode: 'keyword',
      semanticEnabled: false,
      pgvectorAvailable: false,
    });
  });

  it('passes query, mode, limit, and AbortSignal to /api/public/search', async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          statusCode: 200,
          data: {
            total: 1,
            mode: 'hybrid',
            semanticEnabled: true,
            pgvectorAvailable: true,
            data: [
              {
                id: 12,
                type: 'article',
                pathname: 'pgvector-guide',
                title: 'pgvector Guide',
                createdAt: '2026-01-01T00:00:00.000Z',
                updatedAt: '2026-01-02T00:00:00.000Z',
                snippet: 'Use HNSW index',
                snippetSegments: [
                  { text: 'Use ', highlight: false },
                  { text: 'HNSW', highlight: true },
                  { text: ' index', highlight: false },
                ],
                heading: 'HNSW Tuning',
                headingAnchor: 'HNSW Tuning',
                matchType: 'hybrid',
                score: 0.92,
              },
            ],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const res = await searchPublicArticles('hnsw tuning', {
      mode: 'hybrid',
      limit: 15,
      signal: controller.signal,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/public/search?value=hnsw+tuning&mode=hybrid&limit=15');
    expect(init).toEqual({ signal: controller.signal });
    expect(res.total).toBe(1);
    expect(res.mode).toBe('hybrid');
    expect(res.semanticEnabled).toBe(true);
    expect(res.pgvectorAvailable).toBe(true);
    expect(res.data[0].headingAnchor).toBe('HNSW Tuning');
  });

  it('keeps searchArticles working for backwards compatibility', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          statusCode: 200,
          data: {
            total: 1,
            mode: 'keyword',
            semanticEnabled: false,
            pgvectorAvailable: false,
            data: [
              {
                id: 9,
                title: 'Legacy Caller',
                createdAt: '2026-01-01T00:00:00.000Z',
                updatedAt: '2026-01-01T00:00:00.000Z',
              },
            ],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const items = await searchArticles('legacy');
    expect(fetchMock).toHaveBeenCalledWith('/api/public/search?value=legacy', {
      signal: undefined,
    });
    expect(items).toHaveLength(1);
    expect(items[0].title).toBe('Legacy Caller');
  });
});
