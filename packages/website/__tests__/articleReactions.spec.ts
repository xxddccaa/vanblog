import { describe, expect, it, vi } from 'vitest';
import {
  applyOptimisticReaction,
  ReactionMutationScheduler,
} from '../components/ArticleReactions/reactionQueue';
import { createEmptyReactionCounts, type ArticleReactionSummary } from '../api/reactions';

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: any) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('ArticleReactions target-state scheduler', () => {
  it('applies optimistic counts without dropping below zero or double-applying identical active state', () => {
    const initial: ArticleReactionSummary = {
      counts: { ...createEmptyReactionCounts(), like: 1 },
      mine: ['like'],
    };

    expect(applyOptimisticReaction(initial, 'like', true)).toBe(initial);
    expect(applyOptimisticReaction(initial, 'fire', false)).toBe(initial);

    const toggledOff = applyOptimisticReaction(initial, 'like', false);
    expect(toggledOff.counts.like).toBe(0);
    expect(toggledOff.mine).toEqual([]);
  });

  it('coalesces rapid consecutive clicks into serialized target-state updates without inversion', async () => {
    const first = createDeferred<ArticleReactionSummary>();
    const second = createDeferred<ArticleReactionSummary>();
    const sent: Array<{ reaction: string; active: boolean }> = [];
    const views: ArticleReactionSummary[] = [];
    const errors: string[] = [];

    const sendFn = vi
      .fn()
      .mockImplementationOnce((_id, reaction, active) => {
        sent.push({ reaction, active });
        return first.promise;
      })
      .mockImplementationOnce((_id, reaction, active) => {
        sent.push({ reaction, active });
        return second.promise;
      });

    const scheduler = new ReactionMutationScheduler(
      42,
      { counts: createEmptyReactionCounts(), mine: [] },
      sendFn,
      {
        onStateChange: (summary) => views.push(summary),
        onError: (msg) => errors.push(msg),
      },
    );

    const p1 = scheduler.toggle('like', true);
    const p2 = scheduler.toggle('like', false);
    const p3 = scheduler.toggle('like', true);

    expect(sendFn).toHaveBeenCalledTimes(1);
    expect(sent).toEqual([{ reaction: 'like', active: true }]);

    first.resolve({
      counts: { ...createEmptyReactionCounts(), like: 1 },
      mine: ['like'],
    });
    await new Promise((r) => setTimeout(r, 0));

    expect(sendFn).toHaveBeenCalledTimes(2);
    expect(sent).toEqual([
      { reaction: 'like', active: true },
      { reaction: 'like', active: true },
    ]);

    second.resolve({
      counts: { ...createEmptyReactionCounts(), like: 1 },
      mine: ['like'],
    });

    await Promise.all([p1, p2, p3]);
    expect(errors).toEqual([]);
    expect(views[views.length - 1]).toEqual({
      counts: { ...createEmptyReactionCounts(), like: 1 },
      mine: ['like'],
    });
  });

  it('serializes cross-reaction clicks so stale counts never overwrite newer choices', async () => {
    const likeDeferred = createDeferred<ArticleReactionSummary>();
    const fireDeferred = createDeferred<ArticleReactionSummary>();
    const sent: Array<{ reaction: string; active: boolean }> = [];
    const views: ArticleReactionSummary[] = [];

    const sendFn = vi
      .fn()
      .mockImplementationOnce((_id, reaction, active) => {
        sent.push({ reaction, active });
        return likeDeferred.promise;
      })
      .mockImplementationOnce((_id, reaction, active) => {
        sent.push({ reaction, active });
        return fireDeferred.promise;
      });

    const scheduler = new ReactionMutationScheduler(
      42,
      { counts: createEmptyReactionCounts(), mine: [] },
      sendFn,
      {
        onStateChange: (summary) => views.push(summary),
        onError: () => {},
      },
    );

    const pLike = scheduler.toggle('like', true);
    const pFire = scheduler.toggle('fire', true);

    expect(sendFn).toHaveBeenCalledTimes(1);
    expect(sent).toEqual([{ reaction: 'like', active: true }]);
    const combinedView = views[views.length - 1];
    expect(combinedView.mine).toEqual(['like', 'fire']);
    expect(combinedView.counts.like).toBe(1);
    expect(combinedView.counts.fire).toBe(1);

    likeDeferred.resolve({
      counts: { ...createEmptyReactionCounts(), like: 1 },
      mine: ['like'],
    });
    await new Promise((r) => setTimeout(r, 0));

    expect(sendFn).toHaveBeenCalledTimes(2);
    expect(sent).toEqual([
      { reaction: 'like', active: true },
      { reaction: 'fire', active: true },
    ]);
    expect(views[views.length - 1].mine).toEqual(['like', 'fire']);

    fireDeferred.resolve({
      counts: { ...createEmptyReactionCounts(), like: 1, fire: 1 },
      mine: ['like', 'fire'],
    });
    await Promise.all([pLike, pFire]);
    expect(views[views.length - 1]).toEqual({
      counts: { ...createEmptyReactionCounts(), like: 1, fire: 1 },
      mine: ['like', 'fire'],
    });
  });

  it('rolls back optimistic state and reports error when final request fails', async () => {
    const views: ArticleReactionSummary[] = [];
    const errors: string[] = [];
    const initial: ArticleReactionSummary = {
      counts: { ...createEmptyReactionCounts(), idea: 2 },
      mine: [],
    };

    const scheduler = new ReactionMutationScheduler(
      42,
      initial,
      vi.fn().mockRejectedValue(new Error('rate limited')),
      {
        onStateChange: (summary) => views.push(summary),
        onError: (msg) => errors.push(msg),
      },
    );

    await scheduler.toggle('idea', true);

    expect(errors).toEqual(['rate limited']);
    expect(views[0].counts.idea).toBe(3);
    expect(views[views.length - 1]).toEqual(initial);
  });
});
