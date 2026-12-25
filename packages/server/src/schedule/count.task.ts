import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { MetaProvider } from 'src/provider/meta/meta.provider';

@Injectable()
export class CountTask {
  private readonly logger = new Logger(CountTask.name);
  private running = false;

  constructor(private readonly metaProvider: MetaProvider) {}

  @Interval(1000 * 60 * 5)
  async handleCron(): Promise<boolean> {
    if (this.running) {
      this.logger.warn('Previous word count update is still running; skipping overlapping trigger');
      return false;
    }

    this.running = true;
    try {
      await this.metaProvider.updateTotalWords('定时任务');
      return true;
    } catch (error: any) {
      this.logger.error(
        `Scheduled word count update failed: ${error?.message || error}`,
        error instanceof Error ? error.stack : undefined,
      );
      return false;
    } finally {
      this.running = false;
    }
  }
}
