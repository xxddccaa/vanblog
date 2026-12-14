import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ArticleController } from '../../controller/admin/article/article.controller';
import { ArticleProvider } from './article.provider';

describe('Article revisions', () => {
  const createProvider = (overrides: Record<string, any> = {}) => {
    const articleModel = {
      updateOne: jest.fn().mockResolvedValue({ acknowledged: true }),
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockReturnValue({
          exec: jest.fn().mockResolvedValue(null),
        }),
      }),
      ...overrides.articleModel,
    };
    const metaProvider = {
      updateTotalWords: jest.fn(),
      ...overrides.metaProvider,
    };
    const structuredDataService = {
      isInitialized: jest.fn().mockReturnValue(true),
      getArticleById: jest.fn().mockResolvedValue({
        id: 12,
        title: 'Current Title',
        content: 'Current line 1\nCurrent line 2',
        category: 'Engineering',
        categories: ['Engineering'],
        tags: ['nest'],
        pathname: 'current-slug',
        author: 'alice',
        copyright: 'BY-NC-SA',
        top: 0,
        hidden: false,
        private: true,
        password: 'hashed-secret-value',
      }),
      getArticleByPathname: jest.fn().mockResolvedValue(null),
      upsertArticle: jest.fn().mockResolvedValue(undefined),
      createArticleRevision: jest.fn().mockResolvedValue({ id: 101 }),
      listArticleRevisions: jest.fn().mockResolvedValue([]),
      getArticleRevision: jest.fn().mockResolvedValue(null),
      ...overrides.structuredDataService,
    };

    const provider = new ArticleProvider(
      articleModel as any,
      {} as any,
      metaProvider as any,
      {} as any,
      structuredDataService as any,
    );

    return { provider, articleModel, metaProvider, structuredDataService };
  };

  it('snapshots the previous article version before applying substantive updates without storing password', async () => {
    const { provider, structuredDataService } = createProvider();

    await provider.updateById(12, {
      title: 'Updated Title',
      content: 'Updated line 1',
    } as any);

    expect(structuredDataService.createArticleRevision).toHaveBeenCalledTimes(1);
    const snapshot = structuredDataService.createArticleRevision.mock.calls[0][0];
    expect(snapshot).toEqual(
      expect.objectContaining({
        articleId: 12,
        title: 'Current Title',
        content: 'Current line 1\nCurrent line 2',
        pathname: 'current-slug',
        private: true,
        source: 'update',
      }),
    );
    expect(snapshot).not.toHaveProperty('password');
  });

  it('skips creating a revision snapshot when only non-substantive fields match current state', async () => {
    const { provider, structuredDataService } = createProvider();

    await provider.updateById(12, {
      title: 'Current Title',
      content: 'Current line 1\nCurrent line 2',
      tags: ['nest'],
      categories: ['Engineering'],
      category: 'Engineering',
      pathname: 'current-slug',
      copyright: 'BY-NC-SA',
      top: 0,
      hidden: false,
      private: true,
    } as any);

    expect(structuredDataService.createArticleRevision).not.toHaveBeenCalled();
  });

  it('restores a previous revision while snapshotting pre-restore state with source=restore', async () => {
    const updatedArticle = {
      id: 12,
      title: 'Old Title',
      content: 'Old body',
      contentFormat: 'markdown',
      category: 'Notes',
      categories: ['Notes'],
      pathname: 'old-slug',
    };
    const getArticleById = jest
      .fn()
      .mockResolvedValueOnce({
        id: 12,
        title: 'Current Title',
        content: 'Current body',
        category: 'Engineering',
        categories: ['Engineering'],
        tags: ['nest'],
        pathname: 'current-slug',
        author: 'alice',
        top: 0,
        hidden: false,
        private: false,
      })
      .mockResolvedValueOnce({
        id: 12,
        title: 'Current Title',
        content: 'Current body',
        category: 'Engineering',
        categories: ['Engineering'],
        tags: ['nest'],
        pathname: 'current-slug',
        author: 'alice',
        top: 0,
        hidden: false,
        private: false,
      })
      .mockResolvedValueOnce({
        id: 12,
        title: 'Current Title',
        content: 'Current body',
        category: 'Engineering',
        categories: ['Engineering'],
        tags: ['nest'],
        pathname: 'current-slug',
        author: 'alice',
        top: 0,
        hidden: false,
        private: false,
      })
      .mockResolvedValueOnce(updatedArticle);

    const { provider, structuredDataService } = createProvider({
      structuredDataService: {
        getArticleById,
        getArticleRevision: jest.fn().mockResolvedValue({
          id: 88,
          articleId: 12,
          title: 'Old Title',
          content: 'Old body',
          category: 'Notes',
          categories: ['Notes'],
          tags: ['old'],
          pathname: 'old-slug',
          author: 'alice',
          copyright: 'CC',
          top: 1,
          hidden: false,
          private: false,
          source: 'update',
          wordCount: 7,
        }),
      },
    });

    const result = await provider.restoreRevision(12, 88);

    expect(structuredDataService.createArticleRevision).toHaveBeenCalledWith(
      expect.objectContaining({
        articleId: 12,
        title: 'Current Title',
        content: 'Current body',
        source: 'restore',
      }),
    );
    expect(structuredDataService.upsertArticle).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 12,
        title: 'Old Title',
        content: 'Old body',
        pathname: 'old-slug',
      }),
    );
    expect(result).toEqual({
      article: updatedArticle,
      restoredFromRevisionId: 88,
    });
  });

  it('rejects restoring a revision whose pathname collides with another article', async () => {
    const { provider } = createProvider({
      structuredDataService: {
        getArticleRevision: jest.fn().mockResolvedValue({
          id: 89,
          articleId: 12,
          title: 'Old Title',
          content: 'Old body',
          pathname: 'taken-by-other',
          categories: ['Notes'],
          tags: [],
        }),
        getArticleByPathname: jest.fn().mockResolvedValue({ id: 99, pathname: 'taken-by-other' }),
      },
    });

    await expect(provider.restoreRevision(12, 89)).rejects.toThrow(BadRequestException);
  });

  it('rejects restoring a private revision when neither article nor category has an active password, and allows it when password exists', async () => {
    const { provider: noPasswordProvider } = createProvider({
      structuredDataService: {
        getArticleById: jest.fn().mockResolvedValue({
          id: 12,
          title: 'Public Now',
          content: 'Public body',
          category: 'Engineering',
          categories: ['Engineering'],
          tags: [],
          pathname: 'public-now',
          private: false,
          password: '',
        }),
        getCategoriesByNames: jest.fn().mockResolvedValue([]),
        getArticleRevision: jest.fn().mockResolvedValue({
          id: 90,
          articleId: 12,
          title: 'Old Private Title',
          content: 'Secret body',
          category: 'Engineering',
          categories: ['Engineering'],
          tags: [],
          pathname: 'public-now',
          private: true,
        }),
      },
    });

    await expect(noPasswordProvider.restoreRevision(12, 90)).rejects.toThrow(BadRequestException);

    const { provider: withPasswordProvider, structuredDataService: withPasswordSd } =
      createProvider({
        structuredDataService: {
          getArticleById: jest.fn().mockResolvedValue({
            id: 12,
            title: 'Still Protected',
            content: 'Current secret',
            category: 'Engineering',
            categories: ['Engineering'],
            tags: [],
            pathname: 'still-protected',
            private: true,
            password: 'argon-password-hash',
          }),
          getArticleRevision: jest.fn().mockResolvedValue({
            id: 91,
            articleId: 12,
            title: 'Prev Private',
            content: 'Old secret',
            category: 'Engineering',
            categories: ['Engineering'],
            tags: [],
            pathname: 'still-protected',
            private: true,
          }),
        },
      });

    await expect(withPasswordProvider.restoreRevision(12, 91)).resolves.toMatchObject({
      restoredFromRevisionId: 91,
    });
    expect(withPasswordSd.upsertArticle).toHaveBeenCalledWith(
      expect.objectContaining({ id: 12, private: true }),
    );
  });

  it('throws NotFoundException when article or revision is missing', async () => {
    const { provider } = createProvider();
    await expect(provider.getRevision(12, 999)).rejects.toThrow(NotFoundException);

    const { provider: missingArticleProvider } = createProvider({
      structuredDataService: {
        getArticleById: jest.fn().mockResolvedValue(null),
      },
    });
    await expect(missingArticleProvider.listRevisions(404)).rejects.toThrow(NotFoundException);
  });

  it('exposes revision list, detail, and restore routes on ArticleController', async () => {
    const articleProvider = {
      getById: jest.fn().mockResolvedValue({ id: 12, pathname: 'current-slug' }),
      listRevisions: jest.fn().mockResolvedValue([{ id: 88, title: 'Old Title' }]),
      getRevision: jest.fn().mockResolvedValue({ id: 88, content: 'Old body' }),
      restoreRevision: jest.fn().mockResolvedValue({
        article: { id: 12, title: 'Old Title', password: 'secret' },
        restoredFromRevisionId: 88,
      }),
    };
    const isrProvider = {
      activeArticleById: jest.fn(),
      activeUrl: jest.fn(),
      activePath: jest.fn(),
    };
    const controller = new ArticleController(articleProvider as any, isrProvider as any, {} as any);

    const listRes = await controller.getRevisions('12' as any, '200' as any);
    expect(articleProvider.listRevisions).toHaveBeenCalledWith(12, 100);
    expect(listRes).toEqual({ statusCode: 200, data: [{ id: 88, title: 'Old Title' }] });

    const detailRes = await controller.getRevision('12' as any, '88' as any);
    expect(articleProvider.getRevision).toHaveBeenCalledWith(12, 88);
    expect(detailRes).toEqual({ statusCode: 200, data: { id: 88, content: 'Old body' } });

    const restoreRes = await controller.restoreRevision(
      { user: { id: 1 } } as any,
      '12' as any,
      '88' as any,
    );
    expect(articleProvider.restoreRevision).toHaveBeenCalledWith(12, 88);
    expect(isrProvider.activeArticleById).toHaveBeenCalledWith(12, 'update', {
      id: 12,
      pathname: 'current-slug',
    });
    expect((restoreRes as any).data.article.password).toBeUndefined();
  });

  it('serializes updateById and revision creation behind reorderArticleIds maintenance lock', async () => {
    const records = [
      {
        _id: 'doc-a',
        id: 2,
        title: 'Article A',
        content: 'Body A',
        category: 'Notes',
        categories: ['Notes'],
        tags: [],
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
      },
      {
        _id: 'doc-b',
        id: 1,
        title: 'Article B',
        content: 'Body B',
        category: 'Notes',
        categories: ['Notes'],
        tags: [],
        createdAt: new Date('2026-02-01T00:00:00.000Z'),
      },
    ];
    let revisions: Array<{ id: number; articleId: number; title: string }> = [
      { id: 1, articleId: 2, title: 'Old A' },
      { id: 2, articleId: 1, title: 'Old B' },
    ];

    let releaseRefresh!: () => void;
    const refreshPaused = new Promise<void>((resolve) => {
      releaseRefresh = resolve;
    });
    let enterRefresh!: () => void;
    const refreshEntered = new Promise<void>((resolve) => {
      enterRefresh = resolve;
    });

    const articleModel = {
      find: jest.fn((query: any) => {
        const list =
          query?.id?.$lte !== undefined
            ? records.filter((item) => item.id <= query.id.$lte && !query._id.$nin.includes(item._id))
            : [...records];
        return {
          sort: jest.fn(() => ({
            exec: jest.fn(async () =>
              [...list].sort((x, y) => x.createdAt.getTime() - y.createdAt.getTime()),
            ),
          })),
          exec: jest.fn(async () => list),
        };
      }),
      updateOne: jest.fn(async (filter: any, update: any) => {
        const row = records.find((item) => item.id === filter.id);
        if (row) {
          Object.assign(row, update);
        }
        return { acknowledged: true };
      }),
      findOne: jest.fn(() => ({
        lean: jest.fn(() => ({ exec: jest.fn(async () => null) })),
      })),
    };

    const structuredDataService = {
      isInitialized: jest.fn().mockReturnValue(true),
      getArticleById: jest.fn(async (id: number) => records.find((r) => r.id === id) || null),
      getArticleByPathname: jest.fn().mockResolvedValue(null),
      upsertArticle: jest.fn(async (article: any) => {
        const row = records.find((r) => r.id === article.id);
        if (row) Object.assign(row, article);
      }),
      refreshArticlesFromRecordStore: jest.fn(async () => {
        enterRefresh();
        await refreshPaused;
      }),
      remapArticleRevisionIds: jest.fn(async (idMapping: Map<number, number>) => {
        revisions = revisions.map((rev) => ({
          ...rev,
          articleId: idMapping.get(rev.articleId) ?? rev.articleId,
        }));
      }),
      createArticleRevision: jest.fn(async (rev: any) => {
        revisions.push({
          id: revisions.length + 1,
          articleId: rev.articleId,
          title: rev.title,
        });
        return revisions[revisions.length - 1];
      }),
    };

    const provider = new ArticleProvider(
      articleModel as any,
      {} as any,
      { updateTotalWords: jest.fn() } as any,
      {} as any,
      structuredDataService as any,
    );

    const reorderPromise = provider.reorderArticleIds();
    await refreshEntered;

    // Concurrent update targets Article A's new ID (1) while reorder is mid-flight.
    const updatePromise = provider.updateById(1, {
      title: 'Article A v2',
      content: 'Body A v2',
    } as any);
    await Promise.resolve();
    expect(structuredDataService.createArticleRevision).not.toHaveBeenCalled();

    releaseRefresh();
    await Promise.all([reorderPromise, updatePromise]);

    // Old A revision remapped 2 -> 1, old B remapped 1 -> 2, new A snapshot recorded at 1.
    expect(revisions.filter((r) => r.articleId === 1).map((r) => r.title)).toEqual([
      'Old A',
      'Article A',
    ]);
    expect(revisions.filter((r) => r.articleId === 2).map((r) => r.title)).toEqual(['Old B']);
  });

  it('serializes listRevisions and getRevision behind reorderArticleIds maintenance lock', async () => {
    const records = [
      {
        _id: 'doc-a',
        id: 2,
        title: 'Article A',
        content: 'Body A',
        category: 'Notes',
        categories: ['Notes'],
        tags: [],
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
      },
      {
        _id: 'doc-b',
        id: 1,
        title: 'Article B',
        content: 'Body B',
        category: 'Notes',
        categories: ['Notes'],
        tags: [],
        createdAt: new Date('2026-02-01T00:00:00.000Z'),
      },
    ];
    let revisions: Array<{ id: number; articleId: number; title: string; content: string }> = [
      { id: 10, articleId: 2, title: 'Old A', content: 'A body rev' },
      { id: 12, articleId: 1, title: 'Old B', content: 'B body rev' },
    ];

    let releaseRefresh!: () => void;
    const refreshPaused = new Promise<void>((resolve) => {
      releaseRefresh = resolve;
    });
    let enterRefresh!: () => void;
    const refreshEntered = new Promise<void>((resolve) => {
      enterRefresh = resolve;
    });

    const articleModel = {
      find: jest.fn((query: any) => {
        const list =
          query?.id?.$lte !== undefined
            ? records.filter((item) => item.id <= query.id.$lte && !query._id.$nin.includes(item._id))
            : [...records];
        return {
          sort: jest.fn(() => ({
            exec: jest.fn(async () =>
              [...list].sort((x, y) => x.createdAt.getTime() - y.createdAt.getTime()),
            ),
          })),
          exec: jest.fn(async () => list),
        };
      }),
      updateOne: jest.fn(async (filter: any, update: any) => {
        const row = records.find((item) => item.id === filter.id);
        if (row) {
          Object.assign(row, update);
        }
        return { acknowledged: true };
      }),
      findOne: jest.fn(() => ({
        lean: jest.fn(() => ({ exec: jest.fn(async () => null) })),
      })),
    };

    const structuredDataService = {
      isInitialized: jest.fn().mockReturnValue(true),
      getArticleById: jest.fn(async (id: number) => records.find((r) => r.id === id) || null),
      refreshArticlesFromRecordStore: jest.fn(async () => {
        enterRefresh();
        await refreshPaused;
      }),
      remapArticleRevisionIds: jest.fn(async (idMapping: Map<number, number>) => {
        revisions = revisions.map((rev) => ({
          ...rev,
          articleId: idMapping.get(rev.articleId) ?? rev.articleId,
        }));
      }),
      listArticleRevisions: jest.fn(async (articleId: number) =>
        revisions.filter((r) => r.articleId === articleId),
      ),
      getArticleRevision: jest.fn(async (articleId: number, revisionId: number) =>
        revisions.find((r) => r.articleId === articleId && r.id === revisionId) || null,
      ),
    };

    const provider = new ArticleProvider(
      articleModel as any,
      {} as any,
      { updateTotalWords: jest.fn() } as any,
      {} as any,
      structuredDataService as any,
    );

    const reorderPromise = provider.reorderArticleIds();
    await refreshEntered;

    // Concurrent reads for new ID 1 (Article A) while reorder has not remapped revisions yet.
    const listPromise = provider.listRevisions(1);
    const getOldBOnNewAPromise = provider.getRevision(1, 12);
    const getRemappedAPromise = provider.getRevision(1, 10);
    await Promise.resolve();
    expect(structuredDataService.listArticleRevisions).not.toHaveBeenCalled();
    expect(structuredDataService.getArticleRevision).not.toHaveBeenCalled();

    releaseRefresh();
    await reorderPromise;

    await expect(listPromise).resolves.toEqual([
      expect.objectContaining({ id: 10, articleId: 1, title: 'Old A' }),
    ]);
    await expect(getRemappedAPromise).resolves.toEqual(
      expect.objectContaining({ id: 10, articleId: 1, title: 'Old A', content: 'A body rev' }),
    );
    await expect(getOldBOnNewAPromise).rejects.toThrow(NotFoundException);
  });

  it('snapshots and restores html contentFormat and creates a revision on format-only changes', async () => {
    const htmlBody = '<!doctype html><html><body><h1>Wave</h1></body></html>';
    let storedArticle: Record<string, any> = {
      id: 22,
      title: 'Demo',
      content: htmlBody,
      contentFormat: 'html',
      category: 'Engineering',
      categories: ['Engineering'],
      tags: ['demo'],
      pathname: 'demo-post',
      top: 0,
      hidden: false,
      private: false,
    };

    const { provider, structuredDataService } = createProvider({
      structuredDataService: {
        getArticleById: jest.fn(async () => ({ ...storedArticle })),
        upsertArticle: jest.fn(async (next: Record<string, any>) => {
          storedArticle = { ...next };
        }),
        getArticleRevision: jest.fn().mockResolvedValue({
          id: 501,
          articleId: 22,
          title: 'Demo',
          content: htmlBody,
          contentFormat: 'html',
          category: 'Engineering',
          categories: ['Engineering'],
          tags: ['demo'],
          pathname: 'demo-post',
          top: 0,
          hidden: false,
          private: false,
        }),
      },
    });

    // Changing only contentFormat from html -> markdown must create a revision snapshot carrying html.
    await provider.updateById(22, {
      title: 'Demo',
      content: htmlBody,
      contentFormat: 'markdown',
    } as any);

    expect(structuredDataService.createArticleRevision).toHaveBeenCalledWith(
      expect.objectContaining({
        articleId: 22,
        contentFormat: 'html',
        source: 'update',
      }),
    );
    expect(storedArticle.contentFormat).toBe('markdown');

    // Restoring revision 501 must restore contentFormat='html'.
    const restored = await provider.restoreRevision(22, 501);
    expect(structuredDataService.upsertArticle).toHaveBeenLastCalledWith(
      expect.objectContaining({
        id: 22,
        contentFormat: 'html',
      }),
    );
    expect(restored.article.contentFormat).toBe('html');
    expect(restored.restoredFromRevisionId).toBe(501);
  });

  it('rejects invalid contentFormat values on updateById with BadRequestException', async () => {
    const { provider } = createProvider();

    await expect(
      provider.updateById(12, { contentFormat: 'asciidoc' } as any),
    ).rejects.toThrow(BadRequestException);
  });
});
