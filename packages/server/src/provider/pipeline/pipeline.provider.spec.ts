const forkMock = jest.fn();
const spawnMock = jest.fn();
const writeFileMock = jest.fn();
const rmMock = jest.fn();

jest.mock('child_process', () => ({
  fork: (...args: any[]) => forkMock(...args),
  spawn: (...args: any[]) => spawnMock(...args),
}));

jest.mock('fs', () => ({
  existsSync: jest.fn().mockReturnValue(false),
  readFileSync: jest.fn(),
  promises: {
    writeFile: (...args: any[]) => writeFileMock(...args),
    rm: (...args: any[]) => rmMock(...args),
  },
}));

jest.mock('src/config', () => ({
  config: {
    codeRunnerPath: '/tmp/codeRunner',
  },
}));

jest.mock('src/storage/mongoose-compat', () => ({
  InjectModel: () => () => undefined,
  Model: class {},
}));

const { PipelineProvider } = require('./pipeline.provider');

describe('PipelineProvider', () => {
  const createProvider = () =>
    new PipelineProvider(
      {
        find: jest.fn().mockResolvedValue([]),
      } as any,
      {
        runPipeline: jest.fn(),
      } as any,
      {
        isInitialized: jest.fn().mockReturnValue(true),
        listPipelines: jest.fn().mockResolvedValue([]),
        getPipelineById: jest.fn(),
      } as any,
    );

  const createEmitterMock = () => {
    const handlers: Record<string, Function[]> = {};
    const emitter: any = {
      handlers,
      killed: false,
      exitCode: null as number | null,
      signalCode: null as NodeJS.Signals | null,
      send: jest.fn(),
      kill: jest.fn().mockImplementation(function (this: any) {
        this.killed = true;
      }),
      disconnect: jest.fn(),
      on: jest.fn((event: string, handler: Function) => {
        if (!handlers[event]) {
          handlers[event] = [];
        }
        handlers[event].push(handler);
        return emitter;
      }),
      removeListener: jest.fn((event: string, handler: Function) => {
        handlers[event] = (handlers[event] || []).filter((fn) => fn !== handler);
        return emitter;
      }),
      removeAllListeners: jest.fn((event?: string) => {
        if (event) {
          delete handlers[event];
        } else {
          Object.keys(handlers).forEach((key) => delete handlers[key]);
        }
        return emitter;
      }),
      emit: (event: string, ...args: any[]) => {
        for (const handler of [...(handlers[event] || [])]) {
          handler(...args);
        }
      },
    };
    return emitter;
  };

  const createSpawnChildMock = () => {
    const child = createEmitterMock();
    child.stdout = createEmitterMock();
    child.stderr = createEmitterMock();
    return child;
  };

  let childProcessMock: any;

  beforeEach(() => {
    jest.clearAllMocks();
    writeFileMock.mockResolvedValue(undefined);
    rmMock.mockResolvedValue(undefined);
    childProcessMock = createEmitterMock();
    forkMock.mockReturnValue(childProcessMock);
  });

  it('sends SIGTERM on success and skips SIGKILL when the child exits within the grace period', async () => {
    jest.useFakeTimers();
    try {
      const provider = createProvider();
      jest.spyOn(provider, 'getPipelineById').mockResolvedValue({
        id: 1,
        deleted: false,
      } as any);

      const runPromise = provider.runCodeByPipelineId(1, { hello: 'world' });
      await Promise.resolve();
      childProcessMock.emit('message', {
        status: 'success',
        output: { ok: true },
        logs: ['done'],
      });

      await expect(runPromise).resolves.toEqual({
        status: 'success',
        output: { ok: true },
        logs: ['done'],
      });
      expect(childProcessMock.disconnect).toHaveBeenCalled();
      expect(childProcessMock.kill).toHaveBeenCalledWith('SIGTERM');
      expect(childProcessMock.kill).not.toHaveBeenCalledWith('SIGKILL');

      childProcessMock.exitCode = 0;
      childProcessMock.emit('exit', 0, null);
      jest.advanceTimersByTime(1500);
      expect(childProcessMock.kill).not.toHaveBeenCalledWith('SIGKILL');
      expect(forkMock).toHaveBeenCalledWith(
        '/tmp/codeRunner/1.js',
        [],
        expect.objectContaining({
          cwd: '/tmp/codeRunner',
          execArgv: expect.arrayContaining([
            '--max-old-space-size=128',
            '--permission',
            '--allow-fs-read=/tmp/codeRunner',
            '--require=/tmp/codeRunner/sandbox-preload.cjs',
          ]),
          env: expect.not.objectContaining({
            VAN_BLOG_DATABASE_URL: expect.anything(),
          }),
        }),
      );
    } finally {
      jest.useRealTimers();
    }
  });

  it('sends SIGTERM on timeout and escalates to SIGKILL when the child ignores SIGTERM', async () => {
    jest.useFakeTimers();
    try {
      const provider = createProvider();
      (provider as any).pipelineRunTimeoutMs = 50;
      jest.spyOn(provider, 'getPipelineById').mockResolvedValue({
        id: 2,
        deleted: false,
      } as any);

      const runPromise = provider.runCodeByPipelineId(2, {});
      await Promise.resolve();
      jest.advanceTimersByTime(60);

      await expect(runPromise).rejects.toMatchObject({
        status: 'error',
        output: expect.objectContaining({
          message: expect.stringContaining('流水线执行超时'),
        }),
      });
      expect(childProcessMock.disconnect).toHaveBeenCalled();
      expect(childProcessMock.kill).toHaveBeenCalledWith('SIGTERM');
      expect(childProcessMock.kill).not.toHaveBeenCalledWith('SIGKILL');

      jest.advanceTimersByTime(1000);
      expect(childProcessMock.kill).toHaveBeenCalledWith('SIGKILL');
    } finally {
      jest.useRealTimers();
    }
  });

  it('clears timeout and force-kill timers when the child exits before timeout', async () => {
    jest.useFakeTimers();
    try {
      const provider = createProvider();
      (provider as any).pipelineRunTimeoutMs = 50;
      jest.spyOn(provider, 'getPipelineById').mockResolvedValue({
        id: 3,
        deleted: false,
      } as any);

      const runPromise = provider.runCodeByPipelineId(3, {});
      await Promise.resolve();
      childProcessMock.exitCode = 1;
      childProcessMock.emit('exit', 1, null);

      await expect(runPromise).rejects.toMatchObject({
        status: 'error',
        output: expect.objectContaining({
          message: expect.stringContaining('code=1'),
        }),
      });
      jest.advanceTimersByTime(2000);
      expect(childProcessMock.kill).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('keeps pipeline execution disabled by default in production', async () => {
    const previousNodeEnv = process.env.NODE_ENV;
    const previousFlag = process.env.VAN_BLOG_PIPELINE_EXECUTION_ENABLED;
    process.env.NODE_ENV = 'production';
    delete process.env.VAN_BLOG_PIPELINE_EXECUTION_ENABLED;
    try {
      const provider = createProvider();
      await expect(provider.runCodeByPipelineId(1, {})).rejects.toMatchObject({
        status: 503,
      });
      expect(forkMock).not.toHaveBeenCalled();
    } finally {
      if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previousNodeEnv;
      if (previousFlag === undefined) delete process.env.VAN_BLOG_PIPELINE_EXECUTION_ENABLED;
      else process.env.VAN_BLOG_PIPELINE_EXECUTION_ENABLED = previousFlag;
    }
  });

  it('installs registry-style dependencies asynchronously and serializes concurrent batches', async () => {
    const provider = createProvider();
    const firstChild = createSpawnChildMock();
    const secondChild = createSpawnChildMock();
    spawnMock.mockReturnValueOnce(firstChild).mockReturnValueOnce(secondChild);

    const firstTask = provider.addDeps(['lodash@4.17.21']);
    const secondTask = provider.addDeps(['dayjs@1.11.13']);

    await Promise.resolve();
    expect(spawnMock).toHaveBeenCalledTimes(1);
    expect(spawnMock).toHaveBeenCalledWith(
      'pnpm',
      ['add', '--ignore-scripts', 'lodash@4.17.21'],
      expect.objectContaining({
        cwd: '/tmp/codeRunner',
        stdio: ['ignore', 'pipe', 'pipe'],
      }),
    );

    firstChild.exitCode = 1;
    firstChild.emit('close', 1, null);
    await expect(firstTask).rejects.toThrow('pnpm exited with status 1');

    // Queue must continue to run subsequent installs after a failure.
    await Promise.resolve();
    expect(spawnMock).toHaveBeenCalledTimes(2);
    expect(spawnMock).toHaveBeenLastCalledWith(
      'pnpm',
      ['add', '--ignore-scripts', 'dayjs@1.11.13'],
      expect.any(Object),
    );
    secondChild.exitCode = 0;
    secondChild.emit('close', 0, null);
    await expect(secondTask).resolves.toBeUndefined();

    await expect(provider.addDeps(['git+https://example.com/evil.git'])).rejects.toThrow(
      '不允许安装该流水线依赖',
    );
  });

  it('terminates hung addDeps spawns with SIGTERM then SIGKILL on timeout', async () => {
    jest.useFakeTimers();
    try {
      const provider = createProvider();
      (provider as any).addDepsTimeoutMs = 100;
      const hungChild = createSpawnChildMock();
      spawnMock.mockReturnValueOnce(hungChild);

      const installPromise = provider.addDeps(['lodash@4.17.21']);
      await Promise.resolve();
      jest.advanceTimersByTime(110);

      await expect(installPromise).rejects.toThrow('pnpm add timed out');
      expect(hungChild.kill).toHaveBeenCalledWith('SIGTERM');
      expect(hungChild.kill).not.toHaveBeenCalledWith('SIGKILL');

      jest.advanceTimersByTime(1000);
      expect(hungChild.kill).toHaveBeenCalledWith('SIGKILL');
    } finally {
      jest.useRealTimers();
    }
  });

  it('writes scripts and deletes them using fs.promises', async () => {
    const provider = createProvider();
    await provider.saveOrUpdateScriptToRunnerPath(7, 'input.ok = true;');
    expect(writeFileMock).toHaveBeenCalledWith(
      '/tmp/codeRunner/7.js',
      expect.stringContaining('input.ok = true;'),
      { encoding: 'utf-8', mode: 0o600 },
    );

    await provider.deleteScriptById(7);
    expect(rmMock).toHaveBeenCalledWith('/tmp/codeRunner/7.js', { force: true });
  });

  it('writes a preload guard that blocks CJS and ESM network and process escape modules', async () => {
    const provider = createProvider();
    await (provider as any).saveSandboxPreload();

    const preloadCall = writeFileMock.mock.calls.find(
      (call) => call[0] === '/tmp/codeRunner/sandbox-preload.cjs',
    );
    expect(preloadCall).toBeTruthy();
    expect(preloadCall[1]).toContain('Module.registerHooks');
    expect(preloadCall[1]).toContain("'child_process'");
    expect(preloadCall[1]).toContain("'https'");
    expect(preloadCall[1]).toContain("'dns/promises'");
    expect(preloadCall[1]).toContain("'inspector'");
    expect(preloadCall[1]).toContain("'vm'");
    expect(preloadCall[1]).toContain("'tcp_wrap'");
    expect(preloadCall[1]).toContain('globalThis.fetch = undefined');
    expect(preloadCall[2]).toEqual({ encoding: 'utf-8', mode: 0o600 });
  });
});
