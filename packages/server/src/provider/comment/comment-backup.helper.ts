import { randomUUID } from 'crypto';
import { commentLikeRecordId } from 'src/scheme/commentLike.schema';
import {
  COMMENT_LIMITS,
  COMMENT_STATUSES,
  type CommentRecord,
  type CommentStatus,
} from 'src/types/comment.dto';
import {
  extractCommentImages,
  formatCommentTargetKey,
  parseCommentTargetKey,
  parsePositiveInteger,
} from 'src/utils/commentInput';
import { isCommentRecord, toCommentDate } from './comment-mapper.helper';

export function sanitizeImportedComment(item: unknown): (CommentRecord & { _id: string }) | null {
  if (!isCommentRecord(item)) return null;
  const id = parsePositiveInteger(item.id);
  const target =
    typeof item.targetType === 'string' && item.targetId !== undefined && item.targetId !== null
      ? parseCommentTargetKey(formatCommentTargetKey(item.targetType, String(item.targetId)))
      : null;
  if (id === null || !target) return null;
  if (!(COMMENT_STATUSES as readonly unknown[]).includes(item.status)) return null;
  const optionalId = (value: unknown) =>
    value === null || value === undefined ? null : parsePositiveInteger(value);
  const text = (value: unknown, max: number) =>
    typeof value === 'string' ? value.slice(0, max) : '';
  const parentId = optionalId(item.parentId);
  const rootId = optionalId(item.rootId);
  if ((parentId === null) !== (rootId === null)) return null;
  const content = text(item.content, COMMENT_LIMITS.contentHardMaxLength);
  return {
    _id: typeof item._id === 'string' && item._id ? item._id : randomUUID(),
    id,
    targetType: target.type,
    targetId: target.id,
    parentId,
    rootId,
    replyToNick:
      typeof item.replyToNick === 'string'
        ? item.replyToNick.slice(0, COMMENT_LIMITS.nickMaxLength)
        : null,
    nick: text(item.nick, COMMENT_LIMITS.nickMaxLength),
    mail: text(item.mail, COMMENT_LIMITS.mailMaxLength),
    link: text(item.link, COMMENT_LIMITS.linkMaxLength),
    content,
    status: item.status as CommentStatus,
    isAdmin: item.isAdmin === true,
    pinned: item.pinned === true && rootId === null,
    likes: Math.max(0, Math.trunc(Number(item.likes) || 0)),
    ip: text(item.ip, 64),
    ua: text(item.ua, 512),
    location: text(item.location, 128),
    browser: text(item.browser, 128),
    os: text(item.os, 128),
    images: extractCommentImages(content),
    createdAt: toCommentDate(item.createdAt),
    updatedAt: toCommentDate(item.updatedAt || item.createdAt),
  };
}

export function sanitizeImportedCommentLike(
  item: unknown,
  seenCommentIds: ReadonlySet<number>,
): { _id: string; commentId: number; actorHash: string; createdAt: Date } | null {
  if (!isCommentRecord(item)) return null;
  const commentId = parsePositiveInteger(item.commentId);
  const actorHash = typeof item.actorHash === 'string' ? item.actorHash : '';
  if (commentId === null || !seenCommentIds.has(commentId) || !/^[0-9a-f]{64}$/u.test(actorHash)) {
    return null;
  }
  return {
    _id: commentLikeRecordId(commentId, actorHash),
    commentId,
    actorHash,
    createdAt: toCommentDate(item.createdAt),
  };
}
