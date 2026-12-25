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
      toObject: jest.fn(function (this: any) {
        return {
          name: this.name,
          type: this.type,
          usage: this.usage,
          iconUrl: this.iconUrl,
          createdAt: this.createdAt,
          updatedAt: this.updatedAt,
        };
      }),
    };
    const model: any = jest.fn().mockImplementation((payload: any) => ({
      ...payload,
      save: jest.fn().mockResolvedValue({
        ...payload,
        toObject: jest.fn(() => ({ ...payload })),
      }),
    }));
    model.find = jest.fn();
    model.findOne = jest.fn();
    model.findOneAndUpdate = jest.fn();
    model.deleteOne = jest.fn();
    model.deleteMany = jest.fn();
    model.countDocuments = jest.fn();

    const structuredDataService = {
      isInitialized: jest.fn(() => true),
      listIcons: jest.fn().mockResolvedValue([]),
      getIconsPaginated: jest.fn().mockResolvedValue({ icons: [], total: 0 }),
      getIconByName: jest.fn().mockResolvedValue(null),
      upsertIcon: jest.fn().mockResolvedValue(undefined),
      deleteIconByName: jest.fn().mockResolvedValue(undefined),
      deleteAllIcons: jest.fn().mockResolvedValue(undefined),
    };

    return { model, structuredDataService, savedDoc };
  };

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('reads icons from PostgreSQL when structuredDataService is initialized', async () => {
    const { model, structuredDataService } = createDeps();
    const pgIcon = { name: 'rss', usage: 'nav', iconUrl: '/rss.svg' };
    structuredDataService.listIcons.mockResolvedValueOnce([pgIcon]);
    const provider = new IconProvider(model as any, structuredDataService as any);

    await expect(provider.getAllIcons('nav')).resolves.toEqual([pgIcon]);
    expect(structuredDataService.listIcons).toHaveBeenCalledWith('nav');
    expect(model.find).not.toHaveBeenCalled();

    structuredDataService.listIcons.mockResolvedValueOnce([]);
    await expect(provider.getAllIcons('social')).resolves.toEqual([]);
    expect(model.find).not.toHaveBeenCalled();
  });

  it('falls back to iconModel when structuredDataService is uninitialized and empty', async () => {
    const { model, structuredDataService } = createDeps();
    structuredDataService.isInitialized.mockReturnValue(false);
    const createdAt = new Date('2026-01-01T00:00:00.000Z');
    const updatedAt = new Date('2026-01-02T00:00:00.000Z');
    model.find.mockReturnValue({
      sort: jest.fn().mockReturnValue({
        exec: jest.fn().mockResolvedValue([
          {
            name: 'wechat',
            type: 'custom',
            iconUrl: '/wechat.svg',
            createdAt,
            updatedAt,
          },
        ]),
      }),
    });
    const provider = new IconProvider(model as any, structuredDataService as any);

    await expect(provider.getAllIcons('nav')).resolves.toEqual([
      {
        name: 'wechat',
        type: 'custom',
        usage: 'social',
        iconUrl: '/wechat.svg',
        iconUrlDark: undefined,
        presetIconType: undefined,
        description: undefined,
        createdAt,
        updatedAt,
      },
    ]);
    expect(model.find).toHaveBeenCalledWith({ usage: 'nav' });
  });

  it('returns paginated icons from PostgreSQL or falls back to model pagination', async () => {
    const { model, structuredDataService } = createDeps();
    structuredDataService.getIconsPaginated.mockResolvedValueOnce({
      icons: [{ name: 'a' }],
      total: 1,
    });
    const provider = new IconProvider(model as any, structuredDataService as any);

    await expect(provider.getIconsPaginated(2, 5, 'nav')).resolves.toEqual({
      icons: [{ name: 'a' }],
      total: 1,
      page: 2,
      pageSize: 5,
    });

    structuredDataService.isInitialized.mockReturnValue(false);
    structuredDataService.getIconsPaginated.mockResolvedValueOnce({ icons: [], total: 0 });
    const limit = jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue([]) });
    const skip = jest.fn().mockReturnValue({ limit });
    const sort = jest.fn().mockReturnValue({ skip });
    model.find.mockReturnValue({ sort });
    model.countDocuments.mockReturnValue({ exec: jest.fn().mockResolvedValue(0) });

    await expect(provider.getIconsPaginated(2, 5, 'social')).resolves.toEqual({
      icons: [],
      total: 0,
      page: 2,
      pageSize: 5,
    });
    expect(skip).toHaveBeenCalledWith(5);
    expect(limit).toHaveBeenCalledWith(5);
  });

  it('looks up an icon by name from PostgreSQL and returns null when absent', async () => {
    const { model, structuredDataService } = createDeps();
    const provider = new IconProvider(model as any, structuredDataService as any);

    await expect(provider.getIconByName('missing')).resolves.toBeNull();
    expect(model.findOne).not.toHaveBeenCalled();

    structuredDataService.isInitialized.mockReturnValue(false);
    model.findOne.mockReturnValueOnce({ exec: jest.fn().mockResolvedValue(null) });
    await expect(provider.getIconByName('missing')).resolves.toBeNull();
  });

  it('creates an icon with default usage social and rejects duplicate names', async () => {
    const { model, structuredDataService } = createDeps();
    model.findOne.mockReturnValueOnce({ exec: jest.fn().mockResolvedValue({ name: 'dup' }) });
    const provider = new IconProvider(model as any, structuredDataService as any);

    await expect(
      provider.createIcon({ name: 'dup', type: 'custom', iconUrl: '/dup.svg' }),
    ).rejects.toThrow('图标名称 "dup" 已存在');
    expect(structuredDataService.upsertIcon).not.toHaveBeenCalled();

    model.findOne.mockReturnValueOnce({ exec: jest.fn().mockResolvedValue(null) });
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
    const { model, structuredDataService, savedDoc } = createDeps();
    model.findOneAndUpdate.mockResolvedValueOnce(null);
    const provider = new IconProvider(model as any, structuredDataService as any);

    await expect(provider.updateIcon('missing', { description: 'none' })).rejects.toThrow(
      '图标 "missing" 未找到',
    );
    expect(structuredDataService.upsertIcon).not.toHaveBeenCalled();

    model.findOneAndUpdate.mockResolvedValueOnce(savedDoc);
    const updated = await provider.updateIcon('github', { description: 'code' });
    expect(updated.name).toBe('github');
    expect(structuredDataService.upsertIcon).toHaveBeenCalledTimes(1);
  });

  it('deletes one or all icons and throws when deleting a missing icon', async () => {
    const { model, structuredDataService } = createDeps();
    model.deleteOne.mockResolvedValueOnce({ deletedCount: 0 });
    const provider = new IconProvider(model as any, structuredDataService as any);

    await expect(provider.deleteIcon('missing')).rejects.toThrow('图标 "missing" 未找到');
    expect(structuredDataService.deleteIconByName).not.toHaveBeenCalled();

    model.deleteOne.mockResolvedValueOnce({ deletedCount: 1 });
    await provider.deleteIcon('github');
    expect(structuredDataService.deleteIconByName).toHaveBeenCalledWith('github');

    model.deleteMany.mockResolvedValueOnce({ deletedCount: 3 });
    await provider.deleteAllIcons();
    expect(model.deleteMany).toHaveBeenCalledWith({});
    expect(structuredDataService.deleteAllIcons).toHaveBeenCalledTimes(1);
  });
});
