import { EventEmitter } from 'events';
import Redis from 'ioredis';
import { config } from 'src/config';
import { CacheProvider } from './cache.provider';

jest.mock('ioredis');

class FakeRedisClient extends EventEmitter {
  status = 'wait';
  connect = jest.fn(async () => {
    this.status = 'ready';
    this.emit('ready');
  });
  get = jest.fn();
  set = jest.fn();
  del = jest.fn();
  ping = jest.fn(async () => 'PONG');
  quit = jest.fn(async () => {
    this.status = 'end';
    return 'OK';
  });
  disconnect = jest.fn(() => {
    this.status = 'end';
  });
}

const MockedRedis = Redis as unknown as jest.Mock;

describe('CacheProvider', () => {
  const originalRedisUrl = config.redisUrl;
  const providersToCleanup: CacheProvider[] = [];

  const createProvider = () => {
    const provider = new CacheProvider();
    providersToCleanup.push(provider);
    return provider;
  };

  beforeEach(() => {
    jest.clearAllMocks();
    MockedRedis.mockReset();
    config.redisUrl = 'redis://127.0.0.1:6379';
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    while (providersToCleanup.length > 0) {
      const provider = providersToCleanup.pop();
      await provider?.onApplicationShutdown();
    }
    config.redisUrl = originalRedisUrl;
  });

  it('increments a fallback counter without a check-then-set race', async () => {
    const provider = createProvider();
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
    const provider = createProvider();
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

  it('recovers Redis automatically after the backoff cooldown window instead of staying failed forever', async () => {
    let now = 100_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);

    const firstClient = new FakeRedisClient();
    firstClient.connect.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    const secondClient = new FakeRedisClient();
    secondClient.get.mockResolvedValueOnce(JSON.stringify({ ok: true }));

    MockedRedis.mockImplementationOnce(() => firstClient).mockImplementationOnce(
      () => secondClient,
    );

    const provider = createProvider();
    (provider as any).redisReconnectBaseMs = 5_000;

    // First attempt fails and falls back to memory.
    await provider.set('fallback-key', 'local-val', 60);
    expect(firstClient.connect).toHaveBeenCalledTimes(1);
    expect(firstClient.disconnect).toHaveBeenCalledTimes(1);
    expect((provider as any).redisFailed).toBe(false);
    expect((await provider.getStats()).backend).toBe('memory');

    // Within cooldown window, Redis is not retried and reads come from memory.
    now += 2_000;
    expect(await provider.get('fallback-key')).toBe('local-val');
    expect(MockedRedis).toHaveBeenCalledTimes(1);

    // After cooldown expires, a fresh Redis client connects and serves traffic.
    now += 4_000;
    expect(await provider.get('recovered-key')).toEqual({ ok: true });
    expect(MockedRedis).toHaveBeenCalledTimes(2);
    expect(secondClient.connect).toHaveBeenCalledTimes(1);
    expect((await provider.getStats()).backend).toBe('redis');
  });

  it('does not dual-write to the local memory Map when Redis is healthy', async () => {
    const client = new FakeRedisClient();
    client.set.mockResolvedValue('OK');
    MockedRedis.mockImplementationOnce(() => client);

    const provider = createProvider();

    await provider.set('article:1', { title: 'hello' }, 120);
    const acquired = await provider.setIfAbsent('lock:1', 'owner-a', 30);

    expect(acquired).toBe(true);
    expect(client.set).toHaveBeenNthCalledWith(
      1,
      'article:1',
      JSON.stringify({ title: 'hello' }),
      'EX',
      120,
    );
    expect(client.set).toHaveBeenNthCalledWith(
      2,
      'lock:1',
      JSON.stringify('owner-a'),
      'EX',
      30,
      'NX',
    );
    expect((provider as any).memory.size).toBe(0);
  });

  it('evicts expired and least-recently-used entries when memory fallback reaches capacity', async () => {
    let now = 50_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);

    const provider = createProvider();
    (provider as any).redisFailed = true;
    (provider as any).memoryMaxEntries = 3;

    await provider.set('k1', 'v1', 60);
    await provider.set('k2', 'v2', 60);
    await provider.set('k3', 'v3', 10);

    // Refresh k1 so k2 becomes the least-recently-used live key.
    expect(await provider.get('k1')).toBe('v1');

    // Expire k3 first; adding k4 should purge expired k3 without evicting live k1/k2.
    now += 15_000;
    await provider.set('k4', 'v4', 60);
    expect(await provider.get('k1')).toBe('v1');
    expect(await provider.get('k2')).toBe('v2');
    expect(await provider.get('k3')).toBeNull();
    expect(await provider.get('k4')).toBe('v4');

    // Now at capacity (k1, k2, k4 with k1 accessed before k2 and k4); adding k5 evicts k1.
    await provider.set('k5', 'v5', 60);
    expect((provider as any).memory.size).toBe(3);
    expect(await provider.get('k1')).toBeNull();
    expect(await provider.get('k2')).toBe('v2');
    expect(await provider.get('k4')).toBe('v4');
    expect(await provider.get('k5')).toBe('v5');
  });

  it('registers an unrefed periodic cleanup timer and disconnects Redis on application shutdown', async () => {
    let now = 200_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    let scheduledCleanup: (() => void) | undefined;
    const unrefSpy = jest.fn();
    const fakeTimer = { unref: unrefSpy } as unknown as NodeJS.Timeout;
    const setIntervalSpy = jest
      .spyOn(global, 'setInterval')
      .mockImplementation((callback: (...args: any[]) => void) => {
        scheduledCleanup = () => callback();
        return fakeTimer;
      });
    const clearIntervalSpy = jest
      .spyOn(global, 'clearInterval')
      .mockImplementation(() => undefined);

    const client = new FakeRedisClient();
    client.set.mockResolvedValue('OK');
    MockedRedis.mockImplementationOnce(() => client);

    const provider = createProvider();
    expect(setIntervalSpy).toHaveBeenCalledTimes(1);
    expect(unrefSpy).toHaveBeenCalledTimes(1);

    // Populate memory fallback directly and verify the periodic timer purges expired keys.
    (provider as any).storeInMemory('ephemeral', 'value', 5);
    now += 10_000;
    scheduledCleanup?.();
    expect((provider as any).memory.size).toBe(0);

    await provider.set('alive', 1, 60);
    await provider.onApplicationShutdown();

    expect(clearIntervalSpy).toHaveBeenCalledWith(fakeTimer);
    expect(client.quit).toHaveBeenCalledTimes(1);
    expect((provider as any).redis).toBeNull();
  });

  it('reconnects after an established Redis connection closes unexpectedly', async () => {
    let now = 300_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);

    const firstClient = new FakeRedisClient();
    firstClient.get.mockResolvedValueOnce(JSON.stringify('first'));
    const secondClient = new FakeRedisClient();
    secondClient.get.mockResolvedValueOnce(JSON.stringify('second'));
    MockedRedis.mockImplementationOnce(() => firstClient).mockImplementationOnce(
      () => secondClient,
    );

    const provider = createProvider();
    (provider as any).redisReconnectBaseMs = 5_000;

    expect(await provider.get('a')).toBe('first');
    firstClient.emit('close');

    // During cooldown after disconnect, falls back to memory.
    expect((await provider.getStats()).backend).toBe('memory');
    await provider.set('during-outage', 'mem', 60);
    expect(await provider.get('during-outage')).toBe('mem');
    expect(MockedRedis).toHaveBeenCalledTimes(1);

    // After cooldown expires, reconnects automatically.
    now += 6_000;
    expect(await provider.get('b')).toBe('second');
    expect(MockedRedis).toHaveBeenCalledTimes(2);
    expect((await provider.getStats()).backend).toBe('redis');
  });

  it('transitions to backoff and recovers when Redis closes during the connect settlement window', async () => {
    let now = 400_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);

    const racingClient = new FakeRedisClient();
    let resolveConnect!: () => void;
    racingClient.connect.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveConnect = resolve;
        }),
    );
    const healthyClient = new FakeRedisClient();
    healthyClient.get.mockResolvedValueOnce(JSON.stringify('recovered-after-race'));

    MockedRedis.mockImplementationOnce(() => racingClient).mockImplementationOnce(
      () => healthyClient,
    );

    const provider = createProvider();
    (provider as any).redisReconnectBaseMs = 5_000;

    // Start set() so getRedis() assigns this.redisConnectPromise and awaits connect().
    const setPromise = provider.set('race-key', 'mem-fallback', 60);
    expect((provider as any).redisConnectPromise).not.toBeNull();

    // Simulate ready -> connect() resolve -> immediate close/end before finally clears redisConnectPromise.
    racingClient.status = 'ready';
    racingClient.emit('ready');
    resolveConnect();
    racingClient.status = 'end';
    racingClient.emit('close');
    racingClient.emit('end');
    await setPromise;

    // Must not keep the closed client; falls back to memory and schedules backoff.
    expect(racingClient.set).not.toHaveBeenCalled();
    expect(racingClient.disconnect).toHaveBeenCalledTimes(1);
    expect((provider as any).redis).toBeNull();
    expect((provider as any).redisReady).toBe(false);
    expect((await provider.getStats()).backend).toBe('memory');
    expect(await provider.get('race-key')).toBe('mem-fallback');
    expect(MockedRedis).toHaveBeenCalledTimes(1);

    // Once cooldown passes, reconnects cleanly to a fresh Redis client.
    now += 6_000;
    expect(await provider.get('after-race')).toBe('recovered-after-race');
    expect(MockedRedis).toHaveBeenCalledTimes(2);
    expect((await provider.getStats()).backend).toBe('redis');
  });

  it('evicts a stale closed Redis client on the getRedis fast path and schedules reconnect', async () => {
    let now = 500_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);

    const firstClient = new FakeRedisClient();
    firstClient.get.mockResolvedValueOnce(JSON.stringify('initial'));
    const secondClient = new FakeRedisClient();
    secondClient.get.mockResolvedValueOnce(JSON.stringify('healed'));

    MockedRedis.mockImplementationOnce(() => firstClient).mockImplementationOnce(
      () => secondClient,
    );

    const provider = createProvider();
    (provider as any).redisReconnectBaseMs = 5_000;

    expect(await provider.get('first')).toBe('initial');

    // Simulate status becoming end without triggering a close listener.
    firstClient.status = 'end';
    await provider.set('during-stale', 'local', 60);
    expect(firstClient.set).not.toHaveBeenCalled();
    expect(firstClient.disconnect).toHaveBeenCalledTimes(1);
    expect((await provider.getStats()).backend).toBe('memory');
    expect(await provider.get('during-stale')).toBe('local');

    now += 6_000;
    expect(await provider.get('second')).toBe('healed');
    expect(MockedRedis).toHaveBeenCalledTimes(2);
  });

  it('falls back to force disconnect when Redis quit fails during shutdown', async () => {
    const client = new FakeRedisClient();
    client.set.mockResolvedValue('OK');
    client.quit.mockRejectedValueOnce(new Error('socket closed'));
    MockedRedis.mockImplementationOnce(() => client);

    const provider = createProvider();
    await provider.set('k', 'v');
    await provider.onApplicationShutdown();

    expect(client.quit).toHaveBeenCalledTimes(1);
    expect(client.disconnect).toHaveBeenCalledTimes(1);
  });

  it('returns false from ping on transient rejection without disconnecting the shared Redis client', async () => {
    const firstClient = new FakeRedisClient();
    firstClient.ping.mockResolvedValueOnce('PONG').mockRejectedValueOnce(new Error('ECONNRESET'));
    MockedRedis.mockImplementationOnce(() => firstClient);

    const provider = createProvider();
    expect(await provider.ping()).toBe(true);
    expect(await provider.ping()).toBe(false);
    expect(firstClient.disconnect).not.toHaveBeenCalled();
    expect((await provider.getStats()).backend).toBe('redis');
  });

  it('coalesces concurrent getOrSet misses into a single loader call and caches falsy values', async () => {
    const provider = createProvider();
    (provider as any).redisFailed = true;

    let calls = 0;
    let resolveLoader!: (value: number) => void;
    const loader = jest.fn(() => {
      calls += 1;
      return new Promise<number>((resolve) => {
        resolveLoader = resolve;
      });
    });

    const p1 = provider.getOrSet('sf:count', 60, loader);
    const p2 = provider.getOrSet('sf:count', 60, loader);
    const p3 = provider.getOrSet('sf:count', 60, loader);
    for (let i = 0; i < 10 && !resolveLoader; i += 1) {
      await Promise.resolve();
    }
    resolveLoader(0);

    await expect(Promise.all([p1, p2, p3])).resolves.toEqual([0, 0, 0]);
    expect(calls).toBe(1);
    expect(await provider.getOrSet('sf:count', 60, loader)).toBe(0);
    expect(calls).toBe(1);
  });

  it('releases in-flight entry on error and skips stale write-back after invalidation', async () => {
    const provider = createProvider();
    (provider as any).redisFailed = true;

    const failing = jest
      .fn()
      .mockRejectedValueOnce(new Error('db timeout'))
      .mockResolvedValueOnce({ ok: true });

    await expect(provider.getOrSet('sf:err', 60, failing)).rejects.toThrow('db timeout');
    expect(await provider.get('sf:err')).toBeNull();
    await expect(provider.getOrSet('sf:err', 60, failing)).resolves.toEqual({ ok: true });
    expect(failing).toHaveBeenCalledTimes(2);

    let resolveStale!: (value: string) => void;
    const staleLoad = provider.getOrSet(
      'sf:inv',
      60,
      () =>
        new Promise<string>((resolve) => {
          resolveStale = resolve;
        }),
    );
    for (let i = 0; i < 10 && !resolveStale; i += 1) {
      await Promise.resolve();
    }
    await provider.del('sf:inv');
    resolveStale('stale');
    await expect(staleLoad).resolves.toBe('stale');
    expect(await provider.get('sf:inv')).toBeNull();
  });

  it('keeps fixed-window expiration on incrementWithTtl memory fallback', async () => {
    let now = 600_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    const provider = createProvider();
    (provider as any).redisFailed = true;

    expect(await provider.incrementWithTtl('rl:ip', 10)).toBe(1);
    now += 6_000;
    expect(await provider.incrementWithTtl('rl:ip', 10)).toBe(2);
    // Past the original 10s window, the counter must reset even though the second hit was only 5s ago.
    now += 5_000;
    expect(await provider.incrementWithTtl('rl:ip', 10)).toBe(1);
  });

  it('supports atomic renewIfValue in Redis and memory fallback', async () => {
    let now = 700_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    const memProvider = createProvider();
    (memProvider as any).redisFailed = true;

    await memProvider.set('lock:job', 'job-a', 10);
    expect(await memProvider.renewIfValue('lock:job', 'job-b', 30)).toBe(false);
    expect(await memProvider.renewIfValue('lock:job', 'job-a', 30)).toBe(true);
    now += 20_000;
    expect(await memProvider.get('lock:job')).toBe('job-a');

    const client = new FakeRedisClient() as FakeRedisClient & { eval: jest.Mock };
    client.eval = jest.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(0);
    MockedRedis.mockImplementationOnce(() => client);
    const redisProvider = createProvider();

    expect(await redisProvider.renewIfValue('lock:job', 'job-a', 120)).toBe(true);
    expect(await redisProvider.renewIfValue('lock:job', 'job-b', 120)).toBe(false);
    expect(client.eval).toHaveBeenCalledWith(
      expect.stringContaining('expire'),
      1,
      'lock:job',
      JSON.stringify('job-a'),
      '120',
    );
  });

  it('falls back to memory and schedules reconnect on Redis runtime command errors', async () => {
    const ops: Array<(p: CacheProvider) => Promise<any>> = [
      (p) => p.get('k'),
      (p) => p.set('k', 'v', 60),
      (p) => p.setIfAbsent('k2', 'v2', 60),
      (p) => p.incrementWithTtl('cnt', 60),
      (p) => p.del('k'),
      (p) => p.delIfValue('k2', 'v2'),
      (p) => p.renewIfValue('k2', 'v2', 60),
      (p) => p.hpopMany(['h1']),
      (p) => p.delPattern('p:*'),
    ];

    for (const run of ops) {
      const localClient = new FakeRedisClient() as FakeRedisClient & {
        eval: jest.Mock;
        scan: jest.Mock;
      };
      localClient.get.mockRejectedValue(new Error('READONLY'));
      localClient.set.mockRejectedValue(new Error('READONLY'));
      localClient.del.mockRejectedValue(new Error('READONLY'));
      localClient.eval = jest.fn().mockRejectedValue(new Error('READONLY'));
      localClient.scan = jest.fn().mockRejectedValue(new Error('READONLY'));
      MockedRedis.mockImplementationOnce(() => localClient);

      const p = createProvider();
      await expect(run(p)).resolves.not.toThrow();
      expect((p as any).redis).toBeNull();
      expect((p as any).redisReady).toBe(false);
    }
  });

  it('escapes regex metacharacters in delPattern and bounds memoryHashes on cleanup', async () => {
    const provider = createProvider();
    (provider as any).redisFailed = true;
    (provider as any).memoryMaxEntries = 2;

    await provider.set('public:a.b', 1, 60);
    await provider.set('public:axb', 2, 60);
    await provider.delPattern('public:a.b');
    expect(await provider.get('public:a.b')).toBeNull();
    expect(await provider.get('public:axb')).toBe(2);

    await provider.hset('h1', { a: 1 });
    await provider.hset('h2', { b: 2 });
    await provider.hset('h3', { c: 3 });
    expect((provider as any).memoryHashes.size).toBe(2);
    expect(await provider.hget('h1', 'a')).toBeNull();

    await provider.hdel('h2', 'b');
    provider.cleanup();
    expect((provider as any).memoryHashes.has('h2')).toBe(false);
  });

  it('skips stale getOrSet write-back if del() runs while awaiting getRedis()', async () => {
    const provider = createProvider();
    (provider as any).redisFailed = true;

    let releaseGetRedis!: () => void;
    const origGetRedis = (provider as any).getRedis.bind(provider);
    let callCount = 0;
    jest.spyOn(provider as any, 'getRedis').mockImplementation(async () => {
      callCount += 1;
      // Call 1 is the initial get(); call 2 is inside setIfGeneration() after loader settles.
      if (callCount === 2) {
        await new Promise<void>((resolve) => {
          releaseGetRedis = resolve;
        });
      }
      return origGetRedis();
    });

    const loadPromise = provider.getOrSet('sf:race', 60, async () => 'stale-value');
    for (let i = 0; i < 10 && !releaseGetRedis; i += 1) {
      await Promise.resolve();
    }
    expect(releaseGetRedis).toBeDefined();
    await provider.del('sf:race');
    releaseGetRedis();
    await loadPromise;

    expect(await provider.get('sf:race')).toBeNull();
  });

  it('evicts corrupt JSON in get() and propagates unserializable set() values without disconnecting Redis', async () => {
    const client = new FakeRedisClient() as FakeRedisClient & { eval: jest.Mock };
    client.get.mockResolvedValueOnce('{not-valid-json');
    client.del.mockResolvedValueOnce(1);
    client.set.mockResolvedValue('OK');
    client.eval = jest.fn().mockResolvedValue(1);
    MockedRedis.mockImplementationOnce(() => client);

    const provider = createProvider();

    await expect(provider.get('corrupt:key')).resolves.toBeNull();
    expect(client.del).toHaveBeenCalledWith('corrupt:key');
    expect(client.disconnect).not.toHaveBeenCalled();
    expect((provider as any).redis).toBe(client);

    const circular: any = {};
    circular.self = circular;
    await expect(provider.set('circular:key', circular, 60)).rejects.toThrow(TypeError);
    await expect(
      (provider as any).setIfGeneration('circular:gen', circular, 60, (provider as any).invalidationGeneration),
    ).rejects.toThrow(TypeError);
    await expect(provider.setIfAbsent('circular:nx', circular, 60)).rejects.toThrow(TypeError);
    await expect(provider.renewIfValue('circular:lock', circular, 60)).rejects.toThrow(TypeError);
    expect(client.disconnect).not.toHaveBeenCalled();
    expect((provider as any).redis).toBe(client);
    expect((await provider.getStats()).backend).toBe('redis');
  });

  it('fails closed in setIfAbsent when failClosedOnError is set and Redis is configured', async () => {
    const client = new FakeRedisClient();
    client.set.mockRejectedValueOnce(new Error('READONLY'));
    MockedRedis.mockImplementationOnce(() => client);

    const provider = createProvider();
    (provider as any).redisReconnectBaseMs = 60_000;

    await expect(
      provider.setIfAbsent('lock:backup', 'job-1', 120, { failClosedOnError: true }),
    ).rejects.toThrow('READONLY');
    expect((provider as any).memory.has('lock:backup')).toBe(false);

    // During backoff cooldown with Redis configured, fail-closed locks must still refuse memory fallback.
    await expect(
      provider.setIfAbsent('lock:backup', 'job-2', 120, { failClosedOnError: true }),
    ).rejects.toThrow(/Redis lock backend unavailable/);
    expect((provider as any).memory.has('lock:backup')).toBe(false);
  });

  it('handles ttlSeconds <= 0 safely in renewIfValue and incrementWithTtl and matches JSON objects in memory renewIfValue', async () => {
    let now = 800_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    const memProvider = createProvider();
    (memProvider as any).redisFailed = true;

    // Non-primitive JSON equality matches Redis JSON string comparison in memory fallback.
    await memProvider.set('lock:obj', { owner: 'a', seq: 1 }, 10);
    expect(await memProvider.renewIfValue('lock:obj', { owner: 'a', seq: 2 }, 30)).toBe(false);
    expect(await memProvider.renewIfValue('lock:obj', { owner: 'a', seq: 1 }, 30)).toBe(true);
    expect(await memProvider.renewIfValue('lock:obj', { owner: 'a', seq: 1 }, 0)).toBe(false);
    expect(await memProvider.get('lock:obj')).toBeNull();

    // incrementWithTtl never stores immortal entries when called with ttlSeconds <= 0.
    expect(await memProvider.incrementWithTtl('rl:zero', 0)).toBe(1);
    const entry = (memProvider as any).memory.get('rl:zero');
    expect(entry.expireTime).toBeDefined();
    expect(entry.expireTime).toBe(now + 1_000);
    now += 1_500;
    expect(await memProvider.incrementWithTtl('rl:zero', -5)).toBe(1);

    const client = new FakeRedisClient() as FakeRedisClient & { eval: jest.Mock };
    client.eval = jest.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(1);
    MockedRedis.mockImplementationOnce(() => client);
    const redisProvider = createProvider();

    expect(await redisProvider.renewIfValue('lock:redis', 'job-a', 0)).toBe(false);
    expect(client.eval).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining('del'),
      1,
      'lock:redis',
      JSON.stringify('job-a'),
    );
    expect(await redisProvider.incrementWithTtl('rl:redis', 0)).toBe(1);
    expect(client.eval).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining('EXPIRE'),
      1,
      'rl:redis',
      '1',
    );
  });
});
