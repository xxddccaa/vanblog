import { TagProvider } from './tag.provider';
import { CacheProvider } from '../cache/cache.provider';
import { PublicDataCacheProvider } from '../public-data-cache/public-data-cache.provider';

describe('TagProvider', () => {
  it('keeps public counts separate from admin pages and hot tags', async () => {
    const cache = new CacheProvider();
    (cache as any).redisFailed = true;
    const store = {
      getTagPage: jest.fn().mockResolvedValue({ tags: [], total: 0 }),
      getHotTags: jest.fn().mockResolvedValue([]),
      listTagNames: jest.fn().mockResolvedValue([]),
    };
    const provider = new TagProvider({} as any, {} as any, cache, store as any);
    for (const includeHidden of [false, true]) {
      await provider.getTagsPaginated(1, 10, 'name', 'asc', undefined, includeHidden);
      await provider.getHotTags(10, includeHidden);
      await provider.getAllTags(includeHidden);
      expect(store.getTagPage).toHaveBeenCalledWith(1, 10, 'name', 'asc', undefined, includeHidden);
      expect(store.getHotTags).toHaveBeenCalledWith(10, includeHidden);
      expect(store.listTagNames).toHaveBeenCalledWith(includeHidden);
    }
  });

  it('caches distinct tag pages until article invalidation or tag rebuild', async () => {
    const cache = new CacheProvider();
    (cache as any).redisFailed = true;
    const publicCache = new PublicDataCacheProvider(cache);
    const store = {
      getTagPage: jest.fn().mockResolvedValue({ tags: [{ name: 'alpha', articleCount: 7 }], total: 2 }),
      rebuildArticleTagAggregates: jest.fn(),
    };
    const provider = new TagProvider({} as any, {} as any, cache, store as any);
    const first = await provider.getTagsPaginated(1, 1);
    expect(await provider.getTagsPaginated(1, 1)).toEqual(first);
    expect(store.getTagPage).toHaveBeenCalledTimes(1);
    await provider.getTagsPaginated(2, 1);
    expect(store.getTagPage).toHaveBeenCalledTimes(2);

    store.getTagPage.mockResolvedValue({ tags: [], total: 0 });
    await publicCache.clearArticleRelatedData();
    expect(await provider.getTagsPaginated(1, 1)).toMatchObject({ tags: [], total: 0 });
    expect(store.getTagPage).toHaveBeenCalledTimes(3);
    await provider.syncTagsFromArticles();
    await provider.getTagsPaginated(1, 1);
    expect(store.getTagPage).toHaveBeenCalledTimes(4);
  });

  it('syncs tags by rebuilding tag aggregates without rebuilding article tables', async () => {
    const cacheProvider = {
      delPattern: jest.fn().mockResolvedValue(undefined),
    };
    const structuredDataService = {
      rebuildArticleTagAggregates: jest.fn().mockResolvedValue(undefined),
      refreshArticlesFromRecordStore: jest.fn().mockResolvedValue(undefined),
    };
    const provider = new TagProvider(
      {} as any,
      {} as any,
      cacheProvider as any,
      structuredDataService as any,
    );

    await provider.syncTagsFromArticles();

    expect(structuredDataService.rebuildArticleTagAggregates).toHaveBeenCalledTimes(1);
    expect(structuredDataService.refreshArticlesFromRecordStore).not.toHaveBeenCalled();
    expect(cacheProvider.delPattern).toHaveBeenCalledWith('tag:*');
  });

  it('renames tags directly in structured PG tables without touching articleModel', async () => {
    const articleModel = {
      updateMany: jest.fn().mockResolvedValue({ acknowledged: true }),
    };
    const provider = new TagProvider(
      { articleModel } as any,
      {} as any,
      {
        delPattern: jest.fn().mockResolvedValue(undefined),
      } as any,
      {
        getTagByName: jest.fn().mockResolvedValue({ name: 'old-tag', articleCount: 3 }),
        renameTagInArticles: jest.fn().mockResolvedValue(undefined),
      } as any,
    );

    const result = await provider.updateTagByName('old-tag', 'new-tag');

    expect(result).toEqual({ message: '更新成功！', total: 3 });
    expect(articleModel.updateMany).not.toHaveBeenCalled();
    expect((provider as any).structuredDataService.renameTagInArticles).toHaveBeenCalledWith(
      'old-tag',
      'new-tag',
    );
  });

  it('groups all tag articles from one public article query', async () => {
    const articleProvider = {
      getByOption: jest.fn().mockResolvedValue({
        articles: [
          {
            id: 1,
            title: 'Shared',
            tags: ['beta', 'alpha'],
          },
          {
            id: 2,
            title: 'Alpha only',
            tags: ['alpha'],
          },
          {
            id: 3,
            title: 'Unknown',
            tags: ['not-a-record'],
          },
        ],
      }),
    };
    const structuredDataService = {
      listTagRecords: jest.fn().mockResolvedValue([
        {
          name: 'alpha',
          createdAt: '2026-04-01T00:00:00.000Z',
          updatedAt: '2026-04-03T00:00:00.000Z',
        },
        {
          name: 'beta',
          createdAt: '2026-04-02T00:00:00.000Z',
        },
        {
          name: 'empty',
          createdAt: '2026-04-01T00:00:00.000Z',
        },
      ]),
    };
    const provider = new TagProvider(
      articleProvider as any,
      {} as any,
      { get: jest.fn(), set: jest.fn(), delPattern: jest.fn() } as any,
      structuredDataService as any,
    );

    const result = await provider.getTagsWithArticlePayload(false);

    expect(result.data).toEqual({
      alpha: [expect.objectContaining({ id: 1 }), expect.objectContaining({ id: 2 })],
      beta: [expect.objectContaining({ id: 1 })],
    });
    expect(Object.keys(result.data)).toEqual(['alpha', 'beta']);
    expect(result.latestTimestamp).toBe('2026-04-03T00:00:00.000Z');
    expect(structuredDataService.listTagRecords).toHaveBeenCalledTimes(1);
    expect(articleProvider.getByOption).toHaveBeenCalledTimes(1);
    expect(articleProvider.getByOption).toHaveBeenCalledWith(
      {
        page: 1,
        pageSize: -1,
        toListView: true,
        regMatch: false,
      },
      true,
    );
  });

  it('coalesces concurrent getAllTags loads via CacheProvider single-flight', async () => {
    const cache = new CacheProvider();
    (cache as any).redisFailed = true;
    let resolveTags!: (tags: string[]) => void;
    const store = {
      listTagNames: jest.fn(
        () =>
          new Promise<string[]>((resolve) => {
            resolveTags = resolve;
          }),
      ),
    };
    const provider = new TagProvider({} as any, {} as any, cache, store as any);

    const p1 = provider.getAllTags(false);
    const p2 = provider.getAllTags(false);
    for (let i = 0; i < 10 && !resolveTags; i += 1) {
      await Promise.resolve();
    }
    resolveTags(['alpha', 'beta']);

    await expect(Promise.all([p1, p2])).resolves.toEqual([
      ['alpha', 'beta'],
      ['alpha', 'beta'],
    ]);
    expect(store.listTagNames).toHaveBeenCalledTimes(1);
    await cache.onApplicationShutdown();
  });
});
