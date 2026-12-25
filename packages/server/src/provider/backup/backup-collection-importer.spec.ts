import { BackupCollectionImporter } from './backup-collection-importer';

describe('BackupCollectionImporter contentFormat compatibility', () => {
  it('preserves html contentFormat and defaults missing article formats to markdown without writing to articleModel', async () => {
    const upsertedPayloads: any[] = [];
    const MockArticleModel = jest.fn();

    const articleProvider: any = {
      getNewId: jest.fn().mockResolvedValue(99),
    };
    articleProvider['articleModel'] = MockArticleModel;

    const structuredDataService: any = {
      upsertArticle: jest.fn(async (payload: any) => {
        upsertedPayloads.push(payload);
      }),
      rebuildArticleTagAggregates: jest.fn().mockResolvedValue(undefined),
    };

    const metaProvider: any = {
      updateTotalWords: jest.fn().mockResolvedValue(undefined),
    };

    const importer = new BackupCollectionImporter({
      logger: { log: jest.fn(), warn: jest.fn(), error: jest.fn() } as any,
      articleProvider,
      metaProvider,
      structuredDataService,
    } as any);

    await importer.importArticlesEnhanced([
      { id: 1, title: 'Legacy Markdown Post', content: '# Legacy' },
      { id: 2, title: 'Interactive HTML Post', content: '<h1>App</h1>', contentFormat: 'html' },
      { id: 3, title: 'Unknown Format Post', content: 'fallback', contentFormat: 'rst' },
    ]);

    expect(MockArticleModel).not.toHaveBeenCalled();
    expect(upsertedPayloads).toHaveLength(3);
    expect(upsertedPayloads[0]).toEqual(
      expect.objectContaining({ id: 1, title: 'Legacy Markdown Post', contentFormat: 'markdown' }),
    );
    expect(upsertedPayloads[1]).toEqual(
      expect.objectContaining({ id: 2, title: 'Interactive HTML Post', contentFormat: 'html' }),
    );
    expect(upsertedPayloads[2]).toEqual(
      expect.objectContaining({ id: 3, title: 'Unknown Format Post', contentFormat: 'markdown' }),
    );
    expect(structuredDataService.upsertArticle).toHaveBeenCalledWith(
      expect.objectContaining({ id: 1 }),
      { skipTagRebuild: true },
    );
    expect(structuredDataService.rebuildArticleTagAggregates).toHaveBeenCalledTimes(1);
    expect(metaProvider.updateTotalWords).toHaveBeenCalledTimes(1);
  });

  it('preserves html contentFormat and defaults missing draft formats to markdown', async () => {
    const savedPayloads: any[] = [];
    function MockDraftModel(this: any, payload: any) {
      this.payload = payload;
      this.save = async () => {
        savedPayloads.push(payload);
        return payload;
      };
    }

    const draftProvider: any = {
      getNewId: jest.fn().mockResolvedValue(55),
    };
    draftProvider['draftModel'] = MockDraftModel;

    const importer = new BackupCollectionImporter({
      logger: { log: jest.fn(), warn: jest.fn(), error: jest.fn() } as any,
      draftProvider,
    } as any);

    await importer.importDraftsEnhanced([
      { id: 10, title: 'Legacy Draft', content: 'old body' },
      { id: 11, title: 'HTML Draft', content: '<canvas />', contentFormat: 'html' },
      { id: 12, title: 'Corrupt Format Draft', content: 'body', contentFormat: 'tex' },
    ]);

    expect(savedPayloads).toHaveLength(3);
    expect(savedPayloads[0]).toEqual(
      expect.objectContaining({ id: 10, title: 'Legacy Draft', contentFormat: 'markdown' }),
    );
    expect(savedPayloads[1]).toEqual(
      expect.objectContaining({ id: 11, title: 'HTML Draft', contentFormat: 'html' }),
    );
    expect(savedPayloads[2]).toEqual(
      expect.objectContaining({ id: 12, title: 'Corrupt Format Draft', contentFormat: 'markdown' }),
    );
  });

  it('does not invent contentFormat on restored moments', async () => {
    const savedMoments: any[] = [];
    function MockMomentModel(this: any, payload: any) {
      this.payload = payload;
      this.save = async () => {
        savedMoments.push(payload);
        return payload;
      };
    }

    const momentProvider: any = {
      getNewId: jest.fn().mockResolvedValue(21),
    };
    momentProvider['momentModel'] = MockMomentModel;

    const importer = new BackupCollectionImporter({
      logger: { log: jest.fn(), warn: jest.fn(), error: jest.fn() } as any,
      momentProvider,
    } as any);

    await importer.importMomentsEnhanced([{ id: 3, content: 'Moment without format' }]);
    expect(savedMoments).toHaveLength(1);
    expect(savedMoments[0]).not.toHaveProperty('contentFormat');
  });

  it('returns article idMap and flags duplicate raw IDs as ambiguous for series restoration', async () => {
    const upsertedPayloads: any[] = [];
    const articleProvider: any = {
      getNewId: jest.fn().mockResolvedValueOnce(201).mockResolvedValueOnce(202),
    };
    const structuredDataService: any = {
      upsertArticle: jest.fn(async (payload: any) => {
        upsertedPayloads.push(payload);
      }),
      rebuildArticleTagAggregates: jest.fn().mockResolvedValue(undefined),
    };
    const importer = new BackupCollectionImporter({
      logger: { log: jest.fn(), warn: jest.fn(), error: jest.fn() } as any,
      articleProvider,
      metaProvider: { updateTotalWords: jest.fn().mockResolvedValue(undefined) } as any,
      structuredDataService,
    } as any);

    const res = await importer.importArticlesEnhanced([
      { id: 10, title: 'Unique Post', content: 'ok' },
      { id: 5, title: 'Duplicate Old 1', content: 'a' },
      { id: 5, title: 'Duplicate Old 2', content: 'b' },
      { title: 'No ID Post', content: 'c' },
    ]);

    expect(upsertedPayloads).toHaveLength(4);
    expect(res.count).toBe(4);
    expect(res.idMap.get(10)).toBe(10);
    expect(res.idMap.has(5)).toBe(false);
    expect(res.ambiguousOldIds.has(5)).toBe(true);
    expect(res.importedIds.has(201)).toBe(true);
    expect(res.importedIds.has(202)).toBe(true);
  });

  it('preloads categories once outside the loop instead of N+1 queries', async () => {
    const categoryProvider: any = {
      getAllCategories: jest.fn().mockResolvedValue([{ name: 'Existing' }]),
      addOne: jest.fn().mockResolvedValue(undefined),
      updateCategoryByName: jest.fn().mockResolvedValue(undefined),
    };
    const importer = new BackupCollectionImporter({
      logger: { log: jest.fn(), warn: jest.fn(), error: jest.fn() } as any,
      categoryProvider,
    } as any);

    const count = await importer.importCategoriesWithRebuild([
      { name: 'Existing', private: true, password: 'secret' },
      { name: 'NewOne', private: false },
      'NewTwo',
      { name: 'NewOne', private: true, password: 'pw' },
    ]);

    expect(count).toBe(4);
    expect(categoryProvider.getAllCategories).toHaveBeenCalledTimes(1);
    expect(categoryProvider.getAllCategories).toHaveBeenCalledWith(true);
    expect(categoryProvider.addOne).toHaveBeenCalledTimes(2);
    expect(categoryProvider.addOne).toHaveBeenCalledWith('NewOne');
    expect(categoryProvider.addOne).toHaveBeenCalledWith('NewTwo');
    expect(categoryProvider.updateCategoryByName).toHaveBeenCalledTimes(2);
  });

  it('preloads nav categories and tools once outside the loop to eliminate N+1 queries', async () => {
    const navCategoryProvider: any = {
      getAllCategories: jest.fn().mockResolvedValue([{ _id: 'cat-1', name: 'Dev' }]),
      createCategory: jest.fn(async (dto: any) => ({ _id: `new-${dto.name}`, ...dto })),
      updateCategory: jest.fn().mockResolvedValue(undefined),
    };
    const navToolProvider: any = {
      getAllTools: jest.fn().mockResolvedValue([{ _id: 'tool-1', name: 'GitHub' }]),
      createTool: jest.fn(async (dto: any) => ({ _id: `new-${dto.name}`, ...dto })),
      updateTool: jest.fn().mockResolvedValue(undefined),
    };
    const importer = new BackupCollectionImporter({
      logger: { log: jest.fn(), warn: jest.fn(), error: jest.fn() } as any,
      navCategoryProvider,
      navToolProvider,
    } as any);

    const catCount = await importer.importNavCategoriesEnhanced([
      { name: 'Dev', sort: 1 },
      { name: 'Docs', sort: 2 },
      { name: 'Docs', sort: 3 },
    ]);
    expect(catCount).toBe(3);
    expect(navCategoryProvider.getAllCategories).toHaveBeenCalledTimes(1);
    expect(navCategoryProvider.createCategory).toHaveBeenCalledTimes(1);
    expect(navCategoryProvider.updateCategory).toHaveBeenCalledTimes(2);

    navCategoryProvider.getAllCategories.mockClear();
    navCategoryProvider.getAllCategories.mockResolvedValue([
      { _id: 'cat-1', name: 'Dev' },
      { _id: 'cat-2', name: 'Docs' },
    ]);

    const toolCount = await importer.importNavToolsEnhanced([
      { name: 'GitHub', url: 'https://github.com', categoryName: 'Dev' },
      { name: 'MDN', url: 'https://developer.mozilla.org', categoryName: 'Docs' },
      { name: 'MDN', url: 'https://developer.mozilla.org/en-US/', categoryName: 'Docs' },
    ]);
    expect(toolCount).toBe(3);
    expect(navCategoryProvider.getAllCategories).toHaveBeenCalledTimes(1);
    expect(navToolProvider.getAllTools).toHaveBeenCalledTimes(1);
    expect(navToolProvider.createTool).toHaveBeenCalledTimes(1);
    expect(navToolProvider.updateTool).toHaveBeenCalledTimes(2);
    expect(navToolProvider.updateTool).toHaveBeenLastCalledWith(
      'new-MDN',
      expect.objectContaining({ categoryId: 'cat-2' }),
    );
  });
});
