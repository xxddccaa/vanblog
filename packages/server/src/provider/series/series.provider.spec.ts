import { compilePublicMask, defaultPublicMaskSetting } from 'src/utils/publicMask';
import { SeriesProvider } from './series.provider';

describe('SeriesProvider publicMask and invalidation', () => {
  const createMasker = (pattern: string) =>
    compilePublicMask({
      ...defaultPublicMaskSetting,
      enabled: true,
      replacements: {
        custom: 'REDACTED',
        secret: 'X-S',
        email: 'X-E',
        ip: 'X-I',
      },
      rules: [{ id: 'r1', enabled: true, type: 'keyword', pattern }],
    });

  it('excludes series whose slug matches an active publicMask rule and clears masked coverImage', async () => {
    const structuredDataService: any = {
      listPublicSeries: jest.fn().mockResolvedValue([
        {
          id: 1,
          slug: 'secretproject-guide',
          title: 'SecretProject Guide',
          description: 'Hidden by slug mask',
          coverImage: '/static/img/a.webp',
          sortOrder: 0,
          publishedCount: 2,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        {
          id: 2,
          slug: 'postgres-series',
          title: 'Postgres Notes',
          description: 'Safe series',
          coverImage: '/static/img/secretproject-banner.webp',
          sortOrder: 1,
          publishedCount: 3,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ]),
      getPublicSeriesBySlug: jest.fn().mockResolvedValue(null),
      listPublicSeriesItems: jest.fn(),
      getPublicArticleSeriesNav: jest.fn(),
    };

    const provider = new SeriesProvider(
      structuredDataService,
      {} as any,
      { getMasker: jest.fn().mockResolvedValue(createMasker('secretproject')) } as any,
    );

    const list = await provider.getPublicSeriesList();
    expect(list).toHaveLength(1);
    expect(list[0].slug).toBe('postgres-series');
    expect(list[0].coverImage).toBeNull();
  });

  it('replaces masked article pathnames in public series items and nav links', async () => {
    const masker = createMasker('internal-slug');
    const structuredDataService: any = {
      getPublicSeriesBySlug: jest.fn().mockResolvedValue({
        id: 5,
        slug: 'public-series',
        title: 'Public Series',
        description: '',
        coverImage: null,
        sortOrder: 0,
        publishedCount: 2,
        createdAt: new Date(),
        updatedAt: new Date(),
      }),
      listPublicSeriesItems: jest.fn().mockResolvedValue({
        items: [
          {
            id: 42,
            title: 'First Post',
            pathname: 'internal-slug-part1',
            contentFormat: 'markdown',
            position: 1,
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        ],
        total: 1,
      }),
      getPublicArticleSeriesNav: jest.fn().mockResolvedValue([
        {
          id: 5,
          slug: 'public-series',
          title: 'Public Series',
          chapter: 1,
          total: 2,
          previous: null,
          next: { id: 43, title: 'Second Post', pathname: 'internal-slug-part2' },
        },
      ]),
    };

    const publicMaskProvider: any = {
      getMasker: jest.fn().mockResolvedValue(masker),
      toPublicArticlePath: jest.fn((item: any, m: any) =>
        m.hasHit(item.pathname) ? String(item.id) : item.pathname,
      ),
    };
    const articleProvider: any = {
      getByIdOrPathname: jest.fn(),
    };

    const provider = new SeriesProvider(structuredDataService, articleProvider, publicMaskProvider);

    const itemsRes = await provider.getPublicSeriesItems('public-series');
    expect(itemsRes?.items[0].pathname).toBeUndefined();

    const navRes = await provider.getPublicArticleSeriesNav(42);
    expect(navRes[0].next).toEqual({ id: 43, title: 'Second Post' });

    const maskedNavRes = await provider.getPublicArticleSeriesNav('internal-slug-part1');
    expect(maskedNavRes).toEqual([]);
    expect(articleProvider.getByIdOrPathname).not.toHaveBeenCalled();
  });

  it('fails closed when publicMaskProvider fails', async () => {
    const provider = new SeriesProvider(
      { listPublicSeries: jest.fn(), getPublicArticleSeriesNav: jest.fn() } as any,
      {} as any,
      { getMasker: jest.fn().mockRejectedValue(new Error('mask down')) } as any,
    );

    expect(await provider.getPublicSeriesList()).toEqual([]);
    expect(await provider.getPublicArticleSeriesNav(1)).toEqual([]);
  });

  it('clears cache and triggers activeSeries ISR after item updates', async () => {
    const clearAllPublicData = jest.fn().mockResolvedValue(undefined);
    const activeSeries = jest.fn().mockResolvedValue(undefined);
    const structuredDataService: any = {
      getSeriesByIdAdmin: jest.fn().mockResolvedValue({
        series: { id: 9, slug: 'my-series', version: 2 },
        items: [{ articleId: 10, pathname: 'old-chapter' }],
      }),
      replaceSeriesItems: jest.fn().mockResolvedValue({
        series: { id: 9, slug: 'my-series', version: 3 },
        items: [{ articleId: 20, pathname: 'new-chapter' }],
        affectedArticlePaths: ['new-chapter'],
      }),
    };

    const provider = new SeriesProvider(
      structuredDataService,
      {} as any,
      undefined,
      { clearAllPublicData } as any,
      { activeSeries } as any,
    );

    await provider.replaceItems(9, 2, [20]);
    expect(clearAllPublicData).toHaveBeenCalledTimes(1);
    expect(activeSeries).toHaveBeenCalledWith(
      ['my-series'],
      ['old-chapter', 'new-chapter'],
      'series-set-items',
    );
  });
});
