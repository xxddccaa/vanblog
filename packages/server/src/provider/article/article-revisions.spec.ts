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
});
