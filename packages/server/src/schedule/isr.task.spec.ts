import { Logger } from '@nestjs/common';
import { ISRTask } from './isr.task';

describe('ISRTask', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  const createTask = (
    overrides: {
      generateRssFeed?: jest.Mock;
      generateSiteMap?: jest.Mock;
      generateSearchIndex?: jest.Mock;
    } = {},
  ) => {
    const rssProvider = {
      generateRssFeed: overrides.generateRssFeed ?? jest.fn().mockResolvedValue(undefined),
    };
    const sitemapProvider = {
      generateSiteMap: overrides.generateSiteMap ?? jest.fn().mockResolvedValue(undefined),
    };
    const searchIndexProvider = {
      generateSearchIndex: overrides.generateSearchIndex ?? jest.fn().mockResolvedValue(undefined),
    };

    const task = new ISRTask(
      rssProvider as any,
      sitemapProvider as any,
      searchIndexProvider as any,
    );

    return { task, rssProvider, sitemapProvider, searchIndexProvider };
  };

  it('awaits all refresh tasks and logs no errors when every task succeeds', async () => {
    const errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { task, rssProvider, sitemapProvider, searchIndexProvider } = createTask();

    await expect(task.handleCron()).resolves.toBeUndefined();

    expect(rssProvider.generateRssFeed).toHaveBeenCalledWith('定时刷新 RSS');
    expect(sitemapProvider.generateSiteMap).toHaveBeenCalledWith('定时刷新 SiteMap');
    expect(searchIndexProvider.generateSearchIndex).toHaveBeenCalledWith('定时刷新搜索索引');
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('continues running sibling tasks and logs the failure when one task rejects', async () => {
    const errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const sitemapError = new Error('sitemap write failed');
    const { task, rssProvider, sitemapProvider, searchIndexProvider } = createTask({
      generateSiteMap: jest.fn().mockRejectedValue(sitemapError),
    });

    await expect(task.handleCron()).resolves.toBeUndefined();

    expect(rssProvider.generateRssFeed).toHaveBeenCalledTimes(1);
    expect(sitemapProvider.generateSiteMap).toHaveBeenCalledTimes(1);
    expect(searchIndexProvider.generateSearchIndex).toHaveBeenCalledTimes(1);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(errorSpy).toHaveBeenCalledWith(
      'Scheduled ISR task "SiteMap refresh" failed: sitemap write failed',
      sitemapError.stack,
    );
  });

  it('captures both synchronous throws and rejected promises across all tasks', async () => {
    const errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const rssError = new Error('rss boom');
    const { task, rssProvider, sitemapProvider, searchIndexProvider } = createTask({
      generateRssFeed: jest.fn(() => {
        throw rssError;
      }),
      generateSiteMap: jest.fn().mockRejectedValue('string failure'),
      generateSearchIndex: jest.fn().mockResolvedValue(undefined),
    });

    await expect(task.handleCron()).resolves.toBeUndefined();

    expect(rssProvider.generateRssFeed).toHaveBeenCalledTimes(1);
    expect(sitemapProvider.generateSiteMap).toHaveBeenCalledTimes(1);
    expect(searchIndexProvider.generateSearchIndex).toHaveBeenCalledTimes(1);
    expect(errorSpy).toHaveBeenCalledTimes(2);
    expect(errorSpy).toHaveBeenNthCalledWith(
      1,
      'Scheduled ISR task "RSS feed refresh" failed: rss boom',
      rssError.stack,
    );
    expect(errorSpy).toHaveBeenNthCalledWith(
      2,
      'Scheduled ISR task "SiteMap refresh" failed: string failure',
      undefined,
    );
  });
});
