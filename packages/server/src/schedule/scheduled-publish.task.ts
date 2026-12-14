import { Injectable, Logger, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { config } from 'src/config';
import { ArticleProvider } from 'src/provider/article/article.provider';
import { DraftProvider } from 'src/provider/draft/draft.provider';
import { ISRProvider } from 'src/provider/isr/isr.provider';
import { PipelineProvider } from 'src/provider/pipeline/pipeline.provider';
import { SearchIndexProvider } from 'src/provider/search-index/search-index.provider';
import { PublishDraftDto } from 'src/types/draft.dto';

@Injectable()
export class ScheduledPublishTask {
  private readonly logger = new Logger(ScheduledPublishTask.name);
  private running = false;

  constructor(
    private readonly draftProvider: DraftProvider,
    private readonly articleProvider: ArticleProvider,
    private readonly isrProvider: ISRProvider,
    private readonly pipelineProvider: PipelineProvider,
    @Optional() private readonly searchIndexProvider?: SearchIndexProvider,
  ) {}

  @Cron('0 * * * * *')
  async handleCron() {
    await this.runScheduledPublishPass();
  }

  async runScheduledPublishPass(now: Date = new Date()) {
    if (this.running) {
      return { skipped: true, published: 0, failed: 0 };
    }
    if (config?.demo == true || config?.demo == 'true') {
      return { skipped: true, published: 0, failed: 0 };
    }

    this.running = true;
    let published = 0;
    let failed = 0;

    try {
      const dueDrafts = await this.draftProvider.listDueScheduledDrafts(now);
      for (const draft of dueDrafts || []) {
        try {
          const outcome = await this.draftProvider.publishDueScheduledDraft(
            draft.id,
            now,
            async (rawOptions) => {
              let publishOptions: PublishDraftDto = { ...rawOptions };
              const trimmedPathname = String(publishOptions.pathname || '').trim();
              if (trimmedPathname) {
                if (/^\d+$/.test(trimmedPathname)) {
                  throw new Error(
                    'Custom pathname cannot be digits-only to avoid colliding with article IDs',
                  );
                }
                const existing = await this.articleProvider.getByPathName(trimmedPathname, 'admin');
                if (existing) {
                  throw new Error(
                    `Custom pathname "${trimmedPathname}" is already used by another article`,
                  );
                }
                publishOptions.pathname = trimmedPathname;
              }

              const pipelineResults = await this.pipelineProvider.dispatchEvent(
                'beforeUpdateArticle',
                publishOptions,
              );
              if (Array.isArray(pipelineResults) && pipelineResults.length > 0) {
                const lastOutput = pipelineResults[pipelineResults.length - 1]?.output;
                if (lastOutput) {
                  publishOptions = lastOutput;
                }
              }
              return publishOptions;
            },
          );
          if (outcome.status !== 'published') {
            continue;
          }
          const createdArticle = outcome.article;
          this.isrProvider.activeAll('Scheduled draft publish triggered ISR refresh');
          this.pipelineProvider.dispatchEvent('afterUpdateArticle', createdArticle);
          if (this.searchIndexProvider) {
            void this.searchIndexProvider.deleteSource('draft', draft.id).catch(() => undefined);
            if (createdArticle?.id !== undefined) {
              void this.searchIndexProvider
                .syncSource('article', createdArticle.id, 'scheduled draft publish')
                .catch(() => undefined);
            }
          }
          this.isrProvider.activeUrl('/tag', false);
          this.isrProvider.activePath('tag');
          published += 1;
        } catch (error: any) {
          failed += 1;
          const message = error?.message || 'Scheduled publish failed';
          this.logger.error(`Failed to publish scheduled draft #${draft?.id}: ${message}`);
        }
      }
      return { skipped: false, published, failed };
    } finally {
      this.running = false;
    }
  }
}
