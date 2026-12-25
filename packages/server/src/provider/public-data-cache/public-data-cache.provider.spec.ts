import { PublicDataCacheProvider } from './public-data-cache.provider';

describe('PublicDataCacheProvider', () => {
  it('clears all public-facing caches in one pass', async () => {
    const cacheProvider = {
      del: jest.fn(),
      delPattern: jest.fn().mockResolvedValue(undefined),
    };
    const provider = new PublicDataCacheProvider(cacheProvider as any);

    await provider.clearAllPublicData();

    expect(cacheProvider.delPattern).toHaveBeenCalledWith('public:*');
    expect(cacheProvider.delPattern).toHaveBeenCalledWith('tag:*');
    expect(cacheProvider.delPattern).toHaveBeenCalledWith('analysis:*');
    expect(cacheProvider.delPattern).toHaveBeenCalledWith('welcome:insights:*');
  });

  it('clears article-derived caches precisely', async () => {
    const cacheProvider = {
      del: jest.fn().mockResolvedValue(undefined),
      delPattern: jest.fn().mockResolvedValue(undefined),
    };
    const provider = new PublicDataCacheProvider(cacheProvider as any);

    await provider.clearArticleRelatedData();

    expect(cacheProvider.del).toHaveBeenCalledWith('public:meta');
    expect(cacheProvider.del).toHaveBeenCalledWith('public:site-stats');
    expect(cacheProvider.del).toHaveBeenCalledWith('public:category:all');
    expect(cacheProvider.del).toHaveBeenCalledWith('public:category:summary');
    expect(cacheProvider.del).toHaveBeenCalledWith('public:tag:all');
    expect(cacheProvider.delPattern).toHaveBeenCalledWith('public:archive:*');
    expect(cacheProvider.delPattern).toHaveBeenCalledWith('public:category:archive:*');
    expect(cacheProvider.delPattern).toHaveBeenCalledWith('public:tag:archive:*');
    expect(cacheProvider.delPattern).toHaveBeenCalledWith('public:timeline*');
    expect(cacheProvider.delPattern).toHaveBeenCalledWith('public:article:engagement:*');
    expect(cacheProvider.delPattern).toHaveBeenCalledWith('public:article:fragments:*');
    expect(cacheProvider.delPattern).toHaveBeenCalledWith('public:article:related:*');
    expect(cacheProvider.delPattern).toHaveBeenCalledWith('tag:*');
    expect(cacheProvider.delPattern).toHaveBeenCalledWith('analysis:*');
    expect(cacheProvider.delPattern).toHaveBeenCalledWith('welcome:insights:*');
  });

  it('clears tag-derived summaries without touching unrelated public shells', async () => {
    const cacheProvider = {
      del: jest.fn().mockResolvedValue(undefined),
      delPattern: jest.fn().mockResolvedValue(undefined),
    };
    const provider = new PublicDataCacheProvider(cacheProvider as any);

    await provider.clearTagData();

    expect(cacheProvider.del).toHaveBeenCalledWith('public:meta');
    expect(cacheProvider.del).toHaveBeenCalledWith('public:site-stats');
    expect(cacheProvider.del).toHaveBeenCalledWith('public:tag:all');
    expect(cacheProvider.delPattern).toHaveBeenCalledWith('public:archive:*');
    expect(cacheProvider.delPattern).toHaveBeenCalledWith('public:category:archive:*');
    expect(cacheProvider.delPattern).toHaveBeenCalledWith('public:tag:archive:*');
    expect(cacheProvider.delPattern).toHaveBeenCalledWith('tag:*');
    expect(cacheProvider.delPattern).toHaveBeenCalledWith('analysis:*');
  });

  it('clears meta cache independently', async () => {
    const cacheProvider = {
      del: jest.fn().mockResolvedValue(undefined),
      delPattern: jest.fn().mockResolvedValue(undefined),
    };
    const provider = new PublicDataCacheProvider(cacheProvider as any);

    await provider.clearMetaData();

    expect(cacheProvider.del).toHaveBeenCalledWith('public:meta');
    expect(cacheProvider.del).toHaveBeenCalledWith('public:site-info');
    expect(cacheProvider.del).toHaveBeenCalledWith('public:site-stats');
  });

  it('clears public and admin nav caches without touching other keys', async () => {
    const cacheProvider = {
      del: jest.fn().mockResolvedValue(undefined),
      delPattern: jest.fn().mockResolvedValue(undefined),
    };
    const provider = new PublicDataCacheProvider(cacheProvider as any);

    await provider.clearNavData();

    expect(cacheProvider.del).toHaveBeenCalledTimes(2);
    expect(cacheProvider.del).toHaveBeenCalledWith('public:nav:data');
    expect(cacheProvider.del).toHaveBeenCalledWith('public:nav:admin-data');
    expect(cacheProvider.delPattern).not.toHaveBeenCalled();
  });

  it('clears viewer and analysis cache precisely without wiping site stats or fragments', async () => {
    const cacheProvider = {
      del: jest.fn().mockResolvedValue(undefined),
      delPattern: jest.fn().mockResolvedValue(undefined),
    };
    const provider = new PublicDataCacheProvider(cacheProvider as any);

    await provider.clearViewerData(['42', 'hello-world', '42', ' ']);

    expect(cacheProvider.del).toHaveBeenCalledWith('public:meta');
    expect(cacheProvider.del).toHaveBeenCalledWith('public:article:engagement:42');
    expect(cacheProvider.del).toHaveBeenCalledWith('public:article:engagement:hello-world');
    expect(cacheProvider.del).not.toHaveBeenCalledWith('public:site-stats');
    expect(cacheProvider.delPattern).not.toHaveBeenCalledWith('public:article:engagement:*');
    expect(cacheProvider.delPattern).not.toHaveBeenCalledWith('public:article:fragments:*');
    expect(cacheProvider.delPattern).toHaveBeenCalledWith('analysis:*');
    expect(cacheProvider.delPattern).toHaveBeenCalledWith('welcome:insights:*');

    cacheProvider.del.mockClear();
    cacheProvider.delPattern.mockClear();
    await provider.clearViewerData([]);
    expect(cacheProvider.del).toHaveBeenCalledTimes(1);
    expect(cacheProvider.del).toHaveBeenCalledWith('public:meta');
    expect(cacheProvider.del).not.toHaveBeenCalledWith('public:site-stats');
    expect(cacheProvider.delPattern).not.toHaveBeenCalledWith('public:article:engagement:*');
    expect(cacheProvider.delPattern).not.toHaveBeenCalledWith('public:article:fragments:*');
    expect(cacheProvider.delPattern).toHaveBeenCalledWith('analysis:*');
    expect(cacheProvider.delPattern).toHaveBeenCalledWith('welcome:insights:*');

    cacheProvider.del.mockClear();
    cacheProvider.delPattern.mockClear();
    await provider.clearViewerData();
    expect(cacheProvider.del).toHaveBeenCalledTimes(1);
    expect(cacheProvider.del).toHaveBeenCalledWith('public:meta');
    expect(cacheProvider.del).not.toHaveBeenCalledWith('public:site-stats');
    expect(cacheProvider.delPattern).toHaveBeenCalledWith('public:article:engagement:*');
    expect(cacheProvider.delPattern).not.toHaveBeenCalledWith('public:article:fragments:*');
    expect(cacheProvider.delPattern).toHaveBeenCalledWith('analysis:*');
    expect(cacheProvider.delPattern).toHaveBeenCalledWith('welcome:insights:*');
  });
});
