import {
  buildAdjacentArticleFilter,
  buildArticleOptionQuery,
  buildArticleSearchFilter,
  mergeSemanticAndFallbackArticles,
  normalizeViewerDeltas,
  parseSemanticSearchProfile,
  rankLegacySearchArticles,
  scoreAndRankRelatedArticles,
  shouldAcceptArticleIdFallback,
} from './article-query.helper';

describe('article-query.helper', () => {
  it('normalizes viewer and visited deltas', () => {
    expect(normalizeViewerDeltas(2.9, undefined, true)).toEqual({
      safeViewerDelta: 2,
      safeVisitedDelta: 1,
    });
    expect(normalizeViewerDeltas(-5, 3.7, false)).toEqual({
      safeViewerDelta: 0,
      safeVisitedDelta: 3,
    });
  });

  it('builds option queries with fail-closed private category exclusion and public password projection', () => {
    const failClosed = buildArticleOptionQuery(
      {
        page: 1,
        pageSize: 10,
        regMatch: true,
        excludePrivate: true,
        sortViewer: 'desc',
        tags: 'a,b',
        category: 'Tech',
        title: 'Hello',
        startTime: '2026-01-01',
        endTime: '2026-02-01',
      },
      true,
      { ok: false, names: [] },
    );
    expect(failClosed.sort).toEqual({ viewer: -1 });
    expect(failClosed.queryView).toHaveProperty('password', 1);
    expect(JSON.stringify(failClosed.query)).toContain('categories.0');

    const withPrivateCats = buildArticleOptionQuery(
      { page: 1, pageSize: 10, regMatch: false, excludePrivate: true },
      true,
      { ok: true, names: ['Vault'] },
    );
    expect(JSON.stringify(withPrivateCats.query)).toContain('Vault');
  });

  it('builds adjacent and search filters', () => {
    const prev = buildAdjacentArticleFilter('2026-01-01', 'prev', false, 'list');
    expect(prev.sort).toEqual({ createdAt: -1 });
    expect(prev.queryView).toHaveProperty('password', 1);
    expect(prev.filter.$and).toHaveLength(3);

    const next = buildAdjacentArticleFilter('2026-01-01', 'next', true, 'admin');
    expect(next.sort).toEqual({ createdAt: 1 });
    expect(next.filter.$and).toHaveLength(2);

    expect(buildArticleSearchFilter('foo', false).$and).toHaveLength(3);
    expect(buildArticleSearchFilter('foo', true).$and).toHaveLength(2);
  });

  it('ranks legacy search hits by title, content, tag, then category', () => {
    const ranked = rankLegacySearchArticles(
      [
        { id: 1, title: 'Other', category: 'alpha', tags: [], content: '' },
        { id: 2, title: 'Other', category: 'Other', tags: ['alpha'], content: '' },
        { id: 3, title: 'Other', category: 'Other', tags: [], content: 'mentions alpha' },
        { id: 4, title: 'Alpha Title', category: 'Other', tags: [], content: '' },
      ],
      'alpha',
    );
    expect(ranked.map((item) => item.id)).toEqual([4, 3, 2, 1]);
  });

  it('parses semantic search profile config safely', () => {
    expect(parseSemanticSearchProfile({ semanticEnabled: false })).toEqual({
      enabled: false,
      profile: null,
    });
    expect(
      parseSemanticSearchProfile({
        semanticEnabled: true,
        baseUrl: 'https://api.example.com/v1',
        model: 'text-embed',
      }),
    ).toEqual({
      enabled: false,
      profile: null,
    });
    expect(
      parseSemanticSearchProfile({
        semanticEnabled: true,
        baseUrl: 'https://API.Example.com/v1///',
        apiKey: 'sk-test',
        model: ' text-embed ',
        dimensions: 768,
      }),
    ).toEqual({
      enabled: true,
      profile: 'https://api.example.com/v1|text-embed|768',
    });
  });

  it('merges semantic and fallback articles without duplicates or private/hidden leaks', () => {
    expect(mergeSemanticAndFallbackArticles(1, [], [{ id: 2 }], 3)).toBeNull();
    const merged = mergeSemanticAndFallbackArticles(
      1,
      [{ id: 1 }, { id: 2 }, { id: 2 }],
      [{ id: 3, private: true }, { id: 4, hidden: true }, { id: 5 }, { id: 6 }],
      3,
    );
    expect(merged?.map((item) => item.id)).toEqual([2, 5, 6]);
  });

  it('scores related articles and guards renamed pathname fallbacks', () => {
    const ranked = scoreAndRankRelatedArticles(
      { id: 1, categories: ['Backend'], tags: ['node', 'pg'] },
      [
        { id: 1, categories: ['Backend'], tags: ['node', 'pg'], viewer: 999 },
        { id: 2, categories: ['Other'], tags: ['other'], viewer: 999 },
        { id: 3, categories: ['Backend'], tags: [], viewer: 10, createdAt: '2026-01-01' },
        { id: 4, categories: ['Backend'], tags: ['node'], viewer: 0, createdAt: '2026-01-02' },
        { id: 5, categories: ['Backend'], tags: ['node'], private: true },
      ],
      5,
    );
    expect(ranked.map((item) => item.id)).toEqual([4, 3]);

    expect(shouldAcceptArticleIdFallback('12', { pathname: 'new-slug' })).toBe(true);
    expect(shouldAcceptArticleIdFallback('12-old-slug', { pathname: '12-new-slug' })).toBe(false);
    expect(shouldAcceptArticleIdFallback('12-same', { pathname: '12-same' })).toBe(true);
    expect(shouldAcceptArticleIdFallback('12', null)).toBe(false);
  });
});
