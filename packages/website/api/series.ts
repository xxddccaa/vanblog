import { config, getServerFetchOptions } from "../utils/loadConfig";

export interface PublicSeriesSummary {
  id: number;
  slug: string;
  title: string;
  description: string;
  coverImage: string | null;
  sortOrder: number;
  publishedCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface PublicSeriesChapterItem {
  id: number;
  title: string;
  pathname?: string;
  contentFormat: "markdown" | "html";
  tags?: string[];
  position: number;
  createdAt: string;
  updatedAt: string;
}

export interface SeriesNavChapterLink {
  id: number;
  title: string;
  pathname?: string;
}

export interface ArticleSeriesNavEntry {
  id: number;
  slug: string;
  title: string;
  chapter: number;
  total: number;
  previous: SeriesNavChapterLink | null;
  next: SeriesNavChapterLink | null;
}

const getRequestBaseUrl = () =>
  typeof window === "undefined" ? config.baseUrl : "/";

export async function getPublicSeriesList(): Promise<{
  items: PublicSeriesSummary[];
  total: number;
  unavailable?: boolean;
}> {
  try {
    const res = await fetch(
      `${getRequestBaseUrl()}api/public/series`,
      getServerFetchOptions(),
    );
    if (!res.ok) {
      return { items: [], total: 0, unavailable: true };
    }
    const json = await res.json();
    if (json?.statusCode === 200) {
      return {
        items: Array.isArray(json?.data?.items) ? json.data.items : [],
        total: Number(json?.data?.total || 0),
      };
    }
    return { items: [], total: 0, unavailable: true };
  } catch {
    return { items: [], total: 0, unavailable: true };
  }
}

export async function getPublicSeriesItems(
  slug: string,
  page = 1,
  pageSize = 30,
): Promise<{
  series: PublicSeriesSummary | null;
  items: PublicSeriesChapterItem[];
  total: number;
  page: number;
  pageSize: number;
  notFound?: boolean;
}> {
  const safeSlug = encodeURIComponent(String(slug || "").trim());
  if (!safeSlug) {
    return { series: null, items: [], total: 0, page, pageSize, notFound: true };
  }
  try {
    const res = await fetch(
      `${getRequestBaseUrl()}api/public/series/${safeSlug}/items?page=${page}&pageSize=${pageSize}`,
      getServerFetchOptions(),
    );
    if (res.status === 404) {
      return { series: null, items: [], total: 0, page, pageSize, notFound: true };
    }
    if (!res.ok) {
      return { series: null, items: [], total: 0, page, pageSize };
    }
    const json = await res.json();
    if (json?.statusCode === 404) {
      return { series: null, items: [], total: 0, page, pageSize, notFound: true };
    }
    if (json?.statusCode === 200 && json?.data?.series) {
      return {
        series: json.data.series,
        items: Array.isArray(json.data.items) ? json.data.items : [],
        total: Number(json.data.total || 0),
        page: Number(json.data.page || page),
        pageSize: Number(json.data.pageSize || pageSize),
      };
    }
    return { series: null, items: [], total: 0, page, pageSize };
  } catch {
    return { series: null, items: [], total: 0, page, pageSize };
  }
}

export async function getPublicArticleSeriesNav(
  articleId: number | string,
): Promise<ArticleSeriesNavEntry[]> {
  try {
    const safeId = encodeURIComponent(String(articleId || "").trim());
    if (!safeId) {
      return [];
    }
    const res = await fetch(
      `${getRequestBaseUrl()}api/public/article/${safeId}/series`,
      getServerFetchOptions(),
    );
    if (!res.ok) {
      return [];
    }
    const json = await res.json();
    if (json?.statusCode === 200 && Array.isArray(json?.data?.series)) {
      return json.data.series;
    }
    return [];
  } catch {
    return [];
  }
}
