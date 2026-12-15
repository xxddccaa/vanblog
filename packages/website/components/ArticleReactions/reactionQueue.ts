import {
  REACTION_TYPES,
  type ArticleReactionSummary,
  type ReactionType,
} from '../../api/reactions';

export type SendReactionFn = (
  articleId: number,
  reaction: ReactionType,
  active: boolean,
) => Promise<ArticleReactionSummary>;

export function applyOptimisticReaction(
  summary: ArticleReactionSummary,
  reaction: ReactionType,
  nextActive: boolean,
): ArticleReactionSummary {
  const currentlyActive = summary.mine.includes(reaction);
  if (currentlyActive === nextActive) {
    return summary;
  }
  const currentCount = Number(summary.counts[reaction] || 0);
  const nextCount = Math.max(0, currentCount + (nextActive ? 1 : -1));
  const nextMineSet = new Set<ReactionType>(summary.mine);
  if (nextActive) {
    nextMineSet.add(reaction);
  } else {
    nextMineSet.delete(reaction);
  }

  return {
    counts: {
      ...summary.counts,
      [reaction]: nextCount,
    },
    mine: REACTION_TYPES.filter((key) => nextMineSet.has(key)),
  };
}

/**
 * Serializes writes per (articleId, reaction) and coalesces intermediate rapid
 * clicks so out-of-order responses never revert the visitor's latest choice.
 */
export class ReactionMutationScheduler {
  private readonly desiredTargets = new Map<ReactionType, boolean>();
  private readonly inFlightTargets = new Map<ReactionType, boolean>();
  private readonly activeLoops = new Map<ReactionType, Promise<void>>();
  private lastConfirmed: ArticleReactionSummary;
  private disposed = false;

  constructor(
    private readonly articleId: number,
    initialSummary: ArticleReactionSummary,
    private readonly sendFn: SendReactionFn,
    private readonly callbacks: {
      onStateChange: (summary: ArticleReactionSummary) => void;
      onError: (message: string) => void;
    },
  ) {
    this.lastConfirmed = initialSummary;
  }

  syncExternal(summary: ArticleReactionSummary) {
    this.lastConfirmed = summary;
  }

  dispose() {
    this.disposed = true;
    this.desiredTargets.clear();
    this.inFlightTargets.clear();
  }

  private buildMergedView(base: ArticleReactionSummary): ArticleReactionSummary {
    let next = base;
    this.inFlightTargets.forEach((inFlightActive, inFlightReaction) => {
      next = applyOptimisticReaction(next, inFlightReaction, inFlightActive);
    });
    this.desiredTargets.forEach((pendingActive, pendingReaction) => {
      next = applyOptimisticReaction(next, pendingReaction, pendingActive);
    });
    return next;
  }

  async toggle(reaction: ReactionType, targetActive: boolean): Promise<void> {
    if (this.disposed) {
      return;
    }
    this.desiredTargets.set(reaction, targetActive);
    this.callbacks.onStateChange(this.buildMergedView(this.lastConfirmed));

    const existingLoop = this.activeLoops.get(reaction);
    if (existingLoop) {
      return await existingLoop;
    }

    const loopPromise = (async () => {
      try {
        while (!this.disposed && this.desiredTargets.has(reaction)) {
          const targetToSend = this.desiredTargets.get(reaction)!;
          this.desiredTargets.delete(reaction);
          this.inFlightTargets.set(reaction, targetToSend);

          try {
            const authoritative = await this.sendFn(this.articleId, reaction, targetToSend);
            this.inFlightTargets.delete(reaction);
            this.lastConfirmed = authoritative;
            if (!this.disposed) {
              this.callbacks.onStateChange(this.buildMergedView(authoritative));
            }
          } catch (error: any) {
            this.inFlightTargets.delete(reaction);
            if (!this.desiredTargets.has(reaction) && !this.disposed) {
              this.callbacks.onStateChange(this.buildMergedView(this.lastConfirmed));
              this.callbacks.onError(
                error?.message || '表态提交失败，请稍后重试',
              );
            }
          }
        }
      } finally {
        this.inFlightTargets.delete(reaction);
        this.activeLoops.delete(reaction);
      }
    })();

    this.activeLoops.set(reaction, loopPromise);
    return await loopPromise;
  }
}
