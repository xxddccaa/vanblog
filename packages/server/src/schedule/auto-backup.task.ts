import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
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
import { writeEncryptedBackupFile } from 'src/utils/backupCrypto';
import { sanitizeRawCollectionsForBackup } from 'src/provider/backup/backup-payload.helper';

export const AUTO_BACKUP_ADVISORY_LOCK_KEY: readonly [number, number] = [12686, 2];
export const ALIYUNPAN_SYNC_ADVISORY_LOCK_KEY: readonly [number, number] = [12686, 3];

const AUTO_BACKUP_FALLBACK_LOCK_FILE = '.auto-backup.lock';
const ALIYUNPAN_SYNC_FALLBACK_LOCK_FILE = '.aliyunpan-sync.lock';
const DEFAULT_FALLBACK_LOCK_TTL_MS = 10 * 60 * 1000;
const DEFAULT_FALLBACK_LOCK_CORRUPT_GRACE_MS = 5 * 1000;
const DEFAULT_FALLBACK_RECLAIM_GUARD_TTL_MS = 30 * 1000;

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

  private sanitizeTokensForBackup(_tokens: any[]) {
    return [];
  }

  private sanitizeRawCollectionsForBackup(rawCollections: Record<string, any[]>) {
    return sanitizeRawCollectionsForBackup(rawCollections);
  }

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
  ) {}

  async onModuleInit() {
    this.destroyed = false;
    this.logger.log(`Initializing AutoBackupTask instance: ${this.instanceId}`);
    this.ensureBackupDirectoryExists();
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

  private ensureBackupDirectoryExists() {
    if (!fs.existsSync(this.backupDir)) {
      fs.mkdirSync(this.backupDir, { recursive: true, mode: 0o700 });
      this.logger.log(`Created backup directory: ${this.backupDir}`);
    }
    fs.chmodSync(this.backupDir, 0o700);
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

  private scheduleNextBackup(backupTime: string) {
    const [hour, minute] = backupTime.split(':').map(Number);
    const now = dayjs();
    let nextRun = now.hour(hour).minute(minute).second(0).millisecond(0);

    if (nextRun.isBefore(now)) {
      nextRun = nextRun.add(1, 'day');
    }

    const delay = nextRun.diff(now);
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
    const [hour, minute] = syncTime.split(':').map(Number);
    const now = dayjs();
    let nextRun = now.hour(hour).minute(minute).second(0).millisecond(0);

    if (nextRun.isBefore(now)) {
      nextRun = nextRun.add(1, 'day');
    }

    const delay = nextRun.diff(now);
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

    return this.acquireFallbackFileLock(path.join(this.backupDir, fallbackLockFileName));
  }

  private acquireFallbackFileLock(lockFilePath: string): (() => Promise<void>) | null {
    const created = this.tryCreateLockFileAtomic(lockFilePath);
    if (created) {
      return this.createFallbackLockReleaser(lockFilePath, created.instanceId);
    }

    const inspection = this.inspectStaleLock(lockFilePath);
    if (!inspection.stale) {
      return null;
    }

    if (inspection.reason === 'disappeared') {
      const retried = this.tryCreateLockFileAtomic(lockFilePath);
      return retried ? this.createFallbackLockReleaser(lockFilePath, retried.instanceId) : null;
    }

    const reclaimed = this.reclaimStaleLockAndAcquire(lockFilePath, inspection);
    return reclaimed ? this.createFallbackLockReleaser(lockFilePath, reclaimed.instanceId) : null;
  }

  private tryCreateLockFileAtomic(lockFilePath: string): FallbackLockMetadata | null {
    this.ensureBackupDirectoryExists();
    const now = Date.now();
    const metadata: FallbackLockMetadata = {
      instanceId: this.instanceId,
      pid: process.pid,
      hostname: os.hostname(),
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + this.fallbackLockTtlMs).toISOString(),
    };
    const flags = fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY;
    let fd: number | undefined;

    try {
      fd = fs.openSync(lockFilePath, flags, 0o600);
      fs.writeFileSync(fd, JSON.stringify(metadata), 'utf8');
      return metadata;
    } catch (error: any) {
      if (error?.code === 'EEXIST') {
        return null;
      }
      if (fd !== undefined) {
        try {
          fs.unlinkSync(lockFilePath);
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
      if (fd !== undefined) {
        try {
          fs.closeSync(fd);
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

  private inspectStaleLock(lockFilePath: string): StaleLockInspection {
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(lockFilePath);
    } catch (error: any) {
      if (error?.code === 'ENOENT') {
        return { stale: true, reason: 'disappeared' };
      }
      throw error;
    }

    if (!stat.isFile()) {
      return { stale: false };
    }

    const now = Date.now();
    const ageMs = now - stat.mtimeMs;
    let raw: string;
    try {
      raw = fs.readFileSync(lockFilePath, 'utf8');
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
        return { stale: true, reason: 'corrupt-or-empty', ino: stat.ino, mtimeMs: stat.mtimeMs };
      }
      return { stale: false };
    }

    const expiresAtMs = parsed.expiresAt ? Date.parse(parsed.expiresAt) : NaN;
    if (Number.isFinite(expiresAtMs)) {
      if (now >= expiresAtMs) {
        return { stale: true, reason: 'expired', ino: stat.ino, mtimeMs: stat.mtimeMs };
      }
    } else if (ageMs >= this.fallbackLockTtlMs) {
      return { stale: true, reason: 'expired-mtime', ino: stat.ino, mtimeMs: stat.mtimeMs };
    }

    const sameHost = !parsed.hostname || parsed.hostname === os.hostname();
    if (sameHost && typeof parsed.pid === 'number' && !this.isProcessAlive(parsed.pid)) {
      return {
        stale: true,
        reason: `dead-pid:${parsed.pid}`,
        ino: stat.ino,
        mtimeMs: stat.mtimeMs,
      };
    }

    return { stale: false };
  }

  private tryAcquireReclaimGuard(reclaimGuardPath: string): boolean {
    const flags = fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY;
    const tryOpen = (): boolean => {
      let fd: number | undefined;
      try {
        fd = fs.openSync(reclaimGuardPath, flags, 0o600);
        fs.writeFileSync(
          fd,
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
        if (fd !== undefined) {
          try {
            fs.closeSync(fd);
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

    if (tryOpen()) {
      return true;
    }

    try {
      const stat = fs.lstatSync(reclaimGuardPath);
      if (stat.isFile() && Date.now() - stat.mtimeMs >= this.fallbackReclaimGuardTtlMs) {
        fs.unlinkSync(reclaimGuardPath);
        return tryOpen();
      }
    } catch (error: any) {
      if (error?.code === 'ENOENT') {
        return tryOpen();
      }
      throw error;
    }
    return false;
  }

  private reclaimStaleLockAndAcquire(
    lockFilePath: string,
    inspection: StaleLockInspection,
  ): FallbackLockMetadata | null {
    const reclaimGuardPath = `${lockFilePath}.reclaim`;
    if (!this.tryAcquireReclaimGuard(reclaimGuardPath)) {
      return null;
    }

    try {
      let currentStat: fs.Stats | null = null;
      try {
        currentStat = fs.lstatSync(lockFilePath);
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
          fs.unlinkSync(lockFilePath);
        } catch (error: any) {
          if (error?.code !== 'ENOENT') {
            throw error;
          }
        }
      }

      return this.tryCreateLockFileAtomic(lockFilePath);
    } finally {
      try {
        fs.unlinkSync(reclaimGuardPath);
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
        const stat = fs.lstatSync(lockFilePath);
        if (!stat.isFile()) {
          return;
        }
        const raw = fs.readFileSync(lockFilePath, 'utf8');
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
        fs.unlinkSync(lockFilePath);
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
      this.ensureBackupDirectoryExists();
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

      // 获取所有数据
      const [
        articles,
        categories,
        tags,
        meta,
        drafts,
        user,
        users,
        viewer,
        visit,
        staticSetting,
        allSettings,
        staticItems,
        moments,
        customPages,
        pipelines,
        tokens,
        navTools,
        navCategories,
        icons,
        layoutSetting,
        aiTaggingConfig,
        documents,
        mindMaps,
        rawCollections,
        seriesExport,
        commentExport,
      ] = await Promise.all([
        this.articleProvider.getAll('admin', true),
        this.categoryProvider.getAllCategories(true),
        this.tagProvider.getAllTagRecords(),
        this.metaProvider.getAll(),
        this.draftProvider.getAll(),
        this.userProvider.getUser(),
        this.userProvider.getAllUsers(),
        this.viewerProvider.getAll(),
        this.visitProvider.getAll(),
        this.settingProvider.getStaticSetting(),
        this.settingProvider.exportAllSettings(),
        this.staticProvider.exportAll(),
        this.momentProvider
          .getByOption({ page: 1, pageSize: -1 }, false)
          .then((result) => result.moments),
        this.customPageProvider.getAll(true),
        this.pipelineProvider.getAll(),
        this.tokenProvider.getAllTokens(),
        this.navToolProvider.getAllTools(),
        this.navCategoryProvider.getAllCategories(),
        this.iconProvider.getAllIcons(),
        this.settingProvider.getLayoutSetting(),
        this.aiTaggingProvider.getConfig(),
        this.documentProvider
          .getByOption({ page: 1, pageSize: -1 })
          .then((result) => result.documents),
        this.mindMapProvider.getAllForBackup(),
        this.mongoBackupProvider.exportAllCollections(),
        typeof this.structuredDataService?.exportAllSeriesForBackup === 'function'
          ? this.structuredDataService.exportAllSeriesForBackup()
          : Promise.resolve({ series: [], seriesItems: [] }),
        typeof this.structuredDataService?.exportAllCommentsForBackup === 'function'
          ? this.structuredDataService.exportAllCommentsForBackup()
          : Promise.resolve({ comments: [], commentLikes: [] }),
      ]);

      const safeTokens = this.sanitizeTokensForBackup(tokens);
      const safeRawCollections = this.sanitizeRawCollectionsForBackup(rawCollections);
      const rawCollectionCounts = Object.fromEntries(
        Object.entries(safeRawCollections).map(([name, docs]) => [
          name,
          Array.isArray(docs) ? docs.length : 0,
        ]),
      );

      const comments = Array.isArray(commentExport?.comments) ? commentExport.comments : [];
      const commentLikes = Array.isArray(commentExport?.commentLikes)
        ? commentExport.commentLikes
        : [];

      const data = {
        articles,
        tags,
        meta,
        drafts,
        categories,
        user,
        users,
        viewer,
        visit,
        static: staticItems,
        setting: { static: staticSetting },
        settings: allSettings,
        moments,
        customPages,
        pipelines,
        tokens: safeTokens,
        navTools,
        navCategories,
        icons,
        layoutSetting,
        aiTaggingConfig,
        documents,
        mindMaps,
        series: seriesExport?.series || [],
        seriesItems: seriesExport?.seriesItems || [],
        comments,
        commentLikes,
        rawCollections: safeRawCollections,
        mongoCollections: safeRawCollections,
        backupInfo: {
          version: '4.1.0',
          formatVersion: '4.1.0',
          timestamp: new Date().toISOString(),
          instanceId: this.instanceId,
          scope: 'full-site-json',
          contract: 'full-site-backup-json',
          sourceDatabase: 'postgresql',
          dataTypes: [
            'articles',
            'tags',
            'meta',
            'drafts',
            'categories',
            'user',
            'users',
            'viewer',
            'visit',
            'static',
            'setting',
            'settings',
            'moments',
            'customPages',
            'pipelines',
            'tokens',
            'navTools',
            'navCategories',
            'icons',
            'layoutSetting',
            'aiTaggingConfig',
            'documents',
            'mindMaps',
            'series',
            'seriesItems',
            'comments',
            'commentLikes',
            'rawCollections',
            'mongoCollections',
          ],
          counts: {
            articles: articles?.length || 0,
            drafts: drafts?.length || 0,
            moments: moments?.length || 0,
            categories: categories?.length || 0,
            tags: tags?.length || 0,
            customPages: customPages?.length || 0,
            pipelines: pipelines?.length || 0,
            tokens: safeTokens?.length || 0,
            navTools: navTools?.length || 0,
            navCategories: navCategories?.length || 0,
            icons: icons?.length || 0,
            staticItems: staticItems?.length || 0,
            settings: allSettings?.length || 0,
            users: users?.length || 0,
            layoutSetting: layoutSetting ? 1 : 0,
            aiTaggingConfig: aiTaggingConfig ? 1 : 0,
            documents: documents?.length || 0,
            mindMaps: mindMaps?.length || 0,
            series: seriesExport?.series?.length || 0,
            seriesItems: seriesExport?.seriesItems?.length || 0,
            comments: comments.length,
            commentLikes: commentLikes.length,
          },
          rawCollectionCounts,
          mongoCollectionCounts: rawCollectionCounts,
          legacyFields: ['mongoCollections'],
          credentialWarnings: {
            tokensExcluded: true,
            encrypted: true,
            message:
              '备份已使用 AES-256-GCM 加密；登录会话 Token 和 API Token 仍不会导出，恢复后需重新登录并重新创建 API Token。',
          },
        },
      };

      const fileName = `vanblog-backup-${dayjs().format('YYYY-MM-DD-HHmmss')}.vbe`;
      const filePath = path.join(this.backupDir, fileName);

      await writeEncryptedBackupFile(filePath, data);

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

  private async cleanupOldBackups() {
    try {
      const backupSetting = await this.getAutoBackupSetting();
      const files = fs
        .readdirSync(this.backupDir)
        .filter(
          (file) =>
            file.startsWith('vanblog-backup-') && (file.endsWith('.vbe') || file.endsWith('.json')),
        )
        .map((file) => ({
          name: file,
          path: path.join(this.backupDir, file),
          mtime: fs.statSync(path.join(this.backupDir, file)).mtime,
        }))
        .sort((a, b) => b.mtime.getTime() - a.mtime.getTime());

      const filesToDelete = files.slice(backupSetting.retentionCount);

      for (const file of filesToDelete) {
        fs.unlinkSync(file.path);
        this.logger.log(`Deleted expired backup: ${file.name}`);
      }

      if (filesToDelete.length > 0) {
        this.logger.log(
          `Cleaned up ${filesToDelete.length} expired backup(s), keeping latest ${backupSetting.retentionCount}`,
        );
      }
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
      this.ensureBackupDirectoryExists();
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

  getBackupFiles() {
    try {
      const files = fs
        .readdirSync(this.backupDir)
        .filter(
          (file) =>
            file.startsWith('vanblog-backup-') && (file.endsWith('.vbe') || file.endsWith('.json')),
        )
        .map((file) => {
          const filePath = path.join(this.backupDir, file);
          const stats = fs.statSync(filePath);
          return {
            name: file,
            size: stats.size,
            createdAt: stats.birthtime,
            modifiedAt: stats.mtime,
          };
        })
        .sort((a, b) => b.modifiedAt.getTime() - a.modifiedAt.getTime());

      return files;
    } catch (error: any) {
      this.logger.error(`Failed to list backup files: ${error?.message || error}`);
      return [];
    }
  }
}
