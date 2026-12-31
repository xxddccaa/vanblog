import { CategoryProvider } from './category.provider';

describe('CategoryProvider', () => {
  it('returns articles for the requested category from structured storage', async () => {
    const structuredDataService = {
      getArticlesByCategory: jest
        .fn()
        .mockResolvedValue([{ id: 2, title: 'A and B', category: 'A', categories: ['A', 'B'] }]),
    };
    const provider = new CategoryProvider({} as any, structuredDataService as any);

    await expect(provider.getArticlesByCategory('B', true)).resolves.toEqual([
      expect.objectContaining({ id: 2 }),
    ]);
    expect(structuredDataService.getArticlesByCategory).toHaveBeenCalledWith('B', true);
  });

  it('renames only the matched category inside article category arrays', async () => {
    const articleProvider = {
      getArticleCategories: jest.fn((article) => article.categories || [article.category]),
      updateById: jest.fn().mockResolvedValue(undefined),
    };
    const structuredDataService = {
      getCategoryByName: jest
        .fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: 1, name: 'A', sort: 0 }),
      getArticlesByCategory: jest
        .fn()
        .mockResolvedValue([{ id: 2, category: 'A', categories: ['A', 'B'] }]),
      renameCategoryInArticles: jest.fn().mockResolvedValue(undefined),
      upsertCategory: jest.fn().mockResolvedValue(undefined),
    };
    const provider = new CategoryProvider(
      articleProvider as any,
      structuredDataService as any,
    );

    await provider.updateCategoryByName('A', { name: 'C' } as any);

    expect(articleProvider.updateById).toHaveBeenCalledWith(2, {
      categories: ['C', 'B'],
    });
    expect(structuredDataService.renameCategoryInArticles).toHaveBeenCalledWith('A', 'C');
    expect(structuredDataService.upsertCategory).toHaveBeenCalledWith(
      expect.objectContaining({ id: 1, name: 'C' }),
    );
  });

  it('blocks deleting a category used by any article category array', async () => {
    const provider = new CategoryProvider({} as any, {
      getArticlesByCategory: jest
        .fn()
        .mockResolvedValue([{ id: 2, category: 'A', categories: ['A', 'B'] }]),
    } as any);

    await expect(provider.deleteOne('B')).rejects.toThrow('分类已有文章，无法删除');
  });

  it('creates a category using the PG category list to determine the next sort value', async () => {
    const structuredDataService = {
      getCategoryByName: jest.fn().mockResolvedValue(null),
      listCategories: jest.fn().mockResolvedValue([
        { id: 1, name: 'A', sort: 2 },
        { id: 2, name: 'B', sort: 7 },
      ]),
      nextCategoryId: jest.fn().mockResolvedValue(9),
      upsertCategory: jest.fn().mockResolvedValue(undefined),
    };

    const provider = new CategoryProvider({} as any, structuredDataService as any);

    await provider.addOne('  New Category  ');

    expect(structuredDataService.upsertCategory).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 9,
        name: 'New Category',
        type: 'category',
        private: false,
        sort: 8,
      }),
    );
  });

  it('updates category sorts from a single PG snapshot instead of re-reading each category', async () => {
    const structuredDataService = {
      listCategories: jest.fn().mockResolvedValue([
        { id: 1, name: 'Alpha', sort: 3, type: 'category', private: false },
        { id: 2, name: 'Beta', sort: 4, type: 'category', private: false },
      ]),
      upsertCategory: jest.fn().mockResolvedValue(undefined),
    };

    const provider = new CategoryProvider({} as any, structuredDataService as any);

    await provider.updateCategoriesSort({
      categories: [
        { name: 'Alpha', sort: 10 },
        { name: 'Beta', sort: 11 },
      ],
    } as any);

    expect(structuredDataService.listCategories).toHaveBeenCalledTimes(1);
    expect(structuredDataService.upsertCategory).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ name: 'Alpha', sort: 10 }),
    );
    expect(structuredDataService.upsertCategory).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ name: 'Beta', sort: 11 }),
    );
  });

  it('initializes missing category sorts from one snapshot and syncs the filled values to PG', async () => {
    const structuredDataService = {
      listCategories: jest.fn().mockResolvedValue([
        { id: 1, name: 'Alpha', type: 'category', private: false, sort: null },
        { id: 2, name: 'Beta', type: 'category', private: false, sort: 8 },
        { id: 3, name: 'Gamma', type: 'category', private: false },
      ]),
      upsertCategory: jest.fn().mockResolvedValue(undefined),
    };

    const provider = new CategoryProvider({} as any, structuredDataService as any);

    await provider.initializeCategoriesSort();

    expect(structuredDataService.listCategories).toHaveBeenCalledTimes(1);
    expect(structuredDataService.upsertCategory).toHaveBeenCalledTimes(2);
    expect(structuredDataService.upsertCategory).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ name: 'Alpha', sort: 0 }),
    );
    expect(structuredDataService.upsertCategory).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ name: 'Gamma', sort: 2 }),
    );
  });

  it('groups all categories from one article snapshot and preserves empty categories', async () => {
    const articleProvider = {
      getAll: jest.fn().mockResolvedValue([
        {
          id: 1,
          title: 'Shared',
          categories: ['Alpha', 'Beta'],
          createdAt: '2026-04-01T00:00:00.000Z',
          updatedAt: '2026-04-03T00:00:00.000Z',
        },
        {
          id: 2,
          title: 'Alpha only',
          category: 'Alpha',
          createdAt: '2026-04-02T00:00:00.000Z',
        },
      ]),
      getArticleCategories: jest.fn((article) =>
        article.categories?.length ? article.categories : [article.category].filter(Boolean),
      ),
    };
    const structuredDataService = {
      listCategories: jest.fn().mockResolvedValue([
        { id: 1, name: 'Alpha', sort: 0 },
        { id: 2, name: 'Beta', sort: 1 },
        { id: 3, name: 'Empty', sort: 2 },
      ]),
    };
    const provider = new CategoryProvider(
      articleProvider as any,
      structuredDataService as any,
    );

    const result = await provider.getCategoriesWithArticlePayload(false);

    expect(result.data).toEqual({
      Alpha: [expect.objectContaining({ id: 1 }), expect.objectContaining({ id: 2 })],
      Beta: [expect.objectContaining({ id: 1 })],
      Empty: [],
    });
    expect(result.latestTimestamp).toBe('2026-04-03T00:00:00.000Z');
    expect(structuredDataService.listCategories).toHaveBeenCalledTimes(1);
    expect(articleProvider.getAll).toHaveBeenCalledTimes(1);
    expect(articleProvider.getAll).toHaveBeenCalledWith('list', false);
  });
});
