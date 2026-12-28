import {
  DEFAULT_DATABASE_CONNECTION_TIMEOUT_MILLIS,
  DEFAULT_DATABASE_IDLE_TIMEOUT_MILLIS,
  DEFAULT_DATABASE_POOL_MAX,
  DEFAULT_DATABASE_STATEMENT_TIMEOUT,
} from 'src/config';
import { AsyncLocalStorage } from 'node:async_hooks';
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
    { field: { $regex: 'x', $options: 'i' } },
    { field: { $nin: ['x'] } },
    { field: { $ne: /x/ } },
    { field: { $ne: { nested: 1 } } },
    { field: { $gt: null } },
    { field: { $gte: NaN } },
    { field: { $lt: Infinity } },
    { field: { $lte: new Date('2026-04-01T00:00:00.000Z') } },
    { field: { $gte: '2026-04-01T08:00:00+08:00' } },
  ])('falls back for unsupported conditions: %p', (query) => {
    const plan = compileStorageQueryPlan(query);

    expect(plan).toMatchObject({
      whereSql: 'TRUE',
      exact: false,
      hasCandidate: false,
    });
    expect(plan.params).toEqual([]);
  });

  it('compiles $exists with JSON null vs missing field semantics', () => {
    const existsTrue = compileStorageQueryPlan({ deleted: { $exists: true } });
    const existsFalse = compileStorageQueryPlan({ 'meta.deleted': { $exists: false } });
    const notDeleted = compileStorageQueryPlan({
      id: 7,
      $and: [
        {
          $or: [{ deleted: false }, { deleted: { $exists: false } }],
        },
      ],
    });

    expect(existsTrue).toMatchObject({ exact: true, hasCandidate: true });
    expect(existsTrue.whereSql).toContain('(payload #> $2::text[]) IS NOT NULL');
    expect(existsTrue.params).toEqual([['deleted']]);

    expect(existsFalse).toMatchObject({ exact: true, hasCandidate: true });
    expect(existsFalse.whereSql).toContain('(payload #> $2::text[]) IS NULL');
    expect(existsFalse.params).toEqual([['meta', 'deleted']]);

    expect(notDeleted).toMatchObject({ exact: true, hasCandidate: true });
    expect(notDeleted.whereSql).toContain(' OR ');
    expect(notDeleted.whereSql).toContain('IS NULL');
    expect(notDeleted.params).toEqual([['id'], '7', ['deleted'], 'false', ['deleted']]);
  });

  it('compiles $ne for scalar types including null while keeping absent fields matched', () => {
    const neString = compileStorageQueryPlan({ status: { $ne: 'archived' } });
    const neNull = compileStorageQueryPlan({ password: { $ne: null } });
    const neNumber = compileStorageQueryPlan({ viewer: { $ne: 0, $exists: true } });

    expect(neString).toMatchObject({ exact: true, hasCandidate: true });
    expect(neString.whereSql).toContain('(payload #> $2::text[]) IS NULL');
    expect(neString.whereSql).toContain('(payload #> $2::text[]) <> $3::jsonb');
    expect(neString.whereSql).toContain('jsonb_build_array($3::jsonb)');
    expect(neString.params).toEqual([['status'], '"archived"']);

    expect(neNull).toMatchObject({ exact: true, hasCandidate: true });
    expect(neNull.whereSql).toContain('(payload #> $2::text[]) IS NULL');
    expect(neNull.whereSql).toContain('(payload #> $2::text[]) <> $3::jsonb');
    expect(neNull.params).toEqual([['password'], 'null']);

    expect(neNumber).toMatchObject({ exact: true, hasCandidate: true });
    expect(neNumber.whereSql).toContain(' AND ');
    expect(neNumber.whereSql).toContain('IS NOT NULL');
    expect(neNumber.params).toEqual([['viewer'], '0', ['viewer']]);
  });

  it('compiles $gt, $gte, $lt, $lte with jsonb_typeof guards for numbers, plain strings, and booleans', () => {
    const numericRange = compileStorageQueryPlan({
      score: { $gt: -5.5, $lte: 100 },
      rank: { $gte: 0, $lt: 10 },
    });
    const stringRange = compileStorageQueryPlan({
      date: { $gte: '2026-01-01', $lt: '2026-02-01' },
    });
    const booleanBound = compileStorageQueryPlan({
      enabled: { $gt: false },
    });

    expect(numericRange).toMatchObject({ exact: true, hasCandidate: true });
    expect(numericRange.whereSql).toContain("jsonb_typeof((payload #> $2::text[])) = 'number'");
    expect(numericRange.whereSql).toContain('(payload #> $2::text[]) > $3::jsonb');
    expect(numericRange.whereSql).toContain('(payload #> $4::text[]) <= $5::jsonb');
    expect(numericRange.whereSql).toContain('(payload #> $6::text[]) >= $7::jsonb');
    expect(numericRange.whereSql).toContain('(payload #> $8::text[]) < $9::jsonb');
    expect(numericRange.params).toEqual([
      ['score'],
      '-5.5',
      ['score'],
      '100',
      ['rank'],
      '0',
      ['rank'],
      '10',
    ]);

    expect(stringRange).toMatchObject({ exact: true, hasCandidate: true });
    expect(stringRange.whereSql).toContain("jsonb_typeof((payload #> $2::text[])) = 'string'");
    expect(stringRange.whereSql).toContain('(payload #>> $2::text[]) !~');
    expect(stringRange.whereSql).toContain(
      '(payload #>> $2::text[]) COLLATE "C" >= $3::text COLLATE "C"',
    );
    expect(stringRange.whereSql).toContain(
      '(payload #>> $4::text[]) COLLATE "C" < $5::text COLLATE "C"',
    );
    expect(stringRange.params).toEqual([['date'], '2026-01-01', ['date'], '2026-02-01']);

    expect(booleanBound).toMatchObject({ exact: true, hasCandidate: true });
    expect(booleanBound.whereSql).toContain("jsonb_typeof((payload #> $2::text[])) = 'boolean'");
    expect(booleanBound.whereSql).toContain('(payload #> $2::text[]) > $3::jsonb');
    expect(booleanBound.params).toEqual([['enabled'], 'false']);
  });

  it('keeps supported operators on the same field as candidates when combined with an unsupported bound', () => {
    const plan = compileStorageQueryPlan({
      score: { $gte: 10, $lt: null },
    });

    expect(plan).toMatchObject({ exact: false, hasCandidate: true });
    expect(plan.params).toEqual([['score'], '10']);
    expect(plan.whereSql).toContain("jsonb_typeof((payload #> $2::text[])) = 'number'");
    expect(plan.whereSql).toContain('(payload #> $2::text[]) >= $3::jsonb');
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
          $or: [{ deleted: false }, { title: { $regex: '^draft' } }],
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

  it('identifies singleRecordId only for exact queries targeting a single deterministic _id', () => {
    expect(compileStorageQueryPlan({ _id: 'rec-1' }).singleRecordId).toBe('rec-1');
    expect(compileStorageQueryPlan({ _id: 42 }).singleRecordId).toBe('42');
    expect(
      compileStorageQueryPlan({
        _id: 'rec-1',
        $or: [{ deleted: false }, { deleted: { $exists: false } }],
      }).singleRecordId,
    ).toBe('rec-1');
    expect(
      compileStorageQueryPlan({
        $and: [{ _id: 'rec-1' }, { status: { $ne: 'archived' } }],
      }).singleRecordId,
    ).toBe('rec-1');

    expect(compileStorageQueryPlan({}).singleRecordId).toBeUndefined();
    expect(compileStorageQueryPlan({ id: 7 }).singleRecordId).toBeUndefined();
    expect(compileStorageQueryPlan({ _id: '' }).singleRecordId).toBeUndefined();
    expect(compileStorageQueryPlan({ _id: null }).singleRecordId).toBeUndefined();
    expect(compileStorageQueryPlan({ _id: { $in: ['a', 'b'] } }).singleRecordId).toBeUndefined();
    expect(compileStorageQueryPlan({ _id: { $ne: 'a' } }).singleRecordId).toBeUndefined();
    expect(
      compileStorageQueryPlan({ $or: [{ _id: 'a' }, { _id: 'b' }] }).singleRecordId,
    ).toBeUndefined();
    expect(
      compileStorageQueryPlan({ _id: 'a', $and: [{ _id: 'b' }] }).singleRecordId,
    ).toBeUndefined();
    expect(
      compileStorageQueryPlan({ _id: 'a', name: { $regex: '^x' } }).singleRecordId,
    ).toBeUndefined();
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
    (store as any).activeClientStorage = new AsyncLocalStorage();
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

describe('PostgresStoreService.mutateRecords locking', () => {
  const createMockStore = (client: any) => {
    const store = Object.create(PostgresStoreService.prototype) as PostgresStoreService;
    (store as any).logger = { warn: jest.fn(), error: jest.fn(), log: jest.fn() };
    (store as any).activeClientStorage = new AsyncLocalStorage();
    (store as any).ensureReady = jest.fn().mockResolvedValue(undefined);
    (store as any).pool = {
      connect: jest.fn().mockResolvedValue(client),
    };
    return store;
  };

  it('downgrades to shared collection + record-level advisory lock and PK lookup for single _id mutations', async () => {
    const client = {
      query: jest.fn(async (sql: string, _params?: any[]) => {
        if (String(sql).includes('SELECT record_id, payload')) {
          return {
            rows: [{ record_id: 'article-1', payload: { _id: 'article-1', viewer: 1 } }],
          };
        }
        return { rows: [], rowCount: 1 };
      }),
      release: jest.fn(),
    };
    const store = createMockStore(client);
    const plan = compileStorageQueryPlan({ _id: 'article-1' });

    const updated = await store.mutateRecords(
      'articles',
      plan,
      async (records, context) => {
        expect(records).toEqual([
          { recordId: 'article-1', payload: { _id: 'article-1', viewer: 1 } },
        ]);
        return await context.upsert({ ...records[0].payload, viewer: 2 });
      },
      { limit: 1 },
    );

    expect(updated).toMatchObject({ _id: 'article-1', viewer: 2 });
    expect(client.query).toHaveBeenNthCalledWith(1, 'BEGIN');
    expect(client.query).toHaveBeenNthCalledWith(
      2,
      'SELECT pg_advisory_xact_lock_shared(hashtext($1)), pg_advisory_xact_lock(hashtext($1), hashtext($2))',
      ['vanblog_records:articles', 'article-1'],
    );
    expect(client.query.mock.calls[2][0]).toContain('AND record_id = $4');
    expect(client.query.mock.calls[2][0]).toContain('LIMIT $5');
    expect(client.query.mock.calls[2][0]).toContain('FOR UPDATE');
    expect(client.query.mock.calls[2][1]).toEqual([
      'articles',
      ['_id'],
      '"article-1"',
      'article-1',
      1,
    ]);
    expect(client.query).toHaveBeenLastCalledWith('COMMIT');
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it.each([
    { status: 'active' },
    { _id: { $in: ['a', 'b'] } },
    { $or: [{ _id: 'a' }, { _id: 'b' }] },
    { _id: 'a', name: { $regex: '^keep' } },
  ])('keeps collection-level exclusive advisory lock for non-single-_id query %p', async (query) => {
    const client = {
      query: jest.fn(async (sql: string, _params?: any[]) => {
        if (String(sql).includes('SELECT record_id, payload')) {
          return { rows: [] };
        }
        return { rows: [], rowCount: 0 };
      }),
      release: jest.fn(),
    };
    const store = createMockStore(client);
    const plan = compileStorageQueryPlan(query);

    await store.mutateRecords('articles', plan, async () => 'ok');

    expect(client.query).toHaveBeenNthCalledWith(1, 'BEGIN');
    expect(client.query).toHaveBeenNthCalledWith(
      2,
      'SELECT pg_advisory_xact_lock(hashtext($1))',
      ['vanblog_records:articles'],
    );
    expect(client.query.mock.calls[2][0]).not.toContain('AND record_id =');
    expect(client.query).toHaveBeenLastCalledWith('COMMIT');
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('rolls back and releases the client when a single-_id mutation throws', async () => {
    const client = {
      query: jest.fn(async (sql: string, _params?: any[]) => {
        if (String(sql).includes('SELECT record_id, payload')) {
          return { rows: [{ record_id: 'article-1', payload: { _id: 'article-1' } }] };
        }
        return { rows: [] };
      }),
      release: jest.fn(),
    };
    const store = createMockStore(client);
    const plan = compileStorageQueryPlan({ _id: 'article-1' });

    await expect(
      store.mutateRecords('articles', plan, async () => {
        throw new Error('mutation failed');
      }),
    ).rejects.toThrow('mutation failed');

    expect(client.query).toHaveBeenLastCalledWith('ROLLBACK');
    expect(client.release).toHaveBeenCalledTimes(1);
    expect(client.release).toHaveBeenCalledWith(false);
  });

  it('destroys the client when ROLLBACK throws in withTransaction and mutateRecords', async () => {
    const txClient = {
      query: jest.fn(async (sql: string) => {
        if (sql === 'ROLLBACK') {
          throw new Error('socket gone');
        }
        return { rows: [] };
      }),
      release: jest.fn(),
    };
    const txStore = createMockStore(txClient);

    await expect(
      txStore.withTransaction(async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(txClient.release).toHaveBeenCalledWith(true);

    const mutateClient = {
      query: jest.fn(async (sql: string) => {
        if (sql === 'ROLLBACK') {
          throw new Error('socket gone');
        }
        return { rows: [] };
      }),
      release: jest.fn(),
    };
    const mutateStore = createMockStore(mutateClient);

    await expect(
      mutateStore.mutateRecords('articles', compileStorageQueryPlan({ _id: 'a' }), async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(mutateClient.release).toHaveBeenCalledWith(true);
  });

  it('releases advisory lock cleanly on callback error and destroys client when unlock fails', async () => {
    const healthyClient = {
      on: jest.fn(),
      removeListener: jest.fn(),
      query: jest.fn().mockResolvedValue({ rows: [] }),
      release: jest.fn(),
    };
    const healthyStore = createMockStore(healthyClient);

    await expect(
      healthyStore.withAdvisoryLock(12686, 4, async () => {
        throw new Error('ddl failed');
      }),
    ).rejects.toThrow('ddl failed');
    expect(healthyClient.query).toHaveBeenCalledWith('SELECT pg_advisory_lock($1, $2)', [12686, 4]);
    expect(healthyClient.query).toHaveBeenCalledWith('SELECT pg_advisory_unlock($1, $2)', [12686, 4]);
    expect(healthyClient.release).toHaveBeenCalledWith(false);

    const brokenClient = {
      on: jest.fn(),
      removeListener: jest.fn(),
      query: jest
        .fn()
        .mockResolvedValueOnce({ rows: [] })
        .mockRejectedValueOnce(new Error('connection dropped')),
      release: jest.fn(),
    };
    const brokenStore = createMockStore(brokenClient);

    await expect(brokenStore.withAdvisoryLock(12686, 4, async () => 'ok')).resolves.toBe('ok');
    expect(brokenClient.release).toHaveBeenCalledWith(true);
  });

  it('aligns maybeDateValue coercion with ISO_DATETIME_SQL_PATTERN', () => {
    const valid = compileStorageQueryPlan({ createdAt: { $gte: '2026-04-01T08:00:00+08:00' } });
    expect(valid.exact).toBe(false);
    const nonIso = compileStorageQueryPlan({ title: { $gte: '2026-04-01Tnot-a-date' } });
    expect(nonIso.exact).toBe(true);
  });

  it('reuses the advisory lock client across nested queries, getAll, transactions, and locks at poolMax=1', async () => {
    const sqlLog: string[] = [];
    let checkedOut = 0;
    const client = {
      on: jest.fn(),
      removeListener: jest.fn(),
      query: jest.fn(async (sql: string) => {
        sqlLog.push(String(sql).trim());
        return { rows: [], rowCount: 0 };
      }),
      release: jest.fn(() => {
        checkedOut -= 1;
      }),
    };
    const pool = {
      connect: jest.fn(async () => {
        checkedOut += 1;
        if (checkedOut > 1) {
          throw new Error('Pool exhausted (poolMax=1)');
        }
        return client;
      }),
      query: jest.fn(async () => {
        throw new Error('Unexpected pool.query while holding advisory lock');
      }),
    };
    const store = Object.create(PostgresStoreService.prototype) as PostgresStoreService;
    (store as any).logger = { warn: jest.fn(), error: jest.fn(), log: jest.fn() };
    (store as any).activeClientStorage = new AsyncLocalStorage();
    (store as any).ensureReady = jest.fn().mockResolvedValue(undefined);
    (store as any).pool = pool;

    await store.withAdvisoryLock(12686, 4, async (lockQuery) => {
      await lockQuery('SELECT 1');
      await store.query('SELECT 2');
      await store.getAll('settings');
      await store.withAdvisoryLock(12686, 4, async (nestedLockQuery) => {
        await nestedLockQuery('SELECT 3');
      });
      await store.withTransaction(async (txQuery) => {
        await txQuery('SELECT 4');
        await store.withTransaction(async (nestedTxQuery) => {
          await nestedTxQuery('SELECT 5');
        });
      });
    });

    expect(pool.connect).toHaveBeenCalledTimes(1);
    expect(pool.query).not.toHaveBeenCalled();
    expect(sqlLog).toEqual([
      'SELECT pg_advisory_lock($1, $2)',
      'SELECT 1',
      'SELECT 2',
      'SELECT payload FROM vanblog_records WHERE collection_name = $1 ORDER BY updated_at ASC, record_id ASC',
      'SELECT 3',
      'BEGIN',
      'SELECT 4',
      'SELECT 5',
      'COMMIT',
      'SELECT pg_advisory_unlock($1, $2)',
    ]);
    expect(client.release).toHaveBeenCalledWith(false);
  });
});
