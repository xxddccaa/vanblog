import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  COMMENT_SORTS,
  DEFAULT_COMMENT_CONFIG,
  describeCommentError,
  fetchCommentIdentity,
  fetchCommentReplies,
  fetchComments,
  fetchLikedCommentIds,
  isAbortError,
  isCommentUnavailableError,
  moderateCommentInline,
  toggleCommentLike,
  type CommentSort,
  type CommentTargetKey,
  type CreateCommentResult,
  type PublicComment,
  type PublicCommentIdentity,
  type PublicCommentModerateAction,
  type PublicCommentPage,
} from '../../api/comments';
import CommentForm from './CommentForm';
import CommentItem from './CommentItem';
import {
  clearCommentProfile,
  collectCommentIds,
  EMPTY_PROFILE,
  loadCommentProfile,
  mergeLocalComments,
  parseCommentHash,
  patchCommentTree,
  type CommentProfile,
  type LocalComment,
} from './utils';
import '../../styles/comments.css';

const SORT_LABELS: Record<CommentSort, string> = {
  latest: '最新',
  oldest: '最早',
  hot: '最热',
};

const HIGHLIGHT_MS = 3000;
const REPLIES_PAGE_LIMIT = 50;

type LoadState = 'loading' | 'ready' | 'error' | 'unavailable';

const patchLocal = (entries: LocalComment[], id: number, patch: Partial<PublicComment>) =>
  entries.some((entry) => entry.comment.id === id)
    ? entries.map((entry) =>
        entry.comment.id === id ? { ...entry, comment: { ...entry.comment, ...patch } } : entry,
      )
    : entries;

export default function CommentSection({ target }: { target: CommentTargetKey }) {
  const [sort, setSort] = useState<CommentSort>('latest');
  const [page, setPage] = useState(1);
  const [reloadKey, setReloadKey] = useState(0);
  const [data, setData] = useState<PublicCommentPage | null>(null);
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [loadError, setLoadError] = useState('');
  const [identity, setIdentity] = useState<PublicCommentIdentity>({ admin: false });
  const [profile, setProfile] = useState<CommentProfile>(EMPTY_PROFILE);
  const [remember, setRemember] = useState(true);
  const [liked, setLiked] = useState<Set<number>>(() => new Set());
  const [likeBusy, setLikeBusy] = useState<Set<number>>(() => new Set());
  const [moderateBusy, setModerateBusy] = useState<Set<number>>(() => new Set());
  const [loadingReplies, setLoadingReplies] = useState<Set<number>>(() => new Set());
  const [localRoots, setLocalRoots] = useState<LocalComment[]>([]);
  const [localReplies, setLocalReplies] = useState<LocalComment[]>([]);
  const [replyTo, setReplyTo] = useState<number | null>(null);
  const [notice, setNotice] = useState('');
  const [actionError, setActionError] = useState('');
  const [highlightId, setHighlightId] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [fetching, setFetching] = useState(true);

  const sectionRef = useRef<HTMLElement>(null);
  const headingId = `vb-comments-heading-${target.replace(/[^a-z0-9]/gi, '-')}`;
  const pendingScrollId = useRef<number | null>(null);
  const highlightTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handledInitialHash = useRef(false);

  const config = useMemo(() => {
    const merged = { ...DEFAULT_COMMENT_CONFIG, ...(data?.config || {}) };
    const maxLength = Number(merged.maxLength);
    return {
      ...merged,
      maxLength:
        Number.isFinite(maxLength) && maxLength > 0 ? maxLength : DEFAULT_COMMENT_CONFIG.maxLength,
    };
  }, [data]);

  // Visitor profile and identity are per browser, never part of the cached list.
  useEffect(() => {
    const stored = loadCommentProfile();
    if (stored) {
      setProfile(stored);
    }
    const controller = new AbortController();
    fetchCommentIdentity(controller.signal)
      .then((result) => setIdentity({ admin: Boolean(result?.admin), nick: result?.nick }))
      .catch(() => setIdentity({ admin: false }));
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoadState((state) => (state === 'ready' ? state : 'loading'));
    setFetching(true);
    fetchComments(target, { page, sort, signal: controller.signal })
      .then((result) => {
        const items = Array.isArray(result?.items) ? result.items : [];
        setData({ ...result, items });
        setLoadState('ready');
        setLoadError('');
        setFetching(false);
        setNow(Date.now());
        // Drop local copies once the server returns them.
        const known = new Set(collectCommentIds(items));
        setLocalRoots((entries) => entries.filter((entry) => !known.has(entry.comment.id)));
        setLocalReplies((entries) => entries.filter((entry) => !known.has(entry.comment.id)));
        const ids = collectCommentIds(items);
        if (ids.length) {
          fetchLikedCommentIds(ids, controller.signal)
            .then((likedIds) => {
              setLiked((current) => {
                const next = new Set(current);
                ids.forEach((id) => next.delete(id));
                likedIds.forEach((id) => next.add(id));
                return next;
              });
            })
            .catch(() => undefined);
        }
      })
      .catch((error) => {
        if (isAbortError(error)) {
          return;
        }
        setFetching(false);
        if (isCommentUnavailableError(error)) {
          setLoadState('unavailable');
          return;
        }
        setLoadError(describeCommentError(error));
        setLoadState('error');
      });
    return () => controller.abort();
  }, [target, page, sort, reloadKey]);

  const highlight = useCallback((id: number) => {
    const element = document.getElementById(`comment-${id}`);
    if (!element) {
      return false;
    }
    if (typeof element.scrollIntoView === 'function') {
      element.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    setHighlightId(id);
    if (highlightTimer.current) {
      clearTimeout(highlightTimer.current);
    }
    highlightTimer.current = setTimeout(() => setHighlightId(null), HIGHLIGHT_MS);
    return true;
  }, []);

  useEffect(
    () => () => {
      if (highlightTimer.current) {
        clearTimeout(highlightTimer.current);
      }
    },
    [],
  );

  // Deep links: honour #comment-<id> once the first page is rendered, and on later hash changes.
  useEffect(() => {
    if (loadState !== 'ready') {
      return;
    }
    if (!handledInitialHash.current) {
      handledInitialHash.current = true;
      const id = parseCommentHash(window.location.hash);
      if (id !== null) {
        highlight(id);
      }
    }
    if (pendingScrollId.current !== null) {
      const id = pendingScrollId.current;
      pendingScrollId.current = null;
      highlight(id);
    }
  }, [loadState, data, localRoots, localReplies, highlight]);

  useEffect(() => {
    const onHashChange = () => {
      const id = parseCommentHash(window.location.hash);
      if (id !== null) {
        highlight(id);
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [highlight]);

  // New root comments are shown on the first page only; replies follow their root.
  const items = useMemo(
    () => mergeLocalComments(data?.items || [], page === 1 ? localRoots : [], localReplies),
    [data, page, localRoots, localReplies],
  );

  const pendingIds = useMemo(() => {
    const ids = new Set<number>();
    [...localRoots, ...localReplies].forEach((entry) => {
      if (entry.pending) {
        ids.add(entry.comment.id);
      }
    });
    return ids;
  }, [localRoots, localReplies]);

  const visibleCount =
    (data?.count ?? data?.total ?? 0) +
    [...localRoots, ...localReplies].filter((entry) => !entry.pending).length;
  const totalPages = data
    ? Math.max(1, Math.ceil((data.total || 0) / Math.max(1, data.pageSize || 1)))
    : 1;

  const onRememberChange = (value: boolean) => {
    setRemember(value);
    if (!value) {
      clearCommentProfile();
    }
  };

  const onPosted = (result: CreateCommentResult) => {
    const comment = result?.comment;
    setReplyTo(null);
    setNotice(result?.status === 'pending' ? '评论已提交，审核后显示' : '评论发表成功');
    if (!comment || typeof comment.id !== 'number') {
      return;
    }
    const entry: LocalComment = {
      comment: { ...comment, replies: comment.replies || [] },
      pending: result.status === 'pending',
    };
    if (comment.rootId === null || comment.rootId === undefined) {
      setLocalRoots((entries) => [
        entry,
        ...entries.filter((item) => item.comment.id !== comment.id),
      ]);
    } else {
      setLocalReplies((entries) => [
        ...entries.filter((item) => item.comment.id !== comment.id),
        entry,
      ]);
    }
    setNow(Date.now());
    pendingScrollId.current = comment.id;
  };

  const patchLikes = (id: number, likes: number) => {
    setData((current) =>
      current ? { ...current, items: patchCommentTree(current.items, id, { likes }) } : current,
    );
    setLocalRoots((entries) => patchLocal(entries, id, { likes }));
    setLocalReplies((entries) => patchLocal(entries, id, { likes }));
  };

  const setLikedState = (id: number, value: boolean) => {
    setLiked((current) => {
      const next = new Set(current);
      if (value) {
        next.add(id);
      } else {
        next.delete(id);
      }
      return next;
    });
  };

  const onLike = async (comment: PublicComment) => {
    const id = comment.id;
    if (likeBusy.has(id)) {
      return;
    }
    const wasLiked = liked.has(id);
    const previousLikes = comment.likes;
    setActionError('');
    setLikeBusy((current) => new Set(current).add(id));
    setLikedState(id, !wasLiked);
    patchLikes(id, Math.max(0, previousLikes + (wasLiked ? -1 : 1)));
    try {
      const result = await toggleCommentLike(id);
      setLikedState(id, Boolean(result?.liked));
      if (typeof result?.likes === 'number') {
        patchLikes(id, Math.max(0, result.likes));
      }
    } catch (error) {
      setLikedState(id, wasLiked);
      patchLikes(id, previousLikes);
      setActionError(describeCommentError(error));
    } finally {
      setLikeBusy((current) => {
        const next = new Set(current);
        next.delete(id);
        return next;
      });
    }
  };

  const onModerate = async (comment: PublicComment, action: PublicCommentModerateAction) => {
    const id = comment.id;
    if (moderateBusy.has(id)) {
      return;
    }
    setActionError('');
    setNotice('');
    setModerateBusy((current) => new Set(current).add(id));
    try {
      await moderateCommentInline(id, action);
      setNotice(
        action === 'pin' ? '已置顶评论' : action === 'unpin' ? '已取消置顶' : '已删除评论',
      );
      setReloadKey((key) => key + 1);
    } catch (error) {
      setActionError(describeCommentError(error));
    } finally {
      setModerateBusy((current) => {
        const next = new Set(current);
        next.delete(id);
        return next;
      });
    }
  };

  const onLoadMoreReplies = async (root: PublicComment) => {
    const rootId = root.id;
    if (loadingReplies.has(rootId)) {
      return;
    }
    const serverRoot = data?.items.find((item) => item.id === rootId);
    const offset = serverRoot?.replies?.length ?? root.replies?.length ?? 0;
    setActionError('');
    setLoadingReplies((current) => new Set(current).add(rootId));
    try {
      const result = await fetchCommentReplies(rootId, {
        offset,
        limit: REPLIES_PAGE_LIMIT,
      });
      const fetched = Array.isArray(result?.items) ? result.items : [];
      setData((current) => {
        if (!current) return current;
        const nextItems = current.items.map((item) => {
          if (item.id !== rootId) return item;
          const existing = item.replies || [];
          const existingIds = new Set(existing.map((r) => r.id));
          const appended = fetched.filter((r) => !existingIds.has(r.id));
          return {
            ...item,
            replies: [...existing, ...appended],
            replyCount: typeof result.total === 'number' ? result.total : item.replyCount,
          };
        });
        const anyRemaining = nextItems.some(
          (item) => (item.replyCount ?? item.replies?.length ?? 0) > (item.replies?.length ?? 0),
        );
        return {
          ...current,
          items: nextItems,
          repliesTruncated: anyRemaining,
        };
      });
      const newIds = fetched.map((item) => item.id);
      if (newIds.length) {
        fetchLikedCommentIds(newIds)
          .then((likedIds) => {
            setLiked((current) => {
              const next = new Set(current);
              likedIds.forEach((id) => next.add(id));
              return next;
            });
          })
          .catch(() => undefined);
      }
    } catch (error) {
      setActionError(describeCommentError(error));
    } finally {
      setLoadingReplies((current) => {
        const next = new Set(current);
        next.delete(rootId);
        return next;
      });
    }
  };

  const onReply = (comment: PublicComment) => {
    setNotice('');
    setReplyTo((current) => (current === comment.id ? null : comment.id));
  };

  const changeSort = (value: CommentSort) => {
    if (value === sort) {
      return;
    }
    setSort(value);
    setPage(1);
    setReplyTo(null);
  };

  const changePage = (value: number) => {
    const next = Math.min(Math.max(1, value), totalPages);
    if (next === page) {
      return;
    }
    setPage(next);
    setReplyTo(null);
    sectionRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  };

  if (loadState === 'unavailable') {
    return null;
  }

  const formProps = {
    target,
    config,
    identity,
    profile,
    onProfileChange: setProfile,
    remember,
    onRememberChange,
    onPosted,
  };

  const renderReplyForm = (comment: PublicComment) =>
    replyTo === comment.id ? (
      <CommentForm {...formProps} parent={comment} onCancel={() => setReplyTo(null)} autoFocus />
    ) : null;

  const renderItem = (comment: PublicComment, nested: boolean, children?: React.ReactNode) => (
    <CommentItem
      key={comment.id}
      comment={comment}
      nested={nested}
      liked={liked.has(comment.id)}
      likeBusy={likeBusy.has(comment.id)}
      pending={pendingIds.has(comment.id)}
      highlighted={highlightId === comment.id}
      now={now}
      onLike={onLike}
      onReply={onReply}
      isSuperAdmin={Boolean(identity.admin)}
      moderateBusy={moderateBusy.has(comment.id)}
      onModerate={onModerate}
      replyForm={renderReplyForm(comment)}
    >
      {children}
    </CommentItem>
  );

  return (
    <section
      ref={sectionRef}
      id="comments"
      aria-labelledby={headingId}
      className="vb-comments mt-4 vb-surface-card card-shadow dark:card-shadow-dark text-vb-ink"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id={headingId} className="text-[15px] font-medium text-vb-ink">
          评论
          {loadState === 'ready' && (
            <span className="ml-1.5 text-xs font-normal text-vb-ink-muted">{visibleCount}</span>
          )}
        </h2>
        <div role="group" aria-label="评论排序" className="flex items-center gap-1 text-xs">
          {COMMENT_SORTS.map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={sort === value}
              onClick={() => changeSort(value)}
              className={`rounded-vb-sm px-2 py-0.5 transition-colors ${
                sort === value
                  ? 'bg-vb-surface-muted font-medium text-vb-ink'
                  : 'text-vb-ink-muted hover:text-vb-ink'
              }`}
            >
              {SORT_LABELS[value]}
            </button>
          ))}
        </div>
      </div>

      <CommentForm {...formProps} />

      <p
        role="status"
        aria-live="polite"
        className={notice ? 'mt-3 text-sm text-green-600 dark:text-green-400' : 'sr-only'}
      >
        {notice}
      </p>
      {actionError && (
        <p role="alert" className="mt-3 text-sm text-red-500">
          {actionError}
        </p>
      )}

      <div
        aria-busy={fetching}
        className={`mt-4 border-t border-vb-border pt-2 transition-opacity ${
          fetching && loadState === 'ready' ? 'opacity-60' : ''
        }`}
      >
        {loadState === 'loading' && (
          <p className="py-6 text-center text-sm text-vb-ink-muted">评论加载中…</p>
        )}
        {loadState === 'error' && (
          <div className="py-6 text-center text-sm text-vb-ink-secondary">
            <p>评论加载失败：{loadError}</p>
            <button
              type="button"
              onClick={() => setReloadKey((key) => key + 1)}
              className="mt-2 rounded-vb-sm border border-vb-border px-3 py-1 transition-colors hover:border-vb-accent hover:text-vb-accent"
            >
              重试
            </button>
          </div>
        )}
        {loadState === 'ready' && items.length === 0 && (
          <p className="py-6 text-center text-sm text-vb-ink-muted">还没有评论，来说两句吧</p>
        )}
        {loadState === 'ready' && items.length > 0 && (
          <ol className="list-none divide-y divide-vb-border/60 p-0">
            {items.map((root) => {
              const loadedReplies = root.replies || [];
              const remainingReplies = Math.max(
                0,
                (root.replyCount ?? loadedReplies.length) - loadedReplies.length,
              );
              const isLoadingMore = loadingReplies.has(root.id);
              return (
                <li key={root.id} className="py-3">
                  {renderItem(
                    root,
                    false,
                    loadedReplies.length > 0 || remainingReplies > 0 ? (
                      <div className="mt-2 border-l-2 border-vb-border pl-3">
                        {loadedReplies.length > 0 && (
                          <ol className="list-none space-y-2 p-0">
                            {loadedReplies.map((reply) => (
                              <li key={reply.id}>{renderItem(reply, true)}</li>
                            ))}
                          </ol>
                        )}
                        {remainingReplies > 0 && (
                          <button
                            type="button"
                            data-testid="load-more-replies-btn"
                            disabled={isLoadingMore}
                            onClick={() => void onLoadMoreReplies(root)}
                            className="mt-2 inline-flex items-center rounded-vb-sm border border-vb-border px-2.5 py-1 text-xs text-vb-ink-secondary transition-colors hover:border-vb-accent hover:text-vb-accent disabled:opacity-50"
                          >
                            {isLoadingMore
                              ? '加载中…'
                              : `加载更多回复（还有 ${remainingReplies} 条）`}
                          </button>
                        )}
                      </div>
                    ) : null,
                  )}
                </li>
              );
            })}
          </ol>
        )}
        {loadState === 'ready' &&
          data?.repliesTruncated &&
          !items.some(
            (root) => (root.replyCount ?? root.replies?.length ?? 0) > (root.replies?.length ?? 0),
          ) && (
            <p className="pt-2 text-xs text-vb-ink-muted">本页回复较多，部分回复未显示</p>
          )}
      </div>

      {loadState === 'ready' && totalPages > 1 && (
        <nav aria-label="评论分页" className="mt-4 flex items-center justify-center gap-3 text-sm">
          <button
            type="button"
            onClick={() => changePage(page - 1)}
            disabled={page <= 1}
            className="rounded-vb-sm border border-vb-border px-3 py-1 transition-colors hover:border-vb-accent hover:text-vb-accent disabled:cursor-not-allowed disabled:opacity-50"
          >
            上一页
          </button>
          <span className="text-vb-ink-muted" aria-current="page">
            {page} / {totalPages}
          </span>
          <button
            type="button"
            onClick={() => changePage(page + 1)}
            disabled={page >= totalPages}
            className="rounded-vb-sm border border-vb-border px-3 py-1 transition-colors hover:border-vb-accent hover:text-vb-accent disabled:cursor-not-allowed disabled:opacity-50"
          >
            下一页
          </button>
        </nav>
      )}
    </section>
  );
}
