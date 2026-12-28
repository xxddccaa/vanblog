import { DEFAULT_STYLE_CONFIG } from "@vanblog/style-engine";
import { getPublicMeta } from "../api/getAllData";
import { getMoments } from "../api/getMoments";
import { Article } from "../types/article";
import { IndexPageProps } from "../page-modules/index";
import type { TagPageProps } from '../page-components/tag';
import { defaultTagQuery, fetchTagPage } from '../api/tagPage';
import { TimeLinePageProps } from "../page-modules/timeline";
import { CategoryPageProps } from "../page-modules/category";
import { getAuthorCardShellProps, getLayoutProps } from "./getLayoutProps";
import { AboutPageProps } from "../page-modules/about";
import { PostPagesProps } from "../page-modules/post/[id]";
import type { MomentPageProps } from "../page-components/moment";
import type { NavPageProps } from "../page-components/nav";
import type { SeriesListPageProps } from "../page-components/series";
import type { SeriesDetailPageProps } from "../page-components/series-detail";
import type { WorksPageProps } from "../page-components/works";
import { getPublicSeriesItems, getPublicSeriesList } from "../api/series";
import {
  getPublicWorks,
  type PublicWorkItem,
  type WorkFacetItem,
  type WorkFacets,
} from "../api/works";
import {
  getArchiveMonthArticles,
  getArchiveSummary,
  getArticleByIdOrPathname,
  getArticlesByOption,
  getCategoryArchiveMonthArticles,
  getCategoryArchiveSummary,
  getCategorySummary,
  getTagArchiveMonthArticles,
  getTagArchiveSummary,
  getTimelineSummary,
} from "../api/getArticles";
import type { LinkPageDataProps } from "../page-components/link";
import { getServerBaseUrl, getServerFetchOptions } from "./loadConfig";
import { ArchivePageProps } from "../page-modules/archive";
import { ArchiveYearPageProps } from "../page-modules/archive/[year]";
import { ArchiveMonthRouteProps } from "../page-modules/archive/[year]/[month]";
import { CategoryArchivePageProps } from "../page-modules/category/[category]";
import { CategoryArchiveYearPageProps } from "../page-modules/category/[category]/archive/[year]";
import { CategoryArchiveMonthPageProps } from "../page-modules/category/[category]/archive/[year]/[month]";
import { TagArchivePageProps } from "../page-modules/tag/[tag]";
import { TagArchiveYearPageProps } from "../page-modules/tag/[tag]/archive/[year]";
import { TagArchiveMonthPageProps } from "../page-modules/tag/[tag]/archive/[year]/[month]";

const toStableArticleShell = (article: Partial<Article> | null | undefined): Article => ({
  id: Number(article?.id || 0),
  title: article?.title || "",
  pathname: article?.pathname,
  updatedAt: article?.updatedAt || "",
  createdAt: article?.createdAt || "",
  category: article?.category || "",
  categories:
    Array.isArray(article?.categories) && article.categories.length
      ? article.categories
      : article?.category
        ? [article.category]
        : [],
  content: article?.content || "",
  contentFormat: article?.contentFormat === "html" ? "html" : "markdown",
  private: Boolean(article?.private),
  ...(article?.hidden !== undefined ? { hidden: Boolean(article.hidden) } : {}),
  ...(article?.publicDiscoverable !== undefined
    ? { publicDiscoverable: Boolean(article.publicDiscoverable) }
    : {}),
  ...(article?.coverImage !== undefined ? { coverImage: article.coverImage } : {}),
  ...(article?.summary !== undefined ? { summary: article.summary } : {}),
  tags: Array.isArray(article?.tags) ? article.tags : [],
  author: article?.author,
  copyright: article?.copyright,
  top: article?.top,
});

const toStableArticleShellList = (articles: Array<Partial<Article>> = []): Article[] =>
  articles.map((article) => toStableArticleShell(article));

const getCommonLayoutPayload = async () => {
  const data = await getPublicMeta();
  return {
    data,
    layoutProps: getLayoutProps(data),
    authorCardProps: getAuthorCardShellProps(data),
  };
};

export async function getIndexPageProps(): Promise<IndexPageProps> {
  const { data, layoutProps, authorCardProps } = await getCommonLayoutPayload();
  const homePageSize = data?.meta?.siteInfo?.homePageSize || 5;
  const { articles } = await getArticlesByOption({
    page: 1,
    pageSize: homePageSize,
    withPreviewContent: true,
  });
  return {
    layoutProps,
    articles: toStableArticleShellList(articles),
    currPage: 1,
    totalPosts: data.totalArticles,
    authorCardProps,
  };
}

export async function getArchivePageProps(): Promise<ArchivePageProps> {
  const [{ layoutProps, authorCardProps }, summary] = await Promise.all([
    getCommonLayoutPayload(),
    getArchiveSummary(),
  ]);
  return {
    layoutProps,
    authorCardProps,
    summary,
  };
}

export async function getArchiveYearPageProps(year: string): Promise<ArchiveYearPageProps> {
  const [{ layoutProps, authorCardProps }, summary] = await Promise.all([
    getCommonLayoutPayload(),
    getArchiveSummary(),
  ]);
  return {
    layoutProps,
    authorCardProps,
    summary,
    year,
  };
}

export async function getArchiveMonthPageProps(
  year: string,
  month: string
): Promise<ArchiveMonthRouteProps> {
  const [{ layoutProps, authorCardProps }, articles] = await Promise.all([
    getCommonLayoutPayload(),
    getArchiveMonthArticles(year, month),
  ]);
  return {
    layoutProps,
    authorCardProps,
    articles: toStableArticleShellList(articles),
    year,
    month,
  };
}

export async function getTimeLinePageProps(): Promise<TimeLinePageProps> {
  const [{ layoutProps, authorCardProps }, summaries] = await Promise.all([
    getCommonLayoutPayload(),
    getTimelineSummary(),
  ]);
  return {
    layoutProps,
    authorCardProps,
    summaries,
  };
}

export async function getTagPageProps(): Promise<TagPageProps> {
  const [{ data, layoutProps, authorCardProps }, initialPage] = await Promise.all([
    getCommonLayoutPayload(),
    fetchTagPage(defaultTagQuery, getServerBaseUrl(), getServerFetchOptions({ next: { revalidate: 60 } }))
      .catch(() => null),
  ]);
  const fallback = data.tags || [];
  return {
    layoutProps,
    authorCardProps,
    initialPage: initialPage ?? {
      tags: fallback.slice(0, 100).map((name) => ({ name })),
      total: fallback.length,
      page: 1,
      totalPages: Math.max(1, Math.ceil(fallback.length / 100)),
    },
    unavailable: !initialPage,
  };
}

export async function getCategoryPageProps(): Promise<CategoryPageProps> {
  const [{ layoutProps, authorCardProps }, summaries] = await Promise.all([
    getCommonLayoutPayload(),
    getCategorySummary(),
  ]);
  return {
    layoutProps,
    authorCardProps,
    summaries,
  };
}

export async function getLinkPageProps(): Promise<LinkPageDataProps> {
  const { data, layoutProps, authorCardProps } = await getCommonLayoutPayload();
  return {
    layoutProps,
    authorCardProps,
    links: data.meta.links,
    siteUrl: data.meta.siteInfo.baseUrl || "",
  };
}

export async function getAboutPageProps(): Promise<AboutPageProps> {
  const { data, layoutProps, authorCardProps } = await getCommonLayoutPayload();
  const about = data.meta.about;
  let showDonateInfo: "true" | "false" = "true";
  if (data.meta.siteInfo?.showDonateInfo == "false") {
    showDonateInfo = "false";
  }
  let showDonateInAbout: "true" | "false" = "false";

  if (data.meta.siteInfo?.showDonateInAbout == "true") {
    showDonateInAbout = "true";
  }
  if (data.meta.siteInfo?.showDonateButton == "false") {
    showDonateInAbout = "false";
  }
  const payProps = {
    pay: [data.meta.siteInfo?.payAliPay || "", data.meta.siteInfo?.payWechat || ""],
    payDark: [
      data.meta.siteInfo?.payAliPayDark || "",
      data.meta.siteInfo?.payWechatDark || "",
    ],
  };
  return {
    showDonateInfo,
    layoutProps,
    authorCardProps,
    about,
    donates: data.meta?.rewards || [],
    showDonateInAbout,
    ...payProps,
  };
}

export async function getPostPagesProps(curId: string): Promise<PostPagesProps> {
  const [{ data, layoutProps }, currArticleProps] = await Promise.all([
    getCommonLayoutPayload(),
    getArticleByIdOrPathname(curId),
  ]);
  const payProps = {
    pay: [data.meta.siteInfo?.payAliPay || "", data.meta.siteInfo?.payWechat || ""],
    payDark: [
      data.meta.siteInfo?.payAliPayDark || "",
      data.meta.siteInfo?.payWechatDark || "",
    ],
  };
  const rawArticle = currArticleProps.article;
  const hasValidArticle = Boolean(rawArticle?.id && rawArticle?.title);
  const article = hasValidArticle ? toStableArticleShell(rawArticle) : null;
  const author = article?.author || data.meta.siteInfo.author;
  return {
    layoutProps,
    article,
    ...payProps,
    author,
    showSubMenu: layoutProps.showSubMenu,
  };
}

async function getDirectoryArticles(filter: { category: string } | { tags: string }, page: number) {
  const pageSize = 20;
  const [{ layoutProps, authorCardProps }, { articles, total }] = await Promise.all([
    getCommonLayoutPayload(),
    getArticlesByOption({ ...filter, page, pageSize, toListView: true }),
  ]);
  return {
    layoutProps,
    authorCardProps,
    page,
    total,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
    articles: articles.map(({ id, title, pathname, createdAt, category, categories, tags }) => ({
      id,
      title,
      pathname,
      createdAt,
      category,
      categories,
      ...(Array.isArray(tags) ? { tags } : {}),
    })),
  };
}

export async function getCategoryArchivePageProps(
  category: string,
  page = 1
): Promise<CategoryArchivePageProps> {
  return { category, ...(await getDirectoryArticles({ category }, page)) };
}

export async function getCategoryArchiveYearPageProps(
  category: string,
  year: string
): Promise<CategoryArchiveYearPageProps> {
  const [{ layoutProps, authorCardProps }, summary] = await Promise.all([
    getCommonLayoutPayload(),
    getCategoryArchiveSummary(category),
  ]);
  return {
    layoutProps,
    authorCardProps,
    category,
    year,
    summary,
  };
}

export async function getCategoryArchiveMonthPageProps(
  category: string,
  year: string,
  month: string
): Promise<CategoryArchiveMonthPageProps> {
  const [{ layoutProps, authorCardProps }, articles] = await Promise.all([
    getCommonLayoutPayload(),
    getCategoryArchiveMonthArticles(category, year, month),
  ]);
  return {
    layoutProps,
    authorCardProps,
    category,
    year,
    month,
    articles: toStableArticleShellList(articles),
  };
}

export async function getTagArchivePageProps(tag: string, page = 1): Promise<TagArchivePageProps> {
  return { tag, ...(await getDirectoryArticles({ tags: tag }, page)) };
}

export async function getTagArchiveYearPageProps(
  tag: string,
  year: string
): Promise<TagArchiveYearPageProps> {
  const [{ layoutProps, authorCardProps }, summary] = await Promise.all([
    getCommonLayoutPayload(),
    getTagArchiveSummary(tag),
  ]);
  return {
    layoutProps,
    authorCardProps,
    tag,
    year,
    summary,
  };
}

export async function getTagArchiveMonthPageProps(
  tag: string,
  year: string,
  month: string
): Promise<TagArchiveMonthPageProps> {
  const [{ layoutProps, authorCardProps }, articles] = await Promise.all([
    getCommonLayoutPayload(),
    getTagArchiveMonthArticles(tag, year, month),
  ]);
  return {
    layoutProps,
    authorCardProps,
    tag,
    year,
    month,
    articles: toStableArticleShellList(articles),
  };
}

export async function getMomentPageProps(): Promise<MomentPageProps> {
  try {
    const [data, momentData] = await Promise.all([
      getPublicMeta(),
      getMoments({
        page: 1,
        pageSize: 10,
        sortCreatedAt: "desc",
      }).catch((error) => {
        console.error("Failed to fetch moments during build:", error);
        return null;
      }),
    ]);
    const layoutProps = getLayoutProps(data);
    const authorCardProps = getAuthorCardShellProps(data);

    return {
      ...layoutProps,
      authorCardProps,
      initialMoments: momentData?.moments || [],
      initialTotal: momentData?.total || 0,
    };
  } catch (error) {
    console.error("Error in getMomentPageProps:", error);

    try {
      const data = await getPublicMeta();
      return {
        ...getLayoutProps(data),
        authorCardProps: getAuthorCardShellProps(data),
        initialMoments: [],
        initialTotal: 0,
      };
    } catch {
      return {
        initialMoments: [],
        initialTotal: 0,
        description: "VanBlog",
        ipcNumber: "",
        since: "",
        ipcHref: "",
        gaBeianNumber: "",
        gaBeianUrl: "",
        gaBeianLogoUrl: "",
        copyrightAggreement: "BY-NC-SA",
        logo: "",
        categories: [],
        favicon: "",
        siteName: "VanBlog",
        siteDesc: "VanBlog",
        baiduAnalysisID: "",
        gaAnalysisID: "",
        logoDark: "",
        version: "dev",
        menus: [],
        showSubMenu: "false",
        showAdminButton: "true",
        showFriends: "true",
        headerLeftContent: "siteName",
        enableComment: "false",
        defaultTheme: DEFAULT_STYLE_CONFIG.defaultMode,
        enableCustomizing: "true",
        showDonateButton: "true",
        showCopyRight: "true",
        showRSS: "false",
        showExpirationReminder: "true",
        openArticleLinksInNewWindow: "false",
        showEditButton: "false",
        subMenuOffset: 0,
        styleConfig: DEFAULT_STYLE_CONFIG,
        authorCardProps: {
          author: "",
          desc: "",
          logo: "",
          logoDark: "",
          socials: [],
          showSubMenu: "false",
          showRSS: "false",
        },
      };
    }
  }
}

export async function getNavPageProps(): Promise<NavPageProps> {
  const [data, initialNavData] = await Promise.all([
    getPublicMeta(),
    fetch(`${getServerBaseUrl()}api/public/nav/data`, getServerFetchOptions())
      .then(async (navResponse) => {
        const navResult = await navResponse.json();
        return navResult.statusCode === 200
          ? navResult.data
          : { categories: [], tools: [] };
      })
      .catch((error) => {
        console.error("Failed to fetch nav data during build:", error);
        return { categories: [], tools: [] };
      }),
  ]);
  const layoutProps = getLayoutProps(data);
  const authorCardProps = getAuthorCardShellProps(data);

  return {
    layoutProps,
    initialNavData,
    authorCardProps,
  };
}

export async function getSeriesListPageProps(): Promise<SeriesListPageProps> {
  const [{ layoutProps, authorCardProps }, listData] = await Promise.all([
    getCommonLayoutPayload(),
    getPublicSeriesList(),
  ]);
  return {
    layoutProps,
    authorCardProps,
    items: listData.items,
    unavailable: listData.unavailable,
  };
}

export async function getSeriesDetailPageProps(
  slug: string,
  page = 1,
): Promise<SeriesDetailPageProps | null> {
  const pageSize = 30;
  const [{ layoutProps, authorCardProps }, detail] = await Promise.all([
    getCommonLayoutPayload(),
    getPublicSeriesItems(slug, page, pageSize),
  ]);
  if (!detail.series) {
    return null;
  }
  return {
    layoutProps,
    authorCardProps,
    series: detail.series,
    items: detail.items,
    total: detail.total,
    page: detail.page,
    pageSize: detail.pageSize,
  };
}

const collectWorkFacets = (items: PublicWorkItem[]): WorkFacets => {
  const categoryCounts = new Map<string, number>();
  const tagCounts = new Map<string, number>();

  for (const item of items) {
    const rawCategories =
      Array.isArray(item.categories) && item.categories.length
        ? item.categories
        : item.category
          ? [item.category]
          : [];
    const categories = new Set(
      rawCategories.map((value) => String(value || "").trim()).filter(Boolean),
    );
    categories.forEach((name) => {
      categoryCounts.set(name, (categoryCounts.get(name) || 0) + 1);
    });

    const tags = new Set(
      (Array.isArray(item.tags) ? item.tags : [])
        .map((value) => String(value || "").trim())
        .filter(Boolean),
    );
    tags.forEach((name) => {
      tagCounts.set(name, (tagCounts.get(name) || 0) + 1);
    });
  }

  const sortFacets = (counts: Map<string, number>): WorkFacetItem[] =>
    Array.from(counts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort(
        (left, right) =>
          right.count - left.count ||
          (left.name < right.name ? -1 : left.name > right.name ? 1 : 0),
      );

  return {
    categories: sortFacets(categoryCounts),
    tags: sortFacets(tagCounts),
  };
};

const WORKS_FACET_PAGE_SIZE = 60;
const WORKS_FACET_MAX_PAGES = 10;
const WORKS_FACET_CONCURRENCY = 3;

async function fetchWorksForFacets() {
  const first = await getPublicWorks({ page: 1, pageSize: WORKS_FACET_PAGE_SIZE });
  if (first.unavailable) {
    return first;
  }
  const effectivePageSize = Math.max(1, first.pageSize || WORKS_FACET_PAGE_SIZE);
  const maxFacetItems = WORKS_FACET_MAX_PAGES * effectivePageSize;
  if ((first.total || 0) > maxFacetItems) {
    console.warn(
      `[getWorksPageProps] Works facet scan truncated to ${maxFacetItems} of ${first.total} items.`,
    );
  }
  const totalPages = Math.min(
    WORKS_FACET_MAX_PAGES,
    Math.ceil((first.total || 0) / effectivePageSize),
  );
  if (totalPages <= 1 || first.items.length === 0) {
    return first;
  }
  const allItems = [...first.items];
  for (let nextPage = 2; nextPage <= totalPages; nextPage += WORKS_FACET_CONCURRENCY) {
    const batchPages = Array.from(
      { length: Math.min(WORKS_FACET_CONCURRENCY, totalPages - nextPage + 1) },
      (_, offset) => nextPage + offset,
    );
    const batchResults = await Promise.all(
      batchPages.map((page) => getPublicWorks({ page, pageSize: WORKS_FACET_PAGE_SIZE })),
    );
    batchResults.forEach((pageResult, index) => {
      if (pageResult.unavailable) {
        console.warn(`[getWorksPageProps] Failed to fetch works facet page ${batchPages[index]}.`);
        return;
      }
      allItems.push(...pageResult.items);
    });
  }
  return {
    ...first,
    items: allItems,
  };
}

export async function getWorksPageProps(
  options: { page?: number; pageSize?: number; tag?: string; category?: string } = {},
): Promise<WorksPageProps> {
  const page = options.page || 1;
  const pageSize = options.pageSize || 18;
  const activeTag = options.tag ? String(options.tag).trim() : undefined;
  const activeCategory = options.category ? String(options.category).trim() : undefined;
  const hasFilter = Boolean(activeTag || activeCategory);
  const shouldPrefetchFacets = hasFilter || page > 1;

  const [{ layoutProps, authorCardProps }, worksData, prefetchedWorks] = await Promise.all([
    getCommonLayoutPayload(),
    getPublicWorks({
      page,
      pageSize,
      tag: activeTag,
      category: activeCategory,
    }),
    shouldPrefetchFacets ? fetchWorksForFacets() : Promise.resolve(null),
  ]);

  let facetWorks = prefetchedWorks;
  if (!facetWorks && (worksData.total > worksData.pageSize || worksData.page > 1)) {
    facetWorks = await fetchWorksForFacets();
  }
  const facetSource =
    facetWorks && !facetWorks.unavailable ? facetWorks.items : worksData.items;
  const facets = collectWorkFacets(facetSource);

  return {
    layoutProps,
    authorCardProps,
    items: worksData.items,
    total: worksData.total,
    page: worksData.page,
    pageSize: worksData.pageSize,
    activeTag,
    activeCategory,
    unavailable: worksData.unavailable,
    facets,
  };
}
