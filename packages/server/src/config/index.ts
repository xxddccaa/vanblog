import { loadConfig } from 'src/utils/loadConfig';

export interface Config {
  databaseUrl: string;
  databasePoolMax: number;
  databaseIdleTimeoutMillis: number;
  databaseConnectionTimeoutMillis: number;
  databaseStatementTimeout: number;
  redisUrl: string;
  debugSuperToken: string;
  caddyManageHttps: boolean | string;
  staticPath: string;
  codeRunnerPath: string;
  pluginRunnerPath: string;
  cloudflareApiToken: string;
  cloudflareZoneId: string;
  demo: boolean | string;
  log: string;
  logLevel: string;
}

export const DEFAULT_DATABASE_POOL_MAX = 10;
export const DEFAULT_DATABASE_IDLE_TIMEOUT_MILLIS = 30_000;
export const DEFAULT_DATABASE_CONNECTION_TIMEOUT_MILLIS = 10_000;
export const DEFAULT_DATABASE_STATEMENT_TIMEOUT = 30_000;

export const parseBoundedInt = (raw: unknown, fallback: number, min: number): number => {
  if (raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '')) {
    return fallback;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < min) {
    return fallback;
  }
  return Math.trunc(parsed);
};

export const loadDatabaseUrl = () =>
  loadConfig('database.url', 'postgresql://postgres:postgres@postgres:5432/vanblog');

export const loadDatabasePoolMax = () =>
  parseBoundedInt(loadConfig('database.poolMax', DEFAULT_DATABASE_POOL_MAX), DEFAULT_DATABASE_POOL_MAX, 1);

export const loadDatabaseIdleTimeoutMillis = () =>
  parseBoundedInt(
    loadConfig('database.idleTimeoutMillis', DEFAULT_DATABASE_IDLE_TIMEOUT_MILLIS),
    DEFAULT_DATABASE_IDLE_TIMEOUT_MILLIS,
    0,
  );

export const loadDatabaseConnectionTimeoutMillis = () =>
  parseBoundedInt(
    loadConfig('database.connectionTimeoutMillis', DEFAULT_DATABASE_CONNECTION_TIMEOUT_MILLIS),
    DEFAULT_DATABASE_CONNECTION_TIMEOUT_MILLIS,
    0,
  );

export const loadDatabaseStatementTimeout = () =>
  parseBoundedInt(
    loadConfig('database.statementTimeout', DEFAULT_DATABASE_STATEMENT_TIMEOUT),
    DEFAULT_DATABASE_STATEMENT_TIMEOUT,
    0,
  );

export const config: Config = {
  databaseUrl: loadDatabaseUrl(),
  databasePoolMax: loadDatabasePoolMax(),
  databaseIdleTimeoutMillis: loadDatabaseIdleTimeoutMillis(),
  databaseConnectionTimeoutMillis: loadDatabaseConnectionTimeoutMillis(),
  databaseStatementTimeout: loadDatabaseStatementTimeout(),
  redisUrl: loadConfig('redis.url', 'redis://redis:6379'),
  debugSuperToken: loadConfig('debug.superToken', ''),
  caddyManageHttps: loadConfig('caddy.manageHttps', false),
  staticPath: loadConfig('static.path', '/app/static'),
  demo: loadConfig('demo', false),
  cloudflareApiToken: loadConfig('cloudflare.apiToken', ''),
  cloudflareZoneId: loadConfig('cloudflare.zoneId', ''),
  log: loadConfig('log', '/var/log'),
  // 生产日志级别：silent(仅error) | balanced(默认, error+warn+log) | verbose(全开)
  // env: VAN_BLOG_LOG_LEVEL
  logLevel: loadConfig('logLevel', 'balanced'),
  codeRunnerPath: loadConfig('codeRunner.path', '/tmp/vanblog-code-runner'),
  pluginRunnerPath: loadConfig('pluginRunner.path', '/app/pluginRunner'),
};
