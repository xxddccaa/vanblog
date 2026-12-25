import { Logger } from '@nestjs/common';
import dayjs from 'dayjs';
import { ViewerTask } from './viewer.task';

describe('ViewerTask', () => {
  let debugSpy: jest.SpyInstance;

  beforeEach(() => {
    debugSpy = jest.spyOn(Logger.prototype, 'debug').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('registers the daily midnight cron schedule on handleCron', () => {
    const metadataKeys = Reflect.getMetadataKeys(ViewerTask.prototype.handleCron);
    const cronValues = metadataKeys.map((key) =>
      Reflect.getMetadata(key, ViewerTask.prototype.handleCron),
    );
    expect(cronValues).toContainEqual(expect.objectContaining({ cronTime: '0 0 * * *' }));
  });

  it('flushes buffered viewers first, reads current stats, logs them, and saves the daily record', async () => {
    jest.useFakeTimers().setSystemTime(new Date(2026, 4, 15, 0, 0, 5));
    const callOrder: string[] = [];

    const statsBufferProvider = {
      flushViewers: jest.fn(async (reason: string) => {
        callOrder.push(`flush:${reason}`);
      }),
    };
    const metaProvider = {
      getViewer: jest.fn(async () => {
        callOrder.push('getViewer');
        return { visited: 120, viewer: 450 };
      }),
    };
    const viewerProvider = {
      createOrUpdate: jest.fn(async (payload: any) => {
        callOrder.push(`save:${payload.date}`);
      }),
    };

    const task = new ViewerTask(
      metaProvider as any,
      viewerProvider as any,
      statsBufferProvider as any,
    );

    await task.handleCron();

    const expectedTime = dayjs(new Date(2026, 4, 15, 0, 0, 5));
    expect(callOrder).toEqual([
      'flush:daily-cron',
      'getViewer',
      `save:${expectedTime.format('YYYY-MM-DD')}`,
    ]);
    expect(statsBufferProvider.flushViewers).toHaveBeenCalledWith('daily-cron');
    expect(metaProvider.getViewer).toHaveBeenCalledTimes(1);
    expect(viewerProvider.createOrUpdate).toHaveBeenCalledWith({
      viewer: 450,
      visited: 120,
      date: expectedTime.format('YYYY-MM-DD'),
    });
    expect(debugSpy).toHaveBeenCalledWith(
      `[${expectedTime.format('YYYY-MM-DD HH:mm:ss')}] visitor: 120 \t viewer: 450`,
    );
  });

  it('runs cleanly when the optional statsBufferProvider is omitted', async () => {
    jest.useFakeTimers().setSystemTime(new Date(2026, 0, 1, 0, 0, 0));
    const metaProvider = {
      getViewer: jest.fn().mockResolvedValue({ visited: 0, viewer: 0 }),
    };
    const viewerProvider = {
      createOrUpdate: jest.fn().mockResolvedValue(undefined),
    };

    const task = new ViewerTask(metaProvider as any, viewerProvider as any);

    await task.handleCron();

    expect(metaProvider.getViewer).toHaveBeenCalledTimes(1);
    expect(viewerProvider.createOrUpdate).toHaveBeenCalledWith({
      viewer: 0,
      visited: 0,
      date: '2026-01-01',
    });
  });

  it('aborts without reading or saving stats when flushViewers rejects', async () => {
    const statsBufferProvider = {
      flushViewers: jest.fn().mockRejectedValue(new Error('redis flush failed')),
    };
    const metaProvider = { getViewer: jest.fn() };
    const viewerProvider = { createOrUpdate: jest.fn() };

    const task = new ViewerTask(
      metaProvider as any,
      viewerProvider as any,
      statsBufferProvider as any,
    );

    await expect(task.handleCron()).rejects.toThrow('redis flush failed');
    expect(metaProvider.getViewer).not.toHaveBeenCalled();
    expect(viewerProvider.createOrUpdate).not.toHaveBeenCalled();
  });

  it('does not call createOrUpdate when metaProvider.getViewer fails', async () => {
    const statsBufferProvider = {
      flushViewers: jest.fn().mockResolvedValue(undefined),
    };
    const metaProvider = {
      getViewer: jest.fn().mockRejectedValue(new Error('meta read failed')),
    };
    const viewerProvider = { createOrUpdate: jest.fn() };

    const task = new ViewerTask(
      metaProvider as any,
      viewerProvider as any,
      statsBufferProvider as any,
    );

    await expect(task.handleCron()).rejects.toThrow('meta read failed');
    expect(statsBufferProvider.flushViewers).toHaveBeenCalledWith('daily-cron');
    expect(viewerProvider.createOrUpdate).not.toHaveBeenCalled();
  });

  it('propagates errors thrown by viewerProvider.createOrUpdate', async () => {
    const metaProvider = {
      getViewer: jest.fn().mockResolvedValue({ visited: 5, viewer: 9 }),
    };
    const viewerProvider = {
      createOrUpdate: jest.fn().mockRejectedValue(new Error('viewer write failed')),
    };

    const task = new ViewerTask(metaProvider as any, viewerProvider as any);

    await expect(task.handleCron()).rejects.toThrow('viewer write failed');
  });
});
