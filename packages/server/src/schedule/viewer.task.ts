import { Injectable, Logger, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import dayjs from 'dayjs';
import { MetaProvider } from 'src/provider/meta/meta.provider';
import { StatsBufferProvider } from 'src/provider/stats-buffer/stats-buffer.provider';
import { ViewerProvider } from 'src/provider/viewer/viewer.provider';
@Injectable()
export class ViewerTask {
  private readonly logger = new Logger(ViewerTask.name);
  constructor(
    private readonly metaProvider: MetaProvider,
    private readonly viewerProvider: ViewerProvider,
    @Optional() private readonly statsBufferProvider?: StatsBufferProvider,
  ) {}

  @Cron('0 0 * * *')
  async handleCron() {
    if (this.statsBufferProvider) {
      await this.statsBufferProvider.flushViewers('daily-cron');
    }
    const curTime = dayjs();
    const { visited, viewer } = await this.metaProvider.getViewer();
    this.logger.debug(
      `[${curTime.format('YYYY-MM-DD HH:mm:ss')}] visitor: ${visited} \t viewer: ${viewer}`,
    );
    await this.viewerProvider.createOrUpdate({
      viewer: viewer,
      visited: visited,
      date: curTime.format('YYYY-MM-DD'),
    });
  }
}
