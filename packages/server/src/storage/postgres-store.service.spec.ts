import {
  DEFAULT_DATABASE_CONNECTION_TIMEOUT_MILLIS,
  DEFAULT_DATABASE_IDLE_TIMEOUT_MILLIS,
  DEFAULT_DATABASE_POOL_MAX,
  DEFAULT_DATABASE_STATEMENT_TIMEOUT,
} from 'src/config';
import {
  buildPostgresPoolConfig,
  compileStorageQueryPlan,
  compileStorageSortPlan,
  PostgresStoreService,
} from './postgres-store.service';

describe('PostgresStoreService query plans', () => {
  it('compiles scalar equality, nested paths and array membership as exact candidates', () => {
    const plan = compileStorageQueryPlan({
      status: 'active',
      'profile.name': 'alice',
      tags: 'typescript',
    });

    expect(plan).toMatchObject({ exact: true, hasCandidate: true });
    expect(plan.whereSql).toContain('payload #>');
    expect(plan.whereSql).toContain('jsonb_build_array');
    expect(plan.params).toEqual([
      ['status'],
      '"active"',
      ['profile', 'name'],
      '"alice"',
      ['tags'],
      '"typescript"',
    ]);
  });

  it('compiles $in, $and and fully translatable $or branches', () => {
    const plan = compileStorageQueryPlan({
      $and: [
        { status: { $in: ['active', 'pending'] } },
        { $or: [{ type: 'admin' }, { type: 'collaborator' }] },
      ],
    });

    expect(plan).toMatchObject({ exact: true, hasCandidate: true });
    expect(plan.whereSql).toContain(' OR ');
    expect(plan.whereSql).toContain(' AND ');
  });

  it.each([
    { field: { $exists: true } },
    { field: { $ne: 'x' } },
    { field: { $gte: 10 } },
    { field: { $regex: 'x', $options: 'i' } },
  ])('falls back for unsupported conditions: %p', (query) => {
    const plan = compileStorageQueryPlan(query);

    expect(plan).toMatchObject({
      whereSql: 'TRUE',
      exact: false,
      hasCandidate: false,
    });
  });

  it('keeps an exact AND candidate but refuses unsafe OR narrowing', () => {
    const partialAnd = compileStorageQueryPlan({
      $and: [{ status: 'active' }, { name: { $regex: '^keep' } }],
    });
    const unsafeOr = compileStorageQueryPlan({
      $or: [{ status: 'active' }, { name: { $regex: '^keep' } }],
    });

    expect(partialAnd).toMatchObject({ exact: false, hasCandidate: true });
    expect(partialAnd.whereSql).not.toBe('TRUE');
    expect(unsafeOr).toMatchObject({
      whereSql: 'TRUE',
      exact: false,
      hasCandidate: false,
    });
    expect(unsafeOr.params).toEqual([]);
  });

  it('discards parameters from an unsafe OR while retaining surrounding candidates', () => {
    const plan = compileStorageQueryPlan({
      id: 7,
      $and: [
        {
          $or: [{ deleted: false }, { deleted: { $exists: false } }],
        },
      ],
    });

    expect(plan).toMatchObject({
      exact: false,
      hasCandidate: true,
    });
    expect(plan.params).toEqual([['id'], '7']);
    expect(plan.whereSql).toContain('$2::text[]');
    expect(plan.whereSql).toContain('$3::jsonb');
    expect(plan.whereSql).not.toMatch(/\$[4-9]/);
  });

  it('only marks known simple sort fields as exact', () => {
    const exact = compileStorageSortPlan({ sort: 1, createdAt: -1 }, 3);
    const fallback = compileStorageSortPlan({ 'profile.rank': 1 } as any, 3);

    expect(exact.exact).toBe(true);
    expect(exact.orderBySql).toContain('numeric');
    expect(exact.orderBySql).toContain('NULLS LAST');
    expect(exact.params).toEqual([['sort'], ['createdAt']]);
    expect(fallback).toMatchObject({ exact: false, orderBySql: '' });
  });
});

describe('buildPostgresPoolConfig', () => {
  const envKeys = [
    'VAN_BLOG_DATABASE_POOL_MAX',
    'VAN_BLOG_DATABASE_IDLE_TIMEOUT_MILLIS',
    'VAN_BLOG_DATABASE_CONNECTION_TIMEOUT_MILLIS',
    'VAN_BLOG_DATABASE_STATEMENT_TIMEOUT',
  ] as const;
  const savedEnv = new Map<string, string | undefined>();

  beforeEach(() => {
    for (const key of envKeys) {
      savedEnv.set(key, process.env[key]);
      delete process.env[key];
    }
  });

  afterEach(() => {
    for (const key of envKeys) {
      const value = savedEnv.get(key);
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });

  it('uses backward-compatible pool defaults when env variables are unset', () => {
    const poolConfig = buildPostgresPoolConfig();

    expect(poolConfig).toMatchObject({
      max: DEFAULT_DATABASE_POOL_MAX,
      idleTimeoutMillis: DEFAULT_DATABASE_IDLE_TIMEOUT_MILLIS,
      connectionTimeoutMillis: DEFAULT_DATABASE_CONNECTION_TIMEOUT_MILLIS,
      statement_timeout: DEFAULT_DATABASE_STATEMENT_TIMEOUT,
    });
  });

  it('reads max, idleTimeoutMillis, connectionTimeoutMillis, and statement_timeout from env', () => {
    process.env['VAN_BLOG_DATABASE_POOL_MAX'] = '25';
    process.env['VAN_BLOG_DATABASE_IDLE_TIMEOUT_MILLIS'] = '45000';
    process.env['VAN_BLOG_DATABASE_CONNECTION_TIMEOUT_MILLIS'] = '5000';
    process.env['VAN_BLOG_DATABASE_STATEMENT_TIMEOUT'] = '15000';

    const poolConfig = buildPostgresPoolConfig();

    expect(poolConfig).toMatchObject({
      max: 25,
      idleTimeoutMillis: 45000,
      connectionTimeoutMillis: 5000,
      statement_timeout: 15000,
    });
  });

  it('omits statement_timeout when explicitly set to 0 and falls back on invalid or blank values', () => {
    process.env['VAN_BLOG_DATABASE_POOL_MAX'] = '0';
    process.env['VAN_BLOG_DATABASE_CONNECTION_TIMEOUT_MILLIS'] = '   ';
    process.env['VAN_BLOG_DATABASE_STATEMENT_TIMEOUT'] = '0';

    const poolConfig = buildPostgresPoolConfig();

    expect(poolConfig.max).toBe(DEFAULT_DATABASE_POOL_MAX);
    expect(poolConfig.connectionTimeoutMillis).toBe(DEFAULT_DATABASE_CONNECTION_TIMEOUT_MILLIS);
    expect(poolConfig).not.toHaveProperty('statement_timeout');
  });
});

describe('PostgresStoreService.tryAdvisoryLock', () => {
  const createMockStore = (client: any) => {
    const store = Object.create(PostgresStoreService.prototype) as PostgresStoreService;
    (store as any).logger = { warn: jest.fn(), error: jest.fn(), log: jest.fn() };
    (store as any).ensureReady = jest.fn().mockResolvedValue(undefined);
    (store as any).pool = {
      connect: jest.fn().mockResolvedValue(client),
    };
    return store;
  };

  it('acquires and unlocks a session advisory lock on the same client', async () => {
    const client = {
      on: jest.fn(),
      removeListener: jest.fn(),
      query: jest
        .fn()
        .mockResolvedValueOnce({ rows: [{ locked: true }] })
        .mockResolvedValueOnce({ rows: [{ pg_advisory_unlock: true }] }),
      release: jest.fn(),
    };
    const store = createMockStore(client);

    const handle = await store.tryAdvisoryLock(12686, 2);

    expect(handle).not.toBeNull();
    expect(client.query).toHaveBeenNthCalledWith(
      1,
      'SELECT pg_try_advisory_lock($1, $2) AS locked',
      [12686, 2],
    );
    expect(client.release).not.toHaveBeenCalled();

    await handle!.release();
    await handle!.release();

    expect(client.query).toHaveBeenNthCalledWith(
      2,
      'SELECT pg_advisory_unlock($1, $2)',
      [12686, 2],
    );
    expect(client.query).toHaveBeenCalledTimes(2);
    expect(client.release).toHaveBeenCalledTimes(1);
    expect(client.release).toHaveBeenCalledWith(false);
  });

  it('releases the client immediately and returns null when the lock is contended', async () => {
    const client = {
      on: jest.fn(),
      removeListener: jest.fn(),
      query: jest.fn().mockResolvedValueOnce({ rows: [{ locked: false }] }),
      release: jest.fn(),
    };
    const store = createMockStore(client);

    const handle = await store.tryAdvisoryLock(12686, 2);

    expect(handle).toBeNull();
    expect(client.release).toHaveBeenCalledTimes(1);
    expect(client.release).toHaveBeenCalledWith(false);
  });

  it('destroys the client if unlocking fails so no leaked session lock returns to the pool', async () => {
    const client = {
      on: jest.fn(),
      removeListener: jest.fn(),
      query: jest
        .fn()
        .mockResolvedValueOnce({ rows: [{ locked: true }] })
        .mockRejectedValueOnce(new Error('connection lost')),
      release: jest.fn(),
    };
    const store = createMockStore(client);

    const handle = await store.tryAdvisoryLock(12686, 2);
    expect(handle).not.toBeNull();

    await handle!.release();

    expect(client.release).toHaveBeenCalledWith(true);
  });
});
