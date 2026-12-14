import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { StructuredDataService } from 'src/storage/structured-data.service';
import {
  type ArticleSeriesNavEntry,
  type CreateSeriesDto,
  type SeriesItemAdmin,
  type SeriesPublicItem,
  type SeriesPublicSummary,
  type SeriesRecord,
  type SeriesStatus,
  type UpdateSeriesDto,
} from 'src/types/series.dto';
import { INACTIVE_PUBLIC_MASKER, type PublicMasker } from 'src/utils/publicMask';
import { sanitizePublicImageUrl } from 'src/utils/publicArticlePolicy';
import { ArticleProvider } from '../article/article.provider';
import { ISRProvider } from '../isr/isr.provider';
import { PublicDataCacheProvider } from '../public-data-cache/public-data-cache.provider';
import { PublicMaskProvider } from '../public-mask/public-mask.provider';

@Injectable()
export class SeriesProvider {
  constructor(
    private readonly structuredDataService: StructuredDataService,
    private readonly articleProvider: ArticleProvider,
    @Optional() private readonly publicMaskProvider?: PublicMaskProvider,
    @Optional() private readonly publicDataCacheProvider?: PublicDataCacheProvider,
    @Optional() private readonly isrProvider?: ISRProvider,
  ) {}

  private async getPublicMaskerSafe(): Promise<{ ok: boolean; masker: PublicMasker }> {
    if (!this.publicMaskProvider) {
      return { ok: true, masker: INACTIVE_PUBLIC_MASKER };
    }
    try {
      const masker = await this.publicMaskProvider.getMasker();
      return { ok: true, masker };
    } catch {
      return { ok: false, masker: INACTIVE_PUBLIC_MASKER };
    }
  }

  private filterSeriesBySlugMask<T extends { slug: string; coverImage?: string | null }>(
    entry: T,
    masker: PublicMasker,
  ): T | null {
    if (masker.active && masker.hasHit(entry.slug)) {
      return null;
    }
    const cleanCover = sanitizePublicImageUrl(entry.coverImage);
    const coverImage = cleanCover && !(masker.active && masker.hasHit(cleanCover)) ? cleanCover : null;
    return {
      ...entry,
      coverImage,
    };
  }

  private sanitizeNavChapter(
    link: { id: number; title: string; pathname?: string } | null,
    masker: PublicMasker,
  ) {
    if (!link) {
      return null;
    }
    const publicPath = this.publicMaskProvider
      ? this.publicMaskProvider.toPublicArticlePath(link as any, masker)
      : link.pathname || String(link.id);
    return {
      id: link.id,
      title: link.title,
      ...(link.pathname && publicPath !== String(link.id) ? { pathname: publicPath } : {}),
    };
  }

  private async triggerInvalidation(slugs: string[] = [], postPaths: string[] = [], reason: string) {
    if (this.publicDataCacheProvider) {
      await this.publicDataCacheProvider.clearAllPublicData();
    }
    if (this.isrProvider && typeof (this.isrProvider as any).activeSeries === 'function') {
      void Promise.resolve((this.isrProvider as any).activeSeries(slugs, postPaths, reason)).catch(
        () => undefined,
      );
    }
  }

  async listAdmin(options: {
    page?: number;
    pageSize?: number;
    status?: SeriesStatus | 'all';
    keyword?: string;
  }): Promise<{ items: SeriesRecord[]; total: number }> {
    return await this.structuredDataService.listSeriesAdmin(options);
  }

  async getByIdAdmin(
    id: number,
  ): Promise<{ series: SeriesRecord; items: SeriesItemAdmin[] } | null> {
    return await this.structuredDataService.getSeriesByIdAdmin(id);
  }

  async create(dto: CreateSeriesDto): Promise<SeriesRecord> {
    try {
      const created = await this.structuredDataService.createSeries(dto);
      await this.triggerInvalidation([created.slug], [], 'series-create');
      return created;
    } catch (error: any) {
      if (error instanceof BadRequestException || error?.status) {
        throw error;
      }
      throw new BadRequestException(error?.message || 'Failed to create series');
    }
  }

  async update(id: number, dto: UpdateSeriesDto): Promise<SeriesRecord> {
    const existing = await this.structuredDataService.getSeriesByIdAdmin(id);
    if (!existing) {
      throw new NotFoundException(`Series ${id} not found`);
    }
    try {
      const updated = await this.structuredDataService.updateSeries(id, dto);
      if (!updated) {
        throw new NotFoundException(`Series ${id} not found`);
      }
      const affectedPostPaths = existing.items.map((item) => item.pathname || String(item.articleId));
      const slugs = Array.from(new Set([existing.series.slug, updated.slug].filter(Boolean)));
      await this.triggerInvalidation(slugs, affectedPostPaths, 'series-update');
      return updated;
    } catch (error: any) {
      if (error instanceof BadRequestException || error instanceof NotFoundException || error?.status) {
        throw error;
      }
      throw new BadRequestException(error?.message || 'Failed to update series');
    }
  }

  async remove(id: number): Promise<{ id: number; slug: string }> {
    const removed = await this.structuredDataService.deleteSeries(id);
    if (!removed) {
      throw new NotFoundException(`Series ${id} not found`);
    }
    await this.triggerInvalidation([removed.slug], removed.affectedArticlePaths, 'series-delete');
    return { id: removed.id, slug: removed.slug };
  }

  async replaceItems(
    id: number,
    expectedVersion: number | undefined,
    articleIds: number[],
  ): Promise<{ series: SeriesRecord; items: SeriesItemAdmin[] }> {
    const previous = await this.structuredDataService.getSeriesByIdAdmin(id);
    if (!previous) {
      throw new NotFoundException(`Series ${id} not found`);
    }
    const previousPaths = previous.items.map((item) => item.pathname || String(item.articleId));
    const result = await this.structuredDataService.replaceSeriesItems(
      id,
      expectedVersion,
      articleIds,
    );
    const affectedPostPaths = Array.from(new Set([...previousPaths, ...result.affectedArticlePaths]));
    await this.triggerInvalidation([result.series.slug], affectedPostPaths, 'series-set-items');
    return { series: result.series, items: result.items };
  }

  async getPublicSeriesList(): Promise<SeriesPublicSummary[]> {
    const maskState = await this.getPublicMaskerSafe();
    if (!maskState.ok) {
      return [];
    }
    const rows = await this.structuredDataService.listPublicSeries();
    return rows
      .map((row) => this.filterSeriesBySlugMask(row, maskState.masker))
      .filter((item): item is SeriesPublicSummary => item !== null);
  }

  async getPublicSeriesBySlug(slug: string): Promise<SeriesPublicSummary | null> {
    const maskState = await this.getPublicMaskerSafe();
    if (!maskState.ok) {
      return null;
    }
    if (maskState.masker.active && maskState.masker.hasHit(slug)) {
      return null;
    }
    const row = await this.structuredDataService.getPublicSeriesBySlug(slug);
    if (!row) {
      return null;
    }
    return this.filterSeriesBySlugMask(row, maskState.masker);
  }

  async getPublicSeriesItems(
    slug: string,
    options: { page?: number; pageSize?: number } = {},
  ): Promise<{ series: SeriesPublicSummary; items: SeriesPublicItem[]; total: number } | null> {
    const series = await this.getPublicSeriesBySlug(slug);
    if (!series) {
      return null;
    }
    const maskState = await this.getPublicMaskerSafe();
    if (!maskState.ok) {
      return null;
    }
    const result = await this.structuredDataService.listPublicSeriesItems(series.id, options);
    const items = result.items.map((item) => {
      const { pathname: rawPathname, ...rest } = item;
      const publicPath = this.publicMaskProvider
        ? this.publicMaskProvider.toPublicArticlePath(item as any, maskState.masker)
        : rawPathname || String(item.id);
      return {
        ...rest,
        ...(rawPathname && publicPath !== String(item.id) ? { pathname: publicPath } : {}),
      };
    });
    return {
      series,
      items,
      total: result.total,
    };
  }

  async getPublicArticleSeriesNav(idOrPathname: string | number): Promise<ArticleSeriesNavEntry[]> {
    const maskState = await this.getPublicMaskerSafe();
    if (!maskState.ok) {
      return [];
    }
    let articleId: number | null = null;
    const rawStr = String(idOrPathname || '').trim();
    if (/^\d+$/.test(rawStr)) {
      articleId = Number(rawStr);
    } else if (rawStr) {
      if (maskState.masker.active && maskState.masker.hasHit(rawStr)) {
        return [];
      }
      try {
        const resolved = await this.articleProvider.getByIdOrPathname(rawStr, 'list');
        articleId = resolved?.id ? Number(resolved.id) : null;
      } catch {
        articleId = null;
      }
    }
    if (!articleId || articleId <= 0) {
      return [];
    }
    const navEntries = await this.structuredDataService.getPublicArticleSeriesNav(articleId);
    return navEntries
      .filter((entry) => !(maskState.masker.active && maskState.masker.hasHit(entry.slug)))
      .map((entry) => ({
        ...entry,
        previous: this.sanitizeNavChapter(entry.previous, maskState.masker),
        next: this.sanitizeNavChapter(entry.next, maskState.masker),
      }));
  }
}
