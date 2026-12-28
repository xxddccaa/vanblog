import { StatsBufferProvider } from './stats-buffer.provider';
import { CacheProvider } from '../cache/cache.provider';

describe('StatsBufferProvider', () => {
  const createDeps = () => {
    const cacheProvider = new CacheProvider();
    (cacheProvider as any).redisFailed = true;

    const metaProvider = {
      getViewer: jest.fn().mockResolvedValue({ viewer: 10, visited: 4 }),
      incrementMetaViewerBatch: jest.fn().mockResolvedValue({ viewer: 13, visited: 6 }),
    };
    const articleProvider = {
      updateViewerByPathname: jest.fn().mockResolvedValue(undefined),
    };
    const viewerProvider = {
      createOrUpdate: jest.fn().mockResolvedValue(undefined),
    };
    const visitProvider = {
      addBatch: jest.fn().mockResolvedValue(undefined),
    };
    const commentProvider = {
      flushBufferedLikes: jest.fn().mockResolvedValue(undefined),
    };
    const publicDataCacheProvider = {
      clearViewerData: jest.fn().mockResolvedValue(undefined),
    };

    const provider = new StatsBufferProvider(
      cacheProvider,
      metaProvider as any,
      articleProvider as any,
      viewerProvider as any,
      visitProvider as any,
      commentProvider as any,
      publicDataCacheProvider as any,
    );

    return {
      provider,
      cacheProvider,
      metaProvider,
      articleProvider,
      viewerProvider,
      visitProvider,
      commentProvider,
      publicDataCacheProvider,
    };
  };

  it('buffers pageview increments in Redis/memory hashes and flushes batched deltas to PostgreSQL', async () => {
    const {
      provider,
      metaProvider,
      articleProvider,
      viewerProvider,
      visitProvider,
      commentProvider,
      publicDataCacheProvider,
    } = createDeps();

    const first = await provider.recordPageview(true, '/post/hello-world', true);
    const second = await provider.recordPageview(false, '/post/hello-world', false);
    const third = await provider.recordPageview(true, '/about', true);

    expect(first).toEqual({ viewer: 11, visited: 5 });
    expect(second).toEqual({ viewer: 12, visited: 5 });
    expect(third).toEqual({ viewer: 13, visited: 6 });

    expect(metaProvider.incrementMetaViewerBatch).not.toHaveBeenCalled();
    expect(articleProvider.updateViewerByPathname).not.toHaveBeenCalled();
    expect(visitProvider.addBatch).not.toHaveBeenCalled();

    expect(await provider.getSiteViewerSnapshot()).toEqual({ viewer: 13, visited: 6 });
    const postDelta = await provider.getBufferedVisitDelta('/post/hello-world');
    expect(postDelta.viewer).toBe(2);
    expect(postDelta.visited).toBe(1);
    expect(postDelta.lastVisitedTime).toBeInstanceOf(Date);

    await provider.flushAll('interval');

    expect(metaProvider.incrementMetaViewerBatch).toHaveBeenCalledWith(3, 2);
    expect(viewerProvider.createOrUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ viewer: 13, visited: 6 }),
    );
    expect(articleProvider.updateViewerByPathname).toHaveBeenCalledWith(
      'hello-world',
      true,
      2,
      1,
      expect.any(String),
      true,
    );
    expect(visitProvider.addBatch).toHaveBeenCalledWith(
      expect.objectContaining({
        pathname: '/post/hello-world',
        viewerDelta: 2,
        visitedDelta: 1,
      }),
    );
    expect(visitProvider.addBatch).toHaveBeenCalledWith(
      expect.objectContaining({
        pathname: '/about',
        viewerDelta: 1,
        visitedDelta: 1,
      }),
    );
    expect(commentProvider.flushBufferedLikes).toHaveBeenCalledTimes(1);
    expect(publicDataCacheProvider.clearViewerData).toHaveBeenCalledTimes(1);
    expect(publicDataCacheProvider.clearViewerData).toHaveBeenCalledWith(['hello-world']);

    // Buffered hashes are drained after a clean flush.
    expect(await provider.getBufferedVisitDelta('/post/hello-world')).toEqual({
      viewer: 0,
      visited: 0,
      lastVisitedTime: null,
    });
  });

  it('requeues failed viewer deltas so transient database errors do not drop views', async () => {
    const { provider, metaProvider, visitProvider } = createDeps();
    metaProvider.incrementMetaViewerBatch.mockRejectedValueOnce(new Error('pg busy'));

    await provider.recordPageview(true, '/post/retry-me', true);
    await provider.flushViewers('interval');

    const retained = await provider.getBufferedVisitDelta('/post/retry-me');
    expect(retained.viewer).toBe(1);
    expect(retained.visited).toBe(1);

    metaProvider.incrementMetaViewerBatch.mockResolvedValueOnce({ viewer: 11, visited: 5 });
    await provider.flushViewers('retry');

    expect(visitProvider.addBatch).toHaveBeenCalledWith(
      expect.objectContaining({
        pathname: '/post/retry-me',
        viewerDelta: 1,
        visitedDelta: 1,
      }),
    );
    expect(await provider.getBufferedVisitDelta('/post/retry-me')).toEqual({
      viewer: 0,
      visited: 0,
      lastVisitedTime: null,
    });
  });

  it('flushes buffered stats on module destroy', async () => {
    const { provider, metaProvider, commentProvider } = createDeps();
    await provider.recordPageview(false, '/timeline', false);

    await provider.onModuleDestroy();

    expect(metaProvider.incrementMetaViewerBatch).toHaveBeenCalledWith(1, 0);
    expect(commentProvider.flushBufferedLikes).toHaveBeenCalledTimes(1);
  });

  it('requeues only visit deltas when article update already succeeded and avoids double decode', async () => {
    const { provider, articleProvider, visitProvider, publicDataCacheProvider } = createDeps();
    await provider.recordPageview(true, '/post/100%25-fast', true);

    visitProvider.addBatch.mockRejectedValueOnce(new Error('visit lock'));
    await provider.flushViewers('interval');

    expect(articleProvider.updateViewerByPathname).toHaveBeenCalledTimes(1);
    expect(articleProvider.updateViewerByPathname).toHaveBeenCalledWith(
      '100%25-fast',
      true,
      1,
      1,
      expect.any(String),
      true,
    );

    expect(await provider.getBufferedVisitDelta('/post/100%25-fast')).toEqual({
      viewer: 1,
      visited: 1,
      lastVisitedTime: expect.any(Date),
    });

    articleProvider.updateViewerByPathname.mockClear();
    visitProvider.addBatch.mockClear();
    publicDataCacheProvider.clearViewerData.mockClear();
    visitProvider.addBatch.mockResolvedValueOnce(undefined);
    await provider.flushViewers('retry');

    expect(articleProvider.updateViewerByPathname).not.toHaveBeenCalled();
    expect(visitProvider.addBatch).toHaveBeenCalledTimes(1);
    expect(visitProvider.addBatch).toHaveBeenCalledWith(
      expect.objectContaining({
        pathname: '/post/100%25-fast',
        viewerDelta: 1,
        visitedDelta: 1,
      }),
    );
    expect(publicDataCacheProvider.clearViewerData).toHaveBeenCalledTimes(1);
    expect(publicDataCacheProvider.clearViewerData).toHaveBeenCalledWith(['100%25-fast']);
  });

  it('deduplicates concurrent flushViewers calls into a single flight', async () => {
    const { provider, metaProvider } = createDeps();
    let resolveBatch!: (value: { viewer: number; visited: number }) => void;
    metaProvider.incrementMetaViewerBatch.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveBatch = resolve;
        }),
    );

    await provider.recordPageview(true, '/about', true);

    const first = provider.flushViewers('interval');
    const second = provider.flushViewers('admin-override');
    for (let i = 0; i < 10 && !resolveBatch; i += 1) {
      await Promise.resolve();
    }
    resolveBatch({ viewer: 11, visited: 5 });

    await Promise.all([first, second]);
    expect(metaProvider.incrementMetaViewerBatch).toHaveBeenCalledTimes(1);
  });

  it('invalidates public:meta and succeeded article id/pathname aliases even on partial flush failure', async () => {
    const { provider, articleProvider, visitProvider, publicDataCacheProvider } = createDeps();
    (articleProvider as any).getByIdOrPathname = jest.fn(async (key: string) => {
      if (key === 'hello-world') {
        return { id: 42, pathname: 'hello-world' };
      }
      return null;
    });
    visitProvider.addBatch.mockRejectedValueOnce(new Error('visit lock'));

    await provider.recordPageview(true, '/post/hello-world', true);
    await provider.flushViewers('interval');

    expect(publicDataCacheProvider.clearViewerData).toHaveBeenCalledTimes(1);
    expect(publicDataCacheProvider.clearViewerData).toHaveBeenCalledWith(['hello-world', '42']);
  });

  it('drains remaining deltas in a bounded loop during onModuleDestroy', async () => {
    const { provider, metaProvider } = createDeps();
    let calls = 0;
    metaProvider.incrementMetaViewerBatch.mockImplementation(async () => {
      calls += 1;
      if (calls === 1) {
        throw new Error('transient db blip');
      }
      return { viewer: 11, visited: 5 };
    });

    await provider.recordPageview(true, '/about', true);
    await provider.onModuleDestroy();

    expect(calls).toBe(2);
    expect(await provider.getBufferedVisitDelta('/about')).toEqual({
      viewer: 0,
      visited: 0,
      lastVisitedTime: null,
    });
  });
});
