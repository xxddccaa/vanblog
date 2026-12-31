import { SEARCH_DEFAULT_DIMENSIONS } from 'src/types/search.dto';
import { normalizeStoredSearchSetting } from 'src/utils/searchSetting';
import { normalizeCategoryList } from './article-sanitizer.helper';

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
