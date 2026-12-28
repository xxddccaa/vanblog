import { Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import Redis from 'ioredis';
import { config } from 'src/config';

export const DEFAULT_MEMORY_MAX_ENTRIES = 10_000;
export const DEFAULT_MEMORY_CLEANUP_INTERVAL_MS = 60_000;
export const DEFAULT_REDIS_RECONNECT_BASE_MS = 5_000;
export const DEFAULT_REDIS_RECONNECT_MAX_MS = 60_000;
const REDIS_QUIT_TIMEOUT_MS = 2_000;

interface CacheItem {
  value: any;
  expireTime?: number;
}

@Injectable()
export class CacheProvider implements OnApplicationShutdown {
  private readonly logger = new Logger(CacheProvider.name);
  private readonly memory = new Map<string, CacheItem>();
  private readonly memoryHashes = new Map<string, Map<string, string>>();
  private readonly inFlightLoads = new Map<string, Promise<any>>();
  private invalidationGeneration = 0;
  private memoryMaxEntries = DEFAULT_MEMORY_MAX_ENTRIES;
  private redisReconnectBaseMs = DEFAULT_REDIS_RECONNECT_BASE_MS;
  private redisReconnectMaxMs = DEFAULT_REDIS_RECONNECT_MAX_MS;
  private cleanupTimer: NodeJS.Timeout | null = null;
  private redis: Redis | null = null;
  private redisReady = false;
  // Retained as a manual kill-switch for isolated unit tests; runtime connection
  // errors use exponential backoff cooldown instead of flipping this flag.
  private redisFailed = false;
  private redisFailureCount = 0;
  private redisRetryAfter = 0;
  private redisConnectPromise: Promise<void> | null = null;
  private isShuttingDown = false;

  constructor() {
    this.cleanupTimer = setInterval(() => {
      this.cleanup();
    }, DEFAULT_MEMORY_CLEANUP_INTERVAL_MS);
    this.cleanupTimer.unref?.();
  }

  private isRedisClientClosed(client: Redis): boolean {
    return client.status === 'end' || client.status === 'close';
  }

  private scheduleRedisReconnect(): number {
    this.redisFailureCount += 1;
    const backoffMs = Math.min(
      this.redisReconnectBaseMs * 2 ** (this.redisFailureCount - 1),
      this.redisReconnectMaxMs,
    );
    this.redisRetryAfter = Date.now() + backoffMs;
    return backoffMs;
  }

  private handleRedisDisconnect(client: Redis) {
    if (this.redis !== client || this.isShuttingDown) {
      return;
    }
    // Let the active connect() catch block handle initial connection failures so
    // backoff is not incremented twice.
    if (this.redisConnectPromise) {
      return;
    }
    this.redis = null;
    this.redisReady = false;
    client.disconnect?.();
    this.scheduleRedisReconnect();
  }

  private handleRedisCommandError(client: Redis, operation: string, error: unknown) {
    this.logger.warn(
      `Redis ${operation} failed, falling back to memory cache: ${(error as any)?.message || error}`,
    );
    if (this.redis === client && !this.isShuttingDown) {
      this.redis = null;
      this.redisReady = false;
      client.disconnect?.();
      this.scheduleRedisReconnect();
    }
  }

  private createRedisClient(): Redis {
    // Disable ioredis's internal retry loop so reconnects follow this provider's
    // bounded cooldown window and do not leak timers during fallback.
    const client = new Redis(config.redisUrl, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      retryStrategy: () => null,
    });
    client.on('error', (error) => {
      this.logger.warn(`Redis runtime error: ${error?.message || error}`);
    });
    client.on('ready', () => {
      if (this.redis === client && !this.isRedisClientClosed(client)) {
        this.redisReady = true;
        this.redisFailureCount = 0;
        this.redisRetryAfter = 0;
      }
    });
    client.on('close', () => {
      this.handleRedisDisconnect(client);
    });
    client.on('end', () => {
      this.handleRedisDisconnect(client);
    });
    return client;
  }

  private async getRedis() {
    if (this.isShuttingDown || this.redisFailed || !config.redisUrl) {
      return null;
    }
    if (this.redisReady && this.redis) {
      if (this.isRedisClientClosed(this.redis)) {
        const stale = this.redis;
        this.redis = null;
        this.redisReady = false;
        stale.disconnect?.();
        this.scheduleRedisReconnect();
        return null;
      }
      return this.redis;
    }
    if (this.redisRetryAfter > Date.now()) {
      return null;
    }
    if (!this.redis) {
      this.redis = this.createRedisClient();
    }
    const client = this.redis;
    let connectPromise = this.redisConnectPromise;
    if (!connectPromise) {
      connectPromise = client.connect().then(() => {
        if (this.redis !== client) {
          return;
        }
        // Handle a disconnect that raced between ready and connect() settlement.
        if (this.isRedisClientClosed(client)) {
          this.redis = null;
          this.redisReady = false;
          client.disconnect?.();
          this.scheduleRedisReconnect();
          return;
        }
        this.redisReady = true;
        this.redisFailureCount = 0;
        this.redisRetryAfter = 0;
      });
      this.redisConnectPromise = connectPromise;
    }
    try {
      await connectPromise;
    } catch (error) {
      if (this.redis === client) {
        const backoffMs = this.scheduleRedisReconnect();
        this.redis = null;
        this.redisReady = false;
        client.disconnect?.();
        this.logger.warn(
          `Redis unavailable, falling back to memory cache (retry in ${backoffMs}ms): ${error?.message || error}`,
        );
      }
      return null;
    } finally {
      if (this.redisConnectPromise === connectPromise) {
        this.redisConnectPromise = null;
      }
    }
    if (this.redisReady && this.redis) {
      if (this.isRedisClientClosed(this.redis)) {
        const stale = this.redis;
        this.redis = null;
        this.redisReady = false;
        stale.disconnect?.();
        this.scheduleRedisReconnect();
        return null;
      }
      return this.redis;
    }
    return null;
  }

  private storeInMemory(key: string, value: any, ttlSeconds?: number) {
    if (ttlSeconds !== undefined && (!Number.isFinite(ttlSeconds) || ttlSeconds <= 0)) {
      this.memory.delete(key);
      return;
    }
    const effectiveTtl =
      ttlSeconds !== undefined ? Math.max(1, Math.floor(ttlSeconds)) : undefined;
    if (this.memory.has(key)) {
      this.memory.delete(key);
    } else if (this.memory.size >= this.memoryMaxEntries) {
      this.cleanup();
      while (this.memory.size >= this.memoryMaxEntries) {
        const oldestKey = this.memory.keys().next().value;
        if (oldestKey === undefined) {
          break;
        }
        this.memory.delete(oldestKey);
      }
    }
    this.memory.set(key, {
      value,
      expireTime: effectiveTtl !== undefined ? Date.now() + effectiveTtl * 1000 : undefined,
    });
  }

  private readFromMemory(key: string) {
    const item = this.memory.get(key);
    if (!item) {
      return null;
    }
    if (item.expireTime && Date.now() > item.expireTime) {
      this.memory.delete(key);
      return null;
    }
    // Refresh Map insertion order so eviction drops the least recently used entry.
    this.memory.delete(key);
    this.memory.set(key, item);
    return item.value;
  }

  private async setIfGeneration(
    key: string,
    value: any,
    ttlSeconds: number | undefined,
    expectedGeneration: number,
  ) {
    if (this.invalidationGeneration !== expectedGeneration) {
      return;
    }
    if (ttlSeconds !== undefined && (!Number.isFinite(ttlSeconds) || ttlSeconds <= 0)) {
      this.memory.delete(key);
      const redis = await this.getRedis();
      if (redis && this.invalidationGeneration === expectedGeneration) {
        try {
          await redis.del(key);
        } catch (error) {
          this.handleRedisCommandError(redis, 'del', error);
        }
      }
      return;
    }
    const effectiveTtl =
      ttlSeconds !== undefined ? Math.max(1, Math.floor(ttlSeconds)) : undefined;
    const redis = await this.getRedis();
    if (this.invalidationGeneration !== expectedGeneration) {
      return;
    }
    if (redis) {
      const payload = JSON.stringify(value);
      try {
        if (effectiveTtl !== undefined) {
          await redis.set(key, payload, 'EX', effectiveTtl);
        } else {
          await redis.set(key, payload);
        }
        return;
      } catch (error) {
        this.handleRedisCommandError(redis, 'set', error);
      }
    }
    if (this.invalidationGeneration === expectedGeneration) {
      this.storeInMemory(key, value, effectiveTtl);
    }
  }

  async get(key: string) {
    const redis = await this.getRedis();
    if (redis) {
      let raw: string | null;
      try {
        raw = await redis.get(key);
      } catch (error) {
        this.handleRedisCommandError(redis, 'get', error);
        return this.readFromMemory(key);
      }
      if (!raw) {
        return null;
      }
      try {
        return JSON.parse(raw);
      } catch (error) {
        if (error instanceof SyntaxError) {
          this.logger.warn(
            `Corrupt JSON cached in Redis for key "${key}", evicting entry: ${error.message}`,
          );
          try {
            await redis.del(key);
          } catch (delError) {
            this.logger.warn(
              `Failed to evict corrupt Redis cache key "${key}": ${(delError as any)?.message || delError}`,
            );
          }
          return null;
        }
        throw error;
      }
    }
    return this.readFromMemory(key);
  }

  async set(key: string, value: any, ttlSeconds?: number) {
    if (ttlSeconds !== undefined && (!Number.isFinite(ttlSeconds) || ttlSeconds <= 0)) {
      await this.del(key);
      return;
    }
    const effectiveTtl =
      ttlSeconds !== undefined ? Math.max(1, Math.floor(ttlSeconds)) : undefined;
    const redis = await this.getRedis();
    if (redis) {
      const payload = JSON.stringify(value);
      try {
        if (effectiveTtl !== undefined) {
          await redis.set(key, payload, 'EX', effectiveTtl);
          return;
        }
        await redis.set(key, payload);
        return;
      } catch (error) {
        this.handleRedisCommandError(redis, 'set', error);
      }
    }
    this.storeInMemory(key, value, effectiveTtl);
  }

  async setIfAbsent(
    key: string,
    value: any,
    ttlSeconds?: number,
    options?: { failClosedOnError?: boolean },
  ): Promise<boolean> {
    if (ttlSeconds !== undefined && (!Number.isFinite(ttlSeconds) || ttlSeconds <= 0)) {
      return false;
    }
    const effectiveTtl =
      ttlSeconds !== undefined ? Math.max(1, Math.floor(ttlSeconds)) : undefined;
    const redis = await this.getRedis();
    if (redis) {
      const payload = JSON.stringify(value);
      try {
        const result =
          effectiveTtl !== undefined
            ? await redis.set(key, payload, 'EX', effectiveTtl, 'NX')
            : await redis.set(key, payload, 'NX');
        return result === 'OK';
      } catch (error) {
        this.handleRedisCommandError(redis, 'setIfAbsent', error);
        if (options?.failClosedOnError) {
          throw error;
        }
      }
    } else if (options?.failClosedOnError && Boolean(config.redisUrl) && !this.redisFailed) {
      throw new Error(`Redis lock backend unavailable for key "${key}"`);
    }
    if (this.readFromMemory(key) !== null) return false;
    this.storeInMemory(key, value, effectiveTtl);
    return true;
  }

  async incrementWithTtl(key: string, ttlSeconds: number) {
    const effectiveTtl =
      Number.isFinite(ttlSeconds) && ttlSeconds > 0 ? Math.max(1, Math.floor(ttlSeconds)) : 1;
    const redis = await this.getRedis();
    if (redis) {
      try {
        return Number(
          await redis.eval(
            `
              local current = redis.call('INCR', KEYS[1])
              if current == 1 then
                redis.call('EXPIRE', KEYS[1], ARGV[1])
              end
              return current
            `,
            1,
            key,
            String(effectiveTtl),
          ),
        );
      } catch (error) {
        this.handleRedisCommandError(redis, 'incrementWithTtl', error);
      }
    }

    // Preserve the existing expireTime on unexpired entries so fallback stays fixed-window.
    const existing = this.memory.get(key);
    const now = Date.now();
    if (existing !== undefined && (!existing.expireTime || now <= existing.expireTime)) {
      const current = Number(existing.value || 0) + 1;
      this.memory.delete(key);
      this.memory.set(key, {
        value: current,
        expireTime: existing.expireTime ?? now + effectiveTtl * 1000,
      });
      return current;
    }
    this.storeInMemory(key, 1, effectiveTtl);
    return 1;
  }

  async delIfValue(key: string, expectedValue: any) {
    const redis = await this.getRedis();
    let deleted = false;
    let fellBack = false;
    if (redis) {
      const serializedExpected = JSON.stringify(expectedValue);
      try {
        const result = await redis.eval(
          'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end',
          1,
          key,
          serializedExpected,
        );
        deleted = Number(result) > 0;
      } catch (error) {
        this.handleRedisCommandError(redis, 'delIfValue', error);
        fellBack = true;
      }
    } else {
      fellBack = true;
    }
    if (fellBack && this.readFromMemory(key) === expectedValue) {
      deleted = true;
    }
    if (deleted) {
      this.invalidationGeneration += 1;
      this.memory.delete(key);
      this.inFlightLoads.delete(key);
    }
    return deleted;
  }

  async renewIfValue(key: string, expectedValue: any, ttlSeconds: number): Promise<boolean> {
    const serializedExpected = JSON.stringify(expectedValue);
    const redis = await this.getRedis();
    if (!Number.isFinite(ttlSeconds) || ttlSeconds <= 0) {
      if (redis) {
        try {
          await redis.eval(
            'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end',
            1,
            key,
            serializedExpected,
          );
          return false;
        } catch (error) {
          this.handleRedisCommandError(redis, 'renewIfValue', error);
        }
      }
      const item = this.memory.get(key);
      if (item) {
        const isExpired = Boolean(item.expireTime && Date.now() > item.expireTime);
        if (isExpired || JSON.stringify(item.value) === serializedExpected) {
          this.memory.delete(key);
        }
      }
      return false;
    }
    const effectiveTtl = Math.max(1, Math.floor(ttlSeconds));
    if (redis) {
      try {
        const result = await redis.eval(
          'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("expire", KEYS[1], ARGV[2]) else return 0 end',
          1,
          key,
          serializedExpected,
          String(effectiveTtl),
        );
        return Number(result) > 0;
      } catch (error) {
        this.handleRedisCommandError(redis, 'renewIfValue', error);
      }
    }
    const item = this.memory.get(key);
    if (!item) {
      return false;
    }
    if (item.expireTime && Date.now() > item.expireTime) {
      this.memory.delete(key);
      return false;
    }
    if (JSON.stringify(item.value) !== serializedExpected) {
      return false;
    }
    this.memory.delete(key);
    this.memory.set(key, {
      value: item.value,
      expireTime: Date.now() + effectiveTtl * 1000,
    });
    return true;
  }

  async getOrSet<T>(
    key: string,
    ttlSeconds: number | undefined,
    loader: () => Promise<T>,
  ): Promise<T> {
    const cached = await this.get(key);
    if (cached !== null && cached !== undefined) {
      return cached as T;
    }
    const existing = this.inFlightLoads.get(key);
    if (existing) {
      return (await existing) as T;
    }
    const startGeneration = this.invalidationGeneration;
    let loadPromise!: Promise<T>;
    loadPromise = (async () => {
      const value = await loader();
      // Skip write-back if an invalidation ran while loading or waiting for Redis.
      if (
        value !== null &&
        value !== undefined &&
        this.invalidationGeneration === startGeneration &&
        this.inFlightLoads.get(key) === loadPromise
      ) {
        await this.setIfGeneration(key, value, ttlSeconds, startGeneration);
      }
      return value;
    })();
    this.inFlightLoads.set(key, loadPromise);
    try {
      return await loadPromise;
    } finally {
      if (this.inFlightLoads.get(key) === loadPromise) {
        this.inFlightLoads.delete(key);
      }
    }
  }

  async del(key: string) {
    this.invalidationGeneration += 1;
    this.memory.delete(key);
    this.memoryHashes.delete(key);
    this.inFlightLoads.delete(key);
    const redis = await this.getRedis();
    if (redis) {
      try {
        await redis.del(key);
      } catch (error) {
        this.handleRedisCommandError(redis, 'del', error);
      }
    }
  }

  async delPattern(pattern: string) {
    this.invalidationGeneration += 1;
    const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
    const regex = new RegExp(`^${escaped}$`);
    for (const key of this.memory.keys()) {
      if (regex.test(key)) {
        this.memory.delete(key);
      }
    }
    for (const key of this.memoryHashes.keys()) {
      if (regex.test(key)) {
        this.memoryHashes.delete(key);
      }
    }
    for (const key of this.inFlightLoads.keys()) {
      if (regex.test(key)) {
        this.inFlightLoads.delete(key);
      }
    }

    const redis = await this.getRedis();
    if (!redis) {
      return;
    }

    try {
      let cursor = '0';
      do {
        const [nextCursor, keys] = await redis.scan(cursor, 'MATCH', pattern, 'COUNT', 100);
        cursor = nextCursor;
        if (keys.length) {
          await redis.del(...keys);
        }
      } while (cursor !== '0');
    } catch (error) {
      this.handleRedisCommandError(redis, 'delPattern', error);
    }
  }

  private getOrCreateMemoryHash(key: string): Map<string, string> {
    let hash = this.memoryHashes.get(key);
    if (hash) {
      // Refresh insertion order so LRU eviction drops the oldest idle hash.
      this.memoryHashes.delete(key);
      this.memoryHashes.set(key, hash);
      return hash;
    }
    if (this.memoryHashes.size >= this.memoryMaxEntries) {
      this.cleanup();
      while (this.memoryHashes.size >= this.memoryMaxEntries) {
        const oldestKey = this.memoryHashes.keys().next().value;
        if (oldestKey === undefined) {
          break;
        }
        this.memoryHashes.delete(oldestKey);
      }
    }
    hash = new Map<string, string>();
    this.memoryHashes.set(key, hash);
    return hash;
  }

  async hincrby(key: string, field: string, increment: number): Promise<number> {
    const delta = Math.trunc(increment);
    const redis = await this.getRedis();
    if (redis) {
      return Number(await redis.hincrby(key, field, delta));
    }
    const hash = this.getOrCreateMemoryHash(key);
    const current = Number(hash.get(field) || 0);
    const next = current + delta;
    hash.set(field, String(next));
    return next;
  }

  async hset(key: string, values: Record<string, string | number>): Promise<void> {
    const entries = Object.entries(values || {});
    if (!entries.length) {
      return;
    }
    const redis = await this.getRedis();
    if (redis) {
      await redis.hset(
        key,
        ...entries.flatMap(([field, value]) => [field, String(value)]),
      );
      return;
    }
    const hash = this.getOrCreateMemoryHash(key);
    for (const [field, value] of entries) {
      hash.set(field, String(value));
    }
  }

  async hget(key: string, field: string): Promise<string | null> {
    const redis = await this.getRedis();
    if (redis) {
      return await redis.hget(key, field);
    }
    const hash = this.memoryHashes.get(key);
    return hash ? (hash.get(field) ?? null) : null;
  }

  async hmget(key: string, fields: string[]): Promise<Array<string | null>> {
    if (!fields.length) {
      return [];
    }
    const redis = await this.getRedis();
    if (redis) {
      return await redis.hmget(key, ...fields);
    }
    const hash = this.memoryHashes.get(key);
    return fields.map((field) => (hash ? (hash.get(field) ?? null) : null));
  }

  async hdel(key: string, ...fields: string[]): Promise<number> {
    if (!fields.length) {
      return 0;
    }
    const hash = this.memoryHashes.get(key);
    let deleted = 0;
    if (hash) {
      for (const field of fields) {
        if (hash.delete(field)) {
          deleted += 1;
        }
      }
      if (hash.size === 0) {
        this.memoryHashes.delete(key);
      }
    }
    const redis = await this.getRedis();
    if (redis) {
      return Number(await redis.hdel(key, ...fields));
    }
    return deleted;
  }

  async hgetall(key: string): Promise<Record<string, string>> {
    const redis = await this.getRedis();
    if (redis) {
      return (await redis.hgetall(key)) || {};
    }
    const hash = this.memoryHashes.get(key);
    if (!hash) {
      return {};
    }
    return Object.fromEntries(hash.entries());
  }

  private flatArrayToRecord(flat: unknown): Record<string, string> {
    const result: Record<string, string> = {};
    if (Array.isArray(flat)) {
      for (let index = 0; index + 1 < flat.length; index += 2) {
        result[String(flat[index])] = String(flat[index + 1]);
      }
      return result;
    }
    if (flat && typeof flat === 'object') {
      for (const [k, v] of Object.entries(flat as Record<string, unknown>)) {
        result[String(k)] = String(v ?? '');
      }
    }
    return result;
  }

  /**
   * Executes multiple hash HINCRBY / HSET mutations in one Redis MULTI/EXEC batch
   * so related buffer hashes stay aligned without extra round trips.
   */
  async applyHashBatch(
    operations: Array<
      | { type: 'hincrby'; key: string; field: string; increment: number }
      | { type: 'hset'; key: string; field: string; value: string | number }
    >,
  ): Promise<Array<number | string>> {
    if (!operations.length) {
      return [];
    }
    const redis = await this.getRedis();
    if (redis) {
      const tx = redis.multi();
      for (const op of operations) {
        if (op.type === 'hincrby') {
          tx.hincrby(op.key, op.field, Math.trunc(op.increment));
        } else {
          tx.hset(op.key, op.field, String(op.value));
        }
      }
      const replies = await tx.exec();
      if (!replies) {
        throw new Error('Redis MULTI transaction returned null');
      }
      return replies.map(([err, value]) => {
        if (err) {
          throw err;
        }
        return value as number | string;
      });
    }

    const results: Array<number | string> = [];
    for (const op of operations) {
      const hash = this.getOrCreateMemoryHash(op.key);
      if (op.type === 'hincrby') {
        const next = Number(hash.get(op.field) || 0) + Math.trunc(op.increment);
        hash.set(op.field, String(next));
        results.push(next);
      } else {
        const serialized = String(op.value);
        hash.set(op.field, serialized);
        results.push(serialized);
      }
    }
    return results;
  }

  /**
   * Atomically reads all fields from one or more Redis hashes and deletes them in
   * a single Lua call so companion hashes cannot skew during a flush.
   */
  async hpopMany(keys: string[]): Promise<Record<string, string>[]> {
    if (!keys.length) {
      return [];
    }
    const redis = await this.getRedis();
    const snapshots: Record<string, string>[] = keys.map(() => ({}));
    if (redis) {
      try {
        const raw = (await redis.eval(
          `
            local out = {}
            for i = 1, #KEYS do
              local data = redis.call('HGETALL', KEYS[i])
              if #data > 0 then
                redis.call('DEL', KEYS[i])
              end
              out[i] = data
            end
            return out
          `,
          keys.length,
          ...keys,
        )) as unknown[] | null;
        if (Array.isArray(raw)) {
          for (let idx = 0; idx < keys.length; idx += 1) {
            snapshots[idx] = this.flatArrayToRecord(raw[idx]);
          }
        }
      } catch (error) {
        this.handleRedisCommandError(redis, 'hpopMany', error);
      }
    }
    for (let idx = 0; idx < keys.length; idx += 1) {
      const hash = this.memoryHashes.get(keys[idx]);
      if (hash && hash.size > 0) {
        for (const [k, v] of hash.entries()) {
          snapshots[idx][k] = v;
        }
        this.memoryHashes.delete(keys[idx]);
      }
    }
    return snapshots;
  }

  /**
   * Atomically reads all fields from a Redis hash and deletes the key in one Lua
   * script so concurrent HINCRBY operations start cleanly in a fresh hash.
   */
  async hpopAll(key: string): Promise<Record<string, string>> {
    const [snapshot] = await this.hpopMany([key]);
    return snapshot || {};
  }

  /**
   * Atomically runs a Lua toggle mutation on a hash-stored per-actor flag and total
   * counter so high-concurrency like toggles stay consistent without direct DB writes.
   */
  async toggleCommentLikeState(
    likedKey: string,
    countKey: string,
    actorField: string,
    commentField: string,
    currentlyLikedInDb: boolean,
    nowIso: string,
  ): Promise<{ liked: boolean; countDelta: number }> {
    const redis = await this.getRedis();
    if (redis) {
      const res = (await redis.eval(
        `
          local existing = redis.call('HGET', KEYS[1], ARGV[1])
          local currentLiked = ARGV[3] == '1'
          if existing and string.len(existing) > 0 then
            local flag = string.sub(existing, 1, 1)
            currentLiked = (flag == '1')
          end
          local nextLiked = not currentLiked
          local delta = nextLiked and 1 or -1
          redis.call('HSET', KEYS[1], ARGV[1], (nextLiked and '1|' or '0|') .. ARGV[4])
          local totalDelta = tonumber(redis.call('HINCRBY', KEYS[2], ARGV[2], delta))
          return { nextLiked and 1 or 0, totalDelta }
        `,
        2,
        likedKey,
        countKey,
        actorField,
        commentField,
        currentlyLikedInDb ? '1' : '0',
        nowIso,
      )) as [number, number];
      return {
        liked: Number(res?.[0]) === 1,
        countDelta: Number(res?.[1] || 0),
      };
    }

    const likedHash = this.getOrCreateMemoryHash(likedKey);
    const countHash = this.getOrCreateMemoryHash(countKey);
    const existing = likedHash.get(actorField);
    let currentLiked = currentlyLikedInDb;
    if (existing && existing.length > 0) {
      currentLiked = existing.startsWith('1');
    }
    const nextLiked = !currentLiked;
    const step = nextLiked ? 1 : -1;
    likedHash.set(actorField, `${nextLiked ? '1' : '0'}|${nowIso}`);
    const nextDelta = Number(countHash.get(commentField) || 0) + step;
    countHash.set(commentField, String(nextDelta));
    return {
      liked: nextLiked,
      countDelta: nextDelta,
    };
  }

  cleanup() {
    const now = Date.now();
    for (const [key, item] of this.memory.entries()) {
      if (item.expireTime && now > item.expireTime) {
        this.memory.delete(key);
      }
    }
    for (const [key, hash] of this.memoryHashes.entries()) {
      if (hash.size === 0) {
        this.memoryHashes.delete(key);
      }
    }
    while (this.memoryHashes.size > this.memoryMaxEntries) {
      const oldestKey = this.memoryHashes.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      this.memoryHashes.delete(oldestKey);
    }
  }

  async ping(): Promise<boolean> {
    const redis = await this.getRedis();
    if (!redis) {
      return false;
    }
    try {
      const reply = await redis.ping();
      return reply === 'PONG';
    } catch (error) {
      // Do not tear down the shared client on one transient health probe failure.
      this.logger.warn(`Redis health check failed: ${error?.message || error}`);
      return false;
    }
  }

  async getStats() {
    this.cleanup();
    const usingMemory =
      this.redisFailed || !config.redisUrl || (!this.redisReady && this.redisRetryAfter > Date.now());
    return {
      total: this.memory.size,
      active: this.memory.size,
      expired: 0,
      backend: usingMemory ? 'memory' : 'redis',
    };
  }

  async clear() {
    this.invalidationGeneration += 1;
    this.memory.clear();
    this.memoryHashes.clear();
    this.inFlightLoads.clear();
    const redis = await this.getRedis();
    if (redis) {
      await redis.flushdb();
    }
  }

  async onApplicationShutdown() {
    this.isShuttingDown = true;
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
    const client = this.redis;
    this.redis = null;
    this.redisReady = false;
    this.redisConnectPromise = null;
    if (!client) {
      return;
    }
    try {
      if (typeof client.quit === 'function' && client.status !== 'end' && client.status !== 'wait') {
        let quitTimer: NodeJS.Timeout | undefined;
        try {
          await Promise.race([
            client.quit(),
            new Promise<void>((_, reject) => {
              quitTimer = setTimeout(
                () => reject(new Error('Redis quit timed out')),
                REDIS_QUIT_TIMEOUT_MS,
              );
              quitTimer.unref?.();
            }),
          ]);
        } finally {
          if (quitTimer) {
            clearTimeout(quitTimer);
          }
        }
      } else {
        client.disconnect?.();
      }
    } catch (error) {
      this.logger.warn(
        `Failed to close Redis gracefully, forcing disconnect: ${error?.message || error}`,
      );
      client.disconnect?.();
    }
  }
}
