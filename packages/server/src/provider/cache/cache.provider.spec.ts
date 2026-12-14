import { CacheProvider } from './cache.provider';

describe('CacheProvider', () => {
  it('increments a fallback counter without a check-then-set race', async () => {
    const provider = new CacheProvider();
    (provider as any).redisFailed = true;

    const values = await Promise.all(
      Array.from({ length: 20 }, () => provider.incrementWithTtl('attempts', 60)),
    );

    expect(values.sort((a, b) => a - b)).toEqual(
      Array.from({ length: 20 }, (_, index) => index + 1),
    );
    expect(await provider.get('attempts')).toBe(20);
  });

  it('atomically pops hashes and toggles buffered comment like state in memory fallback', async () => {
    const provider = new CacheProvider();
    (provider as any).redisFailed = true;

    await provider.applyHashBatch([
      { type: 'hincrby', key: 'views:site', field: 'viewer', increment: 3 },
      { type: 'hincrby', key: 'views:site', field: 'visited', increment: 2 },
      { type: 'hset', key: 'views:meta', field: 'ts', value: '2026-12-14T00:00:00.000Z' },
    ]);

    const [sitePop, metaPop] = await provider.hpopMany(['views:site', 'views:meta']);
    expect(sitePop).toEqual({ viewer: '3', visited: '2' });
    expect(metaPop).toEqual({ ts: '2026-12-14T00:00:00.000Z' });
    expect(await provider.hgetall('views:site')).toEqual({});

    const like1 = await provider.toggleCommentLikeState(
      'likes:actor',
      'likes:delta',
      '1:abc',
      '1',
      false,
      '2026-12-14T00:00:01.000Z',
    );
    expect(like1).toEqual({ liked: true, countDelta: 1 });

    const like2 = await provider.toggleCommentLikeState(
      'likes:actor',
      'likes:delta',
      '1:abc',
      '1',
      false,
      '2026-12-14T00:00:02.000Z',
    );
    expect(like2).toEqual({ liked: false, countDelta: 0 });
  });
});
