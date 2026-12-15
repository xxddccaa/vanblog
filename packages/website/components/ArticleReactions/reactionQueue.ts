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
 * Serializes all reaction writes per article through one ordered queue while
 * coalescing repeated clicks per reaction so out-of-order responses never
 * overwrite newer state for any reaction button.
 */
export class ReactionMutationScheduler {
  private readonly desiredTargets = new Map<ReactionType, boolean>();
  private inFlightTarget: { reaction: ReactionType; active: boolean } | null = null;
  private activeFlush: Promise<void> | null = null;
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
    this.inFlightTarget = null;
  }

  private buildMergedView(base: ArticleReactionSummary): ArticleReactionSummary {
    let next = base;
    if (this.inFlightTarget) {
      next = applyOptimisticReaction(next, this.inFlightTarget.reaction, this.inFlightTarget.active);
    }
    this.desiredTargets.forEach((pendingActive, pendingReaction) => {
      next = applyOptimisticReaction(next, pendingReaction, pendingActive);
    });
    return next;
  }

  async toggle(reaction: ReactionType, targetActive: boolean): Promise<void> {
    if (this.disposed) {
      return;
    }
    // Re-insert so the queue drains reactions in chronological click order.
    if (this.desiredTargets.has(reaction)) {
      this.desiredTargets.delete(reaction);
    }
    this.desiredTargets.set(reaction, targetActive);
    this.callbacks.onStateChange(this.buildMergedView(this.lastConfirmed));

    if (this.activeFlush) {
      return await this.activeFlush;
    }

    const flushPromise = (async () => {
      try {
        while (!this.disposed && this.desiredTargets.size > 0) {
          const nextEntry = this.desiredTargets.entries().next().value as
            | [ReactionType, boolean]
            | undefined;
          if (!nextEntry) {
            break;
          }
          const [nextReaction, nextActive] = nextEntry;
          this.desiredTargets.delete(nextReaction);
          this.inFlightTarget = { reaction: nextReaction, active: nextActive };

          try {
            const authoritative = await this.sendFn(this.articleId, nextReaction, nextActive);
            this.inFlightTarget = null;
            this.lastConfirmed = authoritative;
            if (!this.disposed) {
              this.callbacks.onStateChange(this.buildMergedView(authoritative));
            }
          } catch (error: any) {
            this.inFlightTarget = null;
            if (!this.desiredTargets.has(nextReaction) && !this.disposed) {
              this.callbacks.onStateChange(this.buildMergedView(this.lastConfirmed));
              this.callbacks.onError(
                error?.message || '表态提交失败，请稍后重试',
              );
            }
          }
        }
      } finally {
        this.inFlightTarget = null;
        this.activeFlush = null;
      }
    })();

    this.activeFlush = flushPromise;
    return await flushPromise;
  }
}
