import { BackupCollectionImporter } from './backup-collection-importer';

describe('BackupCollectionImporter contentFormat compatibility', () => {
  it('preserves html contentFormat and defaults missing article formats to markdown', async () => {
    const savedPayloads: any[] = [];
    function MockArticleModel(this: any, payload: any) {
      this.payload = payload;
      this.save = async () => {
        savedPayloads.push(payload);
        return payload;
      };
    }

    const articleProvider: any = {
      getNewId: jest.fn().mockResolvedValue(99),
    };
    articleProvider['articleModel'] = MockArticleModel;

    const metaProvider: any = {
      updateTotalWords: jest.fn().mockResolvedValue(undefined),
    };

    const importer = new BackupCollectionImporter({
      logger: { log: jest.fn(), warn: jest.fn(), error: jest.fn() } as any,
      articleProvider,
      metaProvider,
    } as any);

    await importer.importArticlesEnhanced([
      { id: 1, title: 'Legacy Markdown Post', content: '# Legacy' },
      { id: 2, title: 'Interactive HTML Post', content: '<h1>App</h1>', contentFormat: 'html' },
      { id: 3, title: 'Unknown Format Post', content: 'fallback', contentFormat: 'rst' },
    ]);

    expect(savedPayloads).toHaveLength(3);
    expect(savedPayloads[0]).toEqual(
      expect.objectContaining({ id: 1, title: 'Legacy Markdown Post', contentFormat: 'markdown' }),
    );
    expect(savedPayloads[1]).toEqual(
      expect.objectContaining({ id: 2, title: 'Interactive HTML Post', contentFormat: 'html' }),
    );
    expect(savedPayloads[2]).toEqual(
      expect.objectContaining({ id: 3, title: 'Unknown Format Post', contentFormat: 'markdown' }),
    );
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
    const savedPayloads: any[] = [];
    function MockArticleModel(this: any, payload: any) {
      this.payload = payload;
      this.save = async () => {
        savedPayloads.push(payload);
        return payload;
      };
    }
    const articleProvider: any = {
      getNewId: jest.fn().mockResolvedValueOnce(201).mockResolvedValueOnce(202),
    };
    articleProvider['articleModel'] = MockArticleModel;
    const importer = new BackupCollectionImporter({
      logger: { log: jest.fn(), warn: jest.fn(), error: jest.fn() } as any,
      articleProvider,
      metaProvider: { updateTotalWords: jest.fn().mockResolvedValue(undefined) } as any,
    } as any);

    const res = await importer.importArticlesEnhanced([
      { id: 10, title: 'Unique Post', content: 'ok' },
      { id: 5, title: 'Duplicate Old 1', content: 'a' },
      { id: 5, title: 'Duplicate Old 2', content: 'b' },
      { title: 'No ID Post', content: 'c' },
    ]);

    expect(res.count).toBe(4);
    expect(res.idMap.get(10)).toBe(10);
    expect(res.idMap.has(5)).toBe(false);
    expect(res.ambiguousOldIds.has(5)).toBe(true);
    expect(res.importedIds.has(201)).toBe(true);
    expect(res.importedIds.has(202)).toBe(true);
  });
});
