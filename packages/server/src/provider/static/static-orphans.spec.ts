import { StaticProvider } from './static.provider';

describe('StaticProvider.findOrphanImages percent decoding safety', () => {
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
