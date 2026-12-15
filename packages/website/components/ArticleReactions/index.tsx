'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  REACTION_ITEMS,
  type ArticleReactionSummary,
  type ReactionType,
  createEmptyReactionCounts,
  fetchArticleReactions,
  setArticleReaction,
} from '../../api/reactions';
import { ReactionMutationScheduler } from './reactionQueue';

const INITIAL_SUMMARY: ArticleReactionSummary = {
  counts: createEmptyReactionCounts(),
  mine: [],
};

export default function ArticleReactions(props: { articleId: number }) {
  const [summary, setSummary] = useState<ArticleReactionSummary>(INITIAL_SUMMARY);
  const [status, setStatus] = useState<'loading' | 'ready' | 'unavailable'>('loading');
  const [errorMessage, setErrorMessage] = useState('');
  const schedulerRef = useRef<ReactionMutationScheduler | null>(null);

  useEffect(() => {
    let mounted = true;
    schedulerRef.current?.dispose();
    schedulerRef.current = null;
    setSummary(INITIAL_SUMMARY);
    setStatus('loading');
    setErrorMessage('');

    void fetchArticleReactions(props.articleId).then((loaded) => {
      if (!mounted) {
        return;
      }
      if (!loaded) {
        setStatus('unavailable');
        return;
      }
      const scheduler = new ReactionMutationScheduler(
        props.articleId,
        loaded,
        setArticleReaction,
        {
          onStateChange: (nextSummary) => {
            if (mounted) {
              setSummary(nextSummary);
            }
          },
          onError: (message) => {
            if (mounted) {
              setErrorMessage(message);
            }
          },
        },
      );
      schedulerRef.current = scheduler;
      setSummary(loaded);
      setStatus('ready');
    });

    return () => {
      mounted = false;
      schedulerRef.current?.dispose();
      schedulerRef.current = null;
    };
  }, [props.articleId]);

  if (status === 'unavailable') {
    return null;
  }

  const handleToggle = (reaction: ReactionType) => {
    if (status !== 'ready' || !schedulerRef.current) {
      return;
    }
    setErrorMessage('');
    const nextActive = !summary.mine.includes(reaction);
    void schedulerRef.current.toggle(reaction, nextActive);
  };

  const totalCount = Object.values(summary.counts).reduce((acc, value) => acc + Number(value || 0), 0);

  return (
    <section
      className="mt-5 rounded-xl border border-vb-border bg-vb-surface-muted/35 px-4 py-3.5"
      data-testid="article-reactions-bar"
      aria-label="文章轻互动表态"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs text-vb-ink-muted">
          <span className="font-medium text-vb-ink-secondary">读后感如何？点个表态吧</span>
          {totalCount > 0 && (
            <span className="tabular-nums text-vb-ink-muted" data-testid="article-reactions-total">
              {totalCount} 次互动
            </span>
          )}
        </div>
        {errorMessage ? (
          <span
            role="status"
            data-testid="article-reactions-error"
            className="text-xs text-red-500 dark:text-red-400"
          >
            {errorMessage}
          </span>
        ) : null}
      </div>

      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        {REACTION_ITEMS.map((item) => {
          const isActive = summary.mine.includes(item.key);
          const count = Number(summary.counts[item.key] || 0);
          return (
            <button
              key={item.key}
              type="button"
              disabled={status !== 'ready'}
              aria-pressed={isActive}
              data-testid={`reaction-btn-${item.key}`}
              data-active={isActive ? 'true' : 'false'}
              onClick={() => handleToggle(item.key)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-vb-accent ${
                isActive
                  ? 'border-vb-accent bg-vb-accent/15 text-vb-accent'
                  : 'border-vb-border bg-vb-surface text-vb-ink-secondary hover:border-vb-border-strong hover:text-vb-ink'
              } disabled:cursor-wait disabled:opacity-70`}
            >
              <span aria-hidden="true">{item.emoji}</span>
              <span>{item.label}</span>
              <span
                className="ml-0.5 tabular-nums font-semibold"
                data-testid={`reaction-count-${item.key}`}
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
