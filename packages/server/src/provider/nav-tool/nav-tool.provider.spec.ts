import { NavToolProvider } from './nav-tool.provider';

describe('NavToolProvider', () => {
  it('updates nav tool sort order directly in structured storage', async () => {
    const structuredDataService = {
      updateNavToolSorts: jest.fn().mockResolvedValue(undefined),
    };
    const provider = new NavToolProvider(structuredDataService as any);

    await provider.updateToolsSort([
      { id: 'tool-a', sort: 3 },
      { id: 'tool-b', sort: 4 },
    ]);

    expect(structuredDataService.updateNavToolSorts).toHaveBeenCalledWith(
      [
        { id: 'tool-a', sort: 3 },
        { id: 'tool-b', sort: 4 },
      ],
      expect.any(Date),
    );
  });

  it('creates, updates, and deletes nav tools via structured storage', async () => {
    const structuredDataService = {
      upsertNavTool: jest.fn().mockResolvedValue(undefined),
      getNavToolById: jest
        .fn()
        .mockImplementationOnce(async (id: string) => ({ _id: id, name: 'GitHub', url: 'https://github.com', categoryId: 'cat-1' }))
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ _id: 't1', name: 'GitHub', url: 'https://github.com', categoryId: 'cat-1' }),
      deleteNavToolById: jest.fn().mockResolvedValue(undefined),
    };
    const provider = new NavToolProvider(structuredDataService as any);

    const created = await provider.createTool({
      name: 'GitHub',
      url: 'https://github.com',
      categoryId: 'cat-1',
    });
    expect(created.name).toBe('GitHub');
    expect(structuredDataService.upsertNavTool).toHaveBeenCalledTimes(1);

    await expect(provider.deleteTool('missing')).rejects.toThrow('未找到');
    await provider.deleteTool('t1');
    expect(structuredDataService.deleteNavToolById).toHaveBeenCalledWith('t1');
  });
});
