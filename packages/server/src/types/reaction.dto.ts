export const REACTION_TYPES = ['like', 'fire', 'idea', 'celebrate'] as const;

export type ReactionType = (typeof REACTION_TYPES)[number];

export type ReactionCounts = Record<ReactionType, number>;

export interface SetArticleReactionDto {
  reaction: ReactionType;
  active: boolean;
}

export interface ArticleReactionSummary {
  counts: ReactionCounts;
  mine: ReactionType[];
}

export interface TopReactedArticleItem {
  id: number;
  title: string;
  pathname: string | null;
  contentFormat: 'markdown' | 'html';
  reactionCount: number;
  periodReactionCount: number;
  breakdown: ReactionCounts;
  viewer: number;
}

export interface TopViewedArticleInsight {
  id: number;
  title: string;
  pathname: string | null;
  contentFormat: 'markdown' | 'html';
  viewer: number;
  visited: number;
}

export interface WelcomeInsightsPayload {
  days: number;
  publishedSeries: number;
  totalPublishedSeries: number;
  publishedWorks: number;
  activeReactions: number;
  periodReactions: number;
  topReactedArticles: TopReactedArticleItem[];
  topViewedArticles: TopViewedArticleInsight[];
}

export const createEmptyReactionCounts = (): ReactionCounts => ({
  like: 0,
  fire: 0,
  idea: 0,
  celebrate: 0,
});
