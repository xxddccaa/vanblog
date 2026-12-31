import {
  DEFAULT_DATABASE_CONNECTION_TIMEOUT_MILLIS,
  DEFAULT_DATABASE_IDLE_TIMEOUT_MILLIS,
  DEFAULT_DATABASE_POOL_MAX,
  DEFAULT_DATABASE_STATEMENT_TIMEOUT,
} from 'src/config';
import { AsyncLocalStorage } from 'node:async_hooks';
import {
  buildPostgresPoolConfig,
  PostgresStoreService,
} from './postgres-store.service';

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

describe('PostgresStoreService', () => {
  const createMockStore = (client: any, poolQuery?: jest.Mock) => {
    const store = Object.create(PostgresStoreService.prototype) as PostgresStoreService;
    (store as any).logger = { warn: jest.fn(), error: jest.fn(), log: jest.fn() };
    (store as any).activeClientStorage = new AsyncLocalStorage();
    (store as any).ensureReady = jest.fn().mockResolvedValue(undefined);
    (store as any).pool = {
      connect: jest.fn().mockResolvedValue(client),
      query: poolQuery || jest.fn().mockResolvedValue({ rows: [] }),
    };
    return store;
  };

  it('returns an empty list from getAll when legacy vanblog_records table does not exist', async () => {
    const poolQuery = jest.fn().mockResolvedValueOnce({ rows: [{ table_name: null }] });
    const store = createMockStore({}, poolQuery);

    await expect(store.getAll('settings')).resolves.toEqual([]);
    expect(poolQuery).toHaveBeenCalledTimes(1);
    expect(poolQuery).toHaveBeenCalledWith(
      `SELECT to_regclass(format('%I.vanblog_records', current_schema())) AS table_name`,
    );
  });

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

  it('destroys the client when ROLLBACK throws in withTransaction', async () => {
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

  it('reuses the advisory lock client across nested queries, getAll, transactions, and locks at poolMax=1', async () => {
    const sqlLog: string[] = [];
    let checkedOut = 0;
    const client = {
      on: jest.fn(),
      removeListener: jest.fn(),
      query: jest.fn(async (sql: string) => {
        sqlLog.push(String(sql).trim());
        if (String(sql).includes('to_regclass')) {
          return { rows: [{ table_name: 'vanblog_records' }], rowCount: 1 };
        }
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
      `SELECT to_regclass(format('%I.vanblog_records', current_schema())) AS table_name`,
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
