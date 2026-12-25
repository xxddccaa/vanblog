import type { Article } from 'src/scheme/article.schema';
import {
  buildArchiveMonthResult,
  buildArchiveSummary,
  buildTimelineSummaryPayload,
  filterAndPaginatePublicWorks,
  groupArticlesByTimelineYear,
} from './article-archive.helper';

const makeArticle = (overrides: Partial<Article> & Record<string, unknown>): Article =>
  ({
    id: 1,
    title: 'Post',
    content: 'Body',
    tags: [],
    category: 'Notes',
    categories: ['Notes'],
    createdAt: new Date('2026-03-10T00:00:00.000Z'),
    updatedAt: new Date('2026-03-11T00:00:00.000Z'),
    ...overrides,
  }) as unknown as Article;

describe('article-archive.helper', () => {
  it('groups timeline articles and builds descending summaries', () => {
    const articles = [
      makeArticle({ id: 1, createdAt: new Date('2024-05-01T00:00:00.000Z'), updatedAt: new Date('2024-05-02T00:00:00.000Z') }),
      makeArticle({ id: 2, createdAt: new Date('2026-01-01T00:00:00.000Z'), updatedAt: new Date('2026-04-01T00:00:00.000Z') }),
      makeArticle({ id: 3, createdAt: new Date('2026-02-01T00:00:00.000Z'), updatedAt: new Date('2026-02-02T00:00:00.000Z') }),
    ];

    const grouped = groupArticlesByTimelineYear(articles);
    expect(grouped['2026']).toHaveLength(2);
    expect(grouped['2024']).toHaveLength(1);
    expect(grouped['2026'].map((item) => item.id)).toEqual([2, 3]);

    expect(buildTimelineSummaryPayload(articles)).toEqual({
      summary: [
        { year: '2026', articleCount: 2 },
        { year: '2024', articleCount: 1 },
      ],
      latestTimestamp: '2026-04-01T00:00:00.000Z',
    });
  });

  it('filters and paginates only publicly discoverable html works', () => {
    const articles = [
      makeArticle({ id: 1, contentFormat: 'markdown', publicDiscoverable: true }),
      makeArticle({ id: 2, contentFormat: 'html', publicDiscoverable: false }),
      makeArticle({ id: 3, contentFormat: 'html', publicDiscoverable: true, private: true }),
      makeArticle({ id: 4, contentFormat: 'html', publicDiscoverable: true, categories: ['Works'], tags: ['ui'] }),
      makeArticle({ id: 5, contentFormat: 'html', publicDiscoverable: true, categories: ['Works'], tags: ['ui'] }),
      makeArticle({ id: 6, contentFormat: 'html', publicDiscoverable: true, categories: ['Other'], tags: ['api'] }),
    ];
    const result = filterAndPaginatePublicWorks(articles, {
      page: 2,
      pageSize: 1,
      category: 'Works',
      tag: 'ui',
    });
    expect(result.total).toBe(2);
    expect(result.items.map((item) => item.id)).toEqual([5]);
  });

  it('builds archive summary and monthly article lists with validation and filters', () => {
    const articles = [
      makeArticle({ id: 1, createdAt: new Date('2026-01-05T00:00:00.000Z'), updatedAt: new Date('2026-01-06T00:00:00.000Z'), tags: ['ts'] }),
      makeArticle({ id: 2, createdAt: new Date('2026-03-01T00:00:00.000Z'), updatedAt: new Date('2026-03-02T00:00:00.000Z'), tags: ['ts'] }),
      makeArticle({ id: 3, createdAt: new Date('2026-03-10T00:00:00.000Z'), updatedAt: new Date('2026-03-15T00:00:00.000Z'), tags: ['ts'] }),
      makeArticle({ id: 4, createdAt: new Date('2026-03-12T00:00:00.000Z'), tags: ['go'] }),
    ];

    expect(buildArchiveSummary(articles, { tag: 'ts' })).toEqual({
      totalArticles: 3,
      years: [
        {
          year: '2026',
          articleCount: 3,
          months: [
            { month: '03', articleCount: 2 },
            { month: '01', articleCount: 1 },
          ],
        },
      ],
      latestTimestamp: '2026-03-15T00:00:00.000Z',
    });

    expect(buildArchiveMonthResult(articles, '2026', '13')).toEqual({
      latestTimestamp: null,
      articles: [],
    });

    const march = buildArchiveMonthResult(articles, '2026', '03', { tag: 'ts' });
    expect(march.articles.map((item) => item.id)).toEqual([3, 2]);
    expect(march.latestTimestamp).toBe('2026-03-15T00:00:00.000Z');
  });
});
