import type { Article } from 'src/scheme/article.schema';
import { normalizeContentFormat } from 'src/types/content-format';
import { hasArticleCategory, projectPublicWorkItem } from './article-sanitizer.helper';

export interface ArchiveSummaryMonth {
  month: string;
  articleCount: number;
}

export interface ArchiveSummaryYear {
  year: string;
  articleCount: number;
  months: ArchiveSummaryMonth[];
}

export interface ArchiveSummaryPayload {
  totalArticles: number;
  years: ArchiveSummaryYear[];
  latestTimestamp?: string | null;
}

export function groupArticlesByTimelineYear(articles: Article[]): Record<string, Article[]> {
  const years = Array.from(new Set(articles.map((article) => article.createdAt.getFullYear()))).sort(
    (left, right) => right - left,
  );
  const res: Record<string, Article[]> = {};
  years.forEach((year) => {
    res[String(year)] = articles.filter((article) => article.createdAt.getFullYear() === year);
  });
  return res;
}

export function buildTimelineSummaryPayload(articles: Article[]) {
  const yearMap = new Map<number, number>();
  let latestTimestamp: string | null = null;
  articles.forEach((article) => {
    const year = article.createdAt.getFullYear();
    yearMap.set(year, (yearMap.get(year) || 0) + 1);
    const candidate = article.updatedAt || article.createdAt;
    if (
      candidate &&
      (!latestTimestamp || new Date(candidate).getTime() > new Date(latestTimestamp).getTime())
    ) {
      latestTimestamp = new Date(candidate).toISOString();
    }
  });

  return {
    summary: Array.from(yearMap.entries())
      .map(([year, articleCount]) => ({
        year: String(year),
        articleCount,
      }))
      .sort((left, right) => parseInt(right.year, 10) - parseInt(left.year, 10)),
    latestTimestamp,
  };
}

export function filterAndPaginatePublicWorks(
  articles: Article[],
  options: { page: number; pageSize: number; tag?: string; category?: string },
) {
  const tag = String(options.tag || '').trim();
  const category = String(options.category || '').trim();
  const filtered = (articles || []).filter((item) => {
    const record = item as unknown as Record<string, unknown>;
    if (normalizeContentFormat(record.contentFormat) !== 'html') {
      return false;
    }
    if (record.publicDiscoverable !== true || record.deleted || record.hidden || record.private) {
      return false;
    }
    if (tag && !(Array.isArray(item.tags) && item.tags.includes(tag))) {
      return false;
    }
    if (category && !hasArticleCategory(item, category)) {
      return false;
    }
    return true;
  });
  const start = (options.page - 1) * options.pageSize;
  return {
    items: filtered
      .slice(start, start + options.pageSize)
      .map((item) => projectPublicWorkItem(item)),
    total: filtered.length,
    page: options.page,
    pageSize: options.pageSize,
  };
}

export function buildArchiveSummary(
  allArticles: Article[],
  filter?: { category?: string; tag?: string },
): ArchiveSummaryPayload {
  const filteredArticles = allArticles.filter((article) => {
    if (filter?.category && !hasArticleCategory(article, filter.category)) {
      return false;
    }
    if (filter?.tag && !(article.tags || []).includes(filter.tag)) {
      return false;
    }
    return true;
  });
  const yearMap = new Map<string, ArchiveSummaryYear>();
  let latestTimestamp: string | null = null;

  for (const article of filteredArticles) {
    const createdAt = new Date(article.createdAt);
    const year = String(createdAt.getFullYear());
    const month = String(createdAt.getMonth() + 1).padStart(2, '0');

    if (!yearMap.has(year)) {
      yearMap.set(year, {
        year,
        articleCount: 0,
        months: [],
      });
    }

    const yearEntry = yearMap.get(year)!;
    yearEntry.articleCount += 1;
    const monthEntry = yearEntry.months.find((item) => item.month === month);
    if (monthEntry) {
      monthEntry.articleCount += 1;
    } else {
      yearEntry.months.push({
        month,
        articleCount: 1,
      });
    }

    const articleTimestamp = new Date(article.updatedAt || article.createdAt).getTime();
    const currentLatest = latestTimestamp ? new Date(latestTimestamp).getTime() : NaN;
    if (
      !Number.isNaN(articleTimestamp) &&
      (Number.isNaN(currentLatest) || articleTimestamp > currentLatest)
    ) {
      latestTimestamp = new Date(articleTimestamp).toISOString();
    }
  }

  const years = [...yearMap.values()]
    .map((year) => ({
      ...year,
      months: [...year.months].sort(
        (left, right) => parseInt(right.month, 10) - parseInt(left.month, 10),
      ),
    }))
    .sort((left, right) => parseInt(right.year, 10) - parseInt(left.year, 10));

  return {
    totalArticles: filteredArticles.length,
    years,
    latestTimestamp,
  };
}

export function buildArchiveMonthResult(
  allArticles: Article[],
  year: string,
  month: string,
  filter?: { category?: string; tag?: string },
): { latestTimestamp: string | null; articles: Article[] } {
  const numericYear = parseInt(year, 10);
  const numericMonth = parseInt(month, 10);
  if (
    Number.isNaN(numericYear) ||
    Number.isNaN(numericMonth) ||
    numericMonth < 1 ||
    numericMonth > 12
  ) {
    return {
      latestTimestamp: null,
      articles: [],
    };
  }

  const filteredArticles = allArticles
    .filter((article) => {
      const createdAt = new Date(article.createdAt);
      if (createdAt.getFullYear() !== numericYear || createdAt.getMonth() + 1 !== numericMonth) {
        return false;
      }
      if (filter?.category && !hasArticleCategory(article, filter.category)) {
        return false;
      }
      if (filter?.tag && !(article.tags || []).includes(filter.tag)) {
        return false;
      }
      return true;
    })
    .sort(
      (left, right) =>
        new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime(),
    );

  const latestTimestamp = filteredArticles
    .map((article) => new Date(article.updatedAt || article.createdAt).getTime())
    .filter((value) => !Number.isNaN(value))
    .sort((left, right) => right - left)[0];

  return {
    latestTimestamp: latestTimestamp ? new Date(latestTimestamp).toISOString() : null,
    articles: filteredArticles,
  };
}
