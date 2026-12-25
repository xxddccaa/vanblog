import type { SearchArticleOption } from 'src/types/article.dto';
import { SEARCH_DEFAULT_DIMENSIONS } from 'src/types/search.dto';
import { extractSearchableMarkdownContent } from 'src/utils/htmlPreviewMarkdown';
import { normalizeStoredSearchSetting } from 'src/utils/searchSetting';
import {
  ARTICLE_ADMIN_VIEW,
  ARTICLE_LIST_VIEW,
  ARTICLE_OVERVIEW_VIEW,
  ARTICLE_PUBLIC_VIEW,
  getArticleViewProjection,
  normalizeCategoryList,
} from './article-sanitizer.helper';

export interface PrivateCategoryNamesResult {
  ok: boolean;
  names: string[];
}

export interface SemanticSearchProfileConfig {
  enabled: boolean;
  profile: string | null;
}

type ArticleLike = {
  id?: number;
  title?: string;
  content?: string;
  contentFormat?: string;
  category?: string;
  categories?: string[];
  tags?: string[];
  pathname?: string;
  viewer?: number;
  private?: boolean;
  hidden?: boolean;
  createdAt?: Date | string;
};

export const NOT_DELETED_FILTER = {
  $or: [{ deleted: false }, { deleted: { $exists: false } }],
};

export const NOT_HIDDEN_FILTER = {
  $or: [{ hidden: false }, { hidden: { $exists: false } }],
};

export function normalizeViewerDeltas(
  viewerDelta: number,
  visitedDelta: number | undefined,
  isNew: boolean,
): { safeViewerDelta: number; safeVisitedDelta: number } {
  const safeViewerDelta = Math.max(0, Math.trunc(viewerDelta));
  const safeVisitedDelta =
    visitedDelta !== undefined ? Math.max(0, Math.trunc(visitedDelta)) : isNew === true ? 1 : 0;
  return { safeViewerDelta, safeVisitedDelta };
}

export function buildArticleOptionQuery(
  option: SearchArticleOption,
  isPublic: boolean,
  privateCategories?: PrivateCategoryNamesResult,
) {
  const $and: Record<string, unknown>[] = [NOT_DELETED_FILTER];
  const and: Record<string, unknown>[] = [];
  let sort: Record<string, 1 | -1> = { createdAt: -1 };

  if (isPublic) {
    $and.push(NOT_HIDDEN_FILTER);
  }
  if (option.excludePrivate) {
    $and.push({
      $and: [
        { $or: [{ private: false }, { private: { $exists: false } }] },
        {
          $or: [
            { password: { $exists: false } },
            { password: null },
            { password: '' },
            { password: { $regex: '^\\s*$' } },
          ],
        },
      ],
    });
    if (privateCategories && !privateCategories.ok) {
      $and.push({
        $and: [
          { $or: [{ category: { $exists: false } }, { category: null }, { category: '' }] },
          { $or: [{ categories: { $exists: false } }, { 'categories.0': { $exists: false } }] },
        ],
      });
    } else if (privateCategories && privateCategories.names.length > 0) {
      $and.push({
        $and: [
          { category: { $nin: privateCategories.names } },
          { categories: { $nin: privateCategories.names } },
        ],
      });
    }
  }

  if (option.sortTop) {
    sort = { top: option.sortTop == 'asc' ? 1 : -1 };
  }
  if (option.sortViewer) {
    sort = { viewer: option.sortViewer == 'asc' ? 1 : -1 };
  }
  if (option.sortCreatedAt && option.sortCreatedAt == 'asc') {
    sort = { createdAt: 1 };
  }

  if (option.tags) {
    const tags = option.tags.split(',');
    const or = tags.map((tag) =>
      option.regMatch ? { tags: { $regex: `${tag}`, $options: 'i' } } : { tags: tag },
    );
    and.push({ $or: or });
  }
  if (option.category) {
    if (option.regMatch) {
      and.push({
        $or: [
          { category: { $regex: `${option.category}`, $options: 'i' } },
          { categories: { $regex: `${option.category}`, $options: 'i' } },
        ],
      });
    } else {
      and.push({
        $or: [{ category: option.category }, { categories: option.category }],
      });
    }
  }
  if (option.title) {
    and.push({
      title: { $regex: `${option.title}`, $options: 'i' },
    });
  }
  if (option.startTime || option.endTime) {
    const timeRange: Record<string, Date> = {};
    if (option.startTime) {
      timeRange.$gte = new Date(option.startTime);
    }
    if (option.endTime) {
      timeRange.$lte = new Date(option.endTime);
    }
    $and.push({ createdAt: timeRange });
  }
  if (and.length) {
    $and.push({ $and: and });
  }

  let view: Record<string, number> = isPublic ? ARTICLE_PUBLIC_VIEW : ARTICLE_ADMIN_VIEW;
  if (option.toListView) {
    view = ARTICLE_LIST_VIEW;
  }
  if (option.withPreviewContent) {
    view = ARTICLE_OVERVIEW_VIEW;
  }
  if (option.withWordCount) {
    view = isPublic ? ARTICLE_PUBLIC_VIEW : ARTICLE_ADMIN_VIEW;
  }
  const queryView = isPublic ? { ...view, password: 1 } : view;

  return {
    query: { $and },
    $and,
    sort,
    view,
    queryView,
  };
}

export function buildAdjacentArticleFilter(
  createdAt: Date | string,
  direction: 'prev' | 'next',
  includeHidden: boolean | undefined,
  view: 'admin' | 'public' | 'list',
) {
  const $and: Record<string, unknown>[] = [
    NOT_DELETED_FILTER,
    { createdAt: direction === 'prev' ? { $lt: createdAt } : { $gt: createdAt } },
  ];
  if (!includeHidden) {
    $and.push(NOT_HIDDEN_FILTER);
  }
  const baseView = getArticleViewProjection(view);
  const queryView = view === 'public' || view === 'list' ? { ...baseView, password: 1 } : baseView;
  const sort: { createdAt: 1 | -1 } = direction === 'prev' ? { createdAt: -1 } : { createdAt: 1 };
  return { filter: { $and }, sort, queryView };
}

export function buildArticleSearchFilter(safePattern: string, includeHidden: boolean) {
  const $and: Record<string, unknown>[] = [
    {
      $or: [
        { content: { $regex: safePattern, $options: 'i' } },
        { title: { $regex: safePattern, $options: 'i' } },
        { category: { $regex: safePattern, $options: 'i' } },
        { categories: { $regex: safePattern, $options: 'i' } },
        { tags: { $regex: safePattern, $options: 'i' } },
      ],
    },
    NOT_DELETED_FILTER,
  ];
  if (!includeHidden) {
    $and.push(NOT_HIDDEN_FILTER);
  }
  return { $and };
}

export function rankLegacySearchArticles<T extends ArticleLike>(
  rawData: T[],
  normalizedSearch: string,
): T[] {
  const titleData = rawData.filter((each) =>
    String(each.title || '').toLocaleLowerCase().includes(normalizedSearch),
  );
  const contentData = rawData.filter((each) =>
    extractSearchableMarkdownContent(each.content, each.contentFormat)
      .toLocaleLowerCase()
      .includes(normalizedSearch),
  );
  const categoryData = rawData.filter((each) =>
    normalizeCategoryList(each).some((category) =>
      category.toLocaleLowerCase().includes(normalizedSearch),
    ),
  );
  const tagData = rawData.filter((each) =>
    (Array.isArray(each.tags) ? each.tags : [])
      .map((tag) => tag.toLocaleLowerCase())
      .includes(normalizedSearch),
  );
  return [...titleData, ...contentData, ...tagData, ...categoryData];
}

export function parseSemanticSearchProfile(rawSettingValue: unknown): SemanticSearchProfileConfig {
  const setting = normalizeStoredSearchSetting(rawSettingValue);
  if (!setting.semanticEnabled) {
    return { enabled: false, profile: null };
  }
  const baseUrl = String(setting.baseUrl || '')
    .trim()
    .replace(/\/+$/, '')
    .toLowerCase();
  const model = String(setting.model || '').trim();
  const dimensions = Number(setting.dimensions || SEARCH_DEFAULT_DIMENSIONS);
  const profile = baseUrl && model ? `${baseUrl}|${model}|${dimensions}` : null;
  return { enabled: true, profile };
}

export function mergeSemanticAndFallbackArticles<T extends ArticleLike>(
  currentId: number,
  semanticArticles: T[] | null | undefined,
  fallbackArticles: T[] | null | undefined,
  limit: number,
): T[] | null {
  const uniqueSemantic: T[] = [];
  const seenIds = new Set<number>([currentId]);
  for (const article of semanticArticles || []) {
    if (!article?.id || seenIds.has(article.id)) {
      continue;
    }
    seenIds.add(article.id);
    uniqueSemantic.push(article);
  }
  if (!uniqueSemantic.length) {
    return null;
  }
  if (uniqueSemantic.length >= limit) {
    return uniqueSemantic.slice(0, limit);
  }
  for (const article of fallbackArticles || []) {
    if (!article?.id || seenIds.has(article.id) || article.private || article.hidden) {
      continue;
    }
    seenIds.add(article.id);
    uniqueSemantic.push(article);
    if (uniqueSemantic.length >= limit) {
      break;
    }
  }
  return uniqueSemantic;
}

export function scoreAndRankRelatedArticles<T extends ArticleLike>(
  current: ArticleLike,
  candidates: T[],
  limit: number,
): T[] {
  const publicCandidates = (candidates || []).filter(
    (article) => article.id !== current.id && !article?.private && !article?.hidden,
  );
  const currentTags = new Set(current.tags || []);
  const currentCategories = new Set(normalizeCategoryList(current));

  return publicCandidates
    .map((article) => {
      const articleTags = article.tags || [];
      const overlapCount = articleTags.filter((tag) => currentTags.has(tag)).length;
      const categoryScore = normalizeCategoryList(article).some((category) =>
        currentCategories.has(category),
      )
        ? 3
        : 0;
      const taxonomyScore = categoryScore + overlapCount * 2;
      const viewerScore = Math.min(Number(article.viewer || 0), 500) / 500;
      return {
        article,
        taxonomyScore,
        totalScore: taxonomyScore + viewerScore,
      };
    })
    .filter((item) => item.taxonomyScore > 0)
    .sort((left, right) => {
      if (right.totalScore !== left.totalScore) {
        return right.totalScore - left.totalScore;
      }
      const timeDiff =
        new Date(right.article.createdAt || 0).getTime() -
        new Date(left.article.createdAt || 0).getTime();
      if (timeDiff !== 0) {
        return timeDiff;
      }
      return Number(right.article.id || 0) - Number(left.article.id || 0);
    })
    .map((item) => item.article)
    .slice(0, limit);
}

export function shouldAcceptArticleIdFallback(
  idString: string,
  articleById: { pathname?: string } | null | undefined,
): boolean {
  if (!articleById) {
    return false;
  }
  const isNumericInput = /^\d+$/.test(idString.trim());
  // Reject non-numeric inputs when the article owns a different pathname so renamed URLs return 404.
  if (!isNumericInput && articleById.pathname && articleById.pathname !== idString) {
    return false;
  }
  return true;
}
