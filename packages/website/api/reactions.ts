export const REACTION_TYPES = ['like', 'fire', 'idea', 'celebrate'] as const;

export type ReactionType = (typeof REACTION_TYPES)[number];

export type ReactionCounts = Record<ReactionType, number>;

export interface ArticleReactionSummary {
  counts: ReactionCounts;
  mine: ReactionType[];
}

export const REACTION_ITEMS: ReadonlyArray<{
  key: ReactionType;
  emoji: string;
  label: string;
}> = [
  { key: 'like', emoji: '👍', label: '赞同' },
  { key: 'fire', emoji: '🔥', label: '精彩' },
  { key: 'idea', emoji: '💡', label: '受启发' },
  { key: 'celebrate', emoji: '🎉', label: '收藏支持' },
];

export const createEmptyReactionCounts = (): ReactionCounts => ({
  like: 0,
  fire: 0,
  idea: 0,
  celebrate: 0,
});

export class ReactionRequestError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function fetchArticleReactions(
  articleId: number,
): Promise<ArticleReactionSummary | null> {
  try {
    const res = await fetch(`/api/public/article/${encodeURIComponent(String(articleId))}/reactions`, {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
    });
    if (res.status === 404 || res.status === 401 || !res.ok) {
      return null;
    }
    const json = await res.json();
    if (json?.statusCode === 200 && json?.data) {
      return {
        counts: { ...createEmptyReactionCounts(), ...(json.data.counts || {}) },
        mine: Array.isArray(json.data.mine) ? json.data.mine : [],
      };
    }
    return null;
  } catch {
    return null;
  }
}

export async function setArticleReaction(
  articleId: number,
  reaction: ReactionType,
  active: boolean,
): Promise<ArticleReactionSummary> {
  const res = await fetch(`/api/public/article/${encodeURIComponent(String(articleId))}/reactions`, {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ reaction, active }),
  });

  let payload: any = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }

  if (!res.ok || payload?.statusCode >= 400) {
    const message =
      res.status === 429
        ? '操作太快了，请稍后再试'
        : String(payload?.message || '表态提交失败，请稍后重试');
    throw new ReactionRequestError(message, res.status || payload?.statusCode || 500);
  }

  return {
    counts: { ...createEmptyReactionCounts(), ...(payload?.data?.counts || {}) },
    mine: Array.isArray(payload?.data?.mine) ? payload.data.mine : [],
  };
}
