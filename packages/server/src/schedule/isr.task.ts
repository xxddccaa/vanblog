import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { RssProvider } from 'src/provider/rss/rss.provider';
import { SearchIndexProvider } from 'src/provider/search-index/search-index.provider';
import { SiteMapProvider } from 'src/provider/sitemap/sitemap.provider';

@Injectable()
export class ISRTask {
  private readonly logger = new Logger(ISRTask.name);

  constructor(
    private readonly rssProvider: RssProvider,
    private readonly sitemapProvider: SiteMapProvider,
    private readonly searchIndexProvider: SearchIndexProvider,
  ) {}

  @Cron('0 0 2 * * *')
  async handleCron() {
    // Keep feed, sitemap, and search index fresh without triggering full-site ISR rerenders.
    const tasks = [
      {
        name: 'RSS feed refresh',
        run: () => this.rssProvider.generateRssFeed('定时刷新 RSS'),
      },
      {
        name: 'SiteMap refresh',
        run: () => this.sitemapProvider.generateSiteMap('定时刷新 SiteMap'),
      },
      {
        name: 'Search index refresh',
        run: () => this.searchIndexProvider.generateSearchIndex('定时刷新搜索索引'),
      },
    ];

    const results = await Promise.allSettled(
      tasks.map(async (task) => {
        await task.run();
      }),
    );

    results.forEach((result, index) => {
      if (result.status === 'rejected') {
        const taskName = tasks[index].name;
        const reason = result.reason;
        const detail = reason instanceof Error ? reason.message : String(reason);
        const stack = reason instanceof Error ? reason.stack : undefined;
        this.logger.error(`Scheduled ISR task "${taskName}" failed: ${detail}`, stack);
      }
    });
  }
}
