import { BadRequestException, ConflictException } from '@nestjs/common';
import { ArticleProvider } from './article.provider';
import { HTML_ARTICLE_PREVIEW_TEXT } from 'src/types/content-format';
import { applyProjection, applySort, matchesQuery } from 'src/storage/query-engine';

describe('ArticleProvider', () => {
  it('returns the structured timeline summary payload without loading article bodies', async () => {
    const structuredDataService = {
      getTimelineSummaryPayload: jest.fn().mockResolvedValue({
        summary: [{ year: '2026', articleCount: 2 }],
        latestTimestamp: '2026-04-12T00:00:00.000Z',
      }),
      isInitialized: jest.fn().mockReturnValue(true),
    };
    const provider = new ArticleProvider(
      { find: jest.fn() } as any,
      {} as any,
      {} as any,
      {} as any,
      structuredDataService as any,
    );
    jest.spyOn(provider, 'getAll');

    await expect(provider.getTimeLineSummaryPayload()).resolves.toEqual({
      summary: [{ year: '2026', articleCount: 2 }],
      latestTimestamp: '2026-04-12T00:00:00.000Z',
    });
    expect(provider.getAll).not.toHaveBeenCalled();
  });

  it('computes fallback timeline years and latest timestamp from one article snapshot', async () => {
    const structuredDataService = {
      getTimelineSummaryPayload: jest.fn().mockResolvedValue({
        summary: [],
        latestTimestamp: null,
      }),
      isInitialized: jest.fn().mockReturnValue(false),
    };
    const provider = new ArticleProvider(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      structuredDataService as any,
    );
    jest.spyOn(provider, 'getAll').mockResolvedValue([
      {
        id: 1,
        title: 'Older',
        createdAt: new Date('2025-02-01T00:00:00.000Z'),
        updatedAt: new Date('2025-02-02T00:00:00.000Z'),
      },
      {
        id: 2,
        title: 'Newest',
        createdAt: new Date('2026-03-01T00:00:00.000Z'),
        updatedAt: new Date('2026-04-12T00:00:00.000Z'),
      },
    ] as any);

    await expect(provider.getTimeLineSummaryPayload()).resolves.toEqual({
      summary: [
        { year: '2026', articleCount: 1 },
        { year: '2025', articleCount: 1 },
      ],
      latestTimestamp: '2026-04-12T00:00:00.000Z',
    });
    expect(provider.getAll).toHaveBeenCalledTimes(1);
    expect(provider.getAll).toHaveBeenCalledWith('list', false);
  });

  it('increments article views directly in structured storage when PG mode is active', async () => {
    const articleModel = {
      updateOne: jest.fn(),
    };
    const structuredDataService = {
      isInitialized: jest.fn().mockReturnValue(true),
      incrementArticleViewerByPathname: jest.fn().mockResolvedValue(true),
    };
    const provider = new ArticleProvider(
      articleModel as any,
      {} as any,
      {} as any,
      {} as any,
      structuredDataService as any,
    );

    await provider.updateViewerByPathname('atomic-views', true);

    expect(structuredDataService.incrementArticleViewerByPathname).toHaveBeenCalledWith(
      'atomic-views',
      true,
    );
    expect(articleModel.updateOne).not.toHaveBeenCalled();
  });

  it('keeps the compatibility lookup path when structured storage is inactive', async () => {
    const articleModel = {
      updateOne: jest.fn().mockResolvedValue({ acknowledged: true }),
    };
    const structuredDataService = {
      isInitialized: jest.fn().mockReturnValue(false),
      upsertArticle: jest.fn().mockResolvedValue(undefined),
    };
    const provider = new ArticleProvider(
      articleModel as any,
      {} as any,
      {} as any,
      {} as any,
      structuredDataService as any,
    );
    jest.spyOn(provider, 'getByPathName').mockResolvedValue({
      id: 12,
      title: 'Legacy views',
      viewer: 7,
      visited: 3,
    } as any);
    jest.spyOn(provider, 'getById').mockResolvedValue({
      id: 12,
      title: 'Legacy views',
      viewer: 8,
      visited: 3,
    } as any);

    await provider.updateViewerByPathname('legacy-views', false);

    expect(articleModel.updateOne).toHaveBeenCalledWith(
      { id: 12 },
      expect.objectContaining({
        $inc: { viewer: 1, visited: 0 },
      }),
    );
    expect(structuredDataService.upsertArticle).toHaveBeenCalled();
  });

  it('uses only canonical safe integer pathnames for compatibility id fallback', async () => {
    const structuredDataService = {
      isInitialized: jest.fn().mockReturnValue(false),
    };
    const provider = new ArticleProvider(
      { updateOne: jest.fn() } as any,
      {} as any,
      {} as any,
      {} as any,
      structuredDataService as any,
    );
    jest.spyOn(provider, 'getByPathName').mockResolvedValue(null);
    const getById = jest.spyOn(provider, 'getById').mockResolvedValue(null);

    await provider.updateViewerByPathname('7.0', false);
    await provider.updateViewerByPathname('1e2', false);
    await provider.updateViewerByPathname('999999999999999999999999', false);

    expect(getById).not.toHaveBeenCalled();

    await provider.updateViewerByPathname('0007', false);
    expect(getById).toHaveBeenCalledWith(7, 'admin');
  });

  it('uses the structured related-article query without loading the full article list', async () => {
    const articleModel = {
      find: jest.fn(),
    };
    const structuredDataService = {
      isInitialized: jest.fn().mockReturnValue(true),
      getRelatedPublicArticles: jest.fn().mockResolvedValue([
        { id: 8, title: 'Related', content: '', viewer: 4 },
      ]),
    };
    const provider = new ArticleProvider(
      articleModel as any,
      {} as any,
      {} as any,
      {} as any,
      structuredDataService as any,
    );
    jest.spyOn(provider, 'getPublicArticleByIdOrPathname').mockResolvedValue({
      id: 12,
      title: 'Current',
      tags: ['typescript'],
      category: 'Engineering',
    } as any);
    jest.spyOn(provider, 'getByOption');

    await expect(provider.getRelatedPublicArticles('current', 3)).resolves.toEqual([
      expect.objectContaining({ id: 8, title: 'Related' }),
    ]);

    expect(structuredDataService.getRelatedPublicArticles).toHaveBeenCalledWith(12, 3);
    expect(provider.getByOption).not.toHaveBeenCalled();
    expect(articleModel.find).not.toHaveBeenCalled();
  });

  it('prefers semantic vector related articles with cache and tops up remaining slots with taxonomy fallback', async () => {
    const structuredDataService = {
      isInitialized: jest.fn().mockReturnValue(true),
      getSetting: jest.fn().mockResolvedValue({
        value: {
          semanticEnabled: true,
          baseUrl: 'https://api.example.com/v1',
          apiKey: 'secret',
          model: 'BAAI/bge-m3',
          dimensions: 1024,
        },
      }),
      findRelatedPublicArticleIdsByVector: jest.fn().mockResolvedValue([
        { articleId: 21, similarity: 0.91 },
        { articleId: 35, similarity: 0.84 },
      ]),
      getArticlesByIds: jest.fn().mockResolvedValue([
        { id: 21, title: 'Semantic One', category: 'Infra', content: 'secret body', password: 'pw' },
        { id: 35, title: 'Semantic Two', category: 'AI', content: '', tags: ['rag'] },
      ]),
      getRelatedPublicArticles: jest.fn().mockResolvedValue([
        { id: 35, title: 'Semantic Two', category: 'AI', content: '' },
        { id: 40, title: 'Taxonomy Fill', category: 'Engineering', content: '' },
      ]),
    };
    const cacheProvider = {
      get: jest.fn().mockResolvedValueOnce(null).mockResolvedValueOnce([21, 35]),
      set: jest.fn().mockResolvedValue(undefined),
    };
    const provider = new ArticleProvider(
      { find: jest.fn() } as any,
      {} as any,
      {} as any,
      {} as any,
      structuredDataService as any,
      cacheProvider as any,
    );
    jest.spyOn(provider, 'getPublicArticleByIdOrPathname').mockResolvedValue({
      id: 12,
      title: 'Current',
      tags: ['typescript'],
      category: 'Engineering',
      hidden: false,
      private: false,
    } as any);

    const first = await provider.getRelatedPublicArticles('current', 3);
    expect(first).toEqual([
      expect.objectContaining({ id: 21, title: 'Semantic One' }),
      expect.objectContaining({ id: 35, title: 'Semantic Two' }),
      expect.objectContaining({ id: 40, title: 'Taxonomy Fill' }),
    ]);
    expect(first[0].password).toBeUndefined();
    expect(first[0].content).toBeUndefined();
    expect(structuredDataService.findRelatedPublicArticleIdsByVector).toHaveBeenCalledWith(12, {
      limit: 3,
      embeddingProfile: 'https://api.example.com/v1|BAAI/bge-m3|1024',
    });
    expect(cacheProvider.set).toHaveBeenCalledWith('public:article:related:vec:12:3', [21, 35], 1800);

    const second = await provider.getRelatedPublicArticles('current', 3);
    expect(second).toHaveLength(3);
    expect(structuredDataService.findRelatedPublicArticleIdsByVector).toHaveBeenCalledTimes(1);
  });

  it('skips semantic vector recommendations for hidden or private articles and falls back to taxonomy query', async () => {
    const structuredDataService = {
      isInitialized: jest.fn().mockReturnValue(true),
      findRelatedPublicArticleIdsByVector: jest.fn(),
      getArticlesByIds: jest.fn(),
      getRelatedPublicArticles: jest.fn().mockResolvedValue([
        { id: 8, title: 'Fallback Related', content: '' },
      ]),
    };
    const provider = new ArticleProvider(
      { find: jest.fn() } as any,
      {} as any,
      {} as any,
      {} as any,
      structuredDataService as any,
    );
    jest.spyOn(provider, 'getPublicArticleByIdOrPathname').mockResolvedValue({
      id: 12,
      title: 'Private Current',
      private: true,
    } as any);

    await expect(provider.getRelatedPublicArticles(12, 5)).resolves.toEqual([
      expect.objectContaining({ id: 8, title: 'Fallback Related' }),
    ]);
    expect(structuredDataService.findRelatedPublicArticleIdsByVector).not.toHaveBeenCalled();
  });

  it('excludes private articles returned by top-up or cached IDs after visibility changes', async () => {
    const structuredDataService = {
      isInitialized: jest.fn().mockReturnValue(true),
      getSetting: jest.fn().mockResolvedValue({
        value: {
          semanticEnabled: true,
          baseUrl: 'https://api.example.com/v1',
          apiKey: 'secret',
          model: 'BAAI/bge-m3',
          dimensions: 1024,
        },
      }),
      findRelatedPublicArticleIdsByVector: jest.fn().mockResolvedValue([
        { articleId: 21, similarity: 0.91 },
      ]),
      getArticlesByIds: jest
        .fn()
        // Pass 1: one public semantic match -> tops up from taxonomy fallback
        .mockResolvedValueOnce([{ id: 21, title: 'Public Semantic', content: '' }])
        // Pass 2: cached ID became private -> getArticlesByIds(..., { excludePrivate: true }) filters it out
        .mockResolvedValueOnce([]),
      getRelatedPublicArticles: jest.fn().mockResolvedValue([
        { id: 30, title: 'Private Leaked Candidate', private: true, content: '' },
        { id: 31, title: 'Hidden Leaked Candidate', hidden: true, content: '' },
        { id: 32, title: 'Public Fallback Article', private: false, hidden: false, content: '' },
      ]),
    };
    const cacheProvider = {
      get: jest.fn().mockResolvedValueOnce(null).mockResolvedValueOnce([21]),
      set: jest.fn().mockResolvedValue(undefined),
    };
    const provider = new ArticleProvider(
      { find: jest.fn() } as any,
      {} as any,
      {} as any,
      {} as any,
      structuredDataService as any,
      cacheProvider as any,
    );
    jest.spyOn(provider, 'getPublicArticleByIdOrPathname').mockResolvedValue({
      id: 12,
      title: 'Current',
      hidden: false,
      private: false,
    } as any);

    const first = await provider.getRelatedPublicArticles(12, 3);
    expect(first.map((item: any) => item.id)).toEqual([21, 32]);

    const second = await provider.getRelatedPublicArticles(12, 3);
    expect(second.map((item: any) => item.id)).toEqual([32]);
  });

  it('does not pad unrelated high-viewer articles in the fallback related-article path', async () => {
    const provider = new ArticleProvider(
      { find: jest.fn() } as any,
      {} as any,
      {} as any,
      {} as any,
      { isInitialized: jest.fn().mockReturnValue(false) } as any,
    );
    jest.spyOn(provider, 'getPublicArticleByIdOrPathname').mockResolvedValue({
      id: 141,
      title: 'Current ML Post',
      category: 'ML',
      categories: ['ML'],
      tags: [],
      hidden: false,
      private: false,
    } as any);
    jest.spyOn(provider, 'getByOption').mockResolvedValue({
      articles: [
        {
          id: 210,
          title: 'Same Category Related',
          categories: ['ML'],
          tags: [],
          viewer: 1,
          createdAt: '2026-12-14T10:00:00.000Z',
        },
        {
          id: 90,
          title: 'Unrelated High Viewer Post',
          categories: ['Other'],
          tags: ['docker'],
          viewer: 999,
          createdAt: '2026-12-14T12:00:00.000Z',
        },
      ],
      total: 2,
    } as any);

    const related = await provider.getRelatedPublicArticles(141, 4);
    expect(related.map((item: any) => item.id)).toEqual([210]);
  });

  it('excludes private and hidden articles from getLatestPublicArticles and getHotPublicArticles', async () => {
    const provider = new ArticleProvider(
      { find: jest.fn() } as any,
      {} as any,
      {} as any,
      {} as any,
      { isInitialized: jest.fn().mockReturnValue(true) } as any,
    );
    const getByOptionSpy = jest.spyOn(provider, 'getByOption').mockResolvedValue({
      articles: [
        { id: 1, title: 'Current Article', private: false, hidden: false },
        { id: 2, title: 'Private Article', private: true, hidden: false },
        { id: 3, title: 'Hidden Article', private: false, hidden: true },
        { id: 4, title: 'Public Article', private: false, hidden: false },
      ],
      total: 4,
    } as any);

    const latest = await provider.getLatestPublicArticles(4, 1);
    const hot = await provider.getHotPublicArticles(4, 1);

    expect(latest.map((item: any) => item.id)).toEqual([4]);
    expect(hot.map((item: any) => item.id)).toEqual([4]);
    expect(getByOptionSpy).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ excludePrivate: true, toListView: true }),
      true,
    );
    expect(getByOptionSpy).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ excludePrivate: true, sortViewer: 'desc', toListView: true }),
      true,
    );
  });

  it('excludes private categories before pagination and counting in fallback excludePrivate queries', async () => {
    const createInMemoryModel = (docs: any[]) => {
      const makeChain = (query: any, projection?: any) => {
        let sortSpec: Record<string, 1 | -1> | undefined;
        let skipCount = 0;
        let limitCount: number | undefined;
        return {
          sort(s: Record<string, 1 | -1>) {
            sortSpec = s;
            return this;
          },
          skip(n: number) {
            skipCount = n;
            return this;
          },
          limit(n: number) {
            limitCount = n;
            return this;
          },
          lean() {
            return this;
          },
          async exec() {
            let matched = docs.filter((doc) => matchesQuery(doc, query));
            if (sortSpec) {
              matched = applySort(matched, sortSpec);
            }
            if (skipCount > 0) {
              matched = matched.slice(skipCount);
            }
            if (limitCount !== undefined) {
              matched = matched.slice(0, limitCount);
            }
            return matched.map((doc) => applyProjection(doc, projection));
          },
        };
      };
      return {
        find: (query: any = {}, projection?: any) => makeChain(query, projection),
        countDocuments: (query: any = {}) => ({
          exec: async () => docs.filter((doc) => matchesQuery(doc, query)).length,
        }),
      };
    };

    const articleDocs = [
      {
        id: 101,
        title: 'Newest Private Category Primary',
        category: 'VIP',
        categories: ['VIP'],
        private: false,
        hidden: false,
        deleted: false,
        password: '',
        viewer: 900,
        top: 0,
        createdAt: new Date('2026-12-14T12:00:00.000Z'),
      },
      {
        id: 102,
        title: 'Second Private Category Secondary',
        category: 'Open',
        categories: ['Open', 'VIP'],
        private: false,
        hidden: false,
        deleted: false,
        password: '',
        viewer: 800,
        top: 0,
        createdAt: new Date('2026-12-14T11:00:00.000Z'),
      },
      {
        id: 103,
        title: 'Public Candidate Beyond Naive Limit',
        category: 'Open',
        categories: ['Open'],
        private: false,
        hidden: false,
        deleted: false,
        viewer: 100,
        top: 0,
        createdAt: new Date('2026-12-14T10:00:00.000Z'),
      },
    ];
    const categoryDocs = [
      { name: 'VIP', private: true },
      { name: 'Open', private: false },
    ];

    const provider = new ArticleProvider(
      createInMemoryModel(articleDocs) as any,
      createInMemoryModel(categoryDocs) as any,
      {} as any,
      {} as any,
      {
        isInitialized: jest.fn().mockReturnValue(false),
        queryArticles: jest.fn().mockResolvedValue({ articles: [], total: 0 }),
      } as any,
    );

    const latest = await provider.getLatestPublicArticles(2);
    const hot = await provider.getHotPublicArticles(2);
    const filteredPage = await provider.getByOption(
      { page: 1, pageSize: 2, regMatch: false, excludePrivate: true },
      true,
    );
    const regularPublicPage = await provider.getByOption(
      { page: 1, pageSize: 2, regMatch: false },
      true,
    );

    expect(latest.map((item: any) => item.id)).toEqual([103]);
    expect(hot.map((item: any) => item.id)).toEqual([103]);
    expect(filteredPage.articles.map((item: any) => item.id)).toEqual([103]);
    expect(filteredPage.total).toBe(1);
    expect(regularPublicPage.articles.map((item: any) => item.id)).toEqual([101, 102]);
    expect(regularPublicPage.total).toBe(3);
  });

  it('requests summary articles only for list views', async () => {
    const structuredDataService = {
      listArticles: jest.fn().mockResolvedValue([]),
      isInitialized: jest.fn().mockReturnValue(true),
    };
    const provider = new ArticleProvider(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      structuredDataService as any,
    );

    await provider.getAll('list', false, false);
    await provider.getAll('admin', true, false);
    await provider.getAll('public', false, false);

    expect(structuredDataService.listArticles).toHaveBeenNthCalledWith(1, {
      includeHidden: false,
      includeDelete: false,
      includeContent: false,
    });
    expect(structuredDataService.listArticles).toHaveBeenNthCalledWith(2, {
      includeHidden: true,
      includeDelete: false,
      includeContent: true,
    });
    expect(structuredDataService.listArticles).toHaveBeenNthCalledWith(3, {
      includeHidden: false,
      includeDelete: false,
      includeContent: true,
    });
  });

  it('keeps full content for link and image scans', async () => {
    const structuredDataService = {
      listArticles: jest
        .fn()
        .mockResolvedValueOnce([
          { id: 1, title: 'Link', content: 'https://vanblog.io/docs' },
        ])
        .mockResolvedValueOnce([
          { id: 2, title: 'Image', content: '![cover](https://img.example.com/cover.png)' },
        ]),
      isInitialized: jest.fn().mockReturnValue(true),
    };
    const provider = new ArticleProvider(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      structuredDataService as any,
    );

    await expect(provider.searchArticlesByLink('vanblog.io')).resolves.toEqual([
      expect.objectContaining({ id: 1, title: 'Link' }),
    ]);
    await expect(provider.getAllImageLinks()).resolves.toEqual([
      expect.objectContaining({
        articleId: 2,
        links: expect.arrayContaining(['https://img.example.com/cover.png']),
      }),
    ]);

    expect(structuredDataService.listArticles).toHaveBeenNthCalledWith(1, {
      includeHidden: true,
      includeDelete: false,
    });
    expect(structuredDataService.listArticles).toHaveBeenNthCalledWith(2, {
      includeHidden: true,
      includeDelete: false,
    });
  });

  it('normalizes legacy category-only article creation into categories without writing to articleModel', async () => {
    const articleModel: any = jest.fn();
    const structuredDataService = {
      nextArticleId: jest.fn().mockResolvedValue(7),
      upsertArticle: jest.fn().mockResolvedValue(undefined),
    };
    const provider = new ArticleProvider(
      articleModel as any,
      {} as any,
      { updateTotalWords: jest.fn() } as any,
      {} as any,
      structuredDataService as any,
    );

    const result = await provider.create({ title: 'Legacy Category', category: 'Tech' } as any, true);

    expect(articleModel).not.toHaveBeenCalled();
    expect(result).toMatchObject({ id: 7, category: 'Tech', categories: ['Tech'] });
    expect(structuredDataService.upsertArticle).toHaveBeenCalledWith(
      expect.objectContaining({ id: 7, category: 'Tech', categories: ['Tech'] }),
    );
  });

  it('deduplicates multi-category article creation and keeps category as the first category without touching articleModel', async () => {
    const articleModel: any = jest.fn();
    const structuredDataService = {
      nextArticleId: jest.fn().mockResolvedValue(8),
      upsertArticle: jest.fn().mockResolvedValue(undefined),
    };
    const provider = new ArticleProvider(
      articleModel as any,
      {} as any,
      { updateTotalWords: jest.fn() } as any,
      {} as any,
      structuredDataService as any,
    );

    const result = await provider.create(
      { title: 'Multi Category', category: 'ignored', categories: [' A ', 'B', 'A', ''] } as any,
      true,
    );

    expect(articleModel).not.toHaveBeenCalled();
    expect(result).toMatchObject({ id: 8, category: 'A', categories: ['A', 'B'] });
    expect(structuredDataService.upsertArticle).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 8,
        category: 'A',
        categories: ['A', 'B'],
      }),
    );
  });

  it('soft-deletes articles and counts words directly against structured tables without touching articleModel', async () => {
    const articleModel = {
      updateOne: jest.fn(),
      find: jest.fn(),
    };
    const structuredDataService = {
      isInitialized: jest.fn().mockReturnValue(true),
      getArticleById: jest.fn().mockResolvedValue({
        id: 15,
        title: 'Soft Delete Target',
        content: 'hello world',
        category: 'Tech',
        categories: ['Tech'],
        deleted: false,
      }),
      upsertArticle: jest.fn().mockResolvedValue(undefined),
      listArticles: jest.fn().mockResolvedValue([
        { id: 1, content: 'hello world', contentFormat: 'markdown' },
        { id: 2, content: '<div>ignored html</div>', contentFormat: 'html' },
      ]),
    };
    const provider = new ArticleProvider(
      articleModel as any,
      {} as any,
      { updateTotalWords: jest.fn() } as any,
      {} as any,
      structuredDataService as any,
    );

    await provider.deleteById(15);
    const totalWords = await provider.countTotalWords();

    expect(structuredDataService.upsertArticle).toHaveBeenCalledWith(
      expect.objectContaining({ id: 15, deleted: true }),
    );
    expect(totalWords).toBeGreaterThan(0);
    expect(articleModel.updateOne).not.toHaveBeenCalled();
    expect(articleModel.find).not.toHaveBeenCalled();
  });

  it('uses the structured PG adjacent-article query before falling back to the model scan', async () => {
    const articleModel = {
      find: jest.fn(),
    };
    const provider = new ArticleProvider(
      articleModel as any,
      {} as any,
      {} as any,
      {} as any,
      {
        getAdjacentArticle: jest.fn().mockResolvedValue({
          id: 6,
          title: 'prev',
          createdAt: new Date('2024-01-01T00:00:00.000Z'),
        }),
        isInitialized: jest.fn().mockReturnValue(true),
      } as any,
    );

    const result = await provider.getPreArticleByArticle(
      {
        id: 10,
        title: 'current',
        createdAt: new Date('2024-02-01T00:00:00.000Z'),
      } as any,
      'list',
    );

    expect(result).toMatchObject({ id: 6, title: 'prev' });
    expect(articleModel.find).not.toHaveBeenCalled();
  });

  it('searches article links from structured PG articles before touching the compatibility model', async () => {
    const articleModel = {
      find: jest.fn(),
    };
    const provider = new ArticleProvider(
      articleModel as any,
      {} as any,
      {} as any,
      {} as any,
      {
        listArticles: jest.fn().mockResolvedValue([
          { id: 1, title: 'keep', content: 'Visit https://vanblog.io', deleted: false },
          { id: 2, title: 'skip', content: 'No links here', deleted: false },
        ]),
        isInitialized: jest.fn().mockReturnValue(true),
      } as any,
    );

    const result = await provider.searchArticlesByLink('vanblog.io');

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ id: 1, title: 'keep' });
    expect(articleModel.find).not.toHaveBeenCalled();
  });

  it('drops private body-only matches from public search results and strips protected content', async () => {
    const articleModel = {
      find: jest.fn(),
    };
    const categoryModel = {
      find: jest.fn(() => ({
        lean: jest.fn(() => ({
          exec: jest.fn().mockResolvedValue([{ name: 'Members', private: true }]),
        })),
      })),
    };
    const provider = new ArticleProvider(
      articleModel as any,
      categoryModel as any,
      {} as any,
      {} as any,
      {
        searchArticles: jest.fn().mockResolvedValue([
          {
            id: 1,
            title: 'Public Match',
            category: 'Open',
            tags: ['Cloudflare'],
            content: 'This body mentions keyword.',
            createdAt: new Date('2024-01-01T00:00:00.000Z'),
          },
          {
            id: 2,
            title: 'Locked Post',
            category: 'Open',
            tags: ['Secret'],
            private: true,
            content: 'keyword only exists in this protected body',
            createdAt: new Date('2024-01-02T00:00:00.000Z'),
          },
          {
            id: 3,
            title: 'Members Only',
            category: 'Members',
            tags: ['Team'],
            content: 'keyword only exists in this category-protected body',
            createdAt: new Date('2024-01-03T00:00:00.000Z'),
          },
        ]),
        getCategoriesByNames: jest.fn().mockResolvedValue([{ name: 'Members', private: true }]),
        isInitialized: jest.fn().mockReturnValue(true),
      } as any,
    );

    const result = await provider.searchByString('keyword', false);

    expect(result).toEqual([
      expect.objectContaining({
        id: 1,
        title: 'Public Match',
        content: 'This body mentions keyword.',
      }),
    ]);
    expect(result).toHaveLength(1);
    expect(articleModel.find).not.toHaveBeenCalled();
  });

  it('keeps category-private articles searchable by visible metadata but still strips content', async () => {
    const provider = new ArticleProvider(
      { find: jest.fn() } as any,
      {
        find: jest.fn(() => ({
          lean: jest.fn(() => ({
            exec: jest.fn().mockResolvedValue([{ name: 'Members', private: true }]),
          })),
        })),
      } as any,
      {} as any,
      {} as any,
      {
        searchArticles: jest.fn().mockResolvedValue([
          {
            id: 3,
            title: 'Members Handbook',
            category: 'Members',
            tags: ['Team'],
            content: 'Visible search should not expose this protected body',
            createdAt: new Date('2024-01-03T00:00:00.000Z'),
          },
        ]),
        getCategoriesByNames: jest.fn().mockResolvedValue([{ name: 'Members', private: true }]),
        isInitialized: jest.fn().mockReturnValue(true),
      } as any,
    );

    const result = await provider.searchByString('members', false);

    expect(result).toEqual([
      expect.objectContaining({
        id: 3,
        title: 'Members Handbook',
        category: 'Members',
        private: true,
        content: undefined,
      }),
    ]);
  });

  describe('public masking', () => {
    const maskText = (text: string) => text.replace(/acmecore/gi, 'X-CUSTOM-X');

    const createSearchProvider = (articles: any[]) =>
      new ArticleProvider(
        { find: jest.fn() } as any,
        {} as any,
        {} as any,
        {} as any,
        {
          searchArticles: jest.fn().mockResolvedValue(articles),
          getCategoriesByNames: jest.fn().mockResolvedValue([]),
          isInitialized: jest.fn().mockReturnValue(true),
        } as any,
      );

    it('drops search hits that only match masked text, including prefixes', async () => {
      const provider = createSearchProvider([
        { id: 1, title: 'Cluster notes', tags: [], content: 'runs on acmecore nodes', createdAt: 1 },
        { id: 2, title: 'acme tools', tags: [], content: 'public', createdAt: 2 },
      ]);

      await expect(provider.searchByString('acmecore', false, { maskText })).resolves.toEqual([]);
      const prefix = await provider.searchByString('acmec', false, { maskText });
      expect(prefix).toEqual([]);
      const visible = await provider.searchByString('acme', false, { maskText });
      expect(visible.map((article: any) => article.id)).toEqual([2]);
    });

    it('excludes raw html content when re-checking masked search hits', async () => {
      const htmlMaskText = (text: string) => text.replace(/maskedsecret/gi, 'X-MASKED-X');
      const provider = createSearchProvider([
        {
          id: 10,
          title: 'Public Canvas Demo',
          contentFormat: 'html',
          tags: ['canvas'],
          categories: ['demos'],
          content: '<html><body><script>const k = "htmlbodyonlytoken";</script></body></html>',
          createdAt: 10,
        },
        {
          id: 11,
          title: 'Matched HTML Title',
          contentFormat: 'html',
          tags: [],
          categories: [],
          content: '<html><body>maskedsecret</body></html>',
          createdAt: 11,
        },
      ]);

      await expect(
        provider.searchByString('htmlbodyonlytoken', false, { maskText: htmlMaskText }),
      ).resolves.toEqual([]);

      const titleHit = await provider.searchByString('matched html title', false, {
        maskText: htmlMaskText,
      });
      expect(titleHit.map((article: any) => article.id)).toEqual([11]);
    });

    it('builds previews and word counts from masked content', async () => {
      const longBody = `${'intro line\n'.repeat(3)}acmecore lives here\n`;
      const provider = new ArticleProvider(
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {
          queryArticles: jest.fn().mockResolvedValue({
            articles: [
              { id: 5, title: 'T', content: longBody, categories: [], tags: [] },
              {
                id: 6,
                title: 'Card Preview Post',
                contentFormat: 'markdown',
                content: [
                  'Summary before card.',
                  '',
                  '```html-preview title="Demo Card"',
                  '<script>const leak = "publicPreviewSecret";</script>',
                  '```',
                ].join('\n'),
                categories: [],
                tags: [],
              },
            ],
            total: 2,
          }),
          getCategoriesByNames: jest.fn().mockResolvedValue([]),
          isInitialized: jest.fn().mockReturnValue(true),
        } as any,
      );

      const preview = await provider.getByOption(
        { page: 1, pageSize: 5, regMatch: false, withPreviewContent: true },
        true,
        { maskText },
      );

      expect(JSON.stringify(preview)).not.toContain('acmecore');
      expect((preview.articles[0] as any).content).toContain('X-CUSTOM-X');
      expect((preview.articles[1] as any).content).toContain('Demo Card');
      expect(JSON.stringify(preview)).not.toContain('publicPreviewSecret');
      expect(JSON.stringify(preview)).not.toContain('<script>');
    });

    it('sanitizes public list responses across parameter combinations and strips fences before masking', async () => {
      const htmlRuleMaskText = (text: string) => text.replace(/html/gi, 'MASKED_HTML');
      const articlesFixture = [
        {
          id: 21,
          title: 'HTML Canvas Post',
          contentFormat: 'html',
          content: '<!doctype html><script>const secret = "rawHtmlBodySecret";</script>',
          categories: ['Visual'],
          tags: [],
          createdAt: '2026-12-01T00:00:00.000Z',
        },
        {
          id: 22,
          title: 'Markdown With Preview',
          contentFormat: 'markdown',
          content: [
            'Lead html word in prose.',
            '',
            '```html-preview title="Demo Card"',
            '<script>const cardLeak = "previewScriptSecret";</script>',
            '```',
          ].join('\n'),
          categories: ['Visual'],
          tags: [],
          createdAt: '2026-12-02T00:00:00.000Z',
        },
      ];
      const provider = new ArticleProvider(
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {
          queryArticles: jest.fn().mockResolvedValue({
            articles: articlesFixture,
            total: 2,
          }),
          getCategoriesByNames: jest.fn().mockResolvedValue([]),
          isInitialized: jest.fn().mockReturnValue(true),
        } as any,
      );

      const defaultPublicList = await provider.getByOption(
        { page: 1, pageSize: 5, regMatch: false },
        true,
        { maskText: htmlRuleMaskText },
      );
      expect(defaultPublicList.articles[0].content).toBe(HTML_ARTICLE_PREVIEW_TEXT);
      expect(defaultPublicList.articles[0].contentFormat).toBe('html');
      expect(defaultPublicList.articles[1].content).toContain('Lead MASKED_HTML word in prose.');
      expect(JSON.stringify(defaultPublicList)).not.toContain('rawHtmlBodySecret');
      expect(JSON.stringify(defaultPublicList)).not.toContain('previewScriptSecret');

      const previewAndWordCount = await provider.getByOption(
        {
          page: 1,
          pageSize: 5,
          regMatch: false,
          withPreviewContent: true,
          withWordCount: true,
          toListView: false,
        },
        true,
        { maskText: htmlRuleMaskText },
      );
      expect(previewAndWordCount.totalWordCount).toBeGreaterThan(0);
      expect(previewAndWordCount.articles[0].content).toBe(HTML_ARTICLE_PREVIEW_TEXT);
      expect(previewAndWordCount.articles[1].content).toContain('Lead MASKED_HTML word in prose.');
      expect(previewAndWordCount.articles[1].content).toContain('Demo Card');
      expect(JSON.stringify(previewAndWordCount)).not.toContain('rawHtmlBodySecret');
      expect(JSON.stringify(previewAndWordCount)).not.toContain('previewScriptSecret');
    });
  });

  it('returns no public search results for blank queries without touching the model fallback', async () => {
    const articleModel = {
      find: jest.fn(),
    };
    const provider = new ArticleProvider(
      articleModel as any,
      {} as any,
      {} as any,
      {} as any,
      {
        searchArticles: jest.fn().mockResolvedValue([]),
        isInitialized: jest.fn().mockReturnValue(false),
      } as any,
    );

    const result = await provider.searchByString('   ', false);

    expect(result).toEqual([]);
    expect(articleModel.find).not.toHaveBeenCalled();
  });

  it('escapes special regex characters in the fallback article search query', async () => {
    const exec = jest.fn().mockResolvedValue([]);
    const articleModel = {
      find: jest.fn().mockReturnValue({ exec }),
    };
    const provider = new ArticleProvider(
      articleModel as any,
      {} as any,
      {} as any,
      {} as any,
      {
        searchArticles: jest.fn().mockResolvedValue([]),
        isInitialized: jest.fn().mockReturnValue(false),
      } as any,
    );

    await provider.searchByString('a(b', false);

    expect(articleModel.find).toHaveBeenCalledWith(
      expect.objectContaining({
        $and: expect.arrayContaining([
          expect.objectContaining({
            $or: expect.arrayContaining([
              { content: { $regex: 'a\\(b', $options: 'i' } },
            ]),
          }),
        ]),
      }),
    );
  });

  it('does not allow the public password endpoint to bypass hidden-article visibility rules', async () => {
    const metaProvider = {
      getSiteInfo: jest.fn().mockResolvedValue({
        allowOpenHiddenPostByUrl: 'false',
      }),
    };
    const provider = new ArticleProvider(
      {} as any,
      {} as any,
      metaProvider as any,
      {} as any,
      {} as any,
    );

    jest.spyOn(provider, 'getByIdOrPathname').mockResolvedValue({
      id: 7,
      title: 'Hidden Secret',
      hidden: true,
      private: true,
      password: 'secret',
      category: 'Open',
      content: 'should stay hidden',
    } as any);

    await expect(provider.getByIdWithPassword(7, 'secret')).resolves.toBeNull();
  });

  it('repairs negative ids directly in structured storage without touching articleModel', async () => {
    const articleModel = {
      find: jest.fn(),
      updateOne: jest.fn(),
    };
    const structuredDataService = {
      fixNegativeArticleIdsStructured: jest.fn(async (hooks?: any) => {
        const idMapping = new Map([[-3, 13]]);
        await hooks?.remapArticleIds?.(idMapping, [], undefined);
        return { fixedCount: 1, idMapping };
      }),
      remapArticleRevisionIds: jest.fn().mockResolvedValue(undefined),
      remapSeriesArticleIds: jest.fn().mockResolvedValue(undefined),
      remapReactionArticleIds: jest.fn().mockResolvedValue(undefined),
    };
    const provider = new ArticleProvider(
      articleModel as any,
      {} as any,
      {} as any,
      {} as any,
      structuredDataService as any,
    );

    const result = await provider.fixNegativeIds();

    expect(result).toEqual({
      fixedCount: 1,
      message: '负数ID修复成功完成',
    });
    expect(articleModel.find).not.toHaveBeenCalled();
    expect(articleModel.updateOne).not.toHaveBeenCalled();
    expect(structuredDataService.fixNegativeArticleIdsStructured).toHaveBeenCalledTimes(1);
    expect(structuredDataService.remapArticleRevisionIds).toHaveBeenCalledWith(
      new Map([[-3, 13]]),
      [],
      undefined,
    );
    expect(structuredDataService.remapSeriesArticleIds).toHaveBeenCalledWith(
      new Map([[-3, 13]]),
      [],
      undefined,
    );
    expect(structuredDataService.remapReactionArticleIds).toHaveBeenCalledWith(
      new Map([[-3, 13]]),
      [],
    );
  });

  it('cleans temporary ids directly in structured storage without touching articleModel', async () => {
    const articleModel = {
      find: jest.fn(),
      deleteOne: jest.fn(),
    };
    const structuredDataService = {
      cleanupTempArticleIdsStructured: jest.fn(async (hooks?: any) => {
        await hooks?.deleteArticleIds?.([50001], undefined);
        return { cleanedCount: 1, cleanedIds: [50001] };
      }),
      deleteArticleRevisionsByArticleIds: jest.fn().mockResolvedValue(undefined),
      deleteSeriesItemsByArticleIds: jest.fn().mockResolvedValue(undefined),
      deleteReactionsByArticleIds: jest.fn().mockResolvedValue(undefined),
    };
    const provider = new ArticleProvider(
      articleModel as any,
      {} as any,
      {} as any,
      {} as any,
      structuredDataService as any,
    );

    const result = await provider.cleanupTempIds();

    expect(result).toEqual({
      cleanedCount: 1,
      message: '成功清理 1 篇临时ID文章',
    });
    expect(articleModel.find).not.toHaveBeenCalled();
    expect(articleModel.deleteOne).not.toHaveBeenCalled();
    expect(structuredDataService.deleteArticleRevisionsByArticleIds).toHaveBeenCalledWith(
      [50001],
      undefined,
    );
    expect(structuredDataService.deleteSeriesItemsByArticleIds).toHaveBeenCalledWith(
      [50001],
      undefined,
    );
    expect(structuredDataService.deleteReactionsByArticleIds).toHaveBeenCalledWith([50001]);
  });

  it('clears duplicate pathnames directly in structured storage without touching articleModel', async () => {
    const articleModel = {
      find: jest.fn(),
      updateOne: jest.fn(),
    };
    const structuredDataService = {
      cleanupDuplicateArticlePathnamesStructured: jest
        .fn()
        .mockResolvedValue({ cleanedCount: 1 }),
    };
    const provider = new ArticleProvider(
      articleModel as any,
      {} as any,
      {} as any,
      {} as any,
      structuredDataService as any,
    );

    const result = await provider.cleanupDuplicatePathnames();

    expect(result).toEqual({ cleanedCount: 1 });
    expect(articleModel.find).not.toHaveBeenCalled();
    expect(articleModel.updateOne).not.toHaveBeenCalled();
    expect(structuredDataService.cleanupDuplicateArticlePathnamesStructured).toHaveBeenCalledTimes(
      1,
    );
  });

  it('reorders article ids directly in structured storage without touching articleModel', async () => {
    const articleModel = {
      find: jest.fn(),
      updateOne: jest.fn(),
      deleteOne: jest.fn(),
    };
    const structuredDataService = {
      reorderArticlesStructured: jest.fn(async (hooks?: any) => {
        const idMapping = new Map([[9, 1]]);
        await hooks?.remapArticleIds?.(idMapping, [], undefined);
        return {
          totalArticles: 1,
          updatedReferences: 0,
          customPathArticles: 1,
          idMapping,
          deletedArticleIds: [],
        };
      }),
      remapArticleRevisionIds: jest.fn().mockResolvedValue(undefined),
      remapSeriesArticleIds: jest.fn().mockResolvedValue(undefined),
      remapReactionArticleIds: jest.fn().mockResolvedValue(undefined),
    };
    const provider = new ArticleProvider(
      articleModel as any,
      {} as any,
      {} as any,
      {} as any,
      structuredDataService as any,
    );

    const result = await provider.reorderArticleIds();

    expect(result).toEqual({
      totalArticles: 1,
      updatedReferences: 0,
      customPathArticles: 1,
      message: '文章序号重排成功完成',
    });
    expect(articleModel.find).not.toHaveBeenCalled();
    expect(articleModel.updateOne).not.toHaveBeenCalled();
    expect(articleModel.deleteOne).not.toHaveBeenCalled();
    expect(structuredDataService.reorderArticlesStructured).toHaveBeenCalledTimes(1);
    expect(structuredDataService.remapArticleRevisionIds).toHaveBeenCalledWith(
      new Map([[9, 1]]),
      [],
      undefined,
    );
  });

  it('validates coverImage/summary, preserves metadata on omitted update & v1 revision restore, and scrubs private works', async () => {
    const upsertedDocs: any[] = [];
    const MockArticleModel = jest.fn();
    const updateOne = jest.fn();
    (MockArticleModel as any).updateOne = updateOne;

    const existingArticle = {
      id: 41,
      title: 'Canvas Particle Demo',
      content: '<div>demo</div>',
      contentFormat: 'html',
      category: 'Demos',
      categories: ['Demos'],
      tags: ['canvas'],
      pathname: 'particle-demo',
      coverImage: '/static/img/p.png',
      summary: 'Existing summary',
      hidden: false,
      private: false,
      deleted: false,
      top: 0,
      createdAt: new Date('2026-12-01T00:00:00.000Z'),
      updatedAt: new Date('2026-12-01T00:00:00.000Z'),
    };
    const structuredDataService = {
      isInitialized: jest.fn().mockReturnValue(true),
      upsertArticle: jest.fn(async (payload: any) => {
        upsertedDocs.push(payload);
      }),
      getArticleById: jest.fn().mockResolvedValue(existingArticle),
      getArticleByPathname: jest.fn().mockResolvedValue(existingArticle),
      getCategoriesByNames: jest.fn().mockImplementation(async (names: string[]) =>
        names.includes('SecretCat') ? [{ name: 'SecretCat', private: true }] : [{ name: 'Demos', private: false }],
      ),
      createArticleRevision: jest.fn().mockResolvedValue(undefined),
      getArticleRevision: jest
        .fn()
        .mockResolvedValueOnce({
          id: 1,
          articleId: 41,
          title: 'Legacy V1',
          content: '# old',
          contentFormat: 'markdown',
          category: 'Demos',
          categories: ['Demos'],
          tags: [],
          metadataVersion: 1,
          coverImage: null,
          summary: null,
        })
        .mockResolvedValueOnce({
          id: 2,
          articleId: 41,
          title: 'V2 Clear',
          content: '<div>v2</div>',
          contentFormat: 'html',
          category: 'Demos',
          categories: ['Demos'],
          tags: ['canvas'],
          metadataVersion: 2,
          coverImage: '/static/img/v2.png',
          summary: 'V2 summary',
        }),
      listPublicWorks: jest.fn().mockResolvedValue({
        items: [
          {
            id: 41,
            title: 'Canvas Particle Demo',
            pathname: 'particle-demo',
            content: 'LEAK_CHECK',
            contentFormat: 'html',
            coverImage: '/static/img/p.png',
            summary: 'Interactive particles',
            category: 'Demos',
            categories: ['Demos'],
            tags: ['canvas'],
            top: 2,
            viewer: 99,
            password: 'hash',
            createdAt: '2026-12-01T00:00:00.000Z',
            updatedAt: '2026-12-02T00:00:00.000Z',
          },
        ],
        total: 1,
        page: 1,
        pageSize: 18,
      }),
    };
    const provider = new ArticleProvider(
      MockArticleModel as any,
      {} as any,
      { updateTotalWords: jest.fn(), getSiteInfo: jest.fn().mockResolvedValue({}) } as any,
      {} as any,
      structuredDataService as any,
    );
    provider.getNewId = jest.fn().mockResolvedValue(42);

    await expect(
      provider.create({
        title: 'Bad Cover',
        category: 'Demos',
        coverImage: 'javascript:alert(1)',
      } as any),
    ).rejects.toThrow(BadRequestException);

    await expect(
      provider.create({
        title: 'Long Summary',
        category: 'Demos',
        summary: 'a'.repeat(501),
      } as any),
    ).rejects.toThrow(BadRequestException);

    await provider.create({
      title: 'Valid Work',
      category: 'Demos',
      contentFormat: 'html',
      coverImage: '/static/img/work.png',
      summary: '  Clean gallery blurb  ',
    } as any);
    expect(MockArticleModel).not.toHaveBeenCalled();
    expect(upsertedDocs[0].coverImage).toBe('/static/img/work.png');
    expect(upsertedDocs[0].summary).toBe('Clean gallery blurb');

    // Omitting coverImage/summary preserves existing values cleanly without triggering false changes.
    await provider.updateById(41, { title: 'Renamed Work' } as any);
    expect(updateOne).not.toHaveBeenCalled();
    expect(structuredDataService.upsertArticle).toHaveBeenLastCalledWith(
      expect.objectContaining({
        id: 41,
        title: 'Renamed Work',
        coverImage: '/static/img/p.png',
        summary: 'Existing summary',
      }),
    );
    expect(structuredDataService.createArticleRevision).toHaveBeenCalledWith(
      expect.objectContaining({
        coverImage: '/static/img/p.png',
        summary: 'Existing summary',
      }),
    );

    // Restoring a v1 snapshot omits coverImage/summary to preserve current metadata.
    await provider.restoreRevision(41, 1);
    expect(updateOne).not.toHaveBeenCalled();
    expect(structuredDataService.upsertArticle).toHaveBeenLastCalledWith(
      expect.objectContaining({
        id: 41,
        coverImage: '/static/img/p.png',
        summary: 'Existing summary',
      }),
    );

    // Restoring a v2 snapshot restores coverImage/summary.
    await provider.restoreRevision(41, 2);
    expect(updateOne).not.toHaveBeenCalled();
    expect(structuredDataService.upsertArticle).toHaveBeenLastCalledWith(
      expect.objectContaining({
        id: 41,
        coverImage: '/static/img/v2.png',
        summary: 'V2 summary',
      }),
    );

    // Private categories scrub coverImage/summary & mark publicDiscoverable=false.
    structuredDataService.getArticleByPathname.mockResolvedValueOnce({
      ...existingArticle,
      categories: ['Open', 'SecretCat'],
    });
    const privPub = await provider.getPublicArticleByIdOrPathname('particle-demo', 'public');
    expect(privPub.private).toBe(true);
    expect((privPub as any).coverImage).toBeNull();
    expect((privPub as any).summary).toBeNull();
    expect((privPub as any).publicDiscoverable).toBe(false);

    // getPublicWorks omits raw content, credentials, and engagement metrics.
    const works = await provider.getPublicWorks({ page: 1, pageSize: 18 });
    expect(works.items[0]).toEqual({
      id: 41,
      title: 'Canvas Particle Demo',
      pathname: 'particle-demo',
      contentFormat: 'html',
      coverImage: '/static/img/p.png',
      summary: 'Interactive particles',
      category: 'Demos',
      categories: ['Demos'],
      tags: ['canvas'],
      top: 2,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-02T00:00:00.000Z',
    });
  });

  it('scrubs coverImage/summary for hidden URL-readable articles, protected list rows, timeline/nav private categories, and fallback queries', async () => {
    // 1. Hidden article allowed by URL still clears coverImage, summary, and publicDiscoverable.
    const hiddenArticle = {
      id: 50,
      title: 'Hidden Showcase',
      content: '<div>hidden</div>',
      contentFormat: 'html',
      category: 'Demos',
      categories: ['Demos'],
      tags: ['canvas'],
      pathname: 'hidden-showcase',
      coverImage: '/static/img/hidden-cover.png',
      summary: 'Hidden summary should vanish',
      hidden: true,
      private: false,
      deleted: false,
      createdAt: new Date('2026-12-01T00:00:00.000Z'),
      updatedAt: new Date('2026-12-01T00:00:00.000Z'),
    };
    const pgStructured = {
      isInitialized: jest.fn().mockReturnValue(true),
      getArticleByPathname: jest.fn().mockResolvedValue(hiddenArticle),
      getCategoriesByNames: jest.fn().mockResolvedValue([{ name: 'Demos', private: false }]),
      // 2. Summary-select rows redact password to null but include hasPassword: true.
      queryArticles: jest.fn().mockResolvedValue({
        total: 1,
        articles: [
          {
            id: 51,
            title: 'Password Protected Summary Row',
            content: '',
            contentFormat: 'html',
            category: 'Demos',
            categories: ['Demos'],
            tags: [],
            coverImage: '/static/img/pw-cover.png',
            summary: 'Password secret summary',
            hidden: false,
            private: false,
            deleted: false,
            password: undefined,
            hasPassword: true,
            privateCategory: false,
            createdAt: new Date('2026-12-02T00:00:00.000Z'),
            updatedAt: new Date('2026-12-02T00:00:00.000Z'),
          },
        ],
      }),
      // 3. Timeline & adjacent nav propagate category privacy flags even when article.private is false.
      getTimelineArticlesGrouped: jest.fn().mockResolvedValue({
        '2026': [
          {
            id: 52,
            title: 'Private Category Timeline Row',
            content: 'secret',
            contentFormat: 'html',
            category: 'VIP',
            categories: ['VIP'],
            tags: [],
            coverImage: '/static/img/vip.png',
            summary: 'VIP summary',
            hidden: false,
            private: false,
            deleted: false,
            hasPassword: false,
            privateCategory: true,
            createdAt: new Date('2026-12-03T00:00:00.000Z'),
          },
        ],
      }),
      getAdjacentArticle: jest.fn().mockResolvedValue({
        id: 53,
        title: 'Private Category Adjacent',
        content: 'secret',
        contentFormat: 'markdown',
        category: 'VIP',
        categories: ['VIP'],
        tags: [],
        coverImage: '/static/img/adj.png',
        summary: 'Adjacent VIP summary',
        hidden: false,
        private: false,
        deleted: false,
        hasPassword: false,
        privateCategory: true,
        createdAt: new Date('2026-12-03T00:00:00.000Z'),
      }),
    };
    const pgProvider = new ArticleProvider(
      {} as any,
      {} as any,
      { getSiteInfo: jest.fn().mockResolvedValue({ allowOpenHiddenPostByUrl: 'true' }) } as any,
      {} as any,
      pgStructured as any,
    );

    const hiddenRes = await pgProvider.getPublicArticleByIdOrPathname('hidden-showcase', 'public');
    expect((hiddenRes as any).coverImage).toBeNull();
    expect((hiddenRes as any).summary).toBeNull();
    expect((hiddenRes as any).publicDiscoverable).toBe(false);

    const listRes = await pgProvider.getByOption(
      { page: 1, pageSize: 10, toListView: true, regMatch: false },
      true,
    );
    expect(listRes.articles[0]).toMatchObject({
      id: 51,
      private: true,
      coverImage: null,
      summary: null,
      publicDiscoverable: false,
    });
    expect((listRes.articles[0] as any).hasPassword).toBeUndefined();

    const timeline = await pgProvider.getTimeLineInfo();
    expect(timeline['2026'][0]).toMatchObject({
      id: 52,
      private: true,
      coverImage: null,
      summary: null,
      publicDiscoverable: false,
    });
    expect((timeline['2026'][0] as any).privateCategory).toBeUndefined();

    const prevNav = await pgProvider.getPreArticleByArticle({ id: 99, createdAt: new Date() } as any, 'list');
    expect(prevNav).toMatchObject({
      id: 53,
      private: true,
      coverImage: null,
      summary: null,
      publicDiscoverable: false,
    });

    // 4. Uninitialized PG / Mongoose fallback enforces password & category privacy on works & reads.
    const fallbackDocs = [
      {
        id: 60,
        title: 'Fallback Public Work',
        content: '<div>ok</div>',
        contentFormat: 'html',
        category: 'Open',
        categories: ['Open'],
        tags: [],
        coverImage: '/static/img/open.png',
        summary: 'Public fallback summary',
        hidden: false,
        private: false,
        deleted: false,
        password: '',
        createdAt: new Date('2026-12-01T00:00:00.000Z'),
        updatedAt: new Date('2026-12-01T00:00:00.000Z'),
      },
      {
        id: 61,
        title: 'Fallback Password Work',
        content: '<div>secret pw</div>',
        contentFormat: 'html',
        category: 'Open',
        categories: ['Open'],
        tags: [],
        coverImage: '/static/img/pw.png',
        summary: 'PW fallback summary',
        hidden: false,
        private: false,
        deleted: false,
        password: 'argon-password',
        createdAt: new Date('2026-12-02T00:00:00.000Z'),
        updatedAt: new Date('2026-12-02T00:00:00.000Z'),
      },
      {
        id: 62,
        title: 'Fallback Private Category Work',
        content: '<div>secret cat</div>',
        contentFormat: 'html',
        category: 'VIP',
        categories: ['VIP'],
        tags: [],
        coverImage: '/static/img/vip-fb.png',
        summary: 'VIP fallback summary',
        hidden: false,
        private: false,
        deleted: false,
        password: '',
        createdAt: new Date('2026-12-03T00:00:00.000Z'),
        updatedAt: new Date('2026-12-03T00:00:00.000Z'),
      },
    ];
    const makeFindChain = (docs: any[]) => ({
      sort: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      lean: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue(docs),
    });
    const fallbackArticleModel = {
      find: jest.fn().mockImplementation((_q: any, projection: any) => {
        // Projection for public/list fallback must include password so protection is detectable.
        expect(projection.password).toBe(1);
        return makeFindChain(fallbackDocs);
      }),
      countDocuments: jest.fn().mockReturnValue({
        exec: jest.fn().mockResolvedValue(fallbackDocs.length),
      }),
      findOne: jest.fn().mockImplementation((_q: any, projection: any) => {
        expect(projection.password).toBe(1);
        return {
          lean: jest.fn().mockReturnValue({
            exec: jest.fn().mockResolvedValue(fallbackDocs[2]),
          }),
        };
      }),
    };
    const fallbackCategoryModel = {
      find: jest.fn().mockReturnValue({
        lean: jest.fn().mockReturnValue({
          exec: jest.fn().mockResolvedValue([
            { name: 'Open', private: false },
            { name: 'VIP', private: true },
          ]),
        }),
      }),
    };
    const fallbackProvider = new ArticleProvider(
      fallbackArticleModel as any,
      fallbackCategoryModel as any,
      {} as any,
      {} as any,
      {
        isInitialized: jest.fn().mockReturnValue(false),
        queryArticles: jest.fn().mockResolvedValue({ total: 0, articles: [] }),
        getArticleById: jest.fn().mockResolvedValue(null),
        getCategoriesByNames: jest.fn().mockResolvedValue([]),
      } as any,
    );

    const fbWorks = await fallbackProvider.getPublicWorks({ page: 1, pageSize: 18 });
    expect(fbWorks.items.map((item) => item.id)).toEqual([60]);

    const fbSingle = await fallbackProvider.getById(62, 'public');
    expect(fbSingle.private).toBe(true);
    expect(fbSingle.content).toBeUndefined();
    expect((fbSingle as any).coverImage).toBeNull();
    expect((fbSingle as any).summary).toBeNull();
    expect((fbSingle as any).publicDiscoverable).toBe(false);

    const fbTimeline = await fallbackProvider.getTimeLineArticlesByYear('2026');
    const fbTimelineOpen = fbTimeline.find((item: any) => item.id === 60);
    const fbTimelinePw = fbTimeline.find((item: any) => item.id === 61);
    const fbTimelineVip = fbTimeline.find((item: any) => item.id === 62);
    expect(fbTimelineOpen).toBeDefined();
    expect(fbTimelineOpen.publicDiscoverable).toBe(true);
    expect(fbTimelineOpen.coverImage).toBeTruthy();
    expect(fbTimelinePw.private).toBe(true);
    expect(fbTimelinePw.password).toBeUndefined();
    expect(fbTimelinePw.coverImage).toBeNull();
    expect(fbTimelinePw.summary).toBeNull();
    expect(fbTimelinePw.publicDiscoverable).toBe(false);
    expect(fbTimelineVip.private).toBe(true);
    expect(fbTimelineVip.coverImage).toBeNull();
    expect(fbTimelineVip.summary).toBeNull();
    expect(fbTimelineVip.publicDiscoverable).toBe(false);
  });

  it('uses summary projection for list/nav lookups and passes excludePrivate on public search', async () => {
    const structuredDataService = {
      isInitialized: jest.fn().mockReturnValue(true),
      getArticleByPathname: jest.fn().mockResolvedValue(null),
      getArticleById: jest.fn().mockResolvedValue({
        id: 12,
        title: 'Current Post',
        createdAt: new Date('2026-04-01T00:00:00.000Z'),
      }),
      getAdjacentArticle: jest.fn().mockResolvedValue(null),
      searchArticles: jest.fn().mockResolvedValue([]),
    };
    const provider = new ArticleProvider(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      structuredDataService as any,
    );

    await provider.getArticleNavByIdOrPathname('12', 'public');
    expect(structuredDataService.getArticleByPathname).toHaveBeenCalledWith('12', {
      includeContent: false,
    });
    expect(structuredDataService.getArticleById).toHaveBeenCalledWith(12, {
      includeContent: false,
    });

    await provider.searchByString('pg', false);
    expect(structuredDataService.searchArticles).toHaveBeenCalledWith('pg', false, 200, {
      excludePrivate: true,
    });
  });

  it('forwards expectedUpdatedAt to upsertArticle and skips revision creation on conflict', async () => {
    const createArticleRevision = jest.fn();
    const upsertArticle = jest.fn().mockRejectedValue(new ConflictException('conflict'));
    const structuredDataService = {
      isInitialized: jest.fn().mockReturnValue(true),
      getArticleById: jest.fn().mockResolvedValue({
        id: 7,
        title: 'Original',
        content: 'old body',
        updatedAt: '2026-12-28T10:00:00.000Z',
      }),
      upsertArticle,
      createArticleRevision,
    };
    const provider = new ArticleProvider(
      {} as any,
      {} as any,
      { updateTotalWords: jest.fn() } as any,
      {} as any,
      structuredDataService as any,
    );

    await expect(
      provider.updateById(
        7,
        { title: 'Updated', content: 'new body' },
        false,
        undefined,
        { expectedUpdatedAt: '2026-12-28T10:00:00.000Z' },
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(upsertArticle).toHaveBeenCalledWith(
      expect.objectContaining({ id: 7, title: 'Updated' }),
      { expectedUpdatedAt: '2026-12-28T10:00:00.000Z' },
    );
    expect(createArticleRevision).not.toHaveBeenCalled();
  });
});
