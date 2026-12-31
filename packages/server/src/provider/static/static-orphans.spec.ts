import { StaticProvider } from './static.provider';
import { StructuredDataSiteRepository } from 'src/storage/structured-data.site';

describe('StaticProvider orphan image scanner and server-side queryStatics', () => {
  it('applies storageType and escaped literal LIKE filters in queryStatics', async () => {
    const store = {
      query: jest
        .fn()
        .mockResolvedValueOnce({ rows: [{ total: '1' }] })
        .mockResolvedValueOnce({
          rows: [
            {
              sign: 's1',
              static_type: 'img',
              storage_type: 'local',
              file_type: 'webp',
              real_path: '/static/img/cover_100%.webp',
              name: 'cover_100%.webp',
              updated_at: new Date().toISOString(),
            },
          ],
        }),
    };
    const repo = new StructuredDataSiteRepository(store as any, (r) => r);

    const result = await repo.queryStatics({
      staticType: 'img',
      storageType: 'local',
      search: '100%_cover',
      page: 2,
      pageSize: 10,
    });

    expect(result.total).toBe(1);
    expect(result.items).toHaveLength(1);
    expect(store.query.mock.calls[0][0]).toContain('storage_type = $2');
    expect(store.query.mock.calls[0][0]).toContain("name ILIKE $3 ESCAPE '\\'");
    expect(store.query.mock.calls[0][1]).toEqual(['img', 'local', '%100\\%\\_cover%']);
    expect(store.query.mock.calls[1][1]).toEqual(['img', 'local', '%100\\%\\_cover%', 10, 10]);
  });

  it('finds unreferenced images while skipping protected, referenced, and encoded URLs', async () => {
    const images = [
      {
        sign: 'fav-1',
        name: 'favicon.ico',
        realPath: '/static/img/favicon.ico',
        storageType: 'local',
        staticType: 'img',
      },
      {
        sign: 'logo-1',
        name: 'author.png',
        realPath: '/static/img/author.png',
        storageType: 'local',
        staticType: 'img',
      },
      {
        sign: 'used-1',
        name: 'diagram one.png',
        realPath: '/static/img/diagram one.png',
        storageType: 'local',
        staticType: 'img',
      },
      {
        sign: 'orphan-1',
        name: 'unused-pic.webp',
        realPath: '/static/img/unused-pic.webp',
        storageType: 'picgo',
        staticType: 'img',
        meta: { size: '2 KB' },
      },
    ];

    const structuredDataService = {
      listStatics: jest.fn().mockResolvedValue(images),
      collectImageReferenceTexts: jest
        .fn()
        .mockResolvedValue(['![Diagram](/static/img/diagram%20one.png)']),
      getStaticBySign: jest.fn((sign: string) =>
        Promise.resolve(images.find((img) => img.sign === sign) || null),
      ),
      deleteStaticBySign: jest.fn().mockResolvedValue(undefined),
    };
    const metaProvider = {
      getSiteInfo: jest.fn().mockResolvedValue({
        authorLogo: '/static/img/author.png',
      }),
    };
    const localProvider = {
      deleteFile: jest.fn().mockResolvedValue(undefined),
    };

    const provider = new StaticProvider(
      {} as any,
      metaProvider as any,
      localProvider as any,
      {} as any,
      structuredDataService as any,
    );

    const scan = await provider.findOrphanImages();
    expect(scan.totalImages).toBe(4);
    expect(scan.orphanCount).toBe(1);
    expect(scan.totalBytes).toBe(2048);
    expect(scan.items.map((item: any) => item.sign)).toEqual(['orphan-1']);

    // Server-side re-verification refuses to delete non-orphan signs even if requested directly.
    const deleteRes = await provider.deleteOrphanImages(['orphan-1', 'used-1', 'fav-1']);
    expect(deleteRes).toEqual({
      deletedSigns: ['orphan-1'],
      skippedSigns: ['used-1', 'fav-1'],
      failedSigns: [],
    });
    expect(structuredDataService.deleteStaticBySign).toHaveBeenCalledTimes(1);
    expect(structuredDataService.deleteStaticBySign).toHaveBeenCalledWith('orphan-1');
  });

  it('decodes percent-encoded image paths even when unrelated text contains literal % signs', async () => {
    const structuredDataService = {
      collectImageReferenceTexts: jest.fn().mockResolvedValue([
        'CPU load is 100% and width: 50% in CSS.',
        '![demo](/static/img/%e6%b5%8b%e8%af%95%28v1%29.png)',
      ]),
    };
    const metaProvider = {
      getSiteInfo: jest.fn().mockResolvedValue({}),
    };
    const provider = new StaticProvider(
      {} as any,
      metaProvider as any,
      {} as any,
      {} as any,
      structuredDataService as any,
    );
    jest.spyOn(provider, 'getAll').mockResolvedValue([
      {
        sign: 'used-encoded',
        name: '测试(v1).png',
        realPath: '/static/img/测试(v1).png',
        staticType: 'img',
        storageType: 'picgo',
        meta: { size: '12 KB' },
      },
      {
        sign: 'unused-img',
        name: 'orphan.png',
        realPath: '/static/img/orphan.png',
        staticType: 'img',
        storageType: 'picgo',
        meta: { size: '4 KB' },
      },
    ] as any);
    jest.spyOn(provider as any, 'decorateStaticItem').mockImplementation(async (item: any) => item);

    const result = await provider.findOrphanImages();
    expect(result.items.map((item: any) => item.sign)).toEqual(['unused-img']);
  });
});
