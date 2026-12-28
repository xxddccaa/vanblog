import {
  BACKUP_IMPORT_ACTIVE_JOB_KEY,
  BACKUP_IMPORT_ACTIVE_LOCK_TTL_SECONDS,
  BACKUP_IMPORT_HEARTBEAT_INTERVAL_MS,
  BackupImportJobProvider,
} from './backup-import-job.provider';

describe('BackupImportJobProvider', () => {
  const createdProviders: BackupImportJobProvider[] = [];

  afterEach(() => {
    for (const provider of createdProviders.splice(0)) {
      provider.onModuleDestroy();
    }
    jest.useRealTimers();
  });

  const createProvider = () => {
    const store = new Map<string, any>();
    const cacheProvider = {
      get: jest.fn(async (key: string) => (store.has(key) ? store.get(key) : null)),
      set: jest.fn(async (key: string, value: any) => {
        store.set(key, value);
      }),
      del: jest.fn(async (key: string) => {
        store.delete(key);
      }),
      setIfAbsent: jest.fn(async (key: string, value: any) => {
        if (store.has(key)) return false;
        store.set(key, value);
        return true;
      }),
      delIfValue: jest.fn(async (key: string, value: any) => {
        if (store.get(key) !== value) return false;
        store.delete(key);
        return true;
      }),
      renewIfValue: jest.fn(async (key: string, value: any, _ttlSeconds: number) => {
        if (store.get(key) !== value) return false;
        return true;
      }),
    };

    const provider = new BackupImportJobProvider(cacheProvider as any);
    createdProviders.push(provider);
    return {
      provider,
      cacheProvider,
      store,
    };
  };

  it('tracks queued, running and completed progress for staged imports', async () => {
    const { provider } = createProvider();

    const created = await provider.createJob([
      { key: 'articles', label: '恢复文章', total: 4 },
      { key: 'analytics', label: '访问统计', total: 2 },
    ]);

    expect(created.created).toBe(true);
    expect(created.job.status).toBe('queued');
    expect(created.job.progress).toBe(0);

    await provider.markRunning(created.job.id, '开始导入');
    await provider.startStage(created.job.id, 'articles', '准备导入文章');
    await provider.advanceStage(created.job.id, 'articles', 2, '已处理一半');

    let running = await provider.getJob(created.job.id);
    expect(running?.status).toBe('running');
    expect(running?.currentStageKey).toBe('articles');
    expect(running?.progress).toBe(33);

    await provider.completeStage(created.job.id, 'articles', '文章已恢复');
    await provider.skipStage(created.job.id, 'analytics', '默认跳过统计数据');
    await provider.completeJob(created.job.id, { imported: true }, '导入完成');

    const completed = await provider.getJob(created.job.id);
    expect(completed?.status).toBe('completed');
    expect(completed?.progress).toBe(100);
    expect(completed?.result).toEqual({ imported: true });
    expect(completed?.stages).toEqual([
      expect.objectContaining({ key: 'articles', status: 'completed', completed: 4 }),
      expect.objectContaining({ key: 'analytics', status: 'skipped', completed: 2 }),
    ]);
    expect(await provider.getActiveJob()).toBeNull();
  });

  it('rejects a second queued job while one import is already active', async () => {
    const { provider } = createProvider();

    const first = await provider.createJob([{ key: 'meta', label: '恢复站点信息', total: 1 }]);
    const second = await provider.createJob([{ key: 'meta', label: '恢复站点信息', total: 1 }]);

    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.job?.id).toBe(first.job.id);

    await provider.failJob(first.job.id, '导入失败');

    const third = await provider.createJob([{ key: 'meta', label: '恢复站点信息', total: 1 }]);
    expect(third.created).toBe(true);
    expect(third.job.id).not.toBe(first.job.id);
  });

  it('uses an atomic cache lock so concurrent creates cannot both start', async () => {
    const { provider } = createProvider();
    const [first, second] = await Promise.all([
      provider.createJob([{ key: 'meta', label: '恢复站点信息', total: 1 }]),
      provider.createJob([{ key: 'meta', label: '恢复站点信息', total: 1 }]),
    ]);

    expect([first.created, second.created].filter(Boolean)).toHaveLength(1);
    expect([first.created, second.created].filter((value) => !value)).toHaveLength(1);
  });

  it('keeps terminal jobs immutable so later duplicate updates cannot overwrite the final state', async () => {
    const { provider } = createProvider();

    const created = await provider.createJob([{ key: 'meta', label: '恢复站点信息', total: 1 }]);
    await provider.markRunning(created.job.id, '开始导入');
    await provider.completeJob(created.job.id, { imported: true }, '导入完成');
    await provider.failJob(created.job.id, '迟到的失败');
    await provider.completeJob(created.job.id, { imported: false }, '重复完成');

    const finished = await provider.getJob(created.job.id);
    expect(finished?.status).toBe('completed');
    expect(finished?.message).toBe('导入完成');
    expect(finished?.result).toEqual({ imported: true });
    expect(finished?.error).toBeUndefined();
  });

  it('uses a short lease TTL on the active lock and renews it on stage updates and heartbeats', async () => {
    jest.useFakeTimers();
    const { provider, cacheProvider } = createProvider();

    const created = await provider.createJob([{ key: 'articles', label: '恢复文章', total: 2 }]);
    expect(created.created).toBe(true);
    expect(cacheProvider.setIfAbsent).toHaveBeenCalledWith(
      BACKUP_IMPORT_ACTIVE_JOB_KEY,
      created.job.id,
      BACKUP_IMPORT_ACTIVE_LOCK_TTL_SECONDS,
      { failClosedOnError: true },
    );
    expect(BACKUP_IMPORT_ACTIVE_LOCK_TTL_SECONDS).toBe(120);

    await provider.startStage(created.job.id, 'articles', '开始恢复文章');
    expect(cacheProvider.renewIfValue).toHaveBeenCalledWith(
      BACKUP_IMPORT_ACTIVE_JOB_KEY,
      created.job.id,
      BACKUP_IMPORT_ACTIVE_LOCK_TTL_SECONDS,
    );

    const renewsBeforeHeartbeat = cacheProvider.renewIfValue.mock.calls.filter(
      ([key]) => key === BACKUP_IMPORT_ACTIVE_JOB_KEY,
    ).length;

    jest.advanceTimersByTime(BACKUP_IMPORT_HEARTBEAT_INTERVAL_MS);
    for (let i = 0; i < 6; i += 1) {
      await Promise.resolve();
    }

    const renewsAfterHeartbeat = cacheProvider.renewIfValue.mock.calls.filter(
      ([key]) => key === BACKUP_IMPORT_ACTIVE_JOB_KEY,
    ).length;
    expect(renewsAfterHeartbeat).toBeGreaterThan(renewsBeforeHeartbeat);

    await provider.completeJob(created.job.id);
    expect(cacheProvider.delIfValue).toHaveBeenCalledWith(
      BACKUP_IMPORT_ACTIVE_JOB_KEY,
      created.job.id,
    );
  });

  it('reclaims a stale active lock whose heartbeat exceeded the short lease window', async () => {
    const { provider, store } = createProvider();

    const first = await provider.createJob([{ key: 'meta', label: '恢复站点信息', total: 1 }]);
    expect(first.created).toBe(true);

    const staleTime = new Date(
      Date.now() - (BACKUP_IMPORT_ACTIVE_LOCK_TTL_SECONDS + 30) * 1000,
    ).toISOString();
    const jobKey = `vanblog:backup-import:job:${first.job.id}`;
    store.set(jobKey, {
      ...store.get(jobKey),
      updatedAt: staleTime,
      lastHeartbeatAt: staleTime,
    });

    const second = await provider.createJob([{ key: 'meta', label: '恢复站点信息', total: 1 }]);
    expect(second.created).toBe(true);
    expect(second.job.id).not.toBe(first.job.id);
    expect(store.get(BACKUP_IMPORT_ACTIVE_JOB_KEY)).toBe(second.job.id);
  });

  it('returns job as null without throwing when active lock disappears before lookup', async () => {
    const { provider, cacheProvider } = createProvider();
    cacheProvider.setIfAbsent.mockResolvedValue(false);
    cacheProvider.get.mockResolvedValue(null);

    const result = await provider.createJob([{ key: 'meta', label: '恢复站点信息', total: 1 }]);
    expect(result).toEqual({
      created: false,
      job: null,
    });
  });

  it('supports updating job plan, summary metadata, and discarding precheck jobs cleanly', async () => {
    const { provider, store } = createProvider();
    const created = await provider.createJob([], { source: 'async-import' });
    expect(created.created).toBe(true);

    await provider.updateJobPlan(
      created.job.id,
      [{ key: 'articles', label: '恢复文章', total: 3 }],
      { backupVersion: '4.1.0' },
    );
    await provider.updateJobSummary(created.job.id, {
      preRestoreSnapshot: { name: 'pre-restore-test.vbe', path: '/tmp/pre-restore-test.vbe' },
    });

    const updated = await provider.getJob(created.job.id);
    expect(updated?.stages).toHaveLength(1);
    expect(updated?.summary).toEqual({
      source: 'async-import',
      backupVersion: '4.1.0',
      preRestoreSnapshot: { name: 'pre-restore-test.vbe', path: '/tmp/pre-restore-test.vbe' },
    });

    await provider.discardJob(created.job.id);
    expect(await provider.getJob(created.job.id)).toBeNull();
    expect(store.get(BACKUP_IMPORT_ACTIVE_JOB_KEY)).toBeUndefined();
  });

  it('prevents an in-flight heartbeat from overwriting a completed job or renewing its lock', async () => {
    const { provider, cacheProvider, store } = createProvider();
    const created = await provider.createJob([{ key: 'articles', label: '恢复文章', total: 2 }]);
    expect(created.created).toBe(true);
    await provider.markRunning(created.job.id, '导入中');

    let releaseRead!: () => void;
    const readStarted = new Promise<void>((resolve) => {
      const originalGet = cacheProvider.get.getMockImplementation()!;
      cacheProvider.get.mockImplementationOnce(async (key: string) => {
        resolve();
        await new Promise<void>((done) => {
          releaseRead = done;
        });
        return originalGet(key);
      });
    });

    const lockRenewsBefore = cacheProvider.renewIfValue.mock.calls.filter(
      ([key]) => key === BACKUP_IMPORT_ACTIVE_JOB_KEY,
    ).length;

    const heartbeatPromise = provider.heartbeat(created.job.id);
    await readStarted;

    const completePromise = provider.completeJob(created.job.id, { imported: true }, '导入完成');
    releaseRead();

    await expect(heartbeatPromise).resolves.toBeNull();
    await expect(completePromise).resolves.toMatchObject({ status: 'completed', progress: 100 });

    const finalJob = await provider.getJob(created.job.id);
    expect(finalJob?.status).toBe('completed');
    expect(finalJob?.message).toBe('导入完成');
    expect(store.get(BACKUP_IMPORT_ACTIVE_JOB_KEY)).toBeUndefined();
    expect(
      cacheProvider.renewIfValue.mock.calls.filter(([key]) => key === BACKUP_IMPORT_ACTIVE_JOB_KEY)
        .length,
    ).toBe(lockRenewsBefore);
    expect((provider as any).jobQueues.size).toBe(0);
  });

  it('prevents an in-flight heartbeat from resurrecting a discarded job', async () => {
    const { provider, cacheProvider, store } = createProvider();
    const created = await provider.createJob([], { source: 'async-import' });
    expect(created.created).toBe(true);

    let releaseRead!: () => void;
    const readStarted = new Promise<void>((resolve) => {
      const originalGet = cacheProvider.get.getMockImplementation()!;
      cacheProvider.get.mockImplementationOnce(async (key: string) => {
        resolve();
        await new Promise<void>((done) => {
          releaseRead = done;
        });
        return originalGet(key);
      });
    });

    const heartbeatPromise = provider.heartbeat(created.job.id);
    await readStarted;

    const discardPromise = provider.discardJob(created.job.id);
    releaseRead();

    await expect(heartbeatPromise).resolves.toBeNull();
    await discardPromise;

    expect(await provider.getJob(created.job.id)).toBeNull();
    expect(store.get(BACKUP_IMPORT_ACTIVE_JOB_KEY)).toBeUndefined();
    expect((provider as any).jobQueues.size).toBe(0);
  });

  it('serializes heartbeat with updateJobSummary so snapshot metadata is never clobbered', async () => {
    const { provider, cacheProvider } = createProvider();
    const created = await provider.createJob([{ key: 'articles', label: '恢复文章', total: 1 }], {
      source: 'async-import',
    });
    expect(created.created).toBe(true);

    let releaseRead!: () => void;
    const readStarted = new Promise<void>((resolve) => {
      const originalGet = cacheProvider.get.getMockImplementation()!;
      cacheProvider.get.mockImplementationOnce(async (key: string) => {
        resolve();
        await new Promise<void>((done) => {
          releaseRead = done;
        });
        return originalGet(key);
      });
    });

    const heartbeatPromise = provider.heartbeat(created.job.id);
    await readStarted;

    const snapshot = { name: 'pre-restore-1.vbe', path: '/backups/pre-restore-1.vbe' };
    const summaryPromise = provider.updateJobSummary(created.job.id, {
      preRestoreSnapshot: snapshot,
    });
    releaseRead();

    await Promise.all([heartbeatPromise, summaryPromise]);

    const job = await provider.getJob(created.job.id);
    expect(job?.summary).toEqual({
      source: 'async-import',
      preRestoreSnapshot: snapshot,
    });
    expect((provider as any).jobQueues.size).toBe(0);
  });

  it('releases the active lock in finally even when completeJob or failJob fails to persist state', async () => {
    const { provider, cacheProvider, store } = createProvider();

    const first = await provider.createJob([{ key: 'articles', label: '恢复文章', total: 1 }]);
    cacheProvider.set.mockRejectedValueOnce(new Error('redis write failed'));
    await expect(provider.completeJob(first.job.id)).rejects.toThrow('redis write failed');
    expect(cacheProvider.delIfValue).toHaveBeenCalledWith(
      BACKUP_IMPORT_ACTIVE_JOB_KEY,
      first.job.id,
    );
    expect(store.get(BACKUP_IMPORT_ACTIVE_JOB_KEY)).toBeUndefined();

    const second = await provider.createJob([{ key: 'articles', label: '恢复文章', total: 1 }]);
    cacheProvider.set.mockRejectedValueOnce(new Error('redis write failed'));
    await expect(provider.failJob(second.job.id, 'boom')).rejects.toThrow('redis write failed');
    expect(cacheProvider.delIfValue).toHaveBeenCalledWith(
      BACKUP_IMPORT_ACTIVE_JOB_KEY,
      second.job.id,
    );
    expect(store.get(BACKUP_IMPORT_ACTIVE_JOB_KEY)).toBeUndefined();
  });
});
