jest.mock('src/config', () => ({
  config: {
    log: '/var/log',
  },
}));

jest.mock('src/provider/static/watermark', () => ({
  addWaterMarkToIMG: jest.fn(),
}));

const writeEncryptedBackupFileMock = jest.fn().mockResolvedValue(undefined);
jest.mock('src/utils/backupCrypto', () => ({
  writeEncryptedBackupFile: (...args: any[]) => writeEncryptedBackupFileMock(...args),
}));

jest.mock('fs', () => ({
  existsSync: jest.fn(() => false),
  mkdirSync: jest.fn(),
  chmodSync: jest.fn(),
  readdirSync: jest.fn(() => []),
  statSync: jest.fn(),
  writeFileSync: jest.fn(),
  renameSync: jest.fn(),
  unlinkSync: jest.fn(),
}));

import * as fs from 'fs';
import { AutoBackupTask } from './auto-backup.task';

describe('AutoBackupTask', () => {
  beforeEach(() => {
    jest
      .spyOn(AutoBackupTask.prototype as any, 'initializeDynamicTasks')
      .mockImplementation(async () => undefined);
  });

  afterEach(() => {
    jest.clearAllMocks();
    jest.restoreAllMocks();
  });

  const createTask = (overrides: Record<string, any> = {}) =>
    new AutoBackupTask(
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
      { getByOption: jest.fn().mockResolvedValue({ moments: [] }), ...overrides.momentProvider } as any,
      { getAll: jest.fn().mockResolvedValue([]), ...overrides.customPageProvider } as any,
      { getAll: jest.fn().mockResolvedValue([]), ...overrides.pipelineProvider } as any,
      { getAllTokens: jest.fn().mockResolvedValue([]), ...overrides.tokenProvider } as any,
      { getAllTools: jest.fn().mockResolvedValue([]), ...overrides.navToolProvider } as any,
      { getAllCategories: jest.fn().mockResolvedValue([]), ...overrides.navCategoryProvider } as any,
      { getAllIcons: jest.fn().mockResolvedValue([]), ...overrides.iconProvider } as any,
      { getConfig: jest.fn().mockResolvedValue(null), ...overrides.aiTaggingProvider } as any,
      { ...overrides.aliyunpanProvider } as any,
      { getByOption: jest.fn().mockResolvedValue({ documents: [] }), ...overrides.documentProvider } as any,
      { getAllForBackup: jest.fn().mockResolvedValue([]), ...overrides.mindMapProvider } as any,
      { exportAllCollections: jest.fn().mockResolvedValue({}), ...overrides.mongoBackupProvider } as any,
      overrides.structuredDataService as any,
    );

  it('stores automatic backups under the non-public log directory', () => {
    const task = createTask();

    expect((task as any).backupDir).toBe('/var/log/backups');
    expect(fs.mkdirSync).toHaveBeenCalledWith('/var/log/backups', {
      recursive: true,
      mode: 0o700,
    });
    expect(fs.chmodSync).toHaveBeenCalledWith('/var/log/backups', 0o700);
  });

  it('lists backup files from the non-public backup directory only', () => {
    (fs.readdirSync as jest.Mock).mockReturnValueOnce([
      'vanblog-backup-a.vbe',
      'vanblog-backup-legacy.json',
      'note.txt',
    ]);
    (fs.statSync as jest.Mock).mockReturnValue({
      size: 123,
      birthtime: new Date('2026-04-13T10:00:00.000Z'),
      mtime: new Date('2026-04-13T11:00:00.000Z'),
    });
    const task = createTask();

    const files = task.getBackupFiles();

    expect(fs.readdirSync).toHaveBeenLastCalledWith('/var/log/backups');
    expect(fs.statSync).toHaveBeenCalledWith('/var/log/backups/vanblog-backup-a.vbe');
    expect(files).toHaveLength(2);
    expect(files[0]).toEqual(
      expect.objectContaining({
        name: 'vanblog-backup-a.vbe',
        size: 123,
      }),
    );
  });

  it('excludes active tokens from automatic json backups', async () => {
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

    expect(writeEncryptedBackupFileMock).toHaveBeenCalledWith(
      expect.stringMatching(
        /^\/var\/log\/backups\/vanblog-backup-\d{4}-\d{2}-\d{2}-\d{6}\.vbe$/,
      ),
      expect.any(Object),
    );
    const payload = writeEncryptedBackupFileMock.mock.calls[0][1];

    expect(payload.tokens).toEqual([]);
    expect(payload.rawCollections).toEqual({
      articles: [{ id: 1, title: 'post' }],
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

  it('exports series from the directly injected StructuredDataService', async () => {
    const exportAllSeriesForBackup = jest.fn().mockResolvedValue({
      series: [{ id: 1, slug: 'notes', title: 'Notes', status: 'published' }],
      seriesItems: [{ seriesId: 1, articleId: 10, position: 1 }],
    });
    const task = createTask({
      structuredDataService: {
        exportAllSeriesForBackup,
      },
    });

    await task.executeBackup();

    expect(exportAllSeriesForBackup).toHaveBeenCalledTimes(1);
    const payload = writeEncryptedBackupFileMock.mock.calls[0][1];
    expect(payload.series).toEqual([{ id: 1, slug: 'notes', title: 'Notes', status: 'published' }]);
    expect(payload.seriesItems).toEqual([{ seriesId: 1, articleId: 10, position: 1 }]);
  });
});
