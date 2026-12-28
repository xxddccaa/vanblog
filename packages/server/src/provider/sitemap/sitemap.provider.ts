import { Injectable, Logger, OnModuleDestroy, Optional } from '@nestjs/common';
import { ArticleProvider } from '../article/article.provider';
import { washUrl } from 'src/utils/washUrl';
import { CustomPageProvider } from '../customPage/customPage.provider';
import { CategoryProvider } from '../category/category.provider';
import { TagProvider } from '../tag/tag.provider';
import { MetaProvider } from '../meta/meta.provider';
import { SitemapStream, streamToPromise } from 'sitemap';
import { config } from 'src/config';
import path from 'path';
import { PublicMaskProvider } from '../public-mask/public-mask.provider';
import { recordPublicMaskArtifact, writeFileAtomic } from '../public-mask/public-mask-artifacts';
import { INACTIVE_PUBLIC_MASKER, PublicMasker } from 'src/utils/publicMask';
import { StructuredDataService } from 'src/storage/structured-data.service';

export interface SitemapEntry {
  url: string;
  lastmod?: string;
}

const STATIC_PUBLIC_ROUTES = [
  '/',
  '/works',
  '/moment',
  '/nav',
  '/category',
  '/tag',
  '/timeline',
  '/about',
  '/link',
  '/series',
] as const;

const safeDecode = (value: string) => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

const encodePathSegment = (value: string) => encodeURIComponent(String(value));

const encodePathSegments = (value: string) =>
  String(value || '')
    .split('/')
    .filter((segment) => segment.length > 0)
    .map((segment) => encodeURIComponent(segment))
    .join('/');

const toIsoTimestamp = (value: unknown): string | undefined => {
  if (!value) {
    return undefined;
  }
  const timestamp = new Date(value as any).getTime();
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : undefined;
};

const maxIsoTimestamp = (current?: string, candidate?: string): string | undefined => {
  if (!candidate) {
    return current;
  }
  if (!current) {
    return candidate;
  }
  return Date.parse(candidate) > Date.parse(current) ? candidate : current;
};

const getArticleCategories = (article: any): string[] => {
  const source =
    Array.isArray(article?.categories) && article.categories.length
      ? article.categories
      : article?.category
        ? [article.category]
        : [];
  return Array.from(
    new Set(source.map((item: any) => String(item || '').trim()).filter(Boolean)),
  );
};

const getArticleTags = (article: any): string[] => {
  if (!Array.isArray(article?.tags)) {
    return [];
  }
  return Array.from(
    new Set(article.tags.map((item: any) => String(item || '').trim()).filter(Boolean)),
  );
};

interface ArchiveBucket {
  lastmod?: string;
  years: Map<string, { lastmod?: string; months: Map<string, string | undefined> }>;
}

const touchArchiveBucket = (
  bucket: ArchiveBucket,
  year: string | null,
  month: string | null,
  lastmod?: string,
) => {
  bucket.lastmod = maxIsoTimestamp(bucket.lastmod, lastmod);
  if (!year || !month) {
    return;
  }
  let yearEntry = bucket.years.get(year);
  if (!yearEntry) {
    yearEntry = { lastmod: undefined, months: new Map() };
    bucket.years.set(year, yearEntry);
  }
  yearEntry.lastmod = maxIsoTimestamp(yearEntry.lastmod, lastmod);
  yearEntry.months.set(month, maxIsoTimestamp(yearEntry.months.get(month), lastmod));
};

const appendBucketEntries = (
  target: SitemapEntry[],
  basePath: string,
  bucket: ArchiveBucket,
  archivePrefix = `${basePath}/archive`,
) => {
  target.push({
    url: basePath,
    ...(bucket.lastmod ? { lastmod: bucket.lastmod } : {}),
  });
  const sortedYears = [...bucket.years.entries()].sort(
    ([left], [right]) => parseInt(right, 10) - parseInt(left, 10),
  );
  for (const [year, yearEntry] of sortedYears) {
    target.push({
      url: `${archivePrefix}/${year}`,
      ...(yearEntry.lastmod ? { lastmod: yearEntry.lastmod } : {}),
    });
    const sortedMonths = [...yearEntry.months.entries()].sort(
      ([left], [right]) => parseInt(right, 10) - parseInt(left, 10),
    );
    for (const [month, monthLastmod] of sortedMonths) {
      target.push({
        url: `${archivePrefix}/${year}/${month}`,
        ...(monthLastmod ? { lastmod: monthLastmod } : {}),
      });
    }
  }
};

@Injectable()
export class SiteMapProvider implements OnModuleDestroy {
  logger = new Logger(SiteMapProvider.name);
  timer: NodeJS.Timeout | null = null;
  constructor(
    private readonly articleProvider: ArticleProvider,
    private readonly categoryProvider: CategoryProvider,
    private readonly tagProvider: TagProvider,
    private readonly customPageProvider: CustomPageProvider,
    private readonly metaProvider: MetaProvider,
    @Optional() private readonly publicMaskProvider?: PublicMaskProvider,
    @Optional() private readonly structuredDataService?: StructuredDataService,
  ) {}

  async generateSiteMap(info?: string, delay?: number) {
    if (this.timer) {
      clearTimeout(this.timer);
    }
    this.timer = setTimeout(
      () => {
        this.timer = null;
        this.generateSiteMapFn(info);
      },
      delay || 60 * 1000,
    );
    this.timer.unref?.();
  }

  onModuleDestroy() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private buildArchiveIndex(articles: any[]) {
    const globalBucket: ArchiveBucket = { lastmod: undefined, years: new Map() };
    const categoryBuckets = new Map<string, ArchiveBucket>();
    const tagBuckets = new Map<string, ArchiveBucket>();

    const ensureBucket = (map: Map<string, ArchiveBucket>, key: string) => {
      let bucket = map.get(key);
      if (!bucket) {
        bucket = { lastmod: undefined, years: new Map() };
        map.set(key, bucket);
      }
      return bucket;
    };

    for (const article of articles || []) {
      const lastmod = toIsoTimestamp(article?.updatedAt || article?.createdAt);
      const createdDate = article?.createdAt ? new Date(article.createdAt) : null;
      const validCreated = createdDate && Number.isFinite(createdDate.getTime());
      const year = validCreated ? String(createdDate.getFullYear()) : null;
      const month = validCreated ? String(createdDate.getMonth() + 1).padStart(2, '0') : null;

      touchArchiveBucket(globalBucket, year, month, lastmod);
      for (const category of getArticleCategories(article)) {
        touchArchiveBucket(ensureBucket(categoryBuckets, category), year, month, lastmod);
      }
      for (const tag of getArticleTags(article)) {
        touchArchiveBucket(ensureBucket(tagBuckets, tag), year, month, lastmod);
      }
    }

    return {
      globalBucket,
      categoryBuckets,
      tagBuckets,
    };
  }

  private buildArticleEntries(articles: any[]): SitemapEntry[] {
    return (articles || []).map((article) => {
      const lastmod = toIsoTimestamp(article?.updatedAt || article?.createdAt);
      const rawPath = String(article?.pathname || article?.id || '');
      return {
        url: `/post/${encodePathSegments(rawPath)}`,
        ...(lastmod ? { lastmod } : {}),
      };
    });
  }

  private buildNamedArchiveEntries(
    names: string[],
    prefix: 'category' | 'tag',
    buckets: Map<string, ArchiveBucket>,
  ): SitemapEntry[] {
    const entries: SitemapEntry[] = [];
    const seen = new Set<string>();
    for (const rawName of names || []) {
      const name = String(rawName || '').trim();
      if (!name || seen.has(name)) {
        continue;
      }
      seen.add(name);
      const bucket = buckets.get(name) || { lastmod: undefined, years: new Map() };
      appendBucketEntries(entries, `/${prefix}/${encodePathSegment(name)}`, bucket);
    }
    return entries;
  }

  async generateSiteMapFn(info?: string) {
    this.logger.log(info + '重新生成 SiteMap ');
    try {
      const masker = this.publicMaskProvider
        ? await this.publicMaskProvider.getMasker()
        : INACTIVE_PUBLIC_MASKER;
      // Fetch public articles once and share the snapshot across archive indexing and mask rewriting.
      const articles = await this.articleProvider.getAll('list', false, false);
      const entries = await this.getSiteEntries(articles);
      const publicEntries = await this.toPublicSiteEntries(entries, masker, articles);
      const siteInfo = await this.metaProvider.getSiteInfo();
      const baseUrl = washUrl(siteInfo?.baseUrl || '');
      if (!baseUrl) {
        this.logger.warn('站点 baseUrl 未配置，跳过 SiteMap 生成');
        return;
      }
      if (!publicEntries.length) {
        // SitemapStream throws on empty streams in some versions; emit a valid empty urlset directly.
        const emptySitemap =
          '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>';
        writeFileAtomic(path.join(config.staticPath, 'sitemap', 'sitemap.xml'), emptySitemap);
        recordPublicMaskArtifact(config.staticPath, 'sitemap', masker.version);
        return;
      }
      const smStream = new SitemapStream({ hostname: baseUrl });
      publicEntries.forEach((entry) => {
        smStream.write(entry.lastmod ? { url: entry.url, lastmod: entry.lastmod } : { url: entry.url });
      });
      const written = streamToPromise(smStream).then((sm) => {
        writeFileAtomic(path.join(config.staticPath, 'sitemap', 'sitemap.xml'), sm);
        recordPublicMaskArtifact(config.staticPath, 'sitemap', masker.version);
      });
      smStream.end();
      await written;
    } catch (err) {
      this.logger.error('生成 SiteMap 失败！');
      this.logger.error(JSON.stringify(err, null, 2));
    }
  }

  private async toPublicSiteEntries(
    entries: SitemapEntry[],
    masker: PublicMasker,
    articlesOverride?: any[],
  ): Promise<SitemapEntry[]> {
    if (!masker.active) {
      return entries;
    }
    const articles =
      articlesOverride ?? (await this.articleProvider.getAll('list', false, false));
    const idByPathname = new Map<string, string>();
    for (const article of articles as any[]) {
      if (article?.pathname) {
        idByPathname.set(String(article.pathname), String(article.id));
      }
    }
    const maskedNameOwners = new Map<string, Set<string>>();
    const trackName = (name: string) => {
      const masked = masker.mask(name);
      maskedNameOwners.set(masked, (maskedNameOwners.get(masked) || new Set()).add(name));
      return masked;
    };

    const rewritten: Array<SitemapEntry | null> = [];
    for (const entry of entries) {
      const [, section, rawSegment, ...rest] = entry.url.split('/');
      let nextUrl: string | null = entry.url;
      if (section === 'post' && rawSegment) {
        const decodedArticlePath = [rawSegment, ...rest].map(safeDecode).join('/');
        if (masker.hasHit(decodedArticlePath)) {
          const id = idByPathname.get(decodedArticlePath);
          nextUrl = id ? `/post/${id}` : null;
        }
      } else if ((section === 'category' || section === 'tag') && rawSegment) {
        const name = safeDecode(rawSegment);
        if (masker.hasHit(name)) {
          const masked = trackName(name);
          nextUrl = ['', section, encodePathSegment(masked), ...rest].join('/');
        } else {
          trackName(name);
        }
      }
      rewritten.push(nextUrl ? { ...entry, url: nextUrl } : null);
    }

    const ambiguous = new Set(
      [...maskedNameOwners.entries()]
        .filter(([, owners]) => owners.size > 1)
        .map(([masked]) => masked),
    );
    const deduped = new Map<string, SitemapEntry>();
    for (const entry of rewritten) {
      if (!entry || masker.hasHit(safeDecode(entry.url))) {
        continue;
      }
      const [, section, segment] = entry.url.split('/');
      if (
        (section === 'category' || section === 'tag') &&
        segment &&
        ambiguous.has(safeDecode(segment))
      ) {
        continue;
      }
      const existing = deduped.get(entry.url);
      if (!existing) {
        deduped.set(entry.url, entry);
      } else {
        const latest = maxIsoTimestamp(existing.lastmod, entry.lastmod);
        deduped.set(entry.url, latest ? { url: entry.url, lastmod: latest } : { url: entry.url });
      }
    }
    return [...deduped.values()];
  }

  /**
   * Rewrites internal site URLs into the ones the public site exposes: article
   * pathnames with masked terms become ids, tag and category names become their
   * masked form (dropped when two names collide), and anything that still carries a
   * masked term is left out. The internal URL list stays raw for ISR.
   */
  async toPublicSiteUrls(urls: string[], masker: PublicMasker, articlesOverride?: any[]) {
    const entries = await this.toPublicSiteEntries(
      urls.map((url) => ({ url })),
      masker,
      articlesOverride,
    );
    return entries.map((entry) => entry.url);
  }

  async getArticleUrls() {
    const articles = await this.articleProvider.getAll('list', false, false);
    return this.buildArticleEntries(articles).map((entry) => entry.url);
  }

  async getCategoryUrls() {
    const categories = await this.categoryProvider.getAllCategories();
    return categories.map((c) => {
      return `/category/${encodePathSegment(c)}`;
    });
  }

  async getArchiveSummaryUrls() {
    const summary = await this.articleProvider.getArchiveSummary();
    const urls = ['/archive'];
    for (const year of summary.years || []) {
      urls.push(`/archive/${year.year}`);
      for (const month of year.months || []) {
        urls.push(`/archive/${year.year}/${month.month}`);
      }
    }
    return urls;
  }

  async getCustomUrls() {
    const data = await this.customPageProvider.getAll();
    return data.map((c) => {
      const encodedPath = encodePathSegments(String(c?.path || ''));
      return encodedPath ? `/c/${encodedPath}` : '/c';
    });
  }

  async getTagUrls() {
    const tags = await this.tagProvider.getAllTags(false);
    return tags.map((c) => {
      return `/tag/${encodePathSegment(c)}`;
    });
  }

  async getCategoryArchiveUrls(category?: string) {
    if (category) {
      const encodedCategory = encodePathSegment(category);
      const summary = await this.articleProvider.getArchiveSummary({ category });
      const urls = [`/category/${encodedCategory}`];
      for (const year of summary.years || []) {
        urls.push(`/category/${encodedCategory}/archive/${year.year}`);
        for (const month of year.months || []) {
          urls.push(`/category/${encodedCategory}/archive/${year.year}/${month.month}`);
        }
      }
      return urls;
    }

    const [categories, articles] = await Promise.all([
      this.categoryProvider.getAllCategories() as Promise<string[]>,
      this.articleProvider.getAll('list', false, false),
    ]);
    const { categoryBuckets } = this.buildArchiveIndex(articles);
    return this.buildNamedArchiveEntries(categories, 'category', categoryBuckets).map(
      (entry) => entry.url,
    );
  }

  async getTagArchiveUrls(tag?: string) {
    if (tag) {
      const encodedTag = encodePathSegment(tag);
      const summary = await this.articleProvider.getArchiveSummary({ tag });
      const urls = [`/tag/${encodedTag}`];
      for (const year of summary.years || []) {
        urls.push(`/tag/${encodedTag}/archive/${year.year}`);
        for (const month of year.months || []) {
          urls.push(`/tag/${encodedTag}/archive/${year.year}/${month.month}`);
        }
      }
      return urls;
    }

    const [tags, articles] = await Promise.all([
      this.tagProvider.getAllTags(false) as Promise<string[]>,
      this.articleProvider.getAll('list', false, false),
    ]);
    const { tagBuckets } = this.buildArchiveIndex(articles);
    return this.buildNamedArchiveEntries(tags, 'tag', tagBuckets).map((entry) => entry.url);
  }

  async getSeriesEntries(): Promise<SitemapEntry[]> {
    if (typeof this.structuredDataService?.listPublicSeries !== 'function') {
      return [];
    }
    const seriesList = await this.structuredDataService.listPublicSeries();
    return seriesList
      .map((entry) => {
        const slug = String(entry?.slug || '').trim();
        if (!slug) {
          return null;
        }
        const lastmod = toIsoTimestamp((entry as any)?.updatedAt || (entry as any)?.createdAt);
        return {
          url: `/series/${encodeURIComponent(slug)}`,
          ...(lastmod ? { lastmod } : {}),
        };
      })
      .filter((entry): entry is SitemapEntry => Boolean(entry));
  }

  async getSeriesUrls(): Promise<string[]> {
    const entries = await this.getSeriesEntries();
    return entries.map((entry) => entry.url);
  }

  async getSiteEntries(articlesOverride?: any[]): Promise<SitemapEntry[]> {
    const [articles, categories, tags, customUrls, seriesEntries] = await Promise.all([
      articlesOverride
        ? Promise.resolve(articlesOverride)
        : this.articleProvider.getAll('list', false, false),
      this.categoryProvider.getAllCategories() as Promise<string[]>,
      this.tagProvider.getAllTags(false) as Promise<string[]>,
      this.getCustomUrls(),
      this.getSeriesEntries(),
    ]);

    const { globalBucket, categoryBuckets, tagBuckets } = this.buildArchiveIndex(articles);
    const entries: SitemapEntry[] = STATIC_PUBLIC_ROUTES.map((route) => ({
      url: route,
      ...(globalBucket.lastmod ? { lastmod: globalBucket.lastmod } : {}),
    }));

    entries.push(...this.buildArticleEntries(articles));
    appendBucketEntries(entries, '/archive', globalBucket, '/archive');
    entries.push(...this.buildNamedArchiveEntries(categories, 'category', categoryBuckets));
    entries.push(...this.buildNamedArchiveEntries(tags, 'tag', tagBuckets));
    entries.push(...customUrls.map((url) => ({ url })));
    entries.push(...seriesEntries);
    return entries;
  }

  async getSiteUrls() {
    const entries = await this.getSiteEntries();
    return entries.map((entry) => entry.url);
  }

  async getHomePageSize() {
    const siteInfo = await this.metaProvider.getSiteInfo();
    return siteInfo?.homePageSize || 5;
  }
}
