#!/usr/bin/env node

const readline = require('node:readline');
const { Client } = require('pg');

const DEFAULT_DATABASE_URL = 'postgresql://postgres:postgres@postgres:5432/vanblog';
const DEFAULT_CONNECT_TIMEOUT_MS = 5000;
const RESET_HTTPS_SQL = `DELETE FROM vanblog_settings WHERE setting_type = 'https'`;
const REDACTED = '***';

const USAGE_TEXT = [
  'Usage: vanblog-reset-https [options]',
  '',
  'Options:',
  '  --url <postgres-url>   PostgreSQL connection URL (overrides VAN_BLOG_DATABASE_URL;',
  '                         avoid passing passwords via --url on shared hosts as argv is visible)',
  '  --non-interactive      Run without prompting; falls back to the built-in default URL',
  '  -h, --help             Show this help message',
  '',
  'Environment:',
  '  VAN_BLOG_DATABASE_URL  PostgreSQL connection URL used when --url is not provided',
].join('\n');

const isSensitiveParamKey = (key) => {
  const normalized = String(key).toLowerCase();
  return normalized === 'password' || normalized === 'pgpassword';
};

const safeDecodeURIComponent = (value) => {
  try {
    return decodeURIComponent(value);
  } catch (err) {
    // Keep the original token when percent-encoding is malformed so redaction still matches it.
    return value;
  }
};

const redactQueryPasswordParams = (text) =>
  text.replace(/([?&](?:password|pgpassword)=)[^&#\s'"]*/gi, `$1${REDACTED}`);

const redactKeyValuePasswords = (text) =>
  text.replace(
    /(\b(?:password|pgpassword)\s*=\s*)('(?:\\.|[^'])*'|"(?:\\.|[^"])*"|[^\s,;]+)/gi,
    `$1${REDACTED}`,
  );

const redactConnectionStringFallback = (connectionString) => {
  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)(.*)$/s.exec(connectionString);
  if (!schemeMatch) {
    return redactKeyValuePasswords(redactQueryPasswordParams(connectionString));
  }

  const [, scheme, rest] = schemeMatch;
  const authorityMatch = /^([^/?#]*)(.*)$/s.exec(rest);
  const authority = authorityMatch ? authorityMatch[1] : rest;
  const tail = authorityMatch ? authorityMatch[2] : '';

  const atInAuthority = authority.lastIndexOf('@');
  if (atInAuthority !== -1) {
    const userInfo = authority.slice(0, atInAuthority);
    const hostPart = authority.slice(atInAuthority + 1);
    const colonIdx = userInfo.indexOf(':');
    if (colonIdx !== -1 && colonIdx < userInfo.length - 1) {
      const user = userInfo.slice(0, colonIdx);
      return `${scheme}${user}:${REDACTED}@${hostPart}${redactQueryPasswordParams(tail)}`;
    }
    return `${scheme}${authority}${redactQueryPasswordParams(tail)}`;
  }

  // Handle unencoded '/', '?', or '#' inside passwords before the host '@' delimiter.
  const colonInAuthority = authority.indexOf(':');
  const atInRest = rest.lastIndexOf('@');
  if (colonInAuthority !== -1 && atInRest > colonInAuthority) {
    const user = rest.slice(0, colonInAuthority);
    const afterAt = rest.slice(atInRest + 1);
    return `${scheme}${user}:${REDACTED}@${redactQueryPasswordParams(afterAt)}`;
  }

  return `${scheme}${authority}${redactQueryPasswordParams(tail)}`;
};

const redactConnectionString = (connectionString) => {
  if (typeof connectionString !== 'string' || !connectionString) {
    return '';
  }

  try {
    const parsed = new URL(connectionString);
    if (parsed.password) {
      parsed.password = REDACTED;
    }

    const keysToRedact = [];
    for (const key of parsed.searchParams.keys()) {
      if (isSensitiveParamKey(key)) {
        keysToRedact.push(key);
      }
    }
    for (const key of new Set(keysToRedact)) {
      parsed.searchParams.set(key, REDACTED);
    }

    return parsed.toString();
  } catch (err) {
    // Fall back to string-level redaction so invalid URLs with special password chars never leak.
    return redactConnectionStringFallback(connectionString);
  }
};

const extractSecrets = (connectionString) => {
  if (typeof connectionString !== 'string' || !connectionString) {
    return [];
  }

  const secrets = new Set();
  const addSecret = (value) => {
    if (typeof value === 'string' && value.length > 0) {
      secrets.add(value);
      const decoded = safeDecodeURIComponent(value);
      if (decoded.length > 0) {
        secrets.add(decoded);
      }
    }
  };

  try {
    const parsed = new URL(connectionString);
    addSecret(parsed.password);
    for (const [key, value] of parsed.searchParams.entries()) {
      if (isSensitiveParamKey(key)) {
        addSecret(value);
      }
    }
  } catch (err) {
    const schemeMatch = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/(.*)$/s.exec(connectionString);
    if (schemeMatch) {
      const rest = schemeMatch[1];
      const authorityMatch = /^([^/?#]*)(.*)$/s.exec(rest);
      const authority = authorityMatch ? authorityMatch[1] : rest;
      const atInAuthority = authority.lastIndexOf('@');

      if (atInAuthority !== -1) {
        const userInfo = authority.slice(0, atInAuthority);
        const colonIdx = userInfo.indexOf(':');
        if (colonIdx !== -1) {
          addSecret(userInfo.slice(colonIdx + 1));
        }
      } else {
        const colonInAuthority = authority.indexOf(':');
        const atInRest = rest.lastIndexOf('@');
        if (colonInAuthority !== -1 && atInRest > colonInAuthority) {
          addSecret(rest.slice(colonInAuthority + 1, atInRest));
        }
      }
    }

    const queryMatches = connectionString.matchAll(/[?&](?:password|pgpassword)=([^&#]*)/gi);
    for (const match of queryMatches) {
      addSecret(match[1]);
    }
  }

  // Sort longest-first so shorter forms do not partially mask longer encoded tokens.
  return Array.from(secrets).sort((a, b) => b.length - a.length);
};

const redactText = (text, connectionString = '') => {
  let output = String(text);

  if (typeof connectionString === 'string' && connectionString.length > 0) {
    const safeUrl = redactConnectionString(connectionString);
    output = output.split(connectionString).join(safeUrl);
  }

  output = output.replace(/[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^\s'"]+/g, (matchedUrl) =>
    redactConnectionString(matchedUrl),
  );
  output = redactQueryPasswordParams(output);
  output = redactKeyValuePasswords(output);

  for (const secret of extractSecrets(connectionString)) {
    output = output.split(secret).join(REDACTED);
  }

  return output;
};

const formatError = (err, connectionString = '') => {
  if (err == null) {
    return 'Unknown error';
  }

  if (typeof err === 'string') {
    return redactText(err, connectionString);
  }

  let message = '';
  if (typeof err.message === 'string' && err.message.trim().length > 0) {
    message = err.message.trim();
  } else if (Array.isArray(err.errors) && err.errors.length > 0) {
    message = err.errors
      .map((item) => (item && item.message ? item.message : String(item)))
      .filter(Boolean)
      .join('; ');
  } else if (typeof err.name === 'string' && err.name.length > 0) {
    message = err.name;
  } else {
    message = String(err);
  }

  if (err.code != null && String(err.code).length > 0) {
    const codeText = String(err.code);
    if (!message.includes(codeText)) {
      message = `[${codeText}] ${message}`;
    }
  }

  return redactText(message, connectionString);
};

const isPostgresUrl = (value) =>
  typeof value === 'string' &&
  (value.startsWith('postgres://') || value.startsWith('postgresql://'));

const parseArgs = (argv = process.argv.slice(2), env = process.env) => {
  let flagUrl;
  let nonInteractive = false;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];

    if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg === '--non-interactive' || arg === '--yes' || arg === '-y') {
      nonInteractive = true;
    } else if (arg === '--url') {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('-') || next.trim().length === 0) {
        return {
          url: undefined,
          urlSource: null,
          nonInteractive,
          help: false,
          error: 'Missing value for --url',
        };
      }
      flagUrl = next.trim();
      i += 1;
    } else if (arg.startsWith('--url=')) {
      const value = arg.slice('--url='.length).trim();
      if (value.length === 0) {
        return {
          url: undefined,
          urlSource: null,
          nonInteractive,
          help: false,
          error: 'Missing value for --url',
        };
      }
      flagUrl = value;
    } else {
      return {
        url: undefined,
        urlSource: null,
        nonInteractive,
        help: false,
        error: `Unknown argument: ${redactText(arg)}`,
      };
    }
  }

  const envUrl =
    typeof env.VAN_BLOG_DATABASE_URL === 'string' ? env.VAN_BLOG_DATABASE_URL.trim() : '';

  if (flagUrl) {
    return {
      url: flagUrl,
      urlSource: 'flag',
      nonInteractive,
      help,
      error: null,
    };
  }

  if (envUrl) {
    return {
      url: envUrl,
      urlSource: 'env',
      nonInteractive,
      help,
      error: null,
    };
  }

  return {
    url: undefined,
    urlSource: null,
    nonInteractive,
    help,
    error: null,
  };
};

const writeLine = (stream, message) => {
  stream.write(`${message}\n`);
};

const readString = (prompt, input = process.stdin, output = process.stdout) => {
  output.write(prompt);
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input,
      crlfDelay: Infinity,
    });
    let resolved = false;

    const finish = (value) => {
      if (resolved) {
        return;
      }
      resolved = true;
      rl.close();
      resolve(value);
    };

    rl.once('line', (line) => {
      finish(line.trim());
    });

    // Resolve cleanly when stdin reaches EOF (e.g. redirected from /dev/null).
    rl.once('close', () => {
      finish('');
    });
  });
};

const destroyPendingStream = (client) => {
  const stream = client && client.connection && client.connection.stream;
  if (stream && typeof stream.destroy === 'function' && !stream.destroyed) {
    stream.destroy();
  }
};

const tryConnectDB = (client, timeoutMs = DEFAULT_CONNECT_TIMEOUT_MS) => {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) {
        return;
      }
      settled = true;
      destroyPendingStream(client);
      reject(new Error('连接数据库超时'));
    }, timeoutMs);

    client
      .connect()
      .then(() => {
        clearTimeout(timer);
        if (settled) {
          destroyPendingStream(client);
          return;
        }
        settled = true;
        resolve(undefined);
      })
      .catch((err) => {
        clearTimeout(timer);
        if (settled) {
          return;
        }
        settled = true;
        reject(err);
      });
  });
};

const resetHttps = async (client) => {
  const result = await client.query(RESET_HTTPS_SQL);
  return result && typeof result.rowCount === 'number' ? result.rowCount : 0;
};

const closeClientSafely = async (client, connected, connectionString, stderr) => {
  if (!client) {
    return;
  }

  if (!connected) {
    destroyPendingStream(client);
    return;
  }

  if (typeof client.end !== 'function') {
    return;
  }

  try {
    await client.end();
  } catch (err) {
    writeLine(stderr, `Failed to close database connection: ${formatError(err, connectionString)}`);
  }
};

const run = async ({
  argv = process.argv.slice(2),
  env = process.env,
  stdin = process.stdin,
  stdout = process.stdout,
  stderr = process.stderr,
  createClient = (connectionString) => new Client({ connectionString }),
  connectTimeoutMs = DEFAULT_CONNECT_TIMEOUT_MS,
  promptReader = readString,
} = {}) => {
  const parsed = parseArgs(argv, env);
  if (parsed.error) {
    writeLine(stderr, parsed.error);
    writeLine(stderr, USAGE_TEXT);
    return 1;
  }

  if (parsed.help) {
    writeLine(stdout, USAGE_TEXT);
    return 0;
  }

  let connectionString;
  if (parsed.url) {
    connectionString = parsed.url;
  } else if (parsed.nonInteractive) {
    connectionString = DEFAULT_DATABASE_URL;
  } else {
    const urlFromUser = await promptReader(
      '输入 PostgreSQL 连接 URL（默认回车使用内置值）:    \n  ',
      stdin,
      stdout,
    );
    connectionString = urlFromUser || DEFAULT_DATABASE_URL;
  }

  if (!isPostgresUrl(connectionString)) {
    writeLine(stderr, '当前 resetHttps 只支持 PostgreSQL 连接串');
    return 1;
  }

  writeLine(stdout, `使用的 PostgreSQL 连接 URL: ${redactConnectionString(connectionString)}`);
  writeLine(stdout, '尝试连接数据库...');

  let client;
  try {
    client = createClient(connectionString);
  } catch (err) {
    writeLine(stderr, `连接数据库失败：${formatError(err, connectionString)}`);
    return 1;
  }

  let connected = false;
  try {
    try {
      await tryConnectDB(client, connectTimeoutMs);
      connected = true;
      writeLine(stdout, '连接数据库成功');
    } catch (err) {
      writeLine(stderr, `连接数据库失败：${formatError(err, connectionString)}`);
      return 1;
    }

    try {
      const deletedCount = await resetHttps(client);
      writeLine(stdout, `删除 HTTPS 设置成功，删除的条目数：${deletedCount}`);
      writeLine(stdout, '重启 vanblog 后生效');
      return 0;
    } catch (err) {
      writeLine(stderr, `重置 HTTPS 出错：${formatError(err, connectionString)}`);
      return 1;
    }
  } finally {
    await closeClientSafely(client, connected, connectionString, stderr);
  }
};

if (require.main === module) {
  run()
    .then((exitCode) => {
      process.exitCode = exitCode;
    })
    .catch((err) => {
      console.error('Unexpected error:', formatError(err));
      process.exitCode = 1;
    });
}

module.exports = {
  DEFAULT_DATABASE_URL,
  DEFAULT_CONNECT_TIMEOUT_MS,
  RESET_HTTPS_SQL,
  USAGE_TEXT,
  redactConnectionString,
  redactText,
  formatError,
  isPostgresUrl,
  parseArgs,
  readString,
  tryConnectDB,
  resetHttps,
  run,
};
