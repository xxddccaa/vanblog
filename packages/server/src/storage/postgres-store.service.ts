import { Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { AsyncLocalStorage } from 'node:async_hooks';
import { Pool, PoolClient, PoolConfig, QueryResult } from 'pg';
import {
  config,
  DEFAULT_DATABASE_CONNECTION_TIMEOUT_MILLIS,
  DEFAULT_DATABASE_IDLE_TIMEOUT_MILLIS,
  DEFAULT_DATABASE_POOL_MAX,
  DEFAULT_DATABASE_STATEMENT_TIMEOUT,
  loadDatabaseConnectionTimeoutMillis,
  loadDatabaseIdleTimeoutMillis,
  loadDatabasePoolMax,
  loadDatabaseStatementTimeout,
  parseBoundedInt,
} from 'src/config';

export interface PostgresPoolOverrides {
  connectionString?: string;
  max?: number | string;
  idleTimeoutMillis?: number | string;
  connectionTimeoutMillis?: number | string;
  statementTimeout?: number | string;
}

export const buildPostgresPoolConfig = (overrides: PostgresPoolOverrides = {}): PoolConfig => {
  const max =
    overrides.max !== undefined
      ? parseBoundedInt(overrides.max, DEFAULT_DATABASE_POOL_MAX, 1)
      : loadDatabasePoolMax();
  const idleTimeoutMillis =
    overrides.idleTimeoutMillis !== undefined
      ? parseBoundedInt(overrides.idleTimeoutMillis, DEFAULT_DATABASE_IDLE_TIMEOUT_MILLIS, 0)
      : loadDatabaseIdleTimeoutMillis();
  const connectionTimeoutMillis =
    overrides.connectionTimeoutMillis !== undefined
      ? parseBoundedInt(
          overrides.connectionTimeoutMillis,
          DEFAULT_DATABASE_CONNECTION_TIMEOUT_MILLIS,
          0,
        )
      : loadDatabaseConnectionTimeoutMillis();
  const statementTimeout =
    overrides.statementTimeout !== undefined
      ? parseBoundedInt(overrides.statementTimeout, DEFAULT_DATABASE_STATEMENT_TIMEOUT, 0)
      : loadDatabaseStatementTimeout();

  return {
    connectionString: overrides.connectionString ?? config.databaseUrl,
    max,
    idleTimeoutMillis,
    connectionTimeoutMillis,
    ...(statementTimeout > 0 ? { statement_timeout: statementTimeout } : {}),
  };
};

export interface AdvisoryLockHandle {
  release(): Promise<void>;
}

interface ActiveClientContext {
  client: PoolClient;
  inTransaction: boolean;
  heldLocks: Set<string>;
  isErrored: () => boolean;
  markErrored: () => void;
}

@Injectable()
export class PostgresStoreService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(PostgresStoreService.name);
  private readonly pool = new Pool(buildPostgresPoolConfig());
  private readonly activeClientStorage = new AsyncLocalStorage<ActiveClientContext>();
  private readyPromise: Promise<void> | null = null;

  constructor() {
    // Prevent idle-client disconnects from crashing the whole Nest process.
    this.pool.on('error', (error) => {
      this.logger.error(`Unexpected PostgreSQL pool error: ${error?.message || error}`);
    });
  }

  async onModuleInit() {
    await this.ensureReady();
  }

  async onApplicationShutdown() {
    await this.pool.end();
  }

  async ensureReady() {
    if (!this.readyPromise) {
      this.readyPromise = this.bootstrap();
    }
    await this.readyPromise;
  }

  private async bootstrap() {
    await this.pool.query('SELECT 1');
  }

  async hasLegacyRecordStore(): Promise<boolean> {
    const active = this.activeClientStorage.getStore();
    if (!active) {
      await this.ensureReady();
    }
    const executor = active ? active.client : this.pool;
    const result = await executor.query<{ table_name: string | null }>(
      `SELECT to_regclass(format('%I.vanblog_records', current_schema())) AS table_name`,
    );
    return Boolean(result.rows[0]?.table_name);
  }

  // Read-only accessor reserved strictly for one-shot cold-upgrade backfill from legacy vanblog_records.
  async getAll(collectionName: string): Promise<any[]> {
    if (!(await this.hasLegacyRecordStore())) {
      return [];
    }
    const active = this.activeClientStorage.getStore();
    const executor = active ? active.client : this.pool;
    const result = await executor.query<{ payload: any }>(
      'SELECT payload FROM vanblog_records WHERE collection_name = $1 ORDER BY updated_at ASC, record_id ASC',
      [collectionName],
    );
    return result.rows.map((row) => structuredClone(row.payload));
  }

  // Read-only helper for targeted legacy setting migration (e.g., aiTagging written only to vanblog_records).
  async getLegacySettingRecord(
    settingType: string,
  ): Promise<{ recordId: string; value: any; updatedAt: Date | null } | null> {
    if (!settingType || !(await this.hasLegacyRecordStore())) {
      return null;
    }
    const active = this.activeClientStorage.getStore();
    const executor = active ? active.client : this.pool;
    const result = await executor.query<{
      record_id: string;
      payload: any;
      updated_at: Date | string | null;
    }>(
      `
        SELECT record_id, payload, updated_at
        FROM vanblog_records
        WHERE collection_name = 'settings' AND payload->>'type' = $1
        ORDER BY updated_at DESC, record_id DESC
        LIMIT 1
      `,
      [settingType],
    );
    const row = result.rows[0];
    if (!row) {
      return null;
    }
    const rowUpdatedMs = row.updated_at ? new Date(row.updated_at).getTime() : NaN;
    const payloadUpdatedMs = row.payload?.updatedAt ? new Date(row.payload.updatedAt).getTime() : NaN;
    const bestMs = Math.max(
      Number.isFinite(rowUpdatedMs) ? rowUpdatedMs : -1,
      Number.isFinite(payloadUpdatedMs) ? payloadUpdatedMs : -1,
    );
    return {
      recordId: String(row.payload?._id || row.record_id),
      value: structuredClone(row.payload?.value),
      updatedAt: bestMs >= 0 ? new Date(bestMs) : null,
    };
  }

  async query<T = any>(sql: string, params: any[] = []): Promise<QueryResult<T>> {
    const active = this.activeClientStorage.getStore();
    if (active) {
      return await active.client.query<T>(sql, params);
    }
    await this.ensureReady();
    return await this.pool.query<T>(sql, params);
  }

  // Acquire a session-level PostgreSQL advisory lock on a dedicated connection
  // so unlock always executes on the same session and crashes auto-release it.
  async tryAdvisoryLock(key1: number, key2: number): Promise<AdvisoryLockHandle | null> {
    await this.ensureReady();
    const client = await this.pool.connect();
    let released = false;
    let clientErrored = false;
    const onError = (error: Error) => {
      clientErrored = true;
      this.logger.warn(
        `PostgreSQL advisory lock client error (${key1}, ${key2}): ${error?.message || error}`,
      );
    };
    client.on('error', onError);

    try {
      const result = await client.query<{ locked: boolean }>(
        'SELECT pg_try_advisory_lock($1, $2) AS locked',
        [key1, key2],
      );
      const locked = Boolean(result.rows[0]?.locked);
      if (!locked) {
        client.removeListener('error', onError);
        client.release(clientErrored);
        return null;
      }

      return {
        release: async () => {
          if (released) {
            return;
          }
          released = true;
          try {
            if (!clientErrored) {
              await client.query('SELECT pg_advisory_unlock($1, $2)', [key1, key2]);
            }
          } catch (error: any) {
            clientErrored = true;
            this.logger.warn(
              `Failed to unlock PostgreSQL advisory lock (${key1}, ${key2}): ${
                error?.message || error
              }`,
            );
          } finally {
            client.removeListener('error', onError);
            // Destroy the client on error so a leaked session lock cannot return to the pool.
            client.release(clientErrored);
          }
        },
      };
    } catch (error) {
      client.removeListener('error', onError);
      client.release(true);
      throw error;
    }
  }

  // Hold a session-level PostgreSQL advisory lock on a dedicated client while running callback.
  async withAdvisoryLock<T>(
    key1: number,
    key2: number,
    callback: (
      query: <R = any>(sql: string, params?: any[]) => Promise<QueryResult<R>>,
    ) => Promise<T>,
  ): Promise<T> {
    const lockToken = `${key1}:${key2}`;
    const active = this.activeClientStorage.getStore();
    if (active?.heldLocks.has(lockToken)) {
      return await callback((sql, params = []) => active.client.query(sql, params));
    }
    if (active) {
      await active.client.query('SELECT pg_advisory_lock($1, $2)', [key1, key2]);
      active.heldLocks.add(lockToken);
      try {
        return await callback((sql, params = []) => active.client.query(sql, params));
      } finally {
        active.heldLocks.delete(lockToken);
        try {
          if (!active.isErrored()) {
            await active.client.query('SELECT pg_advisory_unlock($1, $2)', [key1, key2]);
          }
        } catch (error: any) {
          active.markErrored();
          this.logger.warn(
            `Failed to unlock PostgreSQL advisory lock (${key1}, ${key2}): ${
              error?.message || error
            }`,
          );
        }
      }
    }

    await this.ensureReady();
    const client = await this.pool.connect();
    let lockAcquired = false;
    let clientErrored = false;
    const onError = (error: Error) => {
      clientErrored = true;
      this.logger.warn(
        `PostgreSQL advisory lock client error (${key1}, ${key2}): ${error?.message || error}`,
      );
    };
    client.on('error', onError);

    try {
      await client.query('SELECT pg_advisory_lock($1, $2)', [key1, key2]);
      lockAcquired = true;
    } catch (error) {
      clientErrored = true;
      client.removeListener('error', onError);
      client.release(true);
      throw error;
    }

    const context: ActiveClientContext = {
      client,
      inTransaction: false,
      heldLocks: new Set([lockToken]),
      isErrored: () => clientErrored,
      markErrored: () => {
        clientErrored = true;
      },
    };
    try {
      return await this.activeClientStorage.run(context, () =>
        callback((sql, params = []) => client.query(sql, params)),
      );
    } finally {
      try {
        if (lockAcquired && !clientErrored) {
          await client.query('SELECT pg_advisory_unlock($1, $2)', [key1, key2]);
        }
      } catch (error: any) {
        clientErrored = true;
        this.logger.warn(
          `Failed to unlock PostgreSQL advisory lock (${key1}, ${key2}): ${
            error?.message || error
          }`,
        );
      } finally {
        client.removeListener('error', onError);
        // Destroy the client on error so a leaked session lock cannot return to the pool.
        client.release(clientErrored);
      }
    }
  }

  async withTransaction<T>(
    callback: (
      query: <R = any>(sql: string, params?: any[]) => Promise<QueryResult<R>>,
    ) => Promise<T>,
  ): Promise<T> {
    const active = this.activeClientStorage.getStore();
    if (active) {
      const client = active.client;
      if (active.inTransaction) {
        return await callback((sql, params = []) => client.query(sql, params));
      }
      await client.query('BEGIN');
      const txContext: ActiveClientContext = { ...active, inTransaction: true };
      try {
        const result = await this.activeClientStorage.run(txContext, () =>
          callback((sql, params = []) => client.query(sql, params)),
        );
        await client.query('COMMIT');
        return result;
      } catch (error) {
        try {
          await client.query('ROLLBACK');
        } catch {
          active.markErrored();
        }
        throw error;
      }
    }

    await this.ensureReady();
    const client = await this.pool.connect();
    let destroyClient = false;
    const context: ActiveClientContext = {
      client,
      inTransaction: true,
      heldLocks: new Set(),
      isErrored: () => destroyClient,
      markErrored: () => {
        destroyClient = true;
      },
    };
    try {
      await client.query('BEGIN');
      const result = await this.activeClientStorage.run(context, () =>
        callback((sql, params = []) => client.query(sql, params)),
      );
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        destroyClient = true;
      }
      throw error;
    } finally {
      client.release(destroyClient);
    }
  }
}
