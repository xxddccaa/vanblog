import { IconProvider } from './icon.provider';

describe('IconProvider', () => {
  const createDeps = () => {
    const savedDoc = {
      name: 'github',
      type: 'custom' as const,
      usage: 'social' as const,
      iconUrl: 'https://example.com/github.svg',
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    };

    const structuredDataService = {
      listIcons: jest.fn().mockResolvedValue([]),
      getIconsPaginated: jest.fn().mockResolvedValue({ icons: [], total: 0 }),
      getIconByName: jest.fn().mockResolvedValue(null),
      upsertIcon: jest.fn().mockResolvedValue(undefined),
      deleteIconByName: jest.fn().mockResolvedValue(undefined),
      deleteAllIcons: jest.fn().mockResolvedValue(undefined),
    };

    return { structuredDataService, savedDoc };
  };

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('reads icons directly from structured storage', async () => {
    const { structuredDataService } = createDeps();
    const pgIcon = { name: 'rss', usage: 'nav', iconUrl: '/rss.svg' };
    structuredDataService.listIcons.mockResolvedValueOnce([pgIcon]);
    const provider = new IconProvider(structuredDataService as any);

    await expect(provider.getAllIcons('nav')).resolves.toEqual([pgIcon]);
    expect(structuredDataService.listIcons).toHaveBeenCalledWith('nav');

    structuredDataService.listIcons.mockResolvedValueOnce([]);
    await expect(provider.getAllIcons('social')).resolves.toEqual([]);
  });

  it('returns paginated icons from structured storage', async () => {
    const { structuredDataService } = createDeps();
    structuredDataService.getIconsPaginated.mockResolvedValueOnce({
      icons: [{ name: 'a' }],
      total: 1,
    });
    const provider = new IconProvider(structuredDataService as any);

    await expect(provider.getIconsPaginated(2, 5, 'nav')).resolves.toEqual({
      icons: [{ name: 'a' }],
      total: 1,
      page: 2,
      pageSize: 5,
    });
    expect(structuredDataService.getIconsPaginated).toHaveBeenCalledWith(2, 5, 'nav');
  });

  it('looks up an icon by name from structured storage and returns null when absent', async () => {
    const { structuredDataService } = createDeps();
    const provider = new IconProvider(structuredDataService as any);

    await expect(provider.getIconByName('missing')).resolves.toBeNull();
    expect(structuredDataService.getIconByName).toHaveBeenCalledWith('missing');
  });

  it('creates an icon with default usage social and rejects duplicate names', async () => {
    const { structuredDataService } = createDeps();
    structuredDataService.getIconByName.mockResolvedValueOnce({ name: 'dup' });
    const provider = new IconProvider(structuredDataService as any);

    await expect(
      provider.createIcon({ name: 'dup', type: 'custom', iconUrl: '/dup.svg' }),
    ).rejects.toThrow('图标名称 "dup" 已存在');
    expect(structuredDataService.upsertIcon).not.toHaveBeenCalled();

    structuredDataService.getIconByName.mockResolvedValueOnce(null);
    const created = await provider.createIcon({
      name: 'github',
      type: 'custom',
      iconUrl: '/github.svg',
    });
    expect(created).toMatchObject({
      name: 'github',
      type: 'custom',
      usage: 'social',
      iconUrl: '/github.svg',
    });
    expect(structuredDataService.upsertIcon).toHaveBeenCalledTimes(1);
  });

  it('updates an existing icon and throws when the icon does not exist', async () => {
    const { structuredDataService, savedDoc } = createDeps();
    structuredDataService.getIconByName.mockResolvedValueOnce(null);
    const provider = new IconProvider(structuredDataService as any);

    await expect(provider.updateIcon('missing', { description: 'none' })).rejects.toThrow(
      '图标 "missing" 未找到',
    );
    expect(structuredDataService.upsertIcon).not.toHaveBeenCalled();

    structuredDataService.getIconByName.mockResolvedValueOnce(savedDoc);
    const updated = await provider.updateIcon('github', { description: 'code' });
    expect(updated.name).toBe('github');
    expect(updated.description).toBe('code');
    expect(structuredDataService.upsertIcon).toHaveBeenCalledTimes(1);
  });

  it('deletes one or all icons and throws when deleting a missing icon', async () => {
    const { structuredDataService, savedDoc } = createDeps();
    structuredDataService.getIconByName.mockResolvedValueOnce(null);
    const provider = new IconProvider(structuredDataService as any);

    await expect(provider.deleteIcon('missing')).rejects.toThrow('图标 "missing" 未找到');
    expect(structuredDataService.deleteIconByName).not.toHaveBeenCalled();

    structuredDataService.getIconByName.mockResolvedValueOnce(savedDoc);
    await provider.deleteIcon('github');
    expect(structuredDataService.deleteIconByName).toHaveBeenCalledWith('github');

    await provider.deleteAllIcons();
    expect(structuredDataService.deleteAllIcons).toHaveBeenCalledTimes(1);
  });
});
