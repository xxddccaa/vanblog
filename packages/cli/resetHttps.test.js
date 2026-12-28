const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { PassThrough } = require('node:stream');

const {
  DEFAULT_DATABASE_URL,
  RESET_HTTPS_SQL,
  redactConnectionString,
  redactText,
  formatError,
  parseArgs,
  tryConnectDB,
  resetHttps,
  run,
} = require('./resetHttps');

const createCaptureStream = () => {
  let content = '';
  return {
    write(chunk) {
      content += String(chunk);
      return true;
    },
    get text() {
      return content;
    },
  };
};

test('redactConnectionString masks userinfo passwords across postgres schemes', () => {
  assert.equal(
    redactConnectionString('postgresql://alice:SuperSecret123!@db.internal:5432/vanblog'),
    'postgresql://alice:***@db.internal:5432/vanblog',
  );
  assert.equal(
    redactConnectionString('postgres://bob:p%40ss%3Aword@127.0.0.1:5432/vanblog?sslmode=require'),
    'postgres://bob:***@127.0.0.1:5432/vanblog?sslmode=require',
  );
  assert.equal(
    redactConnectionString('postgresql://postgres:postgres@postgres:5432/vanblog'),
    'postgresql://postgres:***@postgres:5432/vanblog',
  );
});

test('redactConnectionString preserves URLs without passwords and masks query password params', () => {
  assert.equal(
    redactConnectionString('postgresql://alice@db.internal:5432/vanblog'),
    'postgresql://alice@db.internal:5432/vanblog',
  );
  assert.equal(
    redactConnectionString('postgresql://db.internal:5432/vanblog'),
    'postgresql://db.internal:5432/vanblog',
  );
  assert.equal(
    redactConnectionString(
      'postgresql://alice@db.internal:5432/vanblog?password=QuerySecret99&sslmode=require',
    ),
    'postgresql://alice@db.internal:5432/vanblog?password=***&sslmode=require',
  );
  assert.equal(
    redactConnectionString('postgresql://alice@db.internal:5432/vanblog?PASSWORD=UpperSecret'),
    'postgresql://alice@db.internal:5432/vanblog?PASSWORD=***',
  );
});

test('redactConnectionString safely masks malformed URLs with special characters in password', () => {
  const withAtAndColon = 'postgresql://alice:p@ss:w0rd@db.internal:5432/vanblog';
  const redactedAtAndColon = redactConnectionString(withAtAndColon);
  assert.equal(redactedAtAndColon, 'postgresql://alice:***@db.internal:5432/vanblog');
  assert.ok(!redactedAtAndColon.includes('p@ss:w0rd'));

  const withSlashAndHash = 'postgresql://alice:p/ss#1@db.internal:5432/vanblog?password=extra';
  const redactedSlashAndHash = redactConnectionString(withSlashAndHash);
  assert.equal(
    redactedSlashAndHash,
    'postgresql://alice:***@db.internal:5432/vanblog?password=***',
  );
  assert.ok(!redactedSlashAndHash.includes('p/ss#1'));
  assert.ok(!redactedSlashAndHash.includes('extra'));
});

test('formatError and redactText strip raw passwords, encoded passwords, and embedded URLs', () => {
  const url = 'postgresql://alice:p%40ss%2Fsecret@db.internal:5432/vanblog?password=qSecret';
  const err = new Error(
    `Auth failed with p@ss/secret and p%40ss%2Fsecret for ${url} (password=qSecret)`,
  );
  err.code = '28P01';
  err.config = { password: 'should-never-be-dumped' };

  const safe = formatError(err, url);
  assert.ok(safe.includes('[28P01]'));
  assert.ok(!safe.includes('p@ss/secret'));
  assert.ok(!safe.includes('p%40ss%2Fsecret'));
  assert.ok(!safe.includes('qSecret'));
  assert.ok(!safe.includes('should-never-be-dumped'));
  assert.ok(safe.includes('postgresql://alice:***@db.internal:5432/vanblog?password=***'));

  const aggregate = new AggregateError(
    [new Error('connect ECONNREFUSED ::1:5432'), new Error('connect ECONNREFUSED 127.0.0.1:5432')],
    '',
  );
  const safeAggregate = formatError(aggregate, url);
  assert.ok(safeAggregate.includes('ECONNREFUSED'));

  const redactedDirect = redactText('failed password=plainSecretValue in connection');
  assert.ok(!redactedDirect.includes('plainSecretValue'));
});

test('parseArgs resolves --url, VAN_BLOG_DATABASE_URL, --non-interactive, --help, and errors', () => {
  assert.deepEqual(
    parseArgs(['--url', 'postgresql://flag:secret@host:5432/db'], {
      VAN_BLOG_DATABASE_URL: 'postgresql://env:secret@host:5432/db',
    }),
    {
      url: 'postgresql://flag:secret@host:5432/db',
      urlSource: 'flag',
      nonInteractive: false,
      help: false,
      error: null,
    },
  );

  assert.deepEqual(parseArgs(['--url=postgres://eq:secret@host:5432/db'], {}), {
    url: 'postgres://eq:secret@host:5432/db',
    urlSource: 'flag',
    nonInteractive: false,
    help: false,
    error: null,
  });

  assert.deepEqual(parseArgs([], { VAN_BLOG_DATABASE_URL: 'postgresql://env:pass@host:5432/db' }), {
    url: 'postgresql://env:pass@host:5432/db',
    urlSource: 'env',
    nonInteractive: false,
    help: false,
    error: null,
  });

  assert.deepEqual(parseArgs(['--non-interactive'], { VAN_BLOG_DATABASE_URL: '   ' }), {
    url: undefined,
    urlSource: null,
    nonInteractive: true,
    help: false,
    error: null,
  });

  assert.deepEqual(parseArgs(['--help'], {}), {
    url: undefined,
    urlSource: null,
    nonInteractive: false,
    help: true,
    error: null,
  });

  assert.equal(parseArgs(['--url'], {}).error, 'Missing value for --url');
  assert.equal(parseArgs(['--url='], {}).error, 'Missing value for --url');
  assert.equal(parseArgs(['--url', '--non-interactive'], {}).error, 'Missing value for --url');

  const unknownUrlArg = parseArgs(['postgresql://alice:LeakedPositional@host:5432/db'], {});
  assert.ok(unknownUrlArg.error);
  assert.ok(!unknownUrlArg.error.includes('LeakedPositional'));
  assert.ok(unknownUrlArg.error.includes('postgresql://alice:***@host:5432/db'));
});

test('run succeeds with --url without prompting and redacts password from stdout', async () => {
  const stdout = createCaptureStream();
  const stderr = createCaptureStream();
  let promptCalled = false;
  let capturedUrl = null;
  let executedSql = null;
  let endCalled = false;

  const exitCode = await run({
    argv: ['--url', 'postgresql://admin:MySecretPass42@db.local:5432/vanblog'],
    env: {},
    stdout,
    stderr,
    promptReader: async () => {
      promptCalled = true;
      return '';
    },
    createClient: (connectionString) => {
      capturedUrl = connectionString;
      return {
        connect: async () => undefined,
        query: async (sql) => {
          executedSql = sql;
          return { rowCount: 1 };
        },
        end: async () => {
          endCalled = true;
        },
      };
    },
  });

  assert.equal(exitCode, 0);
  assert.equal(promptCalled, false);
  assert.equal(capturedUrl, 'postgresql://admin:MySecretPass42@db.local:5432/vanblog');
  assert.equal(executedSql, RESET_HTTPS_SQL);
  assert.equal(endCalled, true);
  assert.equal(stderr.text, '');
  assert.ok(stdout.text.includes('postgresql://admin:***@db.local:5432/vanblog'));
  assert.ok(!stdout.text.includes('MySecretPass42'));
});

test('run succeeds with VAN_BLOG_DATABASE_URL without prompting', async () => {
  const stdout = createCaptureStream();
  const stderr = createCaptureStream();
  let promptCalled = false;
  let capturedUrl = null;

  const exitCode = await run({
    argv: [],
    env: { VAN_BLOG_DATABASE_URL: 'postgresql://envuser:EnvSecret77@pg:5432/vanblog' },
    stdout,
    stderr,
    promptReader: async () => {
      promptCalled = true;
      return '';
    },
    createClient: (connectionString) => {
      capturedUrl = connectionString;
      return {
        connect: async () => undefined,
        query: async () => ({ rowCount: 0 }),
        end: async () => undefined,
      };
    },
  });

  assert.equal(exitCode, 0);
  assert.equal(promptCalled, false);
  assert.equal(capturedUrl, 'postgresql://envuser:EnvSecret77@pg:5432/vanblog');
  assert.ok(stdout.text.includes('postgresql://envuser:***@pg:5432/vanblog'));
  assert.ok(!stdout.text.includes('EnvSecret77'));
  assert.equal(stderr.text, '');
});

test('run succeeds with --non-interactive using default URL without prompting', async () => {
  const stdout = createCaptureStream();
  const stderr = createCaptureStream();
  let promptCalled = false;
  let capturedUrl = null;

  const exitCode = await run({
    argv: ['--non-interactive'],
    env: {},
    stdout,
    stderr,
    promptReader: async () => {
      promptCalled = true;
      return '';
    },
    createClient: (connectionString) => {
      capturedUrl = connectionString;
      return {
        connect: async () => undefined,
        query: async () => ({ rowCount: 2 }),
        end: async () => undefined,
      };
    },
  });

  assert.equal(exitCode, 0);
  assert.equal(promptCalled, false);
  assert.equal(capturedUrl, DEFAULT_DATABASE_URL);
  assert.ok(stdout.text.includes('postgresql://postgres:***@postgres:5432/vanblog'));
  assert.equal(stderr.text, '');
});

test('run supports interactive mode with custom URL and empty Enter default fallback', async () => {
  const stdinCustom = new PassThrough();
  const stdoutCustom = createCaptureStream();
  const stderrCustom = createCaptureStream();
  let customUrl = null;

  stdinCustom.end('postgresql://interactive:PromptPass88@db:5432/vanblog\n');

  const customExitCode = await run({
    argv: [],
    env: {},
    stdin: stdinCustom,
    stdout: stdoutCustom,
    stderr: stderrCustom,
    createClient: (connectionString) => {
      customUrl = connectionString;
      return {
        connect: async () => undefined,
        query: async () => ({ rowCount: 1 }),
        end: async () => undefined,
      };
    },
  });

  assert.equal(customExitCode, 0);
  assert.equal(customUrl, 'postgresql://interactive:PromptPass88@db:5432/vanblog');
  assert.ok(stdoutCustom.text.includes('postgresql://interactive:***@db:5432/vanblog'));
  assert.ok(!stdoutCustom.text.includes('PromptPass88'));
  assert.equal(stderrCustom.text, '');

  const stdinDefault = new PassThrough();
  const stdoutDefault = createCaptureStream();
  const stderrDefault = createCaptureStream();
  let defaultUrlUsed = null;

  stdinDefault.end('\n');

  const defaultExitCode = await run({
    argv: [],
    env: {},
    stdin: stdinDefault,
    stdout: stdoutDefault,
    stderr: stderrDefault,
    createClient: (connectionString) => {
      defaultUrlUsed = connectionString;
      return {
        connect: async () => undefined,
        query: async () => ({ rowCount: 0 }),
        end: async () => undefined,
      };
    },
  });

  assert.equal(defaultExitCode, 0);
  assert.equal(defaultUrlUsed, DEFAULT_DATABASE_URL);
  assert.equal(stderrDefault.text, '');

  const stdinEof = new PassThrough();
  const stdoutEof = createCaptureStream();
  const stderrEof = createCaptureStream();
  let eofUrlUsed = null;

  stdinEof.end();

  const eofExitCode = await run({
    argv: [],
    env: {},
    stdin: stdinEof,
    stdout: stdoutEof,
    stderr: stderrEof,
    createClient: (connectionString) => {
      eofUrlUsed = connectionString;
      return {
        connect: async () => undefined,
        query: async () => ({ rowCount: 0 }),
        end: async () => undefined,
      };
    },
  });

  assert.equal(eofExitCode, 0);
  assert.equal(eofUrlUsed, DEFAULT_DATABASE_URL);
  assert.equal(stderrEof.text, '');
});

test('run returns non-zero exit code, closes client, and redacts password on SQL failure', async () => {
  const stdout = createCaptureStream();
  const stderr = createCaptureStream();
  let endCalled = false;
  const secret = 'SqlFailSecret99!';
  const url = `postgresql://admin:${secret}@db.local:5432/vanblog`;

  const exitCode = await run({
    argv: ['--url', url],
    env: {},
    stdout,
    stderr,
    createClient: () => ({
      connect: async () => undefined,
      query: async () => {
        const err = new Error(`relation "vanblog_settings" does not exist for ${url} (${secret})`);
        err.code = '42P01';
        throw err;
      },
      end: async () => {
        endCalled = true;
      },
    }),
  });

  assert.equal(exitCode, 1);
  assert.equal(endCalled, true);
  assert.ok(stderr.text.includes('42P01'));
  assert.ok(stderr.text.includes('postgresql://admin:***@db.local:5432/vanblog'));
  assert.ok(!stderr.text.includes(secret));
  assert.ok(!stdout.text.includes(secret));
});

test('resetHttps propagates SQL errors instead of swallowing them', async () => {
  const expected = new Error('permission denied for table vanblog_settings');
  await assert.rejects(
    () =>
      resetHttps({
        query: async () => {
          throw expected;
        },
      }),
    expected,
  );
});

test('run returns non-zero exit code and redacts password on connection failure and timeout', async () => {
  const secret = 'ConnectFailSecret55!';
  const url = `postgresql://admin:${secret}@db.local:5432/vanblog`;

  const stdoutFail = createCaptureStream();
  const stderrFail = createCaptureStream();
  const failExitCode = await run({
    argv: ['--url', url],
    env: {},
    stdout: stdoutFail,
    stderr: stderrFail,
    createClient: () => ({
      connect: async () => {
        throw new Error(`password authentication failed for ${url} using ${secret}`);
      },
      end: async () => undefined,
    }),
  });

  assert.equal(failExitCode, 1);
  assert.ok(!stdoutFail.text.includes(secret));
  assert.ok(!stderrFail.text.includes(secret));
  assert.ok(stderrFail.text.includes('postgresql://admin:***@db.local:5432/vanblog'));

  const stdoutTimeout = createCaptureStream();
  const stderrTimeout = createCaptureStream();
  let streamDestroyed = false;
  const timeoutExitCode = await run({
    argv: ['--url', url],
    env: {},
    stdout: stdoutTimeout,
    stderr: stderrTimeout,
    connectTimeoutMs: 25,
    createClient: () => ({
      connection: {
        stream: {
          destroyed: false,
          destroy() {
            streamDestroyed = true;
            this.destroyed = true;
          },
        },
      },
      connect: () => new Promise(() => undefined),
      end: async () => undefined,
    }),
  });

  assert.equal(timeoutExitCode, 1);
  assert.equal(streamDestroyed, true);
  assert.ok(!stdoutTimeout.text.includes(secret));
  assert.ok(!stderrTimeout.text.includes(secret));
});

test('tryConnectDB rejects on timeout and clears timer on success', async () => {
  await assert.rejects(
    () =>
      tryConnectDB(
        {
          connect: () => new Promise(() => undefined),
        },
        20,
      ),
    Error,
  );

  await assert.doesNotReject(() =>
    tryConnectDB(
      {
        connect: async () => undefined,
      },
      100,
    ),
  );
});

test('run rejects unsupported protocols and invalid CLI flags with non-zero exit code', async () => {
  const stdoutInvalidProto = createCaptureStream();
  const stderrInvalidProto = createCaptureStream();
  const protoExit = await run({
    argv: ['--url', 'mysql://root:SecretMysqlPass@127.0.0.1:3306/vanblog'],
    env: {},
    stdout: stdoutInvalidProto,
    stderr: stderrInvalidProto,
  });

  assert.equal(protoExit, 1);
  assert.ok(!stdoutInvalidProto.text.includes('SecretMysqlPass'));
  assert.ok(!stderrInvalidProto.text.includes('SecretMysqlPass'));

  const stdoutBadFlag = createCaptureStream();
  const stderrBadFlag = createCaptureStream();
  const flagExit = await run({
    argv: ['--unknown-flag'],
    env: {},
    stdout: stdoutBadFlag,
    stderr: stderrBadFlag,
  });

  assert.equal(flagExit, 1);
  assert.ok(stderrBadFlag.text.includes('Unknown argument'));
});

test('package.json defines accurate main, bin, and node --test script', () => {
  const pkgPath = path.join(__dirname, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));

  assert.ok(pkg.main, 'package.json must define main');
  const mainTarget = path.resolve(__dirname, pkg.main);
  assert.ok(fs.existsSync(mainTarget), 'main target must exist');

  assert.ok(pkg.bin && typeof pkg.bin === 'object', 'package.json must define bin');
  const binEntries = Object.values(pkg.bin);
  assert.ok(binEntries.length > 0, 'bin must declare at least one command');
  for (const binRelPath of binEntries) {
    const binTarget = path.resolve(__dirname, binRelPath);
    assert.ok(fs.existsSync(binTarget), `bin target ${binRelPath} must exist`);
    const content = fs.readFileSync(binTarget, 'utf8');
    assert.ok(content.startsWith('#!/usr/bin/env node'), 'bin target must start with node shebang');
  }

  assert.ok(
    typeof pkg.scripts?.test === 'string' && pkg.scripts.test.includes('node --test'),
    'test script must use node --test',
  );
});

const runCliSubprocess = (scriptPath, args, env = {}) =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [scriptPath, ...args], {
      env: { PATH: process.env.PATH, ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('error', reject);
    child.on('close', (status) => {
      resolve({ status, stdout, stderr });
    });
  });

test('CLI subprocess handles --help and redacts passwords on connection errors with non-zero exit', async () => {
  const scriptPath = path.join(__dirname, 'resetHttps.js');

  const helpRes = await runCliSubprocess(scriptPath, ['--help']);
  assert.equal(helpRes.status, 0);
  assert.ok(helpRes.stdout.includes('--url'));
  assert.ok(helpRes.stdout.includes('VAN_BLOG_DATABASE_URL'));
  assert.ok(helpRes.stdout.includes('--non-interactive'));
  assert.ok(helpRes.stdout.includes('argv is visible'));

  // Immediately close accepted TCP sockets so pg fails fast without depending on firewall behavior.
  const server = net.createServer((socket) => {
    socket.destroy();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  try {
    const { port } = server.address();
    const flagSecret = 'SubprocessFlagSecret99!';
    const envSecret = 'SubprocessEnvSecret88!';

    const flagRes = await runCliSubprocess(scriptPath, [
      '--url',
      `postgresql://cliuser:${flagSecret}@127.0.0.1:${port}/vanblog`,
    ]);
    assert.equal(flagRes.status, 1);
    assert.ok(flagRes.stdout.includes(`postgresql://cliuser:***@127.0.0.1:${port}/vanblog`));
    assert.ok(!flagRes.stdout.includes(flagSecret));
    assert.ok(!flagRes.stderr.includes(flagSecret));

    const envRes = await runCliSubprocess(scriptPath, [], {
      VAN_BLOG_DATABASE_URL: `postgresql://envuser:${envSecret}@127.0.0.1:${port}/vanblog`,
    });
    assert.equal(envRes.status, 1);
    assert.ok(envRes.stdout.includes(`postgresql://envuser:***@127.0.0.1:${port}/vanblog`));
    assert.ok(!envRes.stdout.includes(envSecret));
    assert.ok(!envRes.stderr.includes(envSecret));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('run returns exit code 1, redacts password, and closes client when client.query rejects', async () => {
  const stdout = createCaptureStream();
  const stderr = createCaptureStream();
  let endCalled = false;
  const secret = 'QueryFailSecret77!';

  const exitCode = await run({
    argv: ['--url', `postgresql://admin:${secret}@db.local:5432/vanblog`],
    env: {},
    stdout,
    stderr,
    createClient: () => ({
      connect: async () => undefined,
      query: async () => {
        throw new Error(`permission denied for password=${secret}`);
      },
      end: async () => {
        endCalled = true;
      },
    }),
  });

  assert.equal(exitCode, 1);
  assert.equal(endCalled, true);
  assert.ok(stderr.text.includes('重置 HTTPS 出错：'));
  assert.ok(!stderr.text.includes(secret));
  assert.ok(!stdout.text.includes(secret));
});
