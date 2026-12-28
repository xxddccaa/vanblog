import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { constants as fsConstants, type Stats } from 'node:fs';
import { chmod, lstat, mkdir, open, readFile, readdir, stat, unlink } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import dayjs from 'dayjs';
import { ArticleProvider } from 'src/provider/article/article.provider';
import { CategoryProvider } from 'src/provider/category/category.provider';
import { DraftProvider } from 'src/provider/draft/draft.provider';
import { MetaProvider } from 'src/provider/meta/meta.provider';
import { TagProvider } from 'src/provider/tag/tag.provider';
import { UserProvider } from 'src/provider/user/user.provider';
import { ViewerProvider } from 'src/provider/viewer/viewer.provider';
import { VisitProvider } from 'src/provider/visit/visit.provider';
import { StaticProvider } from 'src/provider/static/static.provider';
import { SettingProvider } from 'src/provider/setting/setting.provider';
import { MomentProvider } from 'src/provider/moment/moment.provider';
import { CustomPageProvider } from 'src/provider/customPage/customPage.provider';
import { PipelineProvider } from 'src/provider/pipeline/pipeline.provider';
import { TokenProvider } from 'src/provider/token/token.provider';
import { NavToolProvider } from 'src/provider/nav-tool/nav-tool.provider';
import { NavCategoryProvider } from 'src/provider/nav-category/nav-category.provider';
import { IconProvider } from 'src/provider/icon/icon.provider';
import { AITaggingProvider } from 'src/provider/ai-tagging/ai-tagging.provider';
import { AliyunpanProvider } from 'src/provider/aliyunpan/aliyunpan.provider';
import { DocumentProvider } from 'src/provider/document/document.provider';
import { MindMapProvider } from 'src/provider/mindmap/mindmap.provider';
import { MongoBackupProvider } from 'src/provider/mongo-backup/mongo-backup.provider';
import { PostgresStoreService } from 'src/storage/postgres-store.service';
import { StructuredDataService } from 'src/storage/structured-data.service';
import { config } from 'src/config';
import { StatsBufferProvider } from 'src/provider/stats-buffer/stats-buffer.provider';
import {
  getBackupEncryptionSecret,
  writeEncryptedBackupEntries,
} from 'src/utils/backupCrypto';
import { createFullSiteBackupEntryStream } from 'src/provider/backup/backup-exporter';

export const AUTO_BACKUP_ADVISORY_LOCK_KEY: readonly [number, number] = [12686, 2];
export const ALIYUNPAN_SYNC_ADVISORY_LOCK_KEY: readonly [number, number] = [12686, 3];

const AUTO_BACKUP_FALLBACK_LOCK_FILE = '.auto-backup.lock';
const ALIYUNPAN_SYNC_FALLBACK_LOCK_FILE = '.aliyunpan-sync.lock';
const DEFAULT_FALLBACK_LOCK_TTL_MS = 10 * 60 * 1000;
const DEFAULT_FALLBACK_LOCK_CORRUPT_GRACE_MS = 5 * 1000;
const DEFAULT_FALLBACK_RECLAIM_GUARD_TTL_MS = 30 * 1000;
const SCHEDULE_TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;
export const PRE_RESTORE_RETENTION_COUNT = 5;

interface FallbackLockMetadata {
  instanceId: string;
  pid: number;
  hostname: string;
  createdAt: string;
  expiresAt: string;
}

interface StaleLockInspection {
  stale: boolean;
  reason?: string;
  ino?: number;
  mtimeMs?: number;
}

@Injectable()
export class AutoBackupTask implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AutoBackupTask.name);
  private readonly backupDir = path.join(config.log, 'backups');
  private readonly fallbackLockTtlMs = DEFAULT_FALLBACK_LOCK_TTL_MS;
  private readonly fallbackLockCorruptGraceMs = DEFAULT_FALLBACK_LOCK_CORRUPT_GRACE_MS;
  private readonly fallbackReclaimGuardTtlMs = DEFAULT_FALLBACK_RECLAIM_GUARD_TTL_MS;

  private isBackupRunning = false;
  private isAliyunpanSyncRunning = false;
  private destroyed = false;
  private readonly instanceId = `backup-${Date.now()}-${Math.random().toString(36).substring(2)}`;
  private backupTimer: ReturnType<typeof setTimeout> | null = null;
  private aliyunpanTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly articleProvider: ArticleProvider,
    private readonly categoryProvider: CategoryProvider,
    private readonly tagProvider: TagProvider,
    private readonly metaProvider: MetaProvider,
    private readonly draftProvider: DraftProvider,
    private readonly userProvider: UserProvider,
    private readonly viewerProvider: ViewerProvider,
    private readonly visitProvider: VisitProvider,
    private readonly settingProvider: SettingProvider,
    private readonly staticProvider: StaticProvider,
    private readonly momentProvider: MomentProvider,
    private readonly customPageProvider: CustomPageProvider,
    private readonly pipelineProvider: PipelineProvider,
    private readonly tokenProvider: TokenProvider,
    private readonly navToolProvider: NavToolProvider,
    private readonly navCategoryProvider: NavCategoryProvider,
    private readonly iconProvider: IconProvider,
    private readonly aiTaggingProvider: AITaggingProvider,
    private readonly aliyunpanProvider: AliyunpanProvider,
    private readonly documentProvider: DocumentProvider,
    private readonly mindMapProvider: MindMapProvider,
    private readonly mongoBackupProvider: MongoBackupProvider,
    @Optional() private readonly structuredDataService?: StructuredDataService,
    @Optional() private readonly postgresStoreService?: PostgresStoreService,
    @Optional() private readonly statsBufferProvider?: StatsBufferProvider,
  ) {}

  async onModuleInit() {
    this.destroyed = false;
    this.logger.log(`Initializing AutoBackupTask instance: ${this.instanceId}`);
    await this.ensureBackupDirectoryExists();
    await this.initializeDynamicTasks();
  }

  onModuleDestroy() {
    this.destroyed = true;
    if (this.backupTimer) {
      clearTimeout(this.backupTimer);
      this.backupTimer = null;
    }
    if (this.aliyunpanTimer) {
      clearTimeout(this.aliyunpanTimer);
      this.aliyunpanTimer = null;
    }
  }

  private async ensureBackupDirectoryExists() {
    await mkdir(this.backupDir, { recursive: true, mode: 0o700 });
    await chmod(this.backupDir, 0o700);
  }

  async initializeDynamicTasks() {
    try {
      this.logger.log(`Initializing dynamic backup schedules for instance ${this.instanceId}`);
      const backupSetting = await this.getAutoBackupSetting();
      await this.updateBackupSchedule(backupSetting);
      await this.updateAliyunpanSchedule(backupSetting);
    } catch (error: any) {
      this.logger.error(
        `Failed to initialize dynamic backup schedules for instance ${this.instanceId}: ${
          error?.message || error
        }`,
      );
    }
  }

  async updateBackupSchedule(setting: any) {
    if (this.backupTimer) {
      clearTimeout(this.backupTimer);
      this.backupTimer = null;
      this.logger.log(`Instance ${this.instanceId} - cleared previous backup timer`);
    }

    if (setting?.enabled) {
      this.scheduleNextBackup(setting.backupTime);
      this.logger.log(
        `Instance ${this.instanceId} - scheduled daily backup at ${setting.backupTime}`,
      );
    }
  }

  private parseScheduleTime(rawTime: unknown, label: string): { hour: number; minute: number } | null {
    if (typeof rawTime !== 'string') {
      this.logger.warn(
        `Instance ${this.instanceId} - invalid ${label} schedule time (${String(rawTime)}); expected HH:mm`,
      );
      return null;
    }
    const match = SCHEDULE_TIME_PATTERN.exec(rawTime.trim());
    if (!match) {
      this.logger.warn(
        `Instance ${this.instanceId} - invalid ${label} schedule time "${rawTime}"; expected HH:mm`,
      );
      return null;
    }
    return { hour: Number(match[1]), minute: Number(match[2]) };
  }

  private scheduleNextBackup(backupTime: string) {
    const parsed = this.parseScheduleTime(backupTime, 'backup');
    if (!parsed) {
      return;
    }
    const now = dayjs();
    let nextRun = now.hour(parsed.hour).minute(parsed.minute).second(0).millisecond(0);

    if (!nextRun.isAfter(now)) {
      nextRun = nextRun.add(1, 'day');
    }

    const delay = Math.max(1_000, nextRun.diff(now));
    this.logger.log(
      `Instance ${this.instanceId} - next backup at ${nextRun.format(
        'YYYY-MM-DD HH:mm:ss',
      )} (in ${Math.round(delay / 1000 / 60)} minutes)`,
    );

    this.backupTimer = setTimeout(async () => {
      try {
        this.logger.log(`Instance ${this.instanceId} - running scheduled backup`);
        const executed = await this.executeBackup();
        if (executed) {
          await this.cleanupOldBackups();
        }
        this.logger.log(`Instance ${this.instanceId} - scheduled backup finished`);
      } catch (error: any) {
        this.logger.error(
          `Instance ${this.instanceId} - scheduled backup failed: ${error?.message || error}`,
        );
      } finally {
        if (!this.destroyed) {
          this.scheduleNextBackup(backupTime);
        }
      }
    }, delay);
    this.backupTimer.unref?.();
  }

  async updateAliyunpanSchedule(setting: any) {
    if (this.aliyunpanTimer) {
      clearTimeout(this.aliyunpanTimer);
      this.aliyunpanTimer = null;
      this.logger.log(`Instance ${this.instanceId} - cleared previous Aliyunpan sync timer`);
    }

    if (setting?.aliyunpan?.enabled) {
      this.scheduleNextAliyunpanSync(setting.aliyunpan.syncTime);
      this.logger.log(
        `Instance ${this.instanceId} - scheduled daily Aliyunpan sync at ${setting.aliyunpan.syncTime}`,
      );
    }
  }

  private scheduleNextAliyunpanSync(syncTime: string) {
    const parsed = this.parseScheduleTime(syncTime, 'Aliyunpan sync');
    if (!parsed) {
      return;
    }
    const now = dayjs();
    let nextRun = now.hour(parsed.hour).minute(parsed.minute).second(0).millisecond(0);

    if (!nextRun.isAfter(now)) {
      nextRun = nextRun.add(1, 'day');
    }

    const delay = Math.max(1_000, nextRun.diff(now));
    this.logger.log(
      `Instance ${this.instanceId} - next Aliyunpan sync at ${nextRun.format(
        'YYYY-MM-DD HH:mm:ss',
      )} (in ${Math.round(delay / 1000 / 60)} minutes)`,
    );

    this.aliyunpanTimer = setTimeout(async () => {
      try {
        this.logger.log(`Instance ${this.instanceId} - running scheduled Aliyunpan sync`);
        await this.executeAliyunpanSync();
        this.logger.log(`Instance ${this.instanceId} - scheduled Aliyunpan sync finished`);
      } catch (error: any) {
        this.logger.error(
          `Instance ${this.instanceId} - scheduled Aliyunpan sync failed: ${
            error?.message || error
          }`,
        );
      } finally {
        if (!this.destroyed) {
          this.scheduleNextAliyunpanSync(syncTime);
        }
      }
    }, delay);
    this.aliyunpanTimer.unref?.();
  }

  private async getAutoBackupSetting() {
    try {
      return await this.settingProvider.getAutoBackupSetting();
    } catch (error: any) {
      this.logger.warn(
        `Failed to load auto-backup settings, using defaults: ${error?.message || error}`,
      );
      return {
        enabled: false,
        backupTime: '03:00',
        retentionCount: 10,
        aliyunpan: {
          enabled: false,
          syncTime: '03:30',
          localPath: '/app/static',
          panPath: '/backup/vanblog-static',
        },
      };
    }
  }

  private async acquireExecutionLock(
    lockKey: readonly [number, number],
    fallbackLockFileName: string,
  ): Promise<(() => Promise<void>) | null> {
    if (
      this.postgresStoreService &&
      typeof this.postgresStoreService.tryAdvisoryLock === 'function'
    ) {
      try {
        const pgLock = await this.postgresStoreService.tryAdvisoryLock(lockKey[0], lockKey[1]);
        if (!pgLock) {
          // PostgreSQL explicitly reported lock contention; do not bypass it with a local file lock.
          return null;
        }
        return async () => {
          await pgLock.release();
        };
      } catch (error: any) {
        this.logger.warn(
          `PostgreSQL advisory lock (${lockKey[0]}, ${
            lockKey[1]
          }) unavailable, falling back to atomic file lock: ${error?.message || error}`,
        );
      }
    }

    return await this.acquireFallbackFileLock(path.join(this.backupDir, fallbackLockFileName));
  }

  private async acquireFallbackFileLock(lockFilePath: string): Promise<(() => Promise<void>) | null> {
    const created = await this.tryCreateLockFileAtomic(lockFilePath);
    if (created) {
      return this.createFallbackLockReleaser(lockFilePath, created.instanceId);
    }

    const inspection = await this.inspectStaleLock(lockFilePath);
    if (!inspection.stale) {
      return null;
    }

    if (inspection.reason === 'disappeared') {
      const retried = await this.tryCreateLockFileAtomic(lockFilePath);
      return retried ? this.createFallbackLockReleaser(lockFilePath, retried.instanceId) : null;
    }

    const reclaimed = await this.reclaimStaleLockAndAcquire(lockFilePath, inspection);
    return reclaimed ? this.createFallbackLockReleaser(lockFilePath, reclaimed.instanceId) : null;
  }

  private async tryCreateLockFileAtomic(lockFilePath: string): Promise<FallbackLockMetadata | null> {
    await this.ensureBackupDirectoryExists();
    const now = Date.now();
    const metadata: FallbackLockMetadata = {
      instanceId: this.instanceId,
      pid: process.pid,
      hostname: os.hostname(),
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + this.fallbackLockTtlMs).toISOString(),
    };
    const flags = fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_WRONLY;
    let fileHandle: Awaited<ReturnType<typeof open>> | undefined;

    try {
      fileHandle = await open(lockFilePath, flags, 0o600);
      await fileHandle.writeFile(JSON.stringify(metadata), 'utf8');
      return metadata;
    } catch (error: any) {
      if (error?.code === 'EEXIST') {
        return null;
      }
      if (fileHandle !== undefined) {
        try {
          await unlink(lockFilePath);
        } catch (unlinkError: any) {
          if (unlinkError?.code !== 'ENOENT') {
            this.logger.warn(
              `Failed to clean up incomplete fallback lock file ${lockFilePath}: ${
                unlinkError?.message || unlinkError
              }`,
            );
          }
        }
      }
      throw error;
    } finally {
      if (fileHandle !== undefined) {
        try {
          await fileHandle.close();
        } catch (closeError: any) {
          this.logger.warn(
            `Failed to close fallback lock descriptor ${lockFilePath}: ${
              closeError?.message || closeError
            }`,
          );
        }
      }
    }
  }

  private isProcessAlive(pid: number): boolean {
    if (!Number.isInteger(pid) || pid <= 0) {
      return false;
    }
    try {
      process.kill(pid, 0);
      return true;
    } catch (error: any) {
      // EPERM indicates the process exists under another UID.
      if (error?.code === 'EPERM') {
        return true;
      }
      return false;
    }
  }

  private async inspectStaleLock(lockFilePath: string): Promise<StaleLockInspection> {
    let fileStat: Stats;
    try {
      fileStat = await lstat(lockFilePath);
    } catch (error: any) {
      if (error?.code === 'ENOENT') {
        return { stale: true, reason: 'disappeared' };
      }
      throw error;
    }

    if (!fileStat.isFile()) {
      return { stale: false };
    }

    const now = Date.now();
    const ageMs = now - fileStat.mtimeMs;
    let raw: string;
    try {
      raw = await readFile(lockFilePath, 'utf8');
    } catch (error: any) {
      if (error?.code === 'ENOENT') {
        return { stale: true, reason: 'disappeared' };
      }
      throw error;
    }

    let parsed: Partial<FallbackLockMetadata> | null = null;
    try {
      parsed = raw.trim() ? (JSON.parse(raw) as Partial<FallbackLockMetadata>) : null;
    } catch {
      parsed = null;
    }

    if (!parsed) {
      // Allow a short grace window so an in-flight creator can finish flushing metadata.
      if (ageMs >= this.fallbackLockCorruptGraceMs) {
        return {
          stale: true,
          reason: 'corrupt-or-empty',
          ino: fileStat.ino,
          mtimeMs: fileStat.mtimeMs,
        };
      }
      return { stale: false };
    }

    const expiresAtMs = parsed.expiresAt ? Date.parse(parsed.expiresAt) : NaN;
    if (Number.isFinite(expiresAtMs)) {
      if (now >= expiresAtMs) {
        return { stale: true, reason: 'expired', ino: fileStat.ino, mtimeMs: fileStat.mtimeMs };
      }
    } else if (ageMs >= this.fallbackLockTtlMs) {
      return {
        stale: true,
        reason: 'expired-mtime',
        ino: fileStat.ino,
        mtimeMs: fileStat.mtimeMs,
      };
    }

    const sameHost = !parsed.hostname || parsed.hostname === os.hostname();
    if (sameHost && typeof parsed.pid === 'number' && !this.isProcessAlive(parsed.pid)) {
      return {
        stale: true,
        reason: `dead-pid:${parsed.pid}`,
        ino: fileStat.ino,
        mtimeMs: fileStat.mtimeMs,
      };
    }

    return { stale: false };
  }

  private async tryAcquireReclaimGuard(reclaimGuardPath: string): Promise<boolean> {
    const flags = fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_WRONLY;
    const tryOpen = async (): Promise<boolean> => {
      let fileHandle: Awaited<ReturnType<typeof open>> | undefined;
      try {
        fileHandle = await open(reclaimGuardPath, flags, 0o600);
        await fileHandle.writeFile(
          JSON.stringify({ pid: process.pid, createdAt: new Date().toISOString() }),
          'utf8',
        );
        return true;
      } catch (error: any) {
        if (error?.code === 'EEXIST') {
          return false;
        }
        throw error;
      } finally {
        if (fileHandle !== undefined) {
          try {
            await fileHandle.close();
          } catch (closeError: any) {
            this.logger.warn(
              `Failed to close reclaim guard descriptor ${reclaimGuardPath}: ${
                closeError?.message || closeError
              }`,
            );
          }
        }
      }
    };

    if (await tryOpen()) {
      return true;
    }

    try {
      const fileStat = await lstat(reclaimGuardPath);
      if (fileStat.isFile() && Date.now() - fileStat.mtimeMs >= this.fallbackReclaimGuardTtlMs) {
        await unlink(reclaimGuardPath);
        return await tryOpen();
      }
    } catch (error: any) {
      if (error?.code === 'ENOENT') {
        return await tryOpen();
      }
      throw error;
    }
    return false;
  }

  private async reclaimStaleLockAndAcquire(
    lockFilePath: string,
    inspection: StaleLockInspection,
  ): Promise<FallbackLockMetadata | null> {
    const reclaimGuardPath = `${lockFilePath}.reclaim`;
    if (!(await this.tryAcquireReclaimGuard(reclaimGuardPath))) {
      return null;
    }

    try {
      let currentStat: Stats | null = null;
      try {
        currentStat = await lstat(lockFilePath);
      } catch (error: any) {
        if (error?.code !== 'ENOENT') {
          throw error;
        }
      }

      if (currentStat) {
        // Confirm the file still matches the inspected stale inode so we never unlink a new holder's lock.
        const sameInode = inspection.ino !== undefined && currentStat.ino === inspection.ino;
        const sameMtime =
          inspection.mtimeMs !== undefined && currentStat.mtimeMs === inspection.mtimeMs;
        if (!sameInode || !sameMtime) {
          return null;
        }
        this.logger.warn(
          `Instance ${this.instanceId} - removing stale fallback lock ${lockFilePath} (${inspection.reason})`,
        );
        try {
          await unlink(lockFilePath);
        } catch (error: any) {
          if (error?.code !== 'ENOENT') {
            throw error;
          }
        }
      }

      return await this.tryCreateLockFileAtomic(lockFilePath);
    } finally {
      try {
        await unlink(reclaimGuardPath);
      } catch (error: any) {
        if (error?.code !== 'ENOENT') {
          this.logger.warn(
            `Failed to remove reclaim guard ${reclaimGuardPath}: ${error?.message || error}`,
          );
        }
      }
    }
  }

  private createFallbackLockReleaser(
    lockFilePath: string,
    ownerInstanceId: string,
  ): () => Promise<void> {
    let released = false;
    return async () => {
      if (released) {
        return;
      }
      released = true;

      try {
        const fileStat = await lstat(lockFilePath);
        if (!fileStat.isFile()) {
          return;
        }
        const raw = await readFile(lockFilePath, 'utf8');
        const current = JSON.parse(raw) as Partial<FallbackLockMetadata>;
        if (current.instanceId !== ownerInstanceId) {
          return;
        }
      } catch (error: any) {
        if (error?.code !== 'ENOENT') {
          this.logger.warn(
            `Skipped removing fallback lock ${lockFilePath} after ownership read error: ${
              error?.message || error
            }`,
          );
        }
        return;
      }

      try {
        await unlink(lockFilePath);
      } catch (error: any) {
        if (error?.code !== 'ENOENT') {
          this.logger.warn(
            `Failed to remove fallback lock file ${lockFilePath}: ${error?.message || error}`,
          );
        }
      }
    };
  }

  async executeBackup(): Promise<boolean> {
    if (this.isBackupRunning) {
      this.logger.warn(
        `Instance ${this.instanceId} - backup is already running locally, skipping trigger`,
      );
      return false;
    }

    this.isBackupRunning = true;
    let releaseLock: (() => Promise<void>) | null = null;

    try {
      await this.ensureBackupDirectoryExists();
      releaseLock = await this.acquireExecutionLock(
        AUTO_BACKUP_ADVISORY_LOCK_KEY,
        AUTO_BACKUP_FALLBACK_LOCK_FILE,
      );
      if (!releaseLock) {
        this.logger.warn(
          `Instance ${this.instanceId} - backup lock is held by another instance, skipping trigger`,
        );
        return false;
      }

      this.logger.log(`Instance ${this.instanceId} - starting backup`);

      const secret = getBackupEncryptionSecret();
      const { entries } = createFullSiteBackupEntryStream(
        {
          logger: this.logger,
          articleProvider: this.articleProvider,
          categoryProvider: this.categoryProvider,
          tagProvider: this.tagProvider,
          metaProvider: this.metaProvider,
          draftProvider: this.draftProvider,
          userProvider: this.userProvider,
          viewerProvider: this.viewerProvider,
          visitProvider: this.visitProvider,
          settingProvider: this.settingProvider,
          staticProvider: this.staticProvider,
          momentProvider: this.momentProvider,
          customPageProvider: this.customPageProvider,
          pipelineProvider: this.pipelineProvider,
          tokenProvider: this.tokenProvider,
          navToolProvider: this.navToolProvider,
          navCategoryProvider: this.navCategoryProvider,
          iconProvider: this.iconProvider,
          aiTaggingProvider: this.aiTaggingProvider,
          documentProvider: this.documentProvider,
          mindMapProvider: this.mindMapProvider,
          mongoBackupProvider: this.mongoBackupProvider,
          structuredDataService: this.structuredDataService,
          statsBufferProvider: this.statsBufferProvider,
        },
        {
          instanceId: this.instanceId,
          flushReason: 'auto-backup',
        },
      );

      const fileName = `vanblog-backup-${dayjs().format('YYYY-MM-DD-HHmmss')}.vbe`;
      const filePath = path.join(this.backupDir, fileName);

      await writeEncryptedBackupEntries(filePath, entries, secret);

      this.logger.log(`Instance ${this.instanceId} - backup completed: ${fileName}`);
      return true;
    } catch (error: any) {
      this.logger.error(
        `Instance ${this.instanceId} - backup execution failed: ${error?.message || error}`,
      );
      throw error;
    } finally {
      try {
        if (releaseLock) {
          await releaseLock();
        }
      } finally {
        this.isBackupRunning = false;
      }
      this.logger.log(`Instance ${this.instanceId} - backup cleanup finished`);
    }
  }

  private async collectExistingBackupFiles(candidates: string[]) {
    const files: Array<{ name: string; path: string; mtime: Date }> = [];
    for (const file of candidates) {
      const filePath = path.join(this.backupDir, file);
      try {
        const fileStat = await stat(filePath);
        files.push({
          name: file,
          path: filePath,
          mtime: fileStat.mtime,
        });
      } catch (error: any) {
        if (error?.code === 'ENOENT') {
          this.logger.warn(`Skipping vanished backup file or broken symlink: ${file}`);
          continue;
        }
        throw error;
      }
    }
    files.sort(
      (a, b) => b.mtime.getTime() - a.mtime.getTime() || b.name.localeCompare(a.name),
    );
    return files;
  }

  private async deleteExpiredBackupFiles(
    files: Array<{ name: string; path: string; mtime: Date }>,
    retentionCount: number,
    label: string,
  ) {
    const safeKeep = Math.max(0, Math.trunc(retentionCount));
    const filesToDelete = files.slice(safeKeep);
    let deletedCount = 0;

    for (const file of filesToDelete) {
      try {
        await unlink(file.path);
        deletedCount += 1;
        this.logger.log(`Deleted expired ${label}: ${file.name}`);
      } catch (error: any) {
        if (error?.code === 'ENOENT') {
          continue;
        }
        throw error;
      }
    }

    if (deletedCount > 0) {
      this.logger.log(
        `Cleaned up ${deletedCount} expired ${label}(s), keeping latest ${safeKeep}`,
      );
    }
  }

  private async cleanupOldBackups() {
    try {
      const backupSetting = await this.getAutoBackupSetting();
      const entries = await readdir(this.backupDir);
      const regularCandidates = entries.filter(
        (file) =>
          file.startsWith('vanblog-backup-') && (file.endsWith('.vbe') || file.endsWith('.json')),
      );
      const preRestoreCandidates = entries.filter(
        (file) => file.startsWith('pre-restore-') && file.endsWith('.vbe'),
      );

      const regularFiles = await this.collectExistingBackupFiles(regularCandidates);
      await this.deleteExpiredBackupFiles(
        regularFiles,
        Number(backupSetting.retentionCount ?? 10),
        'backup',
      );

      // Retain pre-restore snapshots under a separate cap so restores cannot fill disk unbounded.
      const preRestoreFiles = await this.collectExistingBackupFiles(preRestoreCandidates);
      await this.deleteExpiredBackupFiles(
        preRestoreFiles,
        PRE_RESTORE_RETENTION_COUNT,
        'pre-restore snapshot',
      );
    } catch (error: any) {
      this.logger.error(`Failed to clean up expired backups: ${error?.message || error}`);
    }
  }

  async executeAliyunpanSync(): Promise<boolean> {
    if (this.isAliyunpanSyncRunning) {
      this.logger.warn(
        `Instance ${this.instanceId} - Aliyunpan sync is already running locally, skipping trigger`,
      );
      return false;
    }

    this.isAliyunpanSyncRunning = true;
    let releaseLock: (() => Promise<void>) | null = null;

    try {
      await this.ensureBackupDirectoryExists();
      releaseLock = await this.acquireExecutionLock(
        ALIYUNPAN_SYNC_ADVISORY_LOCK_KEY,
        ALIYUNPAN_SYNC_FALLBACK_LOCK_FILE,
      );
      if (!releaseLock) {
        this.logger.warn(
          `Instance ${this.instanceId} - Aliyunpan sync lock is held by another instance, skipping trigger`,
        );
        return false;
      }

      const backupSetting = await this.getAutoBackupSetting();

      this.logger.log(
        `Starting Aliyunpan sync - localPath: ${backupSetting.aliyunpan.localPath}, panPath: ${backupSetting.aliyunpan.panPath}`,
      );

      const loginStatus = await this.aliyunpanProvider.getLoginStatus();
      if (!loginStatus.isLoggedIn) {
        this.logger.error('Aliyunpan is not logged in; skipping sync');
        return false;
      }

      this.logger.log('Aliyunpan login verified; starting upload...');

      const result = await this.aliyunpanProvider.executeSync(
        backupSetting.aliyunpan.localPath,
        backupSetting.aliyunpan.panPath,
      );

      if (result.success) {
        this.logger.log(`Aliyunpan sync succeeded: ${result.message}`);
        return true;
      }

      this.logger.error(`Aliyunpan sync failed: ${result.message}`);
      return false;
    } catch (error: any) {
      this.logger.error(`Aliyunpan sync threw an error: ${error?.message || error}`);
      return false;
    } finally {
      try {
        if (releaseLock) {
          await releaseLock();
        }
      } finally {
        this.isAliyunpanSyncRunning = false;
      }
    }
  }

  async triggerManualBackup() {
    this.logger.log(`Instance ${this.instanceId} - manual backup triggered`);

    if (this.isBackupRunning) {
      this.logger.warn(
        `Instance ${this.instanceId} - backup is already running, rejecting manual trigger`,
      );
      throw new Error('备份任务正在执行中，请稍后再试');
    }

    const executed = await this.executeBackup();
    if (!executed) {
      throw new Error('备份任务正在执行中，请稍后再试');
    }
    await this.cleanupOldBackups();
  }

  async triggerAliyunpanSync() {
    this.logger.log(`Instance ${this.instanceId} - manual Aliyunpan sync triggered`);
    await this.executeAliyunpanSync();
  }

  async getBackupFiles() {
    try {
      const entries = await readdir(this.backupDir);
      const candidates = entries.filter(
        (file) =>
          file.startsWith('vanblog-backup-') && (file.endsWith('.vbe') || file.endsWith('.json')),
      );
      const files: Array<{ name: string; size: number; createdAt: Date; modifiedAt: Date }> = [];
      for (const file of candidates) {
        const filePath = path.join(this.backupDir, file);
        const fileStat = await stat(filePath);
        files.push({
          name: file,
          size: fileStat.size,
          createdAt: fileStat.birthtime,
          modifiedAt: fileStat.mtime,
        });
      }
      files.sort((a, b) => b.modifiedAt.getTime() - a.modifiedAt.getTime());

      return files;
    } catch (error: any) {
      this.logger.error(`Failed to list backup files: ${error?.message || error}`);
      return [];
    }
  }
}
