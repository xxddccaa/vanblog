jest.mock('src/provider/static/watermark', () => ({
  addWaterMarkToIMG: jest.fn(),
}));

const writeEncryptedBackupEntriesMock = jest.fn(
  async (_targetPath: string, entries: AsyncIterable<readonly [string, any]>, _secret?: string) => {
    const payload: Record<string, any> = {};
    for await (const [key, value] of entries) {
      payload[key] = value;
    }
    return payload;
  },
);
const capturedBackupPayloads: Record<string, any>[] = [];
jest.mock('src/utils/backupCrypto', () => ({
  getBackupEncryptionSecret: jest.fn(() => 'auto-backup-test-secret-32-bytes'),
  writeEncryptedBackupEntries: jest.fn(
    async (
      targetPath: string,
      entries: AsyncIterable<readonly [string, any]>,
      secret: string,
    ) => {
      const payload = await writeEncryptedBackupEntriesMock(targetPath, entries, secret);
      if (payload && typeof payload === 'object') {
        capturedBackupPayloads.push(payload);
      }
    },
  ),
}));

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { config } from 'src/config';
import {
  ALIYUNPAN_SYNC_ADVISORY_LOCK_KEY,
  AUTO_BACKUP_ADVISORY_LOCK_KEY,
  AutoBackupTask,
  PRE_RESTORE_RETENTION_COUNT,
} from './auto-backup.task';

describe('AutoBackupTask', () => {
  const originalLogPath = config.log;
  let tempRoot: string;
  let createdTasks: AutoBackupTask[] = [];

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vanblog-auto-backup-spec-'));
    config.log = tempRoot;
    createdTasks = [];
    writeEncryptedBackupEntriesMock.mockReset();
    capturedBackupPayloads.length = 0;
    writeEncryptedBackupEntriesMock.mockImplementation(
      async (_targetPath: string, entries: AsyncIterable<readonly [string, any]>) => {
        const payload: Record<string, any> = {};
        for await (const [key, value] of entries) {
          payload[key] = value;
        }
        return payload;
      },
    );
  });

  afterEach(() => {
    for (const task of createdTasks) {
      task.onModuleDestroy();
    }
    config.log = originalLogPath;
    fs.rmSync(tempRoot, { recursive: true, force: true });
    jest.clearAllMocks();
    jest.restoreAllMocks();
  });

  const createTask = (overrides: Record<string, any> = {}) => {
    const task = new AutoBackupTask(
      { getAll: jest.fn().mockResolvedValue([]), ...overrides.articleProvider } as any,
      { getAllCategories: jest.fn().mockResolvedValue([]), ...overrides.categoryProvider } as any,
      { getAllTagRecords: jest.fn().mockResolvedValue([]), ...overrides.tagProvider } as any,
      { getAll: jest.fn().mockResolvedValue({}), ...overrides.metaProvider } as any,
      { getAll: jest.fn().mockResolvedValue([]), ...overrides.draftProvider } as any,
      {
        getUser: jest.fn().mockResolvedValue({ id: 0, name: 'admin' }),
        getAllUsers: jest.fn().mockResolvedValue([]),
        ...overrides.userProvider,
      } as any,
      { getAll: jest.fn().mockResolvedValue([]), ...overrides.viewerProvider } as any,
      { getAll: jest.fn().mockResolvedValue([]), ...overrides.visitProvider } as any,
      {
        getAutoBackupSetting: jest.fn().mockResolvedValue({
          enabled: false,
          backupTime: '03:00',
          retentionCount: 10,
          aliyunpan: {
            enabled: false,
            syncTime: '03:30',
            localPath: '/app/static',
            panPath: '/backup/vanblog-static',
          },
        }),
        getStaticSetting: jest.fn().mockResolvedValue({}),
        exportAllSettings: jest.fn().mockResolvedValue([]),
        getLayoutSetting: jest.fn().mockResolvedValue(null),
        ...overrides.settingProvider,
      } as any,
      { exportAll: jest.fn().mockResolvedValue([]), ...overrides.staticProvider } as any,
      {
        getByOption: jest.fn().mockResolvedValue({ moments: [] }),
        ...overrides.momentProvider,
      } as any,
      { getAll: jest.fn().mockResolvedValue([]), ...overrides.customPageProvider } as any,
      { getAll: jest.fn().mockResolvedValue([]), ...overrides.pipelineProvider } as any,
      { getAllTokens: jest.fn().mockResolvedValue([]), ...overrides.tokenProvider } as any,
      { getAllTools: jest.fn().mockResolvedValue([]), ...overrides.navToolProvider } as any,
      {
        getAllCategories: jest.fn().mockResolvedValue([]),
        ...overrides.navCategoryProvider,
      } as any,
      { getAllIcons: jest.fn().mockResolvedValue([]), ...overrides.iconProvider } as any,
      { getConfig: jest.fn().mockResolvedValue(null), ...overrides.aiTaggingProvider } as any,
      {
        getLoginStatus: jest.fn().mockResolvedValue({ isLoggedIn: true }),
        executeSync: jest.fn().mockResolvedValue({ success: true, message: 'synced' }),
        ...overrides.aliyunpanProvider,
      } as any,
      {
        getByOption: jest.fn().mockResolvedValue({ documents: [] }),
        ...overrides.documentProvider,
      } as any,
      { getAllForBackup: jest.fn().mockResolvedValue([]), ...overrides.mindMapProvider } as any,
      {
        exportAllCollections: jest.fn().mockResolvedValue({}),
        ...overrides.mongoBackupProvider,
      } as any,
      overrides.structuredDataService as any,
      overrides.postgresStoreService as any,
      overrides.statsBufferProvider as any,
    );
    createdTasks.push(task);
    return task;
  };

  it('has no side effects in the constructor and initializes directory and schedules in onModuleInit', async () => {
    const getAutoBackupSetting = jest.fn().mockResolvedValue({
      enabled: true,
      backupTime: '03:00',
      retentionCount: 10,
      aliyunpan: {
        enabled: true,
        syncTime: '03:30',
        localPath: '/app/static',
        panPath: '/backup/vanblog-static',
      },
    });
    const backupDir = path.join(tempRoot, 'backups');

    const task = createTask({
      settingProvider: { getAutoBackupSetting },
    });

    expect((task as any).backupDir).toBe(backupDir);
    expect(fs.existsSync(backupDir)).toBe(false);
    expect(getAutoBackupSetting).not.toHaveBeenCalled();
    expect((task as any).backupTimer).toBeNull();
    expect((task as any).aliyunpanTimer).toBeNull();

    await task.onModuleInit();

    expect(fs.existsSync(backupDir)).toBe(true);
    expect(fs.statSync(backupDir).mode & 0o777).toBe(0o700);
    expect(getAutoBackupSetting).toHaveBeenCalledTimes(1);
    expect((task as any).backupTimer).not.toBeNull();
    expect((task as any).aliyunpanTimer).not.toBeNull();

    task.onModuleDestroy();
    expect((task as any).backupTimer).toBeNull();
    expect((task as any).aliyunpanTimer).toBeNull();
  });

  it('recovers backup and aliyunpan schedules after restart even if a stale lock file remains', async () => {
    const backupDir = path.join(tempRoot, 'backups');
    fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(
      path.join(backupDir, '.auto-backup.lock'),
      JSON.stringify({
        instanceId: 'crashed-instance',
        pid: 999999,
        hostname: os.hostname(),
        createdAt: new Date(Date.now() - 60_000).toISOString(),
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      }),
    );

    const task = createTask({
      settingProvider: {
        getAutoBackupSetting: jest.fn().mockResolvedValue({
          enabled: true,
          backupTime: '03:00',
          retentionCount: 10,
          aliyunpan: {
            enabled: true,
            syncTime: '03:30',
            localPath: '/app/static',
            panPath: '/backup/vanblog-static',
          },
        }),
      },
    });

    await task.onModuleInit();

    expect((task as any).backupTimer).not.toBeNull();
    expect((task as any).aliyunpanTimer).not.toBeNull();
  });

  it('lists backup files from the non-public backup directory and ignores hidden lock files', async () => {
    const backupDir = path.join(tempRoot, 'backups');
    fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(backupDir, 'vanblog-backup-a.vbe'), 'encrypted');
    fs.writeFileSync(path.join(backupDir, 'vanblog-backup-legacy.json'), '{}');
    fs.writeFileSync(path.join(backupDir, 'note.txt'), 'ignore');
    fs.writeFileSync(path.join(backupDir, '.auto-backup.lock'), '{}');

    const task = createTask();
    const files = await task.getBackupFiles();

    expect(files.map((item) => item.name).sort()).toEqual([
      'vanblog-backup-a.vbe',
      'vanblog-backup-legacy.json',
    ]);
  });

  it('excludes active tokens from automatic encrypted backups', async () => {
    const task = createTask({
      articleProvider: {
        getAll: jest.fn().mockResolvedValue([{ id: 1, title: 'post' }]),
      },
      tokenProvider: {
        getAllTokens: jest.fn().mockResolvedValue([
          { token: 'api-token', userId: 666666 },
          { token: 'login-token', userId: 0 },
        ]),
      },
      mongoBackupProvider: {
        exportAllCollections: jest.fn().mockResolvedValue({
          articles: [{ id: 1, title: 'post' }],
          tokens: [{ token: 'login-token', userId: 0 }],
        }),
      },
    });

    await task.executeBackup();

    expect(writeEncryptedBackupEntriesMock).toHaveBeenCalledWith(
      expect.stringMatching(/\/backups\/vanblog-backup-\d{4}-\d{2}-\d{2}-\d{6}\.vbe$/),
      expect.anything(),
      'auto-backup-test-secret-32-bytes',
    );
    const payload = capturedBackupPayloads[0];

    expect(payload.tokens).toEqual([]);
    expect(payload.rawCollections).toEqual({
      tokens: [],
    });
    expect(payload.mongoCollections).toEqual(payload.rawCollections);
    expect(payload.backupInfo.counts.tokens).toBe(0);
    expect(payload.backupInfo.rawCollectionCounts.tokens).toBe(0);
    expect(payload.backupInfo.credentialWarnings).toEqual({
      tokensExcluded: true,
      encrypted: true,
      message:
        '备份已使用 AES-256-GCM 加密；登录会话 Token 和 API Token 仍不会导出，恢复后需重新登录并重新创建 API Token。',
    });
  });

  it('exports series, comments, and articleReactions after flushing statsBufferProvider', async () => {
    const callOrder: string[] = [];
    const flushAll = jest.fn(async () => {
      callOrder.push('flushAll');
    });
    const exportAllSeriesForBackup = jest.fn().mockResolvedValue({
      series: [{ id: 1, slug: 'notes', title: 'Notes', status: 'published' }],
      seriesItems: [{ seriesId: 1, articleId: 10, position: 1 }],
    });
    const exportAllReactionsForBackup = jest.fn().mockResolvedValue([
      { articleId: 10, reaction: 'like', voterHashHex: 'c'.repeat(64) },
    ]);
    const exportAllCommentsForBackup = jest.fn().mockResolvedValue({
      comments: [{ id: 3, targetType: 'post', targetId: '10', content: 'hi', status: 'approved' }],
      commentLikes: [{ commentId: 3, actorHash: 'b'.repeat(64) }],
    });
    const task = createTask({
      articleProvider: {
        getAll: jest.fn(async () => {
          callOrder.push('articles');
          return [];
        }),
      },
      structuredDataService: {
        exportAllSeriesForBackup,
        exportAllReactionsForBackup,
        exportAllCommentsForBackup,
      },
      statsBufferProvider: {
        flushAll,
      },
    });

    await task.executeBackup();

    expect(flushAll).toHaveBeenCalledWith('auto-backup');
    expect(callOrder.slice(0, 2)).toEqual(['flushAll', 'articles']);
    expect(exportAllSeriesForBackup).toHaveBeenCalledTimes(1);
    expect(exportAllReactionsForBackup).toHaveBeenCalledTimes(1);
    expect(exportAllCommentsForBackup).toHaveBeenCalledTimes(1);
    const payload = capturedBackupPayloads[0];
    expect(payload.series).toEqual([{ id: 1, slug: 'notes', title: 'Notes', status: 'published' }]);
    expect(payload.seriesItems).toEqual([{ seriesId: 1, articleId: 10, position: 1 }]);
    expect(payload.articleReactions).toEqual([
      { articleId: 10, reaction: 'like', voterHashHex: 'c'.repeat(64) },
    ]);
    expect(payload.comments).toEqual([
      { id: 3, targetType: 'post', targetId: '10', content: 'hi', status: 'approved' },
    ]);
    expect(payload.commentLikes).toEqual([{ commentId: 3, actorHash: 'b'.repeat(64) }]);
    expect(payload.backupInfo.dataTypes).toContain('articleReactions');
    expect(payload.backupInfo.counts.articleReactions).toBe(1);
    expect(payload.backupInfo.counts.comments).toBe(1);
    expect(payload.backupInfo.counts.commentLikes).toBe(1);
  });

  it('uses PostgreSQL pg_try_advisory_lock when available and releases it after completion or failure', async () => {
    const releaseMock = jest.fn().mockResolvedValue(undefined);
    const tryAdvisoryLock = jest.fn().mockResolvedValue({ release: releaseMock });
    const task = createTask({
      postgresStoreService: { tryAdvisoryLock },
    });

    const executed = await task.executeBackup();

    expect(executed).toBe(true);
    expect(tryAdvisoryLock).toHaveBeenCalledWith(
      AUTO_BACKUP_ADVISORY_LOCK_KEY[0],
      AUTO_BACKUP_ADVISORY_LOCK_KEY[1],
    );
    expect(releaseMock).toHaveBeenCalledTimes(1);
    expect(fs.existsSync(path.join(tempRoot, 'backups', '.auto-backup.lock'))).toBe(false);

    writeEncryptedBackupEntriesMock.mockRejectedValueOnce(new Error('disk full'));
    await expect(task.executeBackup()).rejects.toThrow('disk full');
    expect(releaseMock).toHaveBeenCalledTimes(2);
  });

  it('skips backup without falling back to file locks when PostgreSQL reports lock contention', async () => {
    const tryAdvisoryLock = jest.fn().mockResolvedValue(null);
    const task = createTask({
      postgresStoreService: { tryAdvisoryLock },
    });

    const executed = await task.executeBackup();

    expect(executed).toBe(false);
    expect(writeEncryptedBackupEntriesMock).not.toHaveBeenCalled();
    expect(fs.existsSync(path.join(tempRoot, 'backups', '.auto-backup.lock'))).toBe(false);
    await expect(task.triggerManualBackup()).rejects.toThrow('备份任务正在执行中，请稍后再试');
  });

  it('falls back to an atomic O_CREAT|O_EXCL lock file inside backupDir when PostgreSQL is unavailable', async () => {
    const tryAdvisoryLock = jest.fn().mockRejectedValue(new Error('connection refused'));
    const lockPath = path.join(tempRoot, 'backups', '.auto-backup.lock');
    let lockObservedDuringBackup = false;
    let lockModeDuringBackup = 0;

    writeEncryptedBackupEntriesMock.mockImplementationOnce(async () => {
      lockObservedDuringBackup = fs.existsSync(lockPath);
      lockModeDuringBackup = fs.statSync(lockPath).mode & 0o777;
      return {};
    });

    const task = createTask({
      postgresStoreService: { tryAdvisoryLock },
    });

    const executed = await task.executeBackup();

    expect(executed).toBe(true);
    expect(lockObservedDuringBackup).toBe(true);
    expect(lockModeDuringBackup).toBe(0o600);
    expect(fs.existsSync(lockPath)).toBe(false);
  });

  it('prevents concurrent fallback backups across separate instances without TOCTOU races', async () => {
    let releaseFirstBackup!: () => void;
    const firstBackupStarted = new Promise<void>((resolve) => {
      writeEncryptedBackupEntriesMock.mockImplementationOnce(async () => {
        resolve();
        await new Promise<void>((done) => {
          releaseFirstBackup = done;
        });
        return {};
      });
    });

    const taskA = createTask();
    const taskB = createTask();

    const runA = taskA.executeBackup();
    await firstBackupStarted;

    const sameInstanceOverlap = await taskA.executeBackup();
    expect(sameInstanceOverlap).toBe(false);

    const resultB = await taskB.executeBackup();
    expect(resultB).toBe(false);
    expect(writeEncryptedBackupEntriesMock).toHaveBeenCalledTimes(1);

    releaseFirstBackup();
    await expect(runA).resolves.toBe(true);
    expect(fs.existsSync(path.join(tempRoot, 'backups', '.auto-backup.lock'))).toBe(false);
  });

  it('reclaims an expired fallback lock file automatically', async () => {
    const backupDir = path.join(tempRoot, 'backups');
    const lockPath = path.join(backupDir, '.auto-backup.lock');
    fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(
      lockPath,
      JSON.stringify({
        instanceId: 'stale-expired-instance',
        pid: process.pid,
        hostname: os.hostname(),
        createdAt: new Date(Date.now() - 20 * 60_000).toISOString(),
        expiresAt: new Date(Date.now() - 5 * 60_000).toISOString(),
      }),
    );

    const task = createTask();
    const executed = await task.executeBackup();

    expect(executed).toBe(true);
    expect(writeEncryptedBackupEntriesMock).toHaveBeenCalledTimes(1);
    expect(fs.existsSync(lockPath)).toBe(false);
  });

  it('reclaims a fallback lock file held by a dead PID on the same host', async () => {
    const backupDir = path.join(tempRoot, 'backups');
    const lockPath = path.join(backupDir, '.auto-backup.lock');
    fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
    const deadPid = 999_991;
    fs.writeFileSync(
      lockPath,
      JSON.stringify({
        instanceId: 'crashed-pid-instance',
        pid: deadPid,
        hostname: os.hostname(),
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
      }),
    );

    const killSpy = jest.spyOn(process, 'kill').mockImplementation((pid: number) => {
      if (pid === deadPid) {
        const error: NodeJS.ErrnoException = new Error('No such process');
        error.code = 'ESRCH';
        throw error;
      }
      return true;
    });

    const task = createTask();
    const executed = await task.executeBackup();

    expect(killSpy).toHaveBeenCalledWith(deadPid, 0);
    expect(executed).toBe(true);
    expect(writeEncryptedBackupEntriesMock).toHaveBeenCalledTimes(1);
    expect(fs.existsSync(lockPath)).toBe(false);
  });

  it('respects an active non-expired fallback lock owned by a live PID', async () => {
    const backupDir = path.join(tempRoot, 'backups');
    const lockPath = path.join(backupDir, '.auto-backup.lock');
    fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
    const activePayload = JSON.stringify({
      instanceId: 'active-other-instance',
      pid: process.pid,
      hostname: os.hostname(),
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
    });
    fs.writeFileSync(lockPath, activePayload);

    const task = createTask();
    const executed = await task.executeBackup();

    expect(executed).toBe(false);
    expect(writeEncryptedBackupEntriesMock).not.toHaveBeenCalled();
    expect(fs.readFileSync(lockPath, 'utf8')).toBe(activePayload);
  });

  it('guards Aliyunpan sync with PostgreSQL advisory lock and skips when contended', async () => {
    const releaseMock = jest.fn().mockResolvedValue(undefined);
    const tryAdvisoryLock = jest
      .fn()
      .mockResolvedValueOnce({ release: releaseMock })
      .mockResolvedValueOnce(null);
    const executeSync = jest.fn().mockResolvedValue({ success: true, message: 'ok' });

    const task = createTask({
      postgresStoreService: { tryAdvisoryLock },
      aliyunpanProvider: { executeSync },
    });

    await expect(task.executeAliyunpanSync()).resolves.toBe(true);
    expect(tryAdvisoryLock).toHaveBeenNthCalledWith(
      1,
      ALIYUNPAN_SYNC_ADVISORY_LOCK_KEY[0],
      ALIYUNPAN_SYNC_ADVISORY_LOCK_KEY[1],
    );
    expect(executeSync).toHaveBeenCalledTimes(1);
    expect(releaseMock).toHaveBeenCalledTimes(1);

    await expect(task.executeAliyunpanSync()).resolves.toBe(false);
    expect(executeSync).toHaveBeenCalledTimes(1);
  });

  it('skips scheduling timers when HH:mm time config is invalid', async () => {
    const task = createTask({
      settingProvider: {
        getAutoBackupSetting: jest.fn().mockResolvedValue({
          enabled: true,
          backupTime: '25:99',
          retentionCount: 5,
          aliyunpan: {
            enabled: true,
            syncTime: 'not-a-time',
            localPath: '/app/static',
            panPath: '/backup/vanblog-static',
          },
        }),
      },
    });

    await task.onModuleInit();

    expect((task as any).backupTimer).toBeNull();
    expect((task as any).aliyunpanTimer).toBeNull();
  });

  it('caps pre-restore snapshots separately and ignores broken symlinks during cleanup', async () => {
    const backupDir = path.join(tempRoot, 'backups');
    fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
    const baseMs = Date.now() - 100_000;

    for (let i = 0; i < PRE_RESTORE_RETENTION_COUNT + 2; i += 1) {
      const filePath = path.join(backupDir, `pre-restore-2026-12-0${i}.vbe`);
      fs.writeFileSync(filePath, 'snapshot');
      const mtime = new Date(baseMs + i * 1_000);
      fs.utimesSync(filePath, mtime, mtime);
    }
    const regularPath = path.join(backupDir, 'vanblog-backup-2026-12-01.vbe');
    fs.writeFileSync(regularPath, 'regular');
    fs.symlinkSync(
      path.join(backupDir, 'missing-target.vbe'),
      path.join(backupDir, 'vanblog-backup-broken.vbe'),
    );

    const task = createTask({
      settingProvider: {
        getAutoBackupSetting: jest.fn().mockResolvedValue({
          enabled: false,
          backupTime: '03:00',
          retentionCount: 10,
          aliyunpan: { enabled: false },
        }),
      },
    });

    await (task as any).cleanupOldBackups();

    const remaining = fs.readdirSync(backupDir).sort();
    const remainingPreRestore = remaining.filter((name) => name.startsWith('pre-restore-'));
    expect(remainingPreRestore).toHaveLength(PRE_RESTORE_RETENTION_COUNT);
    expect(remaining).toContain('vanblog-backup-2026-12-01.vbe');
  });

  it('tie-breaks pre-restore snapshots with identical mtime by descending filename timestamp', async () => {
    const backupDir = path.join(tempRoot, 'backups');
    fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
    const sharedMtime = new Date('2026-12-28T12:00:00.000Z');
    const names = [
      'pre-restore-2026-12-28-120000-001-aaaa1111.vbe',
      'pre-restore-2026-12-28-120000-002-aaaa1111.vbe',
      'pre-restore-2026-12-28-120000-003-aaaa1111.vbe',
      'pre-restore-2026-12-28-120000-004-aaaa1111.vbe',
      'pre-restore-2026-12-28-120000-005-aaaa1111.vbe',
      'pre-restore-2026-12-28-120000-006-aaaa1111.vbe',
      'pre-restore-2026-12-28-120000-007-aaaa1111.vbe',
    ];
    // Write out of order so directory entry ordering cannot accidentally pass.
    for (const name of [...names].reverse()) {
      const filePath = path.join(backupDir, name);
      fs.writeFileSync(filePath, 'snapshot');
      fs.utimesSync(filePath, sharedMtime, sharedMtime);
    }

    const task = createTask();
    await (task as any).cleanupOldBackups();

    const remaining = fs
      .readdirSync(backupDir)
      .filter((name) => name.startsWith('pre-restore-'))
      .sort();
    expect(remaining).toEqual(names.slice(2));
  });
});
