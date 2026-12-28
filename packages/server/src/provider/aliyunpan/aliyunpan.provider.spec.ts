import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { EventEmitter } from 'events';
import { config } from 'src/config';
import { AliyunpanProvider, resolveAliyunpanConfigDir } from './aliyunpan.provider';

const mockSpawn = jest.fn();

jest.mock('child_process', () => {
  const actual = jest.requireActual('child_process');
  return {
    ...actual,
    spawn: (...args: any[]) => mockSpawn(...args),
  };
});

function createSpawnProcess({
  code = 0,
  stdout = '',
  stderr = '',
  emitClose = true,
}: {
  code?: number;
  stdout?: string;
  stderr?: string;
  emitClose?: boolean;
} = {}) {
  const proc = new EventEmitter() as EventEmitter & {
    stdout: EventEmitter;
    stderr: EventEmitter;
    kill: jest.Mock;
    stdin: EventEmitter & {
      destroyed: boolean;
      write: jest.Mock;
    };
  };
  proc.stdout = new EventEmitter();
  proc.stderr = new EventEmitter();
  proc.kill = jest.fn();
  const stdin = new EventEmitter() as EventEmitter & {
    destroyed: boolean;
    write: jest.Mock;
  };
  stdin.destroyed = false;
  stdin.write = jest.fn();
  proc.stdin = stdin;

  if (emitClose) {
    queueMicrotask(() => {
      if (stdout) {
        proc.stdout.emit('data', Buffer.from(stdout));
      }
      if (stderr) {
        proc.stderr.emit('data', Buffer.from(stderr));
      }
      proc.emit('close', code);
    });
  }

  return proc;
}

describe('AliyunpanProvider', () => {
  const originalStaticPath = config.staticPath;
  const originalLogPath = config.log;
  let tempRoot: string;
  let staticDir: string;
  let logDir: string;
  let backupDir: string;
  let outsideDir: string;

  beforeEach(() => {
    jest.clearAllMocks();
    mockSpawn.mockReset();
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vanblog-aliyunpan-spec-'));
    staticDir = path.join(tempRoot, 'static');
    logDir = path.join(tempRoot, 'log');
    backupDir = path.join(logDir, 'backups');
    outsideDir = path.join(tempRoot, 'outside');
    fs.mkdirSync(staticDir, { recursive: true });
    fs.mkdirSync(backupDir, { recursive: true });
    fs.mkdirSync(outsideDir, { recursive: true });
    config.staticPath = staticDir;
    config.log = logDir;
  });

  afterEach(() => {
    config.staticPath = originalStaticPath;
    config.log = originalLogPath;
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it('uses option-terminated argument arrays for sync uploads so paths cannot be executed or parsed as flags', async () => {
    const shellMetaDir = path.join(staticDir, 'a";touch /tmp/pwn;"');
    fs.mkdirSync(shellMetaDir, { recursive: true });
    const realShellMetaDir = fs.realpathSync(shellMetaDir);
    mockSpawn.mockReturnValue(
      createSpawnProcess({
        stdout: '上传结束: ok',
      }),
    );
    const provider = new AliyunpanProvider();

    const result = await provider.executeSync(shellMetaDir, '/backup/target');

    expect(result.success).toBe(true);
    expect(mockSpawn).toHaveBeenCalledWith(
      'aliyunpan',
      ['upload', '--skip', '--', realShellMetaDir, '/backup/target'],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
  });

  it('allows syncing from the dedicated backups directory', async () => {
    const realBackupDir = fs.realpathSync(backupDir);
    mockSpawn.mockReturnValue(
      createSpawnProcess({
        stdout: '上传结束: ok',
      }),
    );
    const provider = new AliyunpanProvider();

    const result = await provider.executeSync(backupDir, '/backup/daily');

    expect(result.success).toBe(true);
    expect(mockSpawn).toHaveBeenCalledWith(
      'aliyunpan',
      ['upload', '--skip', '--', realBackupDir, '/backup/daily'],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
  });

  it('rejects empty sync paths before invoking the aliyunpan command', async () => {
    const provider = new AliyunpanProvider();

    await expect(provider.executeSync('', '/backup/target')).resolves.toEqual({
      success: false,
      message: '同步路径不能为空',
    });
    expect(mockSpawn).not.toHaveBeenCalled();
  });

  it('rejects out-of-bounds paths, traversal paths, and symlink escapes before spawning aliyunpan', async () => {
    const symlinkEscape = path.join(staticDir, 'escape-link');
    fs.symlinkSync(outsideDir, symlinkEscape);
    const danglingLink = path.join(staticDir, 'dangling-link');
    fs.symlinkSync(path.join(outsideDir, 'missing'), danglingLink);

    const provider = new AliyunpanProvider();

    const outOfBounds = await provider.executeSync(outsideDir, '/backup/target');
    const logRoot = await provider.executeSync(logDir, '/backup/target');
    const traversal = await provider.executeSync(
      path.join(staticDir, '..', 'outside'),
      '/backup/target',
    );
    const symlink = await provider.executeSync(symlinkEscape, '/backup/target');
    const dangling = await provider.executeSync(danglingLink, '/backup/target');

    expect(outOfBounds.success).toBe(false);
    expect(logRoot.success).toBe(false);
    expect(traversal.success).toBe(false);
    expect(symlink.success).toBe(false);
    expect(dangling.success).toBe(false);
    expect(mockSpawn).not.toHaveBeenCalled();
  });

  it('rejects option-injection and traversal panPath values before spawning aliyunpan', async () => {
    const provider = new AliyunpanProvider();

    const flagPanPath = await provider.executeSync(staticDir, '--overwrite');
    const shortFlagPanPath = await provider.executeSync(staticDir, '-p');
    const relativePanPath = await provider.executeSync(staticDir, 'backup/target');
    const traversalPanPath = await provider.executeSync(staticDir, '/backup/../secret');

    expect(flagPanPath.success).toBe(false);
    expect(shortFlagPanPath.success).toBe(false);
    expect(relativePanPath.success).toBe(false);
    expect(traversalPanPath.success).toBe(false);
    expect(mockSpawn).not.toHaveBeenCalled();
  });

  it('handles missing aliyunpan binary in generateLoginUrl and logout without crashing or leaking timers', async () => {
    jest.useFakeTimers();
    try {
      const loginProc = createSpawnProcess({ emitClose: false });
      const logoutProc = createSpawnProcess({ emitClose: false });
      mockSpawn.mockReturnValueOnce(loginProc).mockReturnValueOnce(logoutProc);

      const provider = new AliyunpanProvider();
      const loginPromise = provider.generateLoginUrl();
      const enoent = Object.assign(new Error('spawn aliyunpan ENOENT'), { code: 'ENOENT' });
      loginProc.emit('error', enoent);

      await expect(loginPromise).resolves.toEqual({
        error: expect.stringContaining('ENOENT'),
      });
      expect(jest.getTimerCount()).toBe(0);

      const logoutPromise = provider.logout();
      logoutProc.emit('error', enoent);

      await expect(logoutPromise).resolves.toEqual({
        success: false,
        message: expect.stringContaining('ENOENT'),
      });
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });

  it('routes getLoginStatus, testConnection, and getQuotaInfo through spawn without a shell', async () => {
    mockSpawn
      .mockImplementationOnce(() =>
        createSpawnProcess({
          stdout: '用户ID: 123\n用户名: tester\n昵称: nick\n',
        }),
      )
      .mockImplementationOnce(() => createSpawnProcess({ stdout: 'ok' }))
      .mockImplementationOnce(() =>
        createSpawnProcess({
          stdout: '总空间: 100GB\n已使用: 10GB\n可用空间: 90GB\n',
        }),
      );
    const provider = new AliyunpanProvider();

    const status = await provider.getLoginStatus();
    const testResult = await provider.testConnection();
    const quotaResult = await provider.getQuotaInfo();

    expect(status).toEqual({
      isLoggedIn: true,
      userInfo: { userId: '123', userName: 'tester', nickName: 'nick' },
    });
    expect(testResult).toEqual({ success: true, message: '连接测试成功' });
    expect(quotaResult).toEqual({
      quota: { totalSpace: '100GB', usedSpace: '10GB', freeSpace: '90GB' },
    });
    expect(mockSpawn).toHaveBeenNthCalledWith(1, 'aliyunpan', ['who'], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    expect(mockSpawn).toHaveBeenNthCalledWith(2, 'aliyunpan', ['ls', '/'], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    expect(mockSpawn).toHaveBeenNthCalledWith(3, 'aliyunpan', ['quota'], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  });

  it('resolves the aliyunpan config directory from env vars or os.homedir instead of hardcoding /root', () => {
    expect(resolveAliyunpanConfigDir({}, '/home/vanblog')).toBe('/home/vanblog/.config/aliyunpan');
    expect(
      resolveAliyunpanConfigDir({ XDG_CONFIG_HOME: '/srv/config' }, '/home/vanblog'),
    ).toBe('/srv/config/aliyunpan');
    expect(
      resolveAliyunpanConfigDir(
        { ALIYUNPAN_CONFIG_DIR: '/custom/aliyunpan', XDG_CONFIG_HOME: '/srv/config' },
        '/home/vanblog',
      ),
    ).toBe('/custom/aliyunpan');
  });

  it('redacts one-time aliyunpan login urls from server logs', async () => {
    const loginUrl = 'https://openapi.alipan.com/oauth/authorize?code=secret-login-token';
    const proc = createSpawnProcess({ emitClose: false });
    mockSpawn.mockReturnValue(proc);
    const provider = new AliyunpanProvider();
    const logSpy = jest.spyOn((provider as any).logger, 'log').mockImplementation();

    const promise = provider.generateLoginUrl();
    proc.stdout.emit('data', Buffer.from(`请在浏览器打开以下链接完成登录：\n${loginUrl}\n`));

    await expect(promise).resolves.toEqual({ loginUrl });
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('[REDACTED_LOGIN_URL]'));
    expect(logSpy).not.toHaveBeenCalledWith(expect.stringContaining(loginUrl));
  });

  it('bounds stdout/stderr buffers and kills active loginProcess on onModuleDestroy', async () => {
    const largeChunk = 'x'.repeat(2 * 1024 * 1024);
    mockSpawn.mockImplementationOnce(() =>
      createSpawnProcess({
        stdout: largeChunk,
        stderr: largeChunk,
      }),
    );
    const provider = new AliyunpanProvider();
    const res = await (provider as any).runAliyunpanCommand(['ls', '/']);
    expect(Buffer.byteLength(res.stdout, 'utf8')).toBeLessThanOrEqual(1024 * 1024);
    expect(Buffer.byteLength(res.stderr, 'utf8')).toBeLessThanOrEqual(1024 * 1024);

    const loginProc = createSpawnProcess({ emitClose: false });
    mockSpawn.mockReturnValueOnce(loginProc);
    const loginPromise = provider.generateLoginUrl();
    loginProc.stdout.emit('data', Buffer.from('https://openapi.alipan.com/oauth/test\n'));
    await loginPromise;

    provider.onModuleDestroy();
    expect(loginProc.kill).toHaveBeenCalledTimes(1);
    expect((provider as any).loginProcess).toBeNull();
  });
});
