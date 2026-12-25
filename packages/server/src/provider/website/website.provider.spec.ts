import { EventEmitter } from 'events';
import { Injectable, OnApplicationShutdown, OnModuleDestroy, ShutdownSignal } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import axios from 'axios';
import { registerGracefulShutdown } from 'src/utils/gracefulShutdown';
import { WebsiteProvider } from './website.provider';

jest.mock('axios');
jest.mock('src/utils/sleep', () => ({
  sleep: jest.fn().mockResolvedValue(true),
}));

const mockedAxios = axios as jest.Mocked<typeof axios>;

describe('WebsiteProvider', () => {
  const oldControlUrl = process.env['VANBLOG_WEBSITE_CONTROL_URL'];
  const oldIsrToken = process.env['VANBLOG_ISR_TOKEN'];
  const oldSharedSecret = process.env['VANBLOG_SHARED_SECRET'];
  const oldLegacySharedSecret = process.env['WALINE_JWT_TOKEN'];
  const oldWebsiteControlToken = process.env['VANBLOG_WEBSITE_CONTROL_TOKEN'];

  beforeEach(() => {
    mockedAxios.post.mockReset();
    process.env['VANBLOG_WEBSITE_CONTROL_URL'] = 'http://website:3011';
    delete process.env['VANBLOG_ISR_TOKEN'];
    delete process.env['VANBLOG_SHARED_SECRET'];
    delete process.env['WALINE_JWT_TOKEN'];
    delete process.env['VANBLOG_WEBSITE_CONTROL_TOKEN'];
  });

  afterAll(() => {
    if (oldControlUrl === undefined) {
      delete process.env['VANBLOG_WEBSITE_CONTROL_URL'];
    } else {
      process.env['VANBLOG_WEBSITE_CONTROL_URL'] = oldControlUrl;
    }
    if (oldIsrToken === undefined) {
      delete process.env['VANBLOG_ISR_TOKEN'];
    } else {
      process.env['VANBLOG_ISR_TOKEN'] = oldIsrToken;
    }
    for (const [key, value] of [
      ['VANBLOG_SHARED_SECRET', oldSharedSecret],
      ['WALINE_JWT_TOKEN', oldLegacySharedSecret],
      ['VANBLOG_WEBSITE_CONTROL_TOKEN', oldWebsiteControlToken],
    ] as const) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });

  it('pushes runtime env updates to the external website controller', async () => {
    mockedAxios.post.mockResolvedValue({ status: 200, data: {} } as any);
    process.env['VANBLOG_ISR_TOKEN'] = 'website-control-secret';

    const provider = new WebsiteProvider(
      {
        getAll: jest.fn().mockResolvedValue({
          siteInfo: {
            baseUrl: 'https://blog.example.com',
            siteLogo: 'https://cdn.example.com/logo.png',
          },
          socials: [{ type: 'wechat', value: 'https://wechat.example.com/qr.png' }],
        }),
      } as any,
      {
        getISRSetting: jest.fn().mockResolvedValue({ mode: 'delay', delay: 60 }),
      } as any,
    );

    await provider.run();

    expect(mockedAxios.post).toHaveBeenCalledWith(
      'http://website:3011/restart',
      {
        env: expect.objectContaining({
          VAN_BLOG_REVALIDATE: 'true',
          VAN_BLOG_REVALIDATE_TIME: 60,
          VAN_BLOG_ALLOW_DOMAINS:
            'blog.example.com,cdn.example.com,wechat.example.com',
        }),
      },
      {
        headers: {
          'x-vanblog-control-token': 'website-control-secret',
        },
      },
    );
  });

  it('retries external website sync after a temporary failure', async () => {
    mockedAxios.post
      .mockRejectedValueOnce(new Error('temporary failure'))
      .mockResolvedValue({ status: 200, data: {} } as any);
    process.env['VANBLOG_ISR_TOKEN'] = 'website-control-secret';

    const provider = new WebsiteProvider(
      {
        getAll: jest.fn().mockResolvedValue({
          siteInfo: {
            baseUrl: 'https://blog.example.com',
          },
          socials: [],
        }),
      } as any,
      {
        getISRSetting: jest.fn().mockResolvedValue({ mode: 'realTime' }),
      } as any,
    );

    await provider.run();

    expect(mockedAxios.post).toHaveBeenCalledTimes(2);
    expect(mockedAxios.post).toHaveBeenLastCalledWith(
      'http://website:3011/restart',
      {
        env: expect.objectContaining({
          VAN_BLOG_REVALIDATE: 'false',
          VAN_BLOG_ALLOW_DOMAINS: 'blog.example.com',
        }),
      },
      {
        headers: {
          'x-vanblog-control-token': 'website-control-secret',
        },
      },
    );
  });

  it('rejects syncing the external website controller when no control token is configured', async () => {
    mockedAxios.post.mockResolvedValue({ status: 200, data: {} } as any);

    const provider = new WebsiteProvider(
      {
        getAll: jest.fn().mockResolvedValue({
          siteInfo: {
            baseUrl: 'https://blog.example.com',
          },
          socials: [],
        }),
      } as any,
      {
        getISRSetting: jest.fn().mockResolvedValue({ mode: 'realTime' }),
      } as any,
    );

    await expect(provider.run()).resolves.toBeUndefined();
    expect(mockedAxios.post).not.toHaveBeenCalled();
  });

  it('masks website control secrets before logging runtime env', async () => {
    process.env['VANBLOG_ISR_TOKEN'] = 'website-control-secret';
    process.env['VANBLOG_SHARED_SECRET'] = 'shared-site-secret';

    const provider = new WebsiteProvider(
      {
        getAll: jest.fn().mockResolvedValue({
          siteInfo: {
            baseUrl: 'https://blog.example.com',
          },
          socials: [],
        }),
      } as any,
      {
        getISRSetting: jest.fn().mockResolvedValue({ mode: 'delay', delay: 60 }),
      } as any,
    );
    const logSpy = jest.spyOn(provider.logger, 'log').mockImplementation(() => undefined);

    provider.isExternalControlMode = jest.fn().mockReturnValue(false);
    provider.ctx = {} as any;
    await provider.run();

    const logMessages = logSpy.mock.calls.map((call) => String(call[0] || ''));
    expect(logMessages.some((message) => message.includes('"VANBLOG_ISR_TOKEN": "***"'))).toBe(
      true,
    );
    expect(logMessages.some((message) => message.includes('"VANBLOG_SHARED_SECRET": "***"'))).toBe(
      true,
    );
    expect(
      logMessages.some(
        (message) =>
          message.includes('website-control-secret') || message.includes('shared-site-secret'),
      ),
    ).toBe(false);
  });

  it.each([
    [
      { VANBLOG_SHARED_SECRET: 'shared-site-secret', WALINE_JWT_TOKEN: 'legacy-secret' },
      'shared-site-secret',
    ],
    [{ WALINE_JWT_TOKEN: 'legacy-secret' }, 'legacy-secret'],
  ])(
    'falls back to the shared secret for website control and ISR env (%o)',
    async (env, expected) => {
      mockedAxios.post.mockResolvedValue({ status: 200, data: {} } as any);
      Object.assign(process.env, env);

      const provider = new WebsiteProvider(
        {
          getAll: jest.fn().mockResolvedValue({
            siteInfo: { baseUrl: 'https://blog.example.com' },
            socials: [],
          }),
        } as any,
        {
          getISRSetting: jest.fn().mockResolvedValue({ mode: 'realTime' }),
        } as any,
      );

      await provider.run();

      expect(mockedAxios.post).toHaveBeenCalledWith(
        'http://website:3011/restart',
        {
          env: expect.objectContaining({
            VANBLOG_ISR_TOKEN: expected,
            VANBLOG_SHARED_SECRET: expected,
          }),
        },
        {
          headers: {
            'x-vanblog-control-token': expected,
          },
        },
      );
      const payloadEnv = mockedAxios.post.mock.calls[0][1] as { env: Record<string, unknown> };
      expect(payloadEnv.env).not.toHaveProperty('WALINE_JWT_TOKEN');
    },
  );

  it('stops external website controller with a single bounded request on application shutdown', async () => {
    mockedAxios.post.mockRejectedValueOnce(new Error('website already stopped'));
    process.env['VANBLOG_ISR_TOKEN'] = 'website-control-secret';

    const provider = new WebsiteProvider(
      { getAll: jest.fn() } as any,
      { getISRSetting: jest.fn() } as any,
    );

    await provider.onApplicationShutdown();

    expect(mockedAxios.post).toHaveBeenCalledTimes(1);
    expect(mockedAxios.post).toHaveBeenCalledWith(
      'http://website:3011/stop',
      {},
      expect.objectContaining({
        headers: {
          'x-vanblog-control-token': 'website-control-secret',
        },
        timeout: 3000,
      }),
    );
  });

  it('skips external /restart sync if shutdown starts while loadEnv is in flight', async () => {
    mockedAxios.post.mockResolvedValue({ status: 200, data: {} } as any);
    process.env['VANBLOG_ISR_TOKEN'] = 'website-control-secret';

    let resolveMeta!: (value: any) => void;
    const provider = new WebsiteProvider(
      {
        getAll: jest.fn(
          () =>
            new Promise((resolve) => {
              resolveMeta = resolve;
            }),
        ),
      } as any,
      {
        getISRSetting: jest.fn().mockResolvedValue({ mode: 'realTime' }),
      } as any,
    );

    const runPromise = provider.run();
    await provider.onApplicationShutdown();
    resolveMeta({
      siteInfo: { baseUrl: 'https://blog.example.com' },
      socials: [],
    });
    await runPromise;

    expect(mockedAxios.post).toHaveBeenCalledTimes(1);
    expect(mockedAxios.post).toHaveBeenCalledWith(
      'http://website:3011/stop',
      {},
      expect.objectContaining({ timeout: 3000 }),
    );
  });

  it('stops local website child process on shutdown without respawning on exit', async () => {
    delete process.env['VANBLOG_WEBSITE_CONTROL_URL'];

    const provider = new WebsiteProvider(
      { getAll: jest.fn() } as any,
      { getISRSetting: jest.fn() } as any,
    );
    const fakeChild = Object.assign(new EventEmitter(), {
      pid: 43210,
      unref: jest.fn(),
    });
    provider.ctx = fakeChild as any;

    const killSpy = jest.spyOn(process, 'kill').mockImplementation(() => true);
    const restoreSpy = jest.spyOn(provider, 'restore').mockResolvedValue(undefined);

    try {
      await provider.onApplicationShutdown();
      fakeChild.emit('exit', 0, 'SIGTERM');

      expect(fakeChild.unref).toHaveBeenCalledTimes(1);
      expect(killSpy).toHaveBeenCalledWith(-43210);
      expect(provider.ctx).toBeNull();
      expect(restoreSpy).not.toHaveBeenCalled();
    } finally {
      killSpy.mockRestore();
      restoreSpy.mockRestore();
    }
  });
});

describe('registerGracefulShutdown', () => {
  it('enables shutdown hooks and closes the app once on SIGTERM or SIGINT', async () => {
    const emitter = new EventEmitter();
    const exit = jest.fn();
    const processRef = {
      on: emitter.on.bind(emitter),
      off: emitter.off.bind(emitter),
      exit,
    } as any;
    const close = jest.fn().mockResolvedValue(undefined);
    const enableShutdownHooks = jest.fn();
    const logger = { log: jest.fn(), error: jest.fn() };

    const unregister = registerGracefulShutdown(
      { close, enableShutdownHooks },
      { processRef, timeoutMs: 5_000, logger },
    );

    expect(enableShutdownHooks).toHaveBeenCalledWith([
      ShutdownSignal.SIGHUP,
      ShutdownSignal.SIGQUIT,
    ]);

    emitter.emit('SIGTERM');
    emitter.emit('SIGINT');
    await Promise.resolve();
    await Promise.resolve();

    expect(close).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(0);
    unregister();
  });

  it('forces exit with code 1 when app.close exceeds the shutdown timeout', () => {
    jest.useFakeTimers();
    try {
      const emitter = new EventEmitter();
      const exit = jest.fn();
      const processRef = {
        on: emitter.on.bind(emitter),
        off: emitter.off.bind(emitter),
        exit,
      } as any;
      const close = jest.fn(() => new Promise<void>(() => undefined));
      const enableShutdownHooks = jest.fn();
      const logger = { log: jest.fn(), error: jest.fn() };

      const unregister = registerGracefulShutdown(
        { close, enableShutdownHooks },
        { processRef, timeoutMs: 2_000, logger },
      );

      emitter.emit('SIGINT');
      expect(close).toHaveBeenCalledTimes(1);
      expect(exit).not.toHaveBeenCalled();

      jest.advanceTimersByTime(2_000);
      expect(exit).toHaveBeenCalledWith(1);
      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining('timed out after 2000ms'),
      );
      unregister();
    } finally {
      jest.useRealTimers();
    }
  });

  it('exits with code 1 when app.close rejects', async () => {
    const emitter = new EventEmitter();
    const exit = jest.fn();
    const processRef = {
      on: emitter.on.bind(emitter),
      off: emitter.off.bind(emitter),
      exit,
    } as any;
    const close = jest.fn().mockRejectedValue(new Error('close failure'));
    const enableShutdownHooks = jest.fn();
    const logger = { log: jest.fn(), error: jest.fn() };

    const unregister = registerGracefulShutdown(
      { close, enableShutdownHooks },
      { processRef, timeoutMs: 5_000, logger },
    );

    emitter.emit('SIGTERM');
    await new Promise((resolve) => setImmediate(resolve));

    expect(close).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(1);
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('close failure'));
    unregister();
  });

  it('triggers Nest onModuleDestroy hooks before onApplicationShutdown hooks on SIGTERM', async () => {
    const events: string[] = [];

    @Injectable()
    class StubStatsBuffer implements OnModuleDestroy {
      async onModuleDestroy() {
        events.push('stats:onModuleDestroy');
      }
    }

    @Injectable()
    class StubPostgresStore implements OnApplicationShutdown {
      async onApplicationShutdown() {
        events.push('postgres:onApplicationShutdown');
      }
    }

    const moduleRef = await Test.createTestingModule({
      providers: [StubStatsBuffer, StubPostgresStore],
    }).compile();
    const app = moduleRef.createNestApplication();
    await app.init();

    const emitter = new EventEmitter();
    const exit = jest.fn();
    const processRef = {
      on: emitter.on.bind(emitter),
      off: emitter.off.bind(emitter),
      exit,
    } as any;
    const logger = { log: jest.fn(), error: jest.fn() };

    const unregister = registerGracefulShutdown(app, {
      processRef,
      timeoutMs: 5_000,
      logger,
    });

    emitter.emit('SIGTERM');
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(events).toEqual(['stats:onModuleDestroy', 'postgres:onApplicationShutdown']);
    expect(exit).toHaveBeenCalledWith(0);
    unregister();
  });
});
