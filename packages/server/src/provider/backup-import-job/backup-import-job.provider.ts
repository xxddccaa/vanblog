import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { CacheProvider } from '../cache/cache.provider';

export type BackupImportJobStatus = 'queued' | 'running' | 'completed' | 'failed';
export type BackupImportStageStatus = 'pending' | 'running' | 'completed' | 'skipped';

export interface BackupImportStage {
  key: string;
  label: string;
  total: number;
  completed: number;
  status: BackupImportStageStatus;
  detail?: string;
}

export interface BackupImportJob {
  id: string;
  status: BackupImportJobStatus;
  progress: number;
  message: string;
  currentStageKey?: string;
  currentStageLabel?: string;
  currentStageDetail?: string;
  createdAt: string;
  startedAt?: string;
  updatedAt: string;
  lastHeartbeatAt?: string;
  finishedAt?: string;
  stages: BackupImportStage[];
  summary?: Record<string, any>;
  result?: Record<string, any>;
  error?: string;
}

export type CreateBackupImportJobResult =
  | { created: true; job: BackupImportJob }
  | { created: false; job: BackupImportJob | null };

const JOB_PREFIX = 'vanblog:backup-import:job:';
export const BACKUP_IMPORT_ACTIVE_JOB_KEY = 'vanblog:backup-import:active';
export const BACKUP_IMPORT_JOB_TTL_SECONDS = 60 * 60 * 24;
export const BACKUP_IMPORT_ACTIVE_LOCK_TTL_SECONDS = 120;
export const BACKUP_IMPORT_HEARTBEAT_INTERVAL_MS = 30_000;

@Injectable()
export class BackupImportJobProvider implements OnModuleDestroy {
  private readonly logger = new Logger(BackupImportJobProvider.name);
  private readonly heartbeatTimers = new Map<string, ReturnType<typeof setInterval>>();
  private readonly jobQueues = new Map<string, Promise<unknown>>();

  constructor(private readonly cacheProvider: CacheProvider) {}

  onModuleDestroy() {
    for (const timer of this.heartbeatTimers.values()) {
      clearInterval(timer);
    }
    this.heartbeatTimers.clear();
  }

  private runSerialized<T>(jobId: string, operation: () => Promise<T>): Promise<T> {
    const previous = this.jobQueues.get(jobId) ?? Promise.resolve();
    const current = previous.catch(() => undefined).then(operation);
    const tail = current.catch(() => undefined);
    this.jobQueues.set(jobId, tail);
    void tail.finally(() => {
      if (this.jobQueues.get(jobId) === tail) {
        this.jobQueues.delete(jobId);
      }
    });
    return current;
  }

  private getJobKey(jobId: string) {
    return `${JOB_PREFIX}${jobId}`;
  }

  private normalizeStages(stages: Array<{ key: string; label: string; total?: number }>) {
    return stages.map((stage) => ({
      key: stage.key,
      label: stage.label,
      total: Math.max(1, Number(stage.total) || 1),
      completed: 0,
      status: 'pending' as BackupImportStageStatus,
    }));
  }

  private computeProgress(stages: BackupImportStage[]) {
    const totalUnits = stages.reduce((sum, stage) => sum + Math.max(1, stage.total || 1), 0);
    if (!totalUnits) {
      return 0;
    }
    const completedUnits = stages.reduce((sum, stage) => {
      const stageTotal = Math.max(1, stage.total || 1);
      if (stage.status === 'completed' || stage.status === 'skipped') {
        return sum + stageTotal;
      }
      return sum + Math.min(stage.completed || 0, stageTotal);
    }, 0);
    return Math.max(0, Math.min(100, Math.round((completedUnits / totalUnits) * 100)));
  }

  private isJobStale(job: BackupImportJob): boolean {
    const lastActivityRaw = job.lastHeartbeatAt || job.updatedAt || job.createdAt;
    const lastActivityMs = Date.parse(lastActivityRaw);
    if (!Number.isFinite(lastActivityMs)) {
      return true;
    }
    return Date.now() - lastActivityMs >= BACKUP_IMPORT_ACTIVE_LOCK_TTL_SECONDS * 1000;
  }

  private startHeartbeat(jobId: string) {
    this.stopHeartbeat(jobId);
    const timer = setInterval(() => {
      void this.heartbeat(jobId).catch((error: any) => {
        this.logger.warn(
          `Failed to renew backup import lock for ${jobId}: ${error?.message || error}`,
        );
      });
    }, BACKUP_IMPORT_HEARTBEAT_INTERVAL_MS);
    timer.unref?.();
    this.heartbeatTimers.set(jobId, timer);
  }

  private stopHeartbeat(jobId: string) {
    const timer = this.heartbeatTimers.get(jobId);
    if (timer) {
      clearInterval(timer);
      this.heartbeatTimers.delete(jobId);
    }
  }

  private async renewActiveLock(jobId: string): Promise<boolean> {
    return await this.cacheProvider.renewIfValue(
      BACKUP_IMPORT_ACTIVE_JOB_KEY,
      jobId,
      BACKUP_IMPORT_ACTIVE_LOCK_TTL_SECONDS,
    );
  }

  async ensureLockOwnership(jobId: string): Promise<boolean> {
    return await this.renewActiveLock(jobId);
  }

  private async saveJob(
    job: BackupImportJob,
    options: { renewLock?: boolean; shouldRenewLock?: () => boolean } = {},
  ) {
    const nowIso = new Date().toISOString();
    job.progress = this.computeProgress(job.stages);
    job.updatedAt = nowIso;
    const canRenew = options.renewLock && (!options.shouldRenewLock || options.shouldRenewLock());
    if (canRenew) {
      job.lastHeartbeatAt = nowIso;
    }
    await this.cacheProvider.set(this.getJobKey(job.id), job, BACKUP_IMPORT_JOB_TTL_SECONDS);
    if (
      canRenew &&
      (job.status === 'queued' || job.status === 'running') &&
      (!options.shouldRenewLock || options.shouldRenewLock())
    ) {
      await this.renewActiveLock(job.id);
    }
    return job;
  }

  async createJob(
    stages: Array<{ key: string; label: string; total?: number }>,
    summary?: Record<string, any>,
    options: { message?: string } = {},
  ): Promise<CreateBackupImportJobResult> {
    const jobId = randomUUID();
    const now = new Date().toISOString();
    const job: BackupImportJob = {
      id: jobId,
      status: 'queued',
      progress: 0,
      message: options.message || '备份文件已接收，等待开始导入',
      createdAt: now,
      updatedAt: now,
      lastHeartbeatAt: now,
      stages: this.normalizeStages(stages),
      summary,
    };
    try {
      await this.saveJob(job);
      let lockAcquired = await this.cacheProvider.setIfAbsent(
        BACKUP_IMPORT_ACTIVE_JOB_KEY,
        jobId,
        BACKUP_IMPORT_ACTIVE_LOCK_TTL_SECONDS,
        { failClosedOnError: true },
      );
      if (!lockAcquired) {
        // Reclaim a stale or finished lock once before rejecting the new import request.
        const activeJob = await this.getActiveJob();
        if (!activeJob) {
          lockAcquired = await this.cacheProvider.setIfAbsent(
            BACKUP_IMPORT_ACTIVE_JOB_KEY,
            jobId,
            BACKUP_IMPORT_ACTIVE_LOCK_TTL_SECONDS,
            { failClosedOnError: true },
          );
        }
        if (!lockAcquired) {
          await this.cacheProvider.del(this.getJobKey(jobId));
          return {
            created: false,
            job: activeJob ?? (await this.getActiveJob()),
          };
        }
      }
      this.startHeartbeat(jobId);
    } catch (error) {
      this.stopHeartbeat(jobId);
      await this.cacheProvider.delIfValue(BACKUP_IMPORT_ACTIVE_JOB_KEY, job.id);
      await this.cacheProvider.del(this.getJobKey(job.id));
      throw error;
    }
    return {
      created: true,
      job,
    };
  }

  async heartbeat(jobId: string) {
    return await this.runSerialized(jobId, async () => {
      if (!this.heartbeatTimers.has(jobId)) {
        return null;
      }
      const job = await this.getJob(jobId);
      // Re-check timer membership after async reads so a concurrent stopHeartbeat skips stale writes.
      if (!this.heartbeatTimers.has(jobId)) {
        return null;
      }
      if (!job || (job.status !== 'queued' && job.status !== 'running')) {
        this.stopHeartbeat(jobId);
        return null;
      }
      return await this.saveJob(job, {
        renewLock: true,
        shouldRenewLock: () => this.heartbeatTimers.has(jobId),
      });
    });
  }

  async updateJobPlan(
    jobId: string,
    stages: Array<{ key: string; label: string; total?: number }>,
    summary?: Record<string, any>,
  ) {
    return await this.updateJob(
      jobId,
      (job) => {
        if (job.status === 'completed' || job.status === 'failed') {
          return job;
        }
        job.stages = this.normalizeStages(stages);
        job.summary = summary ? { ...(job.summary || {}), ...summary } : job.summary;
      },
      { renewLock: true },
    );
  }

  async updateJobSummary(jobId: string, patch: Record<string, any>) {
    return await this.updateJob(
      jobId,
      (job) => {
        if (job.status === 'completed' || job.status === 'failed') {
          return job;
        }
        job.summary = { ...(job.summary || {}), ...patch };
      },
      { renewLock: true },
    );
  }

  async discardJob(jobId: string) {
    this.stopHeartbeat(jobId);
    await this.runSerialized(jobId, async () => {
      await this.cacheProvider.delIfValue(BACKUP_IMPORT_ACTIVE_JOB_KEY, jobId);
      await this.cacheProvider.del(this.getJobKey(jobId));
    });
  }

  async getJob(jobId: string) {
    if (!jobId) {
      return null;
    }
    return (await this.cacheProvider.get(this.getJobKey(jobId))) as BackupImportJob | null;
  }

  async getActiveJob() {
    const activeJobId = await this.cacheProvider.get(BACKUP_IMPORT_ACTIVE_JOB_KEY);
    if (!activeJobId) {
      return null;
    }
    const job = await this.getJob(activeJobId);
    if (!job || (job.status !== 'queued' && job.status !== 'running') || this.isJobStale(job)) {
      this.stopHeartbeat(activeJobId);
      await this.cacheProvider.delIfValue(BACKUP_IMPORT_ACTIVE_JOB_KEY, activeJobId);
      return null;
    }
    return job;
  }

  private async updateJobUnserialized(
    jobId: string,
    updater: (job: BackupImportJob) => BackupImportJob | void,
    options: { renewLock?: boolean } = {},
  ) {
    const job = await this.getJob(jobId);
    if (!job) {
      return null;
    }
    const next = updater(job) || job;
    await this.saveJob(next, options);
    return next;
  }

  private async updateJob(
    jobId: string,
    updater: (job: BackupImportJob) => BackupImportJob | void,
    options: { renewLock?: boolean } = {},
  ) {
    return await this.runSerialized(jobId, async () => {
      return await this.updateJobUnserialized(jobId, updater, options);
    });
  }

  async markRunning(jobId: string, message = '开始后台导入') {
    return await this.updateJob(
      jobId,
      (job) => {
        job.status = 'running';
        job.message = message;
        job.startedAt = job.startedAt || new Date().toISOString();
      },
      { renewLock: true },
    );
  }

  async startStage(jobId: string, stageKey: string, detail?: string) {
    return await this.updateJob(
      jobId,
      (job) => {
        const stage = job.stages.find((item) => item.key === stageKey);
        if (!stage) {
          return;
        }
        stage.status = 'running';
        stage.detail = detail;
        job.currentStageKey = stage.key;
        job.currentStageLabel = stage.label;
        job.currentStageDetail = detail;
        job.message = `${stage.label}${detail ? `：${detail}` : ''}`;
      },
      { renewLock: true },
    );
  }

  async advanceStage(jobId: string, stageKey: string, completed: number, detail?: string) {
    return await this.updateJob(
      jobId,
      (job) => {
        const stage = job.stages.find((item) => item.key === stageKey);
        if (!stage) {
          return;
        }
        stage.status = 'running';
        stage.completed = Math.max(0, Math.min(stage.total, completed));
        stage.detail = detail;
        job.currentStageKey = stage.key;
        job.currentStageLabel = stage.label;
        job.currentStageDetail = detail;
        job.message = `${stage.label} ${stage.completed}/${stage.total}${detail ? ` - ${detail}` : ''}`;
      },
      { renewLock: true },
    );
  }

  async completeStage(jobId: string, stageKey: string, detail?: string) {
    return await this.updateJob(
      jobId,
      (job) => {
        const stage = job.stages.find((item) => item.key === stageKey);
        if (!stage) {
          return;
        }
        stage.status = 'completed';
        stage.completed = stage.total;
        stage.detail = detail;
        job.currentStageKey = stage.key;
        job.currentStageLabel = stage.label;
        job.currentStageDetail = detail;
        job.message = `${stage.label}完成${detail ? `：${detail}` : ''}`;
      },
      { renewLock: true },
    );
  }

  async skipStage(jobId: string, stageKey: string, detail?: string) {
    return await this.updateJob(
      jobId,
      (job) => {
        const stage = job.stages.find((item) => item.key === stageKey);
        if (!stage) {
          return;
        }
        stage.status = 'skipped';
        stage.completed = stage.total;
        stage.detail = detail;
        job.message = detail || `${stage.label}已跳过`;
      },
      { renewLock: true },
    );
  }

  async completeJob(jobId: string, result?: Record<string, any>, message = '导入完成') {
    this.stopHeartbeat(jobId);
    return await this.runSerialized(jobId, async () => {
      try {
        return await this.updateJobUnserialized(jobId, (current) => {
          if (current.status === 'completed' || current.status === 'failed') {
            return current;
          }
          current.status = 'completed';
          current.progress = 100;
          current.message = message;
          current.finishedAt = new Date().toISOString();
          current.result = result;
          current.currentStageDetail = undefined;
          current.stages = current.stages.map((stage) => ({
            ...stage,
            status: stage.status === 'pending' ? 'skipped' : stage.status,
            completed: stage.status === 'pending' ? stage.total : Math.max(stage.completed, stage.total),
          }));
        });
      } finally {
        await this.cacheProvider.delIfValue(BACKUP_IMPORT_ACTIVE_JOB_KEY, jobId);
      }
    });
  }

  async failJob(jobId: string, error: string) {
    this.stopHeartbeat(jobId);
    return await this.runSerialized(jobId, async () => {
      try {
        return await this.updateJobUnserialized(jobId, (current) => {
          if (current.status === 'completed' || current.status === 'failed') {
            return current;
          }
          current.status = 'failed';
          current.message = `导入失败：${error}`;
          current.error = error;
          current.finishedAt = new Date().toISOString();
        });
      } finally {
        await this.cacheProvider.delIfValue(BACKUP_IMPORT_ACTIVE_JOB_KEY, jobId);
      }
    });
  }
}
