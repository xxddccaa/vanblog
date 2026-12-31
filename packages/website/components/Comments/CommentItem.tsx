import React, { useEffect, useState } from 'react';
import type { PublicComment, PublicCommentModerateAction } from '../../api/comments';
import CommentMarkdown from '../CommentMarkdown';
import {
  avatarColor,
  avatarLetter,
  buildCravatarUrl,
  displayNick,
  formatFullTime,
  formatRelativeTime,
  normalizeHomepage,
} from './utils';

export function LetterAvatar({
  nick,
  mailHash,
  small = false,
}: {
  nick: string;
  mailHash?: string;
  small?: boolean;
}) {
  const cravatarUrl = buildCravatarUrl(mailHash);
  const [avatarFailed, setAvatarFailed] = useState(false);

  useEffect(() => {
    setAvatarFailed(false);
  }, [cravatarUrl]);

  const sizeClass = small ? 'h-7 w-7 text-xs' : 'h-9 w-9 text-sm';

  if (cravatarUrl && !avatarFailed) {
    return (
      <img
        src={cravatarUrl}
        alt=""
        aria-hidden="true"
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setAvatarFailed(true)}
        className={`flex-shrink-0 rounded-full object-cover bg-vb-surface-muted ${sizeClass}`}
      />
    );
  }

  return (
    <span
      aria-hidden="true"
      className={`flex flex-shrink-0 select-none items-center justify-center rounded-full font-medium text-white ${sizeClass}`}
      style={{ backgroundColor: avatarColor(nick) }}
    >
      {avatarLetter(nick)}
    </span>
  );
}

function Badge({ children, tone }: { children: React.ReactNode; tone: 'blue' | 'amber' | 'gray' }) {
  const tones = {
    blue: 'border-vb-accent/50 bg-vb-accent-soft text-vb-accent',
    amber: 'border-amber-400/60 text-amber-600 dark:text-amber-300',
    gray: 'border-vb-border-strong text-vb-ink-muted',
  };
  return (
    <span
      className={`inline-flex items-center rounded border px-1 text-xs leading-5 ${tones[tone]}`}
    >
      {children}
    </span>
  );
}

function HeartIcon({ filled }: { filled: boolean }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="h-4 w-4"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinejoin="round"
    >
      <path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8Z" />
    </svg>
  );
}

function ReplyIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="h-4 w-4"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M9 17 4 12l5-5M4 12h9a7 7 0 0 1 7 7" />
    </svg>
  );
}

export interface CommentItemProps {
  comment: PublicComment;
  /** True for replies rendered under a root comment. */
  nested?: boolean;
  liked: boolean;
  likeBusy: boolean;
  pending: boolean;
  highlighted: boolean;
  now: number;
  onLike: (comment: PublicComment) => void;
  onReply: (comment: PublicComment) => void;
  isSuperAdmin?: boolean;
  moderateBusy?: boolean;
  onModerate?: (comment: PublicComment, action: PublicCommentModerateAction) => void;
  /** Inline reply form, rendered right below this comment. */
  replyForm?: React.ReactNode;
  children?: React.ReactNode;
}

export default function CommentItem(props: CommentItemProps) {
  const { comment, nested = false } = props;
  const [confirmDelete, setConfirmDelete] = useState(false);
  const anchorId = `comment-${comment.id}`;
  const className = `vb-comment-item${props.highlighted ? ' vb-comment-highlight' : ''}`;

  if (comment.deleted) {
    return (
      <article id={anchorId} className={className} data-comment-id={comment.id}>
        <div className="flex gap-3 py-1">
          <span
            aria-hidden="true"
            className={`flex flex-shrink-0 items-center justify-center rounded-full bg-vb-surface-muted text-vb-ink-muted ${
              nested ? 'h-7 w-7 text-xs' : 'h-9 w-9 text-sm'
            }`}
          >
            ?
          </span>
          <div className="min-w-0 flex-1">
            <p className="py-1 text-sm italic text-vb-ink-muted">该评论已删除</p>
            {props.children}
          </div>
        </div>
      </article>
    );
  }

  const nick = displayNick(comment.nick);
  const homepage = normalizeHomepage(comment.link);
  const isReplyToReply =
    nested &&
    comment.parentId !== null &&
    comment.rootId !== null &&
    comment.parentId !== comment.rootId;
  const meta = [comment.location, comment.browser, comment.os].filter(
    (value): value is string => typeof value === 'string' && value.trim() !== '',
  );
  const fullTime = formatFullTime(comment.createdAt);

  return (
    <article id={anchorId} className={className} data-comment-id={comment.id}>
      <div className="flex gap-3 py-1">
        <LetterAvatar nick={comment.nick} mailHash={comment.mailHash} small={nested} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
            {homepage ? (
              <a
                href={homepage}
                target="_blank"
                rel="nofollow ugc noopener noreferrer"
                className="font-medium text-vb-ink transition-colors hover:text-vb-accent"
              >
                {nick}
              </a>
            ) : (
              <span className="font-medium text-vb-ink">{nick}</span>
            )}
            {comment.isAdmin && <Badge tone="blue">博主</Badge>}
            {comment.pinned && !nested && <Badge tone="amber">置顶</Badge>}
            {props.pending && <Badge tone="gray">待审核</Badge>}
            {isReplyToReply && (
              <span className="text-xs text-vb-ink-muted">
                回复 @{displayNick(comment.replyToNick)}
              </span>
            )}
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-vb-ink-muted">
            <a
              href={`#${anchorId}`}
              className="transition-colors hover:text-vb-accent"
              title={fullTime}
            >
              <time dateTime={comment.createdAt}>
                {formatRelativeTime(comment.createdAt, props.now)}
              </time>
            </a>
            {meta.map((value) => (
              <span key={value}>{value}</span>
            ))}
          </div>
          <div className="mt-1.5 text-vb-ink">
            <CommentMarkdown content={comment.content} />
          </div>
          {!props.pending && (
            <div className="mt-1 flex flex-wrap items-center gap-4 text-xs text-vb-ink-muted">
              <button
                type="button"
                onClick={() => props.onLike(comment)}
                disabled={props.likeBusy}
                aria-pressed={props.liked}
                aria-label={`${props.liked ? '取消点赞' : '点赞'}，当前 ${comment.likes} 个赞`}
                className={`inline-flex min-h-[28px] items-center gap-1 rounded px-1 transition-colors hover:text-rose-500 disabled:cursor-wait disabled:opacity-60 ${
                  props.liked ? 'text-rose-500' : ''
                }`}
              >
                <HeartIcon filled={props.liked} />
                <span aria-hidden="true">{comment.likes > 0 ? comment.likes : '赞'}</span>
              </button>
              <button
                type="button"
                onClick={() => props.onReply(comment)}
                aria-label={`回复 ${nick}`}
                className="inline-flex min-h-[28px] items-center gap-1 rounded px-1 transition-colors hover:text-vb-accent"
              >
                <ReplyIcon />
                <span aria-hidden="true">回复</span>
              </button>
              {props.isSuperAdmin && props.onModerate && (
                <>
                  {!nested && (
                    <button
                      type="button"
                      data-testid="comment-pin-btn"
                      disabled={props.moderateBusy}
                      onClick={() =>
                        props.onModerate!(comment, comment.pinned ? 'unpin' : 'pin')
                      }
                      className="inline-flex min-h-[28px] items-center rounded px-1 transition-colors hover:text-vb-accent disabled:opacity-50"
                    >
                      {comment.pinned ? '取消置顶' : '置顶'}
                    </button>
                  )}
                  {confirmDelete ? (
                    <span className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        data-testid="comment-delete-confirm-btn"
                        disabled={props.moderateBusy}
                        onClick={() => {
                          setConfirmDelete(false);
                          props.onModerate!(comment, 'delete');
                        }}
                        className="inline-flex min-h-[28px] items-center rounded px-1 font-medium text-red-500 hover:underline disabled:opacity-50"
                      >
                        确认删除
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(false)}
                        className="inline-flex min-h-[28px] items-center rounded px-1 hover:text-vb-ink"
                      >
                        取消
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      data-testid="comment-delete-btn"
                      disabled={props.moderateBusy}
                      onClick={() => setConfirmDelete(true)}
                      className="inline-flex min-h-[28px] items-center rounded px-1 transition-colors hover:text-red-500 disabled:opacity-50"
                    >
                      删除
                    </button>
                  )}
                </>
              )}
            </div>
          )}
          {props.replyForm}
          {props.children}
        </div>
      </div>
    </article>
  );
}
