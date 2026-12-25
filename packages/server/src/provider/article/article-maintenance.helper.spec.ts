import {
  cleanupDuplicatePathnames,
  cleanupTempIds,
  fixNegativeIds,
  reorderArticleIds,
} from './article-maintenance.helper';

describe('article-maintenance.helper', () => {
  it('reorders article ids sequentially via structured storage and invokes revision/reaction hooks', async () => {
    const idMapping = new Map([
      [10, 1],
      [20, 2],
    ]);
    const structuredDataService: any = {
      reorderArticlesStructured: jest.fn(async (hooks?: any) => {
        await hooks?.deleteArticleIds?.([99], undefined);
        await hooks?.remapArticleIds?.(idMapping, [], undefined);
        return {
          totalArticles: 2,
          updatedReferences: 1,
          customPathArticles: 1,
          idMapping,
          deletedArticleIds: [99],
        };
      }),
    };
    const deleteArticleIds = jest.fn().mockResolvedValue(undefined);
    const remapArticleIds = jest.fn().mockResolvedValue(undefined);
    const remapReactionArticleIds = jest.fn().mockResolvedValue(undefined);

    const result = await reorderArticleIds(structuredDataService, {
      deleteArticleIds,
      remapArticleIds,
      remapReactionArticleIds,
    });

    expect(result).toMatchObject({
      totalArticles: 2,
      updatedReferences: 1,
      customPathArticles: 1,
    });
    expect(deleteArticleIds).toHaveBeenCalledWith([99], undefined);
    expect(remapArticleIds).toHaveBeenCalledWith(idMapping, [], undefined);
    expect(remapReactionArticleIds).toHaveBeenCalledWith(idMapping, [99]);
  });

  it('fixes negative ids via structured storage and remaps dependent tables', async () => {
    const idMapping = new Map([[-2, 6]]);
    const structuredDataService: any = {
      fixNegativeArticleIdsStructured: jest.fn(async (hooks?: any) => {
        await hooks?.remapArticleIds?.(idMapping, [], undefined);
        return { fixedCount: 1, idMapping };
      }),
    };
    const remapArticleIds = jest.fn().mockResolvedValue(undefined);
    const remapReactionArticleIds = jest.fn().mockResolvedValue(undefined);

    const result = await fixNegativeIds(structuredDataService, {
      remapArticleIds,
      remapReactionArticleIds,
    });

    expect(result.fixedCount).toBe(1);
    expect(remapArticleIds).toHaveBeenCalledWith(idMapping, [], undefined);
    expect(remapReactionArticleIds).toHaveBeenCalledWith(idMapping, []);
  });

  it('cleans temporary ids >= 50000 via structured storage', async () => {
    const structuredDataService: any = {
      cleanupTempArticleIdsStructured: jest.fn(async (hooks?: any) => {
        await hooks?.deleteArticleIds?.([50001], undefined);
        return { cleanedCount: 1, cleanedIds: [50001] };
      }),
    };
    const deleteArticleIds = jest.fn().mockResolvedValue(undefined);
    const deleteReactionArticleIds = jest.fn().mockResolvedValue(undefined);

    const result = await cleanupTempIds(structuredDataService, {
      deleteArticleIds,
      deleteReactionArticleIds,
    });

    expect(result.cleanedCount).toBe(1);
    expect(deleteArticleIds).toHaveBeenCalledWith([50001], undefined);
    expect(deleteReactionArticleIds).toHaveBeenCalledWith([50001]);
  });

  it('clears duplicate pathnames directly in structured storage', async () => {
    const structuredDataService: any = {
      cleanupDuplicateArticlePathnamesStructured: jest
        .fn()
        .mockResolvedValue({ cleanedCount: 1 }),
    };

    const result = await cleanupDuplicatePathnames(structuredDataService);

    expect(result.cleanedCount).toBe(1);
    expect(structuredDataService.cleanupDuplicateArticlePathnamesStructured).toHaveBeenCalledTimes(
      1,
    );
  });
});
