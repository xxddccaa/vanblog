import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BadRequestException } from '@nestjs/common';
import { config } from 'src/config';
import { AutoBackupController } from './auto-backup.controller';

describe('AutoBackupController', () => {
  const originalStaticPath = config.staticPath;
  const originalLogPath = config.log;
  const originalDemo = config.demo;

  afterEach(() => {
    config.staticPath = originalStaticPath;
    config.log = originalLogPath;
    config.demo = originalDemo;
    jest.clearAllMocks();
  });

  const createController = () => {
    const settingProvider = {
      updateAutoBackupSetting: jest.fn(),
      getAutoBackupSetting: jest.fn(),
    };
    const autoBackupTask = {
      updateBackupSchedule: jest.fn(),
      updateAliyunpanSchedule: jest.fn(),
      getBackupFiles: jest.fn().mockResolvedValue([]),
    };
    const aliyunpanProvider = {
      completeLogin: jest.fn().mockResolvedValue({ success: true, message: 'ok' }),
      testConnection: jest.fn().mockResolvedValue({ success: true, message: 'ok' }),
      executeSync: jest.fn().mockResolvedValue({ success: true, message: 'ok' }),
    };
    return {
      controller: new AutoBackupController(
        settingProvider as any,
        autoBackupTask as any,
        aliyunpanProvider as any,
      ),
      settingProvider,
      autoBackupTask,
      aliyunpanProvider,
    };
  };

  it('rejects invalid clock values and retention counts at runtime', async () => {
    const { controller, settingProvider } = createController();

    await expect(
      controller.updateSetting({
        enabled: true,
        backupTime: '25:99',
        retentionCount: 0,
        aliyunpan: {
          enabled: false,
          syncTime: '03:30',
          localPath: '/app/static',
          panPath: '/backup',
        },
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(settingProvider.updateAutoBackupSetting).not.toHaveBeenCalled();
  });

  it('accepts a valid automatic backup schedule', async () => {
    const { controller, settingProvider } = createController();
    const setting = {
      enabled: true,
      backupTime: '03:00',
      retentionCount: 10,
      aliyunpan: {
        enabled: true,
        syncTime: '03:30',
        localPath: '/app/static',
        panPath: '/backup',
      },
    };

    await expect(controller.updateSetting(setting)).resolves.toEqual({
      statusCode: 200,
      data: '设置更新成功，定时任务已重新安排！',
    });
    expect(settingProvider.updateAutoBackupSetting).toHaveBeenCalledWith(setting);
  });

  it('rejects out-of-bounds localPath, symlink escapes, and flag-injected panPath with 400', async () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vanblog-autobackup-spec-'));
    const staticDir = path.join(tempRoot, 'static');
    const logDir = path.join(tempRoot, 'log');
    const outsideDir = path.join(tempRoot, 'outside');
    const escapeLink = path.join(staticDir, 'escape-link');
    fs.mkdirSync(staticDir, { recursive: true });
    fs.mkdirSync(path.join(logDir, 'backups'), { recursive: true });
    fs.mkdirSync(outsideDir, { recursive: true });
    fs.symlinkSync(outsideDir, escapeLink);
    config.staticPath = staticDir;
    config.log = logDir;

    try {
      const { controller, settingProvider } = createController();
      const base = {
        enabled: true,
        backupTime: '03:00',
        retentionCount: 10,
      };

      await expect(
        controller.updateSetting({
          ...base,
          aliyunpan: {
            enabled: true,
            syncTime: '03:30',
            localPath: outsideDir,
            panPath: '/backup',
          },
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      await expect(
        controller.updateSetting({
          ...base,
          aliyunpan: {
            enabled: true,
            syncTime: '03:30',
            localPath: path.join(staticDir, '..', 'outside'),
            panPath: '/backup',
          },
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      await expect(
        controller.updateSetting({
          ...base,
          aliyunpan: {
            enabled: true,
            syncTime: '03:30',
            localPath: escapeLink,
            panPath: '/backup',
          },
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      await expect(
        controller.updateSetting({
          ...base,
          aliyunpan: {
            enabled: true,
            syncTime: '03:30',
            localPath: staticDir,
            panPath: '--overwrite',
          },
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      await expect(
        controller.updateSetting({
          ...base,
          aliyunpan: {
            enabled: true,
            syncTime: '03:30',
            localPath: staticDir,
            panPath: 'relative/path',
          },
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(settingProvider.updateAutoBackupSetting).not.toHaveBeenCalled();
    } finally {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  it('rejects manual sync with 400 when stored aliyunpan paths are unsafe', async () => {
    const { controller, settingProvider, aliyunpanProvider } = createController();
    settingProvider.getAutoBackupSetting.mockResolvedValue({
      enabled: true,
      backupTime: '03:00',
      retentionCount: 10,
      aliyunpan: {
        enabled: true,
        syncTime: '03:30',
        localPath: '/etc/passwd',
        panPath: '/backup',
      },
    });

    await expect(controller.triggerAliyunpanSync()).rejects.toBeInstanceOf(BadRequestException);
    expect(aliyunpanProvider.executeSync).not.toHaveBeenCalled();
  });

  it('blocks completeAliyunpanLogin and testAliyunpanConnection in demo mode', async () => {
    config.demo = true;
    const { controller, aliyunpanProvider } = createController();

    await expect(controller.completeAliyunpanLogin()).resolves.toEqual({
      statusCode: 401,
      message: '演示站禁止执行此操作！',
    });
    await expect(controller.testAliyunpanConnection()).resolves.toEqual({
      statusCode: 401,
      message: '演示站禁止执行此操作！',
    });
    expect(aliyunpanProvider.completeLogin).not.toHaveBeenCalled();
    expect(aliyunpanProvider.testConnection).not.toHaveBeenCalled();
  });

  it('awaits async backup file listings from AutoBackupTask', async () => {
    const { controller, autoBackupTask } = createController();
    const expectedFiles = [{ name: 'vanblog-backup-2026-12-26-030000.vbe', size: 128 }];
    autoBackupTask.getBackupFiles.mockResolvedValueOnce(expectedFiles);

    await expect(controller.getBackupFiles()).resolves.toEqual({
      statusCode: 200,
      data: expectedFiles,
    });
    expect(autoBackupTask.getBackupFiles).toHaveBeenCalledTimes(1);
  });
});
