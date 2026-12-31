import { NavCategoryProvider } from './nav-category.provider';

describe('NavCategoryProvider', () => {
  it('updates nav category sort order directly in structured storage', async () => {
    const structuredDataService = {
      updateNavCategorySorts: jest.fn().mockResolvedValue(undefined),
    };
    const provider = new NavCategoryProvider(structuredDataService as any);

    await provider.updateCategoriesSort([
      { id: 'alpha', sort: 1 },
      { id: 'beta', sort: 2 },
    ]);

    expect(structuredDataService.updateNavCategorySorts).toHaveBeenCalledWith(
      [
        { id: 'alpha', sort: 1 },
        { id: 'beta', sort: 2 },
      ],
      expect.any(Date),
    );
  });

  it('creates, updates, and deletes categories against structured storage with duplicate/non-empty guards', async () => {
    const structuredDataService = {
      getNavCategoryByName: jest.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({ _id: 'dup', name: 'Dev' }),
      getNavCategoryById: jest.fn().mockResolvedValue({ _id: 'cat-1', name: 'Tools', sort: 1, hide: false }),
      upsertNavCategory: jest.fn().mockResolvedValue(undefined),
      countNavToolsByCategory: jest.fn().mockResolvedValueOnce(2).mockResolvedValueOnce(0),
      deleteNavCategoryById: jest.fn().mockResolvedValue(undefined),
    };
    const provider = new NavCategoryProvider(structuredDataService as any);

    const created = await provider.createCategory({ name: 'Dev', sort: 1 });
    expect(created._id).toBeTruthy();
    expect(structuredDataService.upsertNavCategory).toHaveBeenCalledTimes(1);

    await expect(provider.createCategory({ name: 'Dev' })).rejects.toThrow('已存在');
    await expect(provider.deleteCategory('cat-1')).rejects.toThrow('2 个工具');

    await provider.deleteCategory('cat-1');
    expect(structuredDataService.deleteNavCategoryById).toHaveBeenCalledWith('cat-1');
  });
});
